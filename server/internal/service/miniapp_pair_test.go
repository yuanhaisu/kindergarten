package service_test

import (
	"context"
	"fmt"
	"testing"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

func pairGarden(t *testing.T, h *authharness.Harness) domain.Kindergarten {
	t.Helper()
	return pairGardenWithID(t, h, 0)
}

func pairGardenWithID(t *testing.T, h *authharness.Harness, id uint64) domain.Kindergarten {
	t.Helper()
	kg := domain.Kindergarten{Name: "双端试验园", AppChannel: domain.AppChannelDedicated, Status: domain.KindergartenStatusActive}
	kg.ID = id
	require.NoError(t, h.DB.Create(&kg).Error)
	t.Cleanup(func() {
		require.NoError(t, h.DB.Exec("DELETE FROM miniapp_pairs WHERE kindergarten_id=?", kg.ID).Error)
		require.NoError(t, h.DB.Exec("DELETE FROM clients WHERE scope_kind='kindergarten' AND scope_id=?", kg.ID).Error)
		h.HardDelete(t, &domain.PlatformOperationLog{}, "kindergarten_id=? AND module=?", kg.ID, "miniapps")
		h.HardDelete(t, &domain.Kindergarten{}, "id=?", kg.ID)
	})
	return kg
}

func registration(id uint64) service.PairRegistration {
	return service.PairRegistration{
		Reason:  "验收登记",
		Teacher: service.AppRegistration{AppID: fmt.Sprintf("wx%016x", id*2), Name: "园丁"},
		Parent:  service.AppRegistration{AppID: fmt.Sprintf("wx%016x", id*2+1), Name: "家长"},
	}
}

func TestPairRegistrationIsClosedAndSurvivesRestart(t *testing.T) {
	h := authharness.New(t)
	ctx := context.Background()
	kg := pairGarden(t, h)
	registry := service.NewPairService(h.DB)
	request := registration(kg.ID)
	pair, err := registry.Register(ctx, kg.ID, request, "operator")
	require.NoError(t, err)
	require.Equal(t, uint64(1), pair.Revision)
	require.False(t, pair.BusinessOpen)
	require.Equal(t, request.Teacher.AppID, pair.Teacher.AppID)
	require.Equal(t, request.Parent.AppID, pair.Parent.AppID)
	got, err := service.NewPairService(h.DB).Detail(ctx, kg.ID)
	require.NoError(t, err)
	require.Equal(t, pair, got)
	for _, app := range []string{request.Teacher.AppID, request.Parent.AppID} {
		_, err = service.NewClientService(repository.NewClientRepo(h.DB)).ResolveEnabledByAppID(ctx, app)
		require.ErrorIs(t, err, service.ErrClientDisabled)
	}
}

func TestPairRegistrationOwnershipAndSharedSync(t *testing.T) {
	h := authharness.New(t)
	ctx := context.Background()
	kg, other := pairGarden(t, h), pairGarden(t, h)
	registry := service.NewPairService(h.DB)
	req := registration(kg.ID)
	_, err := registry.Register(ctx, kg.ID, req, "operator")
	require.NoError(t, err)
	otherReq := registration(other.ID)
	otherReq.Parent.AppID = req.Parent.AppID
	_, err = registry.Register(ctx, other.ID, otherReq, "operator")
	require.ErrorIs(t, err, service.ErrPairConflict)
	detail, err := registry.Detail(ctx, other.ID)
	require.NoError(t, err)
	require.Zero(t, detail.Revision)
	// The rejected pair must not consume the otherwise free teacher AppID.
	_, err = registry.Register(ctx, other.ID, registration(other.ID), "operator")
	require.NoError(t, err)
	clients := service.NewClientService(repository.NewClientRepo(h.DB))
	_, err = clients.SyncFromConfig(ctx, sharedSpecs(req.Teacher.AppID, ""))
	require.Error(t, err, "shared sync must reject claiming a closed dedicated application")
}

func TestPairConcurrentRegistrationSameAppHasOnlyOneWinner(t *testing.T) {
	h := authharness.New(t)
	ctx := context.Background()
	gardens := []domain.Kindergarten{pairGarden(t, h), pairGarden(t, h)}
	type outcome struct {
		index int
		err   error
	}
	ready := make(chan struct{})
	done := make(chan outcome, 2)
	for i, kg := range gardens {
		go func() {
			<-ready
			req := registration(kg.ID)
			req.Parent.AppID = registration(gardens[0].ID).Parent.AppID
			_, err := service.NewPairService(h.DB).Register(ctx, kg.ID, req, "operator")
			done <- outcome{i, err}
		}()
	}
	close(ready)
	winner, loser := <-done, <-done
	if winner.err != nil {
		winner, loser = loser, winner
	}
	require.NoError(t, winner.err)
	require.ErrorIs(t, loser.err, service.ErrPairConflict)
	svc := service.NewPairService(h.DB)
	exists, err := svc.Detail(ctx, gardens[winner.index].ID)
	require.NoError(t, err)
	require.NotNil(t, exists.Parent)
	empty, err := svc.Detail(ctx, gardens[loser.index].ID)
	require.NoError(t, err)
	require.Zero(t, empty)
}

func TestPairRegistrationRejectsRetiredIDAndStaleRevision(t *testing.T) {
	h := authharness.New(t)
	kg := pairGarden(t, h)
	r := registration(kg.ID)
	svc := service.NewPairService(h.DB)
	ctx := context.Background()
	r.Revision = 1
	_, err := svc.Register(ctx, kg.ID, r, "operator")
	require.ErrorIs(t, err, service.ErrPairInvalid)
	r.Revision = 0
	retired := domain.Client{AppID: r.Parent.AppID, Role: domain.ClientRoleParent, ScopeKind: domain.ClientScopeShared, Status: domain.ClientStatusDisabled}
	require.NoError(t, h.DB.Create(&retired).Error)
	t.Cleanup(func() { h.HardDelete(t, &domain.Client{}, "id=?", retired.ID) })
	_, err = svc.Register(ctx, kg.ID, r, "operator")
	require.ErrorIs(t, err, service.ErrPairConflict)
	detail, err := svc.Detail(ctx, kg.ID)
	require.NoError(t, err)
	require.Zero(t, detail)
	var rows int64
	require.NoError(t, h.DB.Model(&domain.Client{}).Where("scope_kind=? AND scope_id=?", domain.ClientScopeKindergarten, kg.ID).Count(&rows).Error)
	require.Zero(t, rows)
}
