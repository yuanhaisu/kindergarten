package service

import (
	"bytes"
	"context"
	"fmt"
	"log/slog"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/testutil/fakeredis"
)

// 数据库提交后缓存失效不能继承请求取消：客户端断开不能让已取消/续费结果继续读旧缓存。
func TestOrderEntitlementInvalidationSurvivesCanceledRequestContext(t *testing.T) {
	db := openPlatformTestDB(t)
	cleanupCreditGrant(t, db)
	t.Cleanup(func() { cleanupCreditGrant(t, db) })

	orderSvc, order := newCreditGrantFixture(t, db)
	redisServer := fakeredis.New(t)
	cache := NewEntitlementCache(redisServer.Client(t))
	orderSvc.entsCache = cache
	ctx := context.Background()
	_, _, err := orderSvc.Confirm(ctx, order.ID, "缓存取消上下文测试", "s4_ops", "127.0.0.1")
	require.NoError(t, err)

	entSvc := NewEntitlementService(
		repository.NewEntitlementRepo(db), repository.NewOrderRepo(db),
		repository.NewKindergartenRepo(db), cache, true,
	)
	decision, err := entSvc.Decide(ctx, order.KindergartenID, "growth", true)
	require.NoError(t, err)
	require.True(t, decision.Allowed)
	cached, _ := redisServer.Exists(entitlementCacheKey(order.KindergartenID))
	require.True(t, cached, "用例必须先让旧授权进入缓存")

	canceled, cancel := context.WithCancel(ctx)
	cancel()
	orderSvc.invalidate(canceled, order.KindergartenID)

	cached, _ = redisServer.Exists(entitlementCacheKey(order.KindergartenID))
	assert.False(t, cached, "请求上下文取消后，已提交变更仍必须失效缓存")
}

// Redis 写失败不能回滚已提交的订单确认，但必须显式记录，不能静默留下旧缓存。
func TestOrderConfirmLogsEntitlementInvalidationFailure(t *testing.T) {
	db := openPlatformTestDB(t)
	cleanupCreditGrant(t, db)
	t.Cleanup(func() { cleanupCreditGrant(t, db) })

	orderSvc, order := newCreditGrantFixture(t, db)
	redisServer := fakeredis.New(t)
	cache := NewEntitlementCache(redisServer.Client(t))
	orderSvc.entsCache = cache
	ctx := context.Background()

	entSvc := NewEntitlementService(
		repository.NewEntitlementRepo(db), repository.NewOrderRepo(db),
		repository.NewKindergartenRepo(db), cache, true,
	)
	_, err := entSvc.Decide(ctx, order.KindergartenID, "growth", true)
	require.NoError(t, err)
	cached, _ := redisServer.Exists(entitlementCacheKey(order.KindergartenID))
	require.True(t, cached, "用例必须先缓存确认前的未购状态")

	var logs bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug})))
	t.Cleanup(func() { slog.SetDefault(previous) })
	redisServer.SetFailWrites(true)

	confirmed, _, err := orderSvc.Confirm(ctx, order.ID, "Redis 失效失败测试", "s4_ops", "127.0.0.1")
	require.NoError(t, err, "缓存失效失败不能把已提交的订单确认伪装成失败")
	require.NotNil(t, confirmed)

	cached, _ = redisServer.Exists(entitlementCacheKey(order.KindergartenID))
	assert.True(t, cached, "故障注入下旧缓存仍在，测试确实覆盖了失效失败路径")
	assert.Contains(t, logs.String(), "order entitlement cache invalidation failed")
	assert.Contains(t, logs.String(), fmt.Sprintf("kindergarten_id=%d", order.KindergartenID))
	assert.Contains(t, logs.String(), "simulated write failure")

	decision, err := entSvc.Decide(ctx, order.KindergartenID, "growth", true)
	require.NoError(t, err)
	assert.True(t, decision.Allowed, "失效失败后必须绕过旧 raw，立即按已提交的 DB 授权放行")
	assert.Equal(t, "active", decision.Reason)

	redisServer.SetFailWrites(false)
	require.NoError(t, cache.Invalidate(ctx, order.KindergartenID), "Redis 恢复后成功失效必须清除本地绕过")
	decision, err = entSvc.Decide(ctx, order.KindergartenID, "growth", true)
	require.NoError(t, err)
	assert.True(t, decision.Allowed)
	raw, ok := cache.Get(ctx, order.KindergartenID)
	require.True(t, ok, "Redis 恢复后本地绕过必须清除，授权 raw 必须可读")
	assert.Contains(t, raw, "growth", "恢复后的缓存必须包含重新填充的授权 raw")
}
