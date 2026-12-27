package service_test

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

func TestPairRegistrationRejectsSensitiveReasonBeforeWrite(t *testing.T) {
	ctx := context.Background()
	h := authharness.New(t)
	kg := pairGarden(t, h)
	svc := service.NewPairService(h.DB)
	req := registration(kg.ID)
	for _, reason := range []string{
		"联系" + strings.Repeat("1", 11),
		"证件" + strings.Repeat("0", 17) + "X",
		"app_secret=fixture", "Bearer fixture", "refresh_token=fixture", "password=fixture",
		"token=fixture", "session_key=fixture", "api_key=fixture",
		"凭据 " + strings.Repeat("a", 32), "密钥：内部样例", "https://example.invalid/private",
	} {
		req.Reason = reason
		_, err := svc.Register(ctx, kg.ID, req, "operator")
		require.ErrorIs(t, err, service.ErrPairInvalid)
	}
	var count int64
	require.NoError(t, h.DB.Model(&domain.PlatformOperationLog{}).Where("kindergarten_id=? AND module=?", kg.ID, "miniapps").Count(&count).Error)
	require.Zero(t, count)
	detail, err := svc.Detail(ctx, kg.ID)
	require.NoError(t, err)
	require.Zero(t, detail)
	req.Reason = "普通登记说明"
	_, err = svc.Register(ctx, kg.ID, req, "operator")
	require.NoError(t, err)
	req.Reason = "access_token=fixture"
	_, err = svc.Register(ctx, kg.ID, req, "operator")
	require.ErrorIs(t, err, service.ErrPairInvalid)
	require.NoError(t, h.DB.Model(&domain.PlatformOperationLog{}).Where("kindergarten_id=? AND module=?", kg.ID, "miniapps").Count(&count).Error)
	require.EqualValues(t, 1, count)
}

func TestClientSyncPreservesBothRolesWhenDedicatedRegistrationWins(t *testing.T) {
	ctx := context.Background()
	h, clients := newClientService(t)
	kg := pairGarden(t, h)
	dedicated := registration(kg.ID)
	_, err := clients.SyncFromConfig(ctx, sharedSpecs(teacherAppID163, parentAppID163))
	require.NoError(t, err)
	original := listClients(t, h)
	require.Len(t, original, 2)
	const replacement = "wx_teacher_pair_sync_test"
	t.Cleanup(func() {
		h.HardDelete(t, &domain.Client{}, "app_id IN ?", []string{teacherAppID163, parentAppID163, replacement})
	})
	// 两个连接分别固定到各自会话。第二端预检查明未占用后，另一实例
	// 先完成专属登记。整个启动同步失败时连第一端的更换也必须回滚。
	require.NoError(t, h.DB.Connection(func(syncDB *gorm.DB) error {
		return h.DB.Connection(func(regDB *gorm.DB) error {
			var a, b uint64
			require.NoError(t, syncDB.Raw("SELECT CONNECTION_ID()").Scan(&a).Error)
			require.NoError(t, regDB.Raw("SELECT CONNECTION_ID()").Scan(&b).Error)
			require.NotEqual(t, a, b)
			const callback = "test:claim_dedicated_after_preflight"
			misses := 0
			require.NoError(t, h.DB.Callback().Query().After("gorm:query").Register(callback, func(tx *gorm.DB) {
				if _, ok := tx.Statement.Dest.(*domain.Client); !ok || !errors.Is(tx.Error, gorm.ErrRecordNotFound) {
					return
				}
				misses++
				if misses == 2 {
					other, cancel := context.WithTimeout(ctx, 10*time.Second)
					defer cancel()
					_, regErr := service.NewPairService(regDB).Register(other, kg.ID, dedicated, "operator")
					require.NoError(t, regErr)
				}
			}))
			defer func() { _ = h.DB.Callback().Query().Remove(callback) }()
			sync := service.NewClientService(repository.NewClientRepo(syncDB))
			result, err := sync.SyncFromConfig(ctx, sharedSpecs(replacement, dedicated.Parent.AppID))
			require.Equal(t, 2, misses)
			require.ErrorIs(t, err, service.ErrPairConflict)
			require.Nil(t, result)
			return nil
		})
	}))
	var shared []domain.Client
	require.NoError(t, h.DB.Where("scope_kind=?", domain.ClientScopeShared).Order("id").Find(&shared).Error)
	require.Equal(t, original, shared)
	pair, err := service.NewPairService(h.DB).Detail(ctx, kg.ID)
	require.NoError(t, err)
	require.Equal(t, dedicated.Parent.AppID, pair.Parent.AppID)
	require.False(t, pair.BusinessOpen)
}

func TestClientSyncRollsBackOnFinalConsistencyFailure(t *testing.T) {
	ctx := context.Background()
	h, clients := newClientService(t)
	const replacement = "wx_teacher_pair_sync_partial"
	t.Cleanup(func() {
		h.HardDelete(t, &domain.Client{}, "app_id IN ?", []string{teacherAppID163, parentAppID163, replacement})
	})
	_, err := clients.SyncFromConfig(ctx, sharedSpecs(teacherAppID163, parentAppID163))
	require.NoError(t, err)
	original := listClients(t, h)
	result, err := clients.SyncFromConfig(ctx, sharedSpecs(replacement, ""))
	require.Error(t, err)
	require.Nil(t, result)
	require.Equal(t, original, listClients(t, h))
}
