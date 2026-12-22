package main

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/fakeredis"
)

func newExtendTrialsCache(t *testing.T, db *gorm.DB, now time.Time) (*service.EntitlementService, *fakeredis.Server) {
	t.Helper()
	redisServer := fakeredis.New(t)
	cache := service.NewEntitlementCache(redisServer.Client(t))
	entSvc := service.NewEntitlementServiceWithClock(
		repository.NewEntitlementRepo(db), repository.NewOrderRepo(db),
		repository.NewKindergartenRepo(db), cache, true, func() time.Time { return now },
	)
	return entSvc, redisServer
}

func TestRunWriteInvalidatesEntitlementCacheAfterCommit(t *testing.T) {
	db := openScratchDB(t)
	loc := mustShanghai(t)
	insertEligibleKindergarten(t, db, 520, "缓存失效园", loc)
	ctx := context.Background()
	opts := testOptions(loc)
	// 成长试用于 12 月 6 日到期。固定在宽限期内，避免运行日期改变授权状态。
	opts.Now = time.Date(2026, 12, 10, 12, 0, 0, 0, loc)
	opts.ManifestPath = filepath.Join(t.TempDir(), "manifest.csv")
	_, err := run(ctx, db, opts)
	require.NoError(t, err)

	entSvc, redisServer := newExtendTrialsCache(t, db, opts.Now)
	decision, err := entSvc.Decide(ctx, 520, "growth", true)
	require.NoError(t, err)
	require.Equal(t, "grace", decision.Reason, "apply 前试用已过 expiry，但仍处宽限期")
	cached, _ := redisServer.Exists("ent:v3:520")
	require.True(t, cached, "用例必须先缓存 apply 前的过期授权")

	t.Setenv(allowWriteEnvVar, "1")
	applyOpts := opts
	applyOpts.Apply = true
	applyOpts.Operator = "ops-cache-apply"
	_, err = runWithEntitlementCache(ctx, db, applyOpts, service.NewEntitlementCache(redisServer.Client(t)))
	require.NoError(t, err)
	cached, _ = redisServer.Exists("ent:v3:520")
	assert.False(t, cached, "apply 提交后必须失效旧缓存")
	decision, err = entSvc.Decide(ctx, 520, "growth", true)
	require.NoError(t, err)
	assert.Equal(t, "active", decision.Reason, "失效后重新读取必须看到延长后的在期授权")

	cached, _ = redisServer.Exists("ent:v3:520")
	require.True(t, cached, "revert 前重新缓存 apply 结果")
	revertOpts := opts
	revertOpts.Revert = true
	revertOpts.Operator = "ops-cache-revert"
	_, err = runWithEntitlementCache(ctx, db, revertOpts, service.NewEntitlementCache(redisServer.Client(t)))
	require.NoError(t, err)
	cached, _ = redisServer.Exists("ent:v3:520")
	assert.False(t, cached, "revert 提交后必须失效 apply 后写入的缓存")
	decision, err = entSvc.Decide(ctx, 520, "growth", true)
	require.NoError(t, err)
	assert.Equal(t, "grace", decision.Reason, "失效后重新读取必须看到恢复后的原到期日")
}

func TestRunDryRunDoesNotInvalidateEntitlementCache(t *testing.T) {
	db := openScratchDB(t)
	loc := mustShanghai(t)
	insertEligibleKindergarten(t, db, 521, "dry-run缓存园", loc)
	ctx := context.Background()
	opts := testOptions(loc)
	opts.ManifestPath = filepath.Join(t.TempDir(), "manifest.csv")

	entSvc, redisServer := newExtendTrialsCache(t, db, opts.Now)
	_, err := entSvc.Decide(ctx, 521, "growth", true)
	require.NoError(t, err)
	cached, _ := redisServer.Exists("ent:v3:521")
	require.True(t, cached)

	_, err = runWithEntitlementCache(ctx, db, opts, service.NewEntitlementCache(redisServer.Client(t)))
	require.NoError(t, err)
	cached, _ = redisServer.Exists("ent:v3:521")
	assert.True(t, cached, "dry-run 只读，不得失效缓存")
}

func TestRunWriteReportsEntitlementCacheInvalidationFailure(t *testing.T) {
	db := openScratchDB(t)
	loc := mustShanghai(t)
	insertEligibleKindergarten(t, db, 522, "缓存故障园", loc)
	ctx := context.Background()
	opts := testOptions(loc)
	opts.ManifestPath = filepath.Join(t.TempDir(), "manifest.csv")
	_, err := run(ctx, db, opts)
	require.NoError(t, err)

	_, redisServer := newExtendTrialsCache(t, db, opts.Now)
	redisServer.SetFailWrites(true)
	t.Setenv(allowWriteEnvVar, "1")
	applyOpts := opts
	applyOpts.Apply = true
	applyOpts.Operator = "ops-cache-failure"
	_, err = runWithEntitlementCache(ctx, db, applyOpts, service.NewEntitlementCache(redisServer.Client(t)))
	require.Error(t, err)
	assert.Contains(t, err.Error(), "授权缓存失效失败")
	assert.True(t, entitlementExpiryMap(t, db)[5221].Equal(opts.TargetExpiry), "数据库已提交，不能因缓存故障谎报未写入")
}
