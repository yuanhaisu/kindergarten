package service

import (
	"context"
	"encoding/json"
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
}

func NewEntitlementCache(rdb *redis.Client) *EntitlementCache {
	return &EntitlementCache{rdb: rdb}
}

func entitlementCacheKey(kgID uint64) string {
	// v2 之前缓存的是已判定状态；换 key 避免升级后误读旧形状。
	return "ent:v2:" + itoa(kgID)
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

func (c *EntitlementCache) Get(ctx context.Context, kgID uint64) (rawModuleAccess, bool) {
	if c == nil || c.rdb == nil {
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

func (c *EntitlementCache) Set(ctx context.Context, kgID uint64, value rawModuleAccess) {
	if c == nil || c.rdb == nil {
		return
	}
	raw, err := json.Marshal(value)
	if err != nil {
		return
	}
	_ = c.rdb.Set(ctx, entitlementCacheKey(kgID), raw, entitlementCacheTTL).Err()
}

func (c *EntitlementCache) Invalidate(ctx context.Context, kgID uint64) error {
	if c == nil || c.rdb == nil {
		return nil
	}
	return c.rdb.Del(ctx, entitlementCacheKey(kgID)).Err()
}
