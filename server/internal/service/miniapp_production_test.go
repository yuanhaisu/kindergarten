package service_test

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/config"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

func TestPairProductionRejectsSharedRuntime(t *testing.T) {
	h := authharness.New(t)
	tx := h.DB.Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { require.NoError(t, tx.Rollback().Error) })
	require.NoError(t, tx.Model(&domain.Client{}).Where("scope_kind=? AND status=?", domain.ClientScopeShared, domain.ClientStatusEnabled).Update("status", domain.ClientStatusDisabled).Error)

	cfg := &config.Config{}
	cfg.Clients.Environment = "production"
	clients := service.NewConfiguredClientService(repository.NewClientRepo(tx), cfg)
	ctx := context.Background()
	fixtures := []string{"fixture-teacher", "fixture-parent"}
	specs := sharedSpecs(fixtures[0], fixtures[1])
	_, err := clients.SyncFromConfig(ctx, specs)
	require.ErrorIs(t, err, service.ErrClientDisabled)
	var count int64
	require.NoError(t, tx.Model(&domain.Client{}).Where("app_id IN ?", fixtures).Count(&count).Error)
	require.Zero(t, count)
	_, err = clients.SyncFromConfig(ctx, nil)
	require.NoError(t, err)

	cfg.Clients.Environment = "staging"
	staging := service.NewConfiguredClientService(repository.NewClientRepo(tx), cfg)
	_, err = staging.SyncFromConfig(ctx, specs)
	require.NoError(t, err)
	for _, id := range fixtures {
		_, err = staging.ResolveEnabledByAppID(ctx, id)
		require.NoError(t, err)
		_, err = clients.ResolveEnabledByAppID(ctx, id)
		require.ErrorIs(t, err, service.ErrClientDisabled)
	}
	_, err = clients.FindEnabledForRole(ctx, "teacher")
	require.ErrorIs(t, err, service.ErrClientDisabled)
	_, err = clients.SyncFromConfig(ctx, nil)
	require.Error(t, err, "enabled legacy shared rows must stop startup")

	// Simulate a shared row appearing after a successful production boot.
	svc := service.NewAuthService(repository.NewUserRepo(tx), repository.NewUserRoleRepo(tx),
		h.WeChat, clients, repository.NewUserIdentityRepo(tx), nil, nil, repository.NewKindergartenRepo(tx),
		h.RedisClient, h.Secret, time.Minute, time.Hour, nil, false, nil, nil, nil)
	_, err = svc.WeChatLogin(ctx, service.WeChatLoginRequest{AppID: fixtures[0], Role: "teacher", Code: "fixture"})
	require.ErrorIs(t, err, service.ErrClientUnavailable)
	require.Empty(t, h.WeChat.Calls())
	user := domain.User{}
	require.NoError(t, tx.Create(&user).Error)
	payload, err := auth.EncodeRefreshScope(auth.RefreshScope{UID: user.ID, AppID: fixtures[0], ScopeKind: domain.ClientScopeShared, IssuedAt: time.Now().Unix()})
	require.NoError(t, err)
	require.NoError(t, auth.SaveRefresh(ctx, h.RedisClient, "legacy-refresh", payload, time.Minute))
	_, err = svc.RefreshToken(ctx, "legacy-refresh")
	require.ErrorIs(t, err, service.ErrClientDisabled)
}
