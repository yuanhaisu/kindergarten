package service

import (
	"context"
	"encoding/json"
	"errors"
	"strconv"
	"sync"
	"time"

	"github.com/redis/go-redis/v9"
)

const entitlementCacheTTL = 5 * time.Minute

// moduleGrant 是缓存中的原始授权窗口。缓存不保存判定结果，避免 active/grace
// 快照在 Redis TTL 内跨越到期边界后继续放行写入。
type moduleGrant struct {
	StartsAt  time.Time `json:"starts_at"`
	ExpiresAt time.Time `json:"expires_at"`
}

type rawModuleAccess map[string][]moduleGrant

// ModuleAccess 单个模块在某一时刻的可用性快照。
type ModuleAccess struct {
	State      string     `json:"state"` // active / grace / expired / unpurchased
	ExpiresAt  *time.Time `json:"expires_at"`
	GraceUntil *time.Time `json:"grace_until"`
	ReadOnly   bool       `json:"read_only"`
}

// EntitlementCache 授权原始窗口的 Redis 缓存。写路径（订单/收款/授权变更）必须失效，
// 保证续费即时恢复（design D5）；读取方必须按当前请求时刻重算状态。
type EntitlementCache struct {
	rdb *redis.Client

	bypassMu          sync.RWMutex
	bypassSequence    uint64
	bypassGenerations map[uint64]uint64 // 存在即绕过；值用于识别最近一次失效调用
}

var entitlementInvalidateScript = redis.NewScript(`
local generation = redis.call('INCR', KEYS[1])
redis.call('DEL', KEYS[2])
return generation
`)

var entitlementFillScript = redis.NewScript(`
local current = tonumber(redis.call('GET', KEYS[1]) or '0')
if current ~= tonumber(ARGV[1]) then
  return 0
end
redis.call('SET', KEYS[2], ARGV[2], 'PX', ARGV[3])
return 1
`)

func NewEntitlementCache(rdb *redis.Client) *EntitlementCache {
	return &EntitlementCache{rdb: rdb, bypassGenerations: make(map[uint64]uint64)}
}

func entitlementCacheKey(kgID uint64) string {
	// v3 使用独立代际键；旧版本可能在升级期间无条件写回 v2，必须隔离。
	return "ent:v3:" + itoa(kgID)
}

func entitlementGenerationKey(kgID uint64) string {
	return "ent:gen:v3:" + itoa(kgID)
}

func itoa(v uint64) string {
	if v == 0 {
		return "0"
	}
	var buf [20]byte
	i := len(buf)
	for v > 0 {
		i--
		buf[i] = byte('0' + v%10)
		v /= 10
	}
	return string(buf[i:])
}

func (c *EntitlementCache) isBypassed(kgID uint64) bool {
	c.bypassMu.RLock()
	defer c.bypassMu.RUnlock()
	_, ok := c.bypassGenerations[kgID]
	return ok
}

func (c *EntitlementCache) markBypassed(kgID uint64) uint64 {
	c.bypassMu.Lock()
	defer c.bypassMu.Unlock()
	if c.bypassGenerations == nil {
		c.bypassGenerations = make(map[uint64]uint64)
	}
	c.bypassSequence++
	generation := c.bypassSequence
	c.bypassGenerations[kgID] = generation
	return generation
}

func (c *EntitlementCache) clearBypassed(kgID, generation uint64) {
	c.bypassMu.Lock()
	defer c.bypassMu.Unlock()
	// 仅最近一次调用可清除：较早的成功响应可能晚于较晚的失败响应。
	if current, ok := c.bypassGenerations[kgID]; ok && current == generation {
		delete(c.bypassGenerations, kgID)
	}
}

func (c *EntitlementCache) Get(ctx context.Context, kgID uint64) (rawModuleAccess, bool) {
	if c == nil || c.rdb == nil || c.isBypassed(kgID) {
		return nil, false
	}
	raw, err := c.rdb.Get(ctx, entitlementCacheKey(kgID)).Result()
	if err != nil {
		return nil, false
	}
	var out rawModuleAccess
	if err := json.Unmarshal([]byte(raw), &out); err != nil || out == nil {
		return nil, false
	}
	return out, true
}

func (c *EntitlementCache) Generation(ctx context.Context, kgID uint64) (uint64, error) {
	if c == nil || c.rdb == nil {
		return 0, nil
	}
	raw, err := c.rdb.Get(ctx, entitlementGenerationKey(kgID)).Result()
	if errors.Is(err, redis.Nil) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	generation, err := strconv.ParseUint(raw, 10, 64)
	if err != nil {
		return 0, err
	}
	return generation, nil
}

// SetIfGeneration 只在缓存代际仍与读取 DB 前一致时填充。
// 失效会递增代际，因此取消/续费等并发写入不会被旧读取覆盖。
func (c *EntitlementCache) SetIfGeneration(ctx context.Context, kgID uint64, generation uint64, value rawModuleAccess) (bool, error) {
	if c == nil || c.rdb == nil {
		return false, nil
	}
	raw, err := json.Marshal(value)
	if err != nil {
		return false, err
	}
	stored, err := entitlementFillScript.Eval(ctx, c.rdb, []string{
		entitlementGenerationKey(kgID), entitlementCacheKey(kgID),
	}, generation, raw, entitlementCacheTTL.Milliseconds()).Int()
	if err != nil {
		return false, err
	}
	return stored == 1, nil
}

func (c *EntitlementCache) Invalidate(ctx context.Context, kgID uint64) error {
	if c == nil || c.rdb == nil {
		return nil
	}
	// 先本地绕过再失效：EVAL 失败时旧 raw 仍可读，后续请求必须回落 DB。
	// 只有原子 INCR+DEL 成功才清除；CAS 回填成功不能证明在途旧读已经失效。
	generation := c.markBypassed(kgID)
	err := entitlementInvalidateScript.Eval(ctx, c.rdb, []string{
		entitlementGenerationKey(kgID), entitlementCacheKey(kgID),
	}).Err()
	if err == nil {
		c.clearBypassed(kgID, generation)
	}
	return err
}
