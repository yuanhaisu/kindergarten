package service

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/testutil/fakeredis"
)

type invalidateEvalBarrier struct {
	mu          sync.Mutex
	calls       int
	pauseCall   int
	reached     chan struct{}
	release     chan struct{}
	releaseOnce sync.Once
}

func newInvalidateEvalBarrier(pauseCall int) *invalidateEvalBarrier {
	return &invalidateEvalBarrier{
		pauseCall: pauseCall,
		reached:   make(chan struct{}),
		release:   make(chan struct{}),
	}
}

func (b *invalidateEvalBarrier) Release() {
	b.releaseOnce.Do(func() { close(b.release) })
}

func (b *invalidateEvalBarrier) DialHook(next redis.DialHook) redis.DialHook {
	return next
}

func (b *invalidateEvalBarrier) ProcessHook(next redis.ProcessHook) redis.ProcessHook {
	return func(ctx context.Context, cmd redis.Cmder) error {
		err := next(ctx, cmd)
		args := cmd.Args()
		if len(args) < 2 || cmd.Name() != "eval" {
			return err
		}
		script, _ := args[1].(string)
		if !strings.Contains(script, "redis.call('INCR'") || !strings.Contains(script, "redis.call('DEL'") {
			return err
		}

		b.mu.Lock()
		b.calls++
		call := b.calls
		b.mu.Unlock()
		if call == b.pauseCall {
			close(b.reached)
			<-b.release
		}
		return err
	}
}

func (b *invalidateEvalBarrier) ProcessPipelineHook(next redis.ProcessPipelineHook) redis.ProcessPipelineHook {
	return next
}

func entitlementCacheTestRaw(expiresAt time.Time) rawModuleAccess {
	return rawModuleAccess{
		"growth": {{StartsAt: expiresAt.Add(-time.Hour), ExpiresAt: expiresAt}},
	}
}

// 取消方向：旧失效已在 Redis 成功但响应延迟，新失效失败后旧响应不得清掉新失败的绕过。
func TestEntitlementCache_ConcurrentCancelOlderSuccessKeepsNewerBypass(t *testing.T) {
	ctx := context.Background()
	redisServer := fakeredis.New(t)
	rdb := redisServer.Client(t)
	barrier := newInvalidateEvalBarrier(1)
	rdb.AddHook(barrier)
	t.Cleanup(barrier.Release)
	cache := NewEntitlementCache(rdb)
	const kgID = uint64(901)
	stale := entitlementCacheTestRaw(time.Now().Add(time.Hour))

	stored, err := cache.SetIfGeneration(ctx, kgID, 0, stale)
	require.NoError(t, err)
	require.True(t, stored)
	_, ok := cache.Get(ctx, kgID)
	require.True(t, ok, "用例必须先让旧授权进入缓存")

	olderDone := make(chan error, 1)
	go func() { olderDone <- cache.Invalidate(ctx, kgID) }()
	waitEntitlementCacheSignal(t, barrier.reached)

	redisServer.SetFailWrites(true)
	err = cache.Invalidate(ctx, kgID)
	require.Error(t, err, "较晚的失效必须失败，才能验证失败方的本地绕过")
	redisServer.SetFailWrites(false)

	generation, err := cache.Generation(ctx, kgID)
	require.NoError(t, err)
	stored, err = cache.SetIfGeneration(ctx, kgID, generation, stale)
	require.NoError(t, err)
	require.True(t, stored, "模拟在途 DB 旧读在较晚失效失败后回填旧 raw")
	_, ok = cache.Get(ctx, kgID)
	require.False(t, ok, "较晚失效失败期间必须绕过已回填的旧 raw")

	barrier.Release()
	require.NoError(t, <-olderDone)
	_, ok = cache.Get(ctx, kgID)
	assert.False(t, ok, "较旧的成功响应不得清除较晚失败调用设置的绕过")
}

// 代际不能因中间一次成功而重置，否则更早的在途成功会与新失败发生序号复用。
func TestEntitlementCache_ConcurrentCancelOlderSuccessKeepsBypassAcrossInterveningSuccess(t *testing.T) {
	ctx := context.Background()
	redisServer := fakeredis.New(t)
	rdb := redisServer.Client(t)
	barrier := newInvalidateEvalBarrier(1)
	rdb.AddHook(barrier)
	t.Cleanup(barrier.Release)
	cache := NewEntitlementCache(rdb)
	const kgID = uint64(903)
	stale := entitlementCacheTestRaw(time.Now().Add(time.Hour))

	stored, err := cache.SetIfGeneration(ctx, kgID, 0, stale)
	require.NoError(t, err)
	require.True(t, stored)

	oldestDone := make(chan error, 1)
	go func() { oldestDone <- cache.Invalidate(ctx, kgID) }()
	waitEntitlementCacheSignal(t, barrier.reached)
	require.NoError(t, cache.Invalidate(ctx, kgID), "中间调用成功后暂时恢复缓存")

	redisServer.SetFailWrites(true)
	require.Error(t, cache.Invalidate(ctx, kgID), "最新调用失败后必须重新绕过缓存")
	redisServer.SetFailWrites(false)
	generation, err := cache.Generation(ctx, kgID)
	require.NoError(t, err)
	stored, err = cache.SetIfGeneration(ctx, kgID, generation, stale)
	require.NoError(t, err)
	require.True(t, stored)

	barrier.Release()
	require.NoError(t, <-oldestDone)
	_, ok := cache.Get(ctx, kgID)
	assert.False(t, ok, "最早的成功响应不得复用已重置的代际清除最新失败的绕过")
}

// 续费方向：旧失效失败但响应延迟，新失效成功后应恢复缓存读取。
func TestEntitlementCache_ConcurrentRenewNewerSuccessClearsBypass(t *testing.T) {
	ctx := context.Background()
	redisServer := fakeredis.New(t)
	rdb := redisServer.Client(t)
	barrier := newInvalidateEvalBarrier(1)
	rdb.AddHook(barrier)
	t.Cleanup(barrier.Release)
	cache := NewEntitlementCache(rdb)
	const kgID = uint64(902)
	fresh := entitlementCacheTestRaw(time.Now().Add(24 * time.Hour))

	redisServer.SetFailWrites(true)
	olderDone := make(chan error, 1)
	go func() { olderDone <- cache.Invalidate(ctx, kgID) }()
	waitEntitlementCacheSignal(t, barrier.reached)
	redisServer.SetFailWrites(false)

	require.NoError(t, cache.Invalidate(ctx, kgID), "较晚的续费失效成功后必须恢复缓存")
	generation, err := cache.Generation(ctx, kgID)
	require.NoError(t, err)
	stored, err := cache.SetIfGeneration(ctx, kgID, generation, fresh)
	require.NoError(t, err)
	require.True(t, stored)

	barrier.Release()
	require.Error(t, <-olderDone)
	_, ok := cache.Get(ctx, kgID)
	assert.True(t, ok, "较旧失败调用返回时不得破坏较晚成功调用恢复的缓存")
}
