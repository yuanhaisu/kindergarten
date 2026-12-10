package service

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/testutil/fakeredis"
)

// TC-NEW-ENT-0024：缓存命中后时钟越过 expiry/grace 边界，必须按请求时刻重算。
func TestEntitlementCache_RecomputesAcrossBoundaries(t *testing.T) {
	db := openPlatformTestDB(t)
	ctx := context.Background()
	cleanupBillingFlow(t, db)
	t.Cleanup(func() { cleanupBillingFlow(t, db) })

	redisServer := fakeredis.New(t)
	cache := NewEntitlementCache(redisServer.Client(t))
	svc := NewEntitlementService(
		repository.NewEntitlementRepo(db),
		repository.NewOrderRepo(db),
		repository.NewKindergartenRepo(db),
		cache,
		true,
	)
	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	svc.now = func() time.Time { return now }

	kg := &domain.Kindergarten{Name: "S1B订单测试园缓存边界", Status: domain.KindergartenStatusActive}
	require.NoError(t, repository.NewKindergartenRepo(db).Create(ctx, kg))
	expiresAt := now.Add(time.Hour)
	require.NoError(t, repository.NewEntitlementRepo(db).CreateBatch(ctx, []domain.Entitlement{{
		KindergartenID: kg.ID,
		ModuleCode:     "growth",
		Source:         domain.EntitlementSourceSubscription,
		StartsAt:       now.Add(-time.Hour),
		ExpiresAt:      expiresAt,
	}}))

	decision, err := svc.Decide(ctx, kg.ID, "growth", true)
	require.NoError(t, err)
	assert.True(t, decision.Allowed)
	assert.Equal(t, "active", decision.Reason)

	cached, ttl := redisServer.Exists(entitlementCacheKey(kg.ID))
	require.True(t, cached, "首次判定必须写入 Redis，后续用例才是在验证缓存命中")
	assert.Positive(t, ttl)

	now = expiresAt
	decision, err = svc.Decide(ctx, kg.ID, "growth", true)
	require.NoError(t, err)
	assert.True(t, decision.Allowed, "到期后宽限期内仍可写")
	assert.Equal(t, "grace", decision.Reason)

	now = expiresAt.Add(graceDuration)
	decision, err = svc.Decide(ctx, kg.ID, "growth", true)
	require.NoError(t, err)
	assert.False(t, decision.Allowed, "宽限期边界后缓存不得继续放行写入")
	assert.Equal(t, "expired_read_only", decision.Reason)

	decision, err = svc.Decide(ctx, kg.ID, "growth", false)
	require.NoError(t, err)
	assert.True(t, decision.Allowed, "同一缓存快照下历史仍可读")
	assert.Equal(t, "read_only", decision.Reason)
}

// TC-NEW-ENT-0025：授权契约逐模块返回四态与读写标记，到期模块仍保留在 modules。
func TestEntitlementSnapshot_ModuleStatesAndContract(t *testing.T) {
	db := openPlatformTestDB(t)
	ctx := context.Background()
	cleanupBillingFlow(t, db)
	t.Cleanup(func() { cleanupBillingFlow(t, db) })

	svc := NewEntitlementService(
		repository.NewEntitlementRepo(db),
		repository.NewOrderRepo(db),
		repository.NewKindergartenRepo(db),
		nil,
		true,
	)
	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	svc.now = func() time.Time { return now }

	kg := &domain.Kindergarten{Name: "S1B订单测试园模块状态", Status: domain.KindergartenStatusActive}
	require.NoError(t, repository.NewKindergartenRepo(db).Create(ctx, kg))
	require.NoError(t, repository.NewEntitlementRepo(db).CreateBatch(ctx, []domain.Entitlement{
		{KindergartenID: kg.ID, ModuleCode: "growth", Source: domain.EntitlementSourceSubscription, StartsAt: now.Add(-time.Hour), ExpiresAt: now.Add(24 * time.Hour)},
		{KindergartenID: kg.ID, ModuleCode: "album", Source: domain.EntitlementSourceSubscription, StartsAt: now.Add(-48 * time.Hour), ExpiresAt: now.Add(-24 * time.Hour)},
		{KindergartenID: kg.ID, ModuleCode: "diet", Source: domain.EntitlementSourceTrial, StartsAt: now.Add(-48 * time.Hour), ExpiresAt: now.Add(-16 * 24 * time.Hour)},
	}))

	view, err := svc.Snapshot(ctx, kg.ID)
	require.NoError(t, err)
	assert.Equal(t, []string{"base", "growth", "album", "diet"}, view.Modules)
	require.NotNil(t, view.ExpiresAt)
	assert.WithinDuration(t, now.Add(-24*time.Hour), *view.ExpiresAt, time.Second)

	assert.Equal(t, "active", view.ModuleStates["base"].State)
	assert.False(t, view.ModuleStates["base"].ReadOnly)
	assert.Equal(t, "active", view.ModuleStates["growth"].State)
	assert.False(t, view.ModuleStates["growth"].ReadOnly)
	require.NotNil(t, view.ModuleStates["growth"].ExpiresAt)
	require.NotNil(t, view.ModuleStates["growth"].GraceUntil)
	assert.WithinDuration(t, now.Add(24*time.Hour), *view.ModuleStates["growth"].ExpiresAt, time.Second)
	assert.WithinDuration(t, now.Add(24*time.Hour).Add(graceDuration), *view.ModuleStates["growth"].GraceUntil, time.Second)

	assert.Equal(t, "grace", view.ModuleStates["album"].State)
	assert.False(t, view.ModuleStates["album"].ReadOnly)
	assert.Equal(t, "expired", view.ModuleStates["diet"].State)
	assert.True(t, view.ModuleStates["diet"].ReadOnly)
	assert.Equal(t, "unpurchased", view.ModuleStates["growth_report"].State)
	assert.True(t, view.ModuleStates["growth_report"].ReadOnly)
	assert.Nil(t, view.ModuleStates["growth_report"].ExpiresAt)
	assert.Nil(t, view.ModuleStates["growth_report"].GraceUntil)

	raw, err := json.Marshal(view)
	require.NoError(t, err)
	var top map[string]any
	require.NoError(t, json.Unmarshal(raw, &top))
	assert.Equal(t, []string{"expires_at", "module_states", "modules"}, sortedKeys(top))
	states := top["module_states"].(map[string]any)
	growth := states["growth"].(map[string]any)
	assert.Equal(t, []string{"expires_at", "grace_until", "read_only", "state"}, sortedKeys(growth))
}

// TC-NEW-ENT-0026：缓存命中后续费立即使写入口恢复。
func TestEntitlementCache_RenewalRestoresWriteImmediately(t *testing.T) {
	db := openPlatformTestDB(t)
	ctx := context.Background()
	cleanupBillingFlow(t, db)
	t.Cleanup(func() { cleanupBillingFlow(t, db) })

	redisServer := fakeredis.New(t)
	cache := NewEntitlementCache(redisServer.Client(t))
	svc := NewEntitlementService(
		repository.NewEntitlementRepo(db),
		repository.NewOrderRepo(db),
		repository.NewKindergartenRepo(db),
		cache,
		true,
	)
	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	svc.now = func() time.Time { return now }

	kg := &domain.Kindergarten{Name: "S1B订单测试园缓存续费", Status: domain.KindergartenStatusActive}
	require.NoError(t, repository.NewKindergartenRepo(db).Create(ctx, kg))
	require.NoError(t, repository.NewEntitlementRepo(db).CreateBatch(ctx, []domain.Entitlement{{
		KindergartenID: kg.ID,
		ModuleCode:     "growth",
		Source:         domain.EntitlementSourceSubscription,
		StartsAt:       now.Add(-48 * time.Hour),
		ExpiresAt:      now.Add(-16 * 24 * time.Hour),
	}}))

	decision, err := svc.Decide(ctx, kg.ID, "growth", true)
	require.NoError(t, err)
	require.False(t, decision.Allowed)
	cached, _ := redisServer.Exists(entitlementCacheKey(kg.ID))
	require.True(t, cached)

	require.NoError(t, svc.Grant(ctx, kg.ID, "growth", now.Add(24*time.Hour)))
	cached, _ = redisServer.Exists(entitlementCacheKey(kg.ID))
	assert.False(t, cached, "授权写入必须失效旧缓存")

	decision, err = svc.Decide(ctx, kg.ID, "growth", true)
	require.NoError(t, err)
	assert.True(t, decision.Allowed)
	assert.Equal(t, "active", decision.Reason)
}

// TC-NEW-ENT-0027：Redis 读写故障时降级到真实授权数据，不改变判定结果。
func TestEntitlementCache_FailureFallsBackToDatabase(t *testing.T) {
	db := openPlatformTestDB(t)
	ctx := context.Background()
	cleanupBillingFlow(t, db)
	t.Cleanup(func() { cleanupBillingFlow(t, db) })

	redisServer := fakeredis.New(t)
	redisServer.SetFailReads(true)
	redisServer.SetFailWrites(true)
	cache := NewEntitlementCache(redisServer.Client(t))
	svc := NewEntitlementService(
		repository.NewEntitlementRepo(db),
		repository.NewOrderRepo(db),
		repository.NewKindergartenRepo(db),
		cache,
		true,
	)
	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	svc.now = func() time.Time { return now }

	kg := &domain.Kindergarten{Name: "S1B订单测试园缓存降级", Status: domain.KindergartenStatusActive}
	require.NoError(t, repository.NewKindergartenRepo(db).Create(ctx, kg))
	require.NoError(t, repository.NewEntitlementRepo(db).CreateBatch(ctx, []domain.Entitlement{{
		KindergartenID: kg.ID,
		ModuleCode:     "growth",
		Source:         domain.EntitlementSourceSubscription,
		StartsAt:       now.Add(-time.Hour),
		ExpiresAt:      now.Add(time.Hour),
	}}))

	decision, err := svc.Decide(ctx, kg.ID, "growth", true)
	require.NoError(t, err)
	assert.True(t, decision.Allowed)
	assert.Equal(t, "active", decision.Reason)
}
