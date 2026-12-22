package service

import (
	"context"
	"encoding/json"
	"sort"
	"time"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/pkg/log"
)

// ModuleAuthorizer 供中间件调用的模块授权判定。放在 service 包里，
// middleware 通过接口依赖它，避免反向 import（design D2）。
type ModuleAuthorizer interface {
	Decide(ctx context.Context, kindergartenID uint64, module string, isWrite bool) (ModuleDecision, error)
}

// ModuleAccessResolver 供写服务读取逐模块的实时状态。缓存只保存授权窗口，
// 实现必须按调用时刻重新计算 active/grace/expired，并暴露与 ModuleGate 一致的强制开关。
type ModuleAccessResolver interface {
	Resolve(ctx context.Context, kindergartenID uint64) (map[string]ModuleAccess, error)
	IsEnforced() bool
}

type ModuleDecision struct {
	Allowed bool
	Reason  string
}

// EntitlementService 园所级功能授权：逐模块到期判定、宽限期与降级。
type EntitlementService struct {
	ents    *repository.EntitlementRepo
	orders  *repository.OrderRepo
	kgs     *repository.KindergartenRepo
	cache   *EntitlementCache
	enforce bool
	now     func() time.Time
}

func NewEntitlementService(
	ents *repository.EntitlementRepo,
	orders *repository.OrderRepo,
	kgs *repository.KindergartenRepo,
	cache *EntitlementCache,
	enforce bool,
) *EntitlementService {
	return NewEntitlementServiceWithClock(ents, orders, kgs, cache, enforce, time.Now)
}

// NewEntitlementServiceWithClock 让授权判定与调用方使用同一业务时钟。
func NewEntitlementServiceWithClock(
	ents *repository.EntitlementRepo,
	orders *repository.OrderRepo,
	kgs *repository.KindergartenRepo,
	cache *EntitlementCache,
	enforce bool,
	now func() time.Time,
) *EntitlementService {
	return &EntitlementService{ents: ents, orders: orders, kgs: kgs, cache: cache, enforce: enforce, now: now}
}

// Resolve 返回园所每个模块的可用性。base 始终可用，不查库。
// Redis 只缓存原始授权窗口；active/grace/expired 必须按每次请求的时刻重算。
func (s *EntitlementService) Resolve(ctx context.Context, kindergartenID uint64) (map[string]ModuleAccess, error) {
	now := s.now()
	raw, err := s.loadRawAccess(ctx, kindergartenID)
	if err != nil {
		return nil, err
	}

	out := map[string]ModuleAccess{
		"base": {State: "active", ReadOnly: false},
	}
	for code, grants := range raw {
		if code == "base" || len(grants) == 0 {
			continue
		}
		best := moduleAccessAt(grants[0], now)
		for _, grant := range grants[1:] {
			candidate := moduleAccessAt(grant, now)
			if stateRank(candidate.State) < stateRank(best.State) ||
				(candidate.State == best.State && candidate.ExpiresAt.After(*best.ExpiresAt)) {
				best = candidate
			}
		}
		out[code] = best
	}
	return out, nil
}

const entitlementCacheFillAttempts = 3

// loadRawAccess 用缓存代际阻止旧 DB 读取覆盖并发失效。CAS 失败说明读取期间
// 发生了授权变更，必须重新读取；Redis 故障则直接回落 DB，不改变判定结果。
func (s *EntitlementService) loadRawAccess(ctx context.Context, kindergartenID uint64) (rawModuleAccess, error) {
	if s.cache == nil || s.cache.rdb == nil {
		return s.readRawAccess(ctx, kindergartenID)
	}
	for attempt := 0; attempt < entitlementCacheFillAttempts; attempt++ {
		if raw, ok := s.cache.Get(ctx, kindergartenID); ok {
			return raw, nil
		}
		generation, err := s.cache.Generation(ctx, kindergartenID)
		if err != nil {
			log.L(ctx).Warn("entitlement cache generation read failed", "kindergarten_id", kindergartenID, "err", err)
			return s.readRawAccess(ctx, kindergartenID)
		}
		raw, err := s.readRawAccess(ctx, kindergartenID)
		if err != nil {
			return nil, err
		}
		stored, err := s.cache.SetIfGeneration(ctx, kindergartenID, generation, raw)
		if err != nil {
			log.L(ctx).Warn("entitlement cache fill failed", "kindergarten_id", kindergartenID, "err", err)
			return raw, nil
		}
		if stored {
			return raw, nil
		}
	}
	return s.readRawAccess(ctx, kindergartenID)
}

func (s *EntitlementService) readRawAccess(ctx context.Context, kindergartenID uint64) (rawModuleAccess, error) {
	rows, err := s.ents.ListByKindergarten(ctx, kindergartenID)
	if err != nil {
		return nil, err
	}
	raw := make(rawModuleAccess)
	for _, row := range rows {
		if row.ModuleCode == "base" {
			continue
		}
		raw[row.ModuleCode] = append(raw[row.ModuleCode], moduleGrant{
			StartsAt: row.StartsAt, ExpiresAt: row.ExpiresAt,
		})
	}
	return raw, nil
}

func moduleAccessAt(grant moduleGrant, now time.Time) ModuleAccess {
	state := entitlementState(grant.StartsAt, grant.ExpiresAt, now, graceDuration)
	expiresAt := grant.ExpiresAt
	graceUntil := expiresAt.Add(graceDuration)
	return ModuleAccess{
		State:      state,
		ExpiresAt:  &expiresAt,
		GraceUntil: &graceUntil,
		ReadOnly:   state == "expired",
	}
}

// Decide 判定一次请求是否可以访问某个模块。
// base 永远允许；premium 在期或宽限期允许；降级后只允许读。
func (s *EntitlementService) Decide(ctx context.Context, kindergartenID uint64, module string, isWrite bool) (ModuleDecision, error) {
	if module == "" || ModuleCategory(module) != domain.ModuleCategoryPremium {
		return ModuleDecision{Allowed: true, Reason: "base"}, nil
	}
	if kindergartenID == 0 {
		return ModuleDecision{Allowed: false, Reason: "no_kindergarten"}, nil
	}
	access, err := s.Resolve(ctx, kindergartenID)
	if err != nil {
		return ModuleDecision{}, err
	}
	m, ok := access[module]
	if !ok {
		return s.deny("not_purchased"), nil
	}
	switch m.State {
	case "active", "grace":
		return ModuleDecision{Allowed: true, Reason: m.State}, nil
	default:
		if !isWrite {
			return ModuleDecision{Allowed: true, Reason: "read_only"}, nil
		}
		return s.deny("expired_read_only"), nil
	}
}

func (s *EntitlementService) deny(reason string) ModuleDecision {
	if !s.enforce {
		return ModuleDecision{Allowed: true, Reason: "would_deny:" + reason}
	}
	return ModuleDecision{Allowed: false, Reason: reason}
}

// IsEnforced 是否已开启强制拦截（开关关闭时只记录）。
func (s *EntitlementService) IsEnforced() bool { return s.enforce }

// Grant 人工发放/延长授权。来源为 gift，用于试点或补偿。
func (s *EntitlementService) Grant(ctx context.Context, kindergartenID uint64, module string, expiresAt time.Time) error {
	if !IsRegisteredModule(module) {
		return errUnknownModule(module)
	}
	if err := s.ents.CreateBatch(ctx, []domain.Entitlement{{
		KindergartenID: kindergartenID, ModuleCode: module,
		Source: domain.EntitlementSourceGift, StartsAt: s.now(), ExpiresAt: expiresAt,
	}}); err != nil {
		return err
	}
	return s.cache.Invalidate(ctx, kindergartenID)
}

// Invalidate 供订单/收款写入后清理缓存。
func (s *EntitlementService) Invalidate(ctx context.Context, kindergartenID uint64) error {
	return s.cache.Invalidate(ctx, kindergartenID)
}

// SubscriptionView 园所端「我的套餐」。
type SubscriptionView struct {
	PlanName   string                   `json:"plan_name"`
	Modules    []PlatformEntitlementRow `json:"modules"`
	ExpiresAt  *time.Time               `json:"expires_at"`
	GraceUntil *time.Time               `json:"grace_until"`
	State      string                   `json:"state"`
	// 超档提示：只展示，不阻断（ENT-0013）。
	StudentCount    int64 `json:"student_count"`
	TierMaxStudents int   `json:"tier_max_students"`
	OverLimit       bool  `json:"over_limit"`
}

func (s *EntitlementService) Subscription(ctx context.Context, kindergartenID uint64) (*SubscriptionView, error) {
	now := s.now()
	rows, err := s.ents.ListByKindergarten(ctx, kindergartenID)
	if err != nil {
		return nil, err
	}
	view := &SubscriptionView{Modules: make([]PlatformEntitlementRow, 0, len(rows))}
	if s.kgs != nil {
		if count, err := s.kgs.CountStudents(ctx, kindergartenID); err == nil {
			view.StudentCount = count
		}
	}
	if s.orders != nil {
		if o, err := s.orders.FindLatestActiveByKindergarten(ctx, kindergartenID); err == nil && o != nil {
			view.PlanName = snapshotPlanName(o.PlanSnapshot)
			var snap PlanSnapshot
			if err := json.Unmarshal([]byte(o.PlanSnapshot), &snap); err == nil && snap.TierMaxStudents > 0 {
				view.TierMaxStudents = snap.TierMaxStudents
				view.OverLimit = view.StudentCount > int64(snap.TierMaxStudents)
			}
		}
	}
	// 同一模块可能同时有试用与订阅两条授权；页面按模块展示一行，
	// 取状态最好的那条（同等状态下取更晚到期）。
	byModule := make(map[string]PlatformEntitlementRow, len(rows))
	for _, row := range rows {
		state := entitlementState(row.StartsAt, row.ExpiresAt, now, graceDuration)
		candidate := PlatformEntitlementRow{
			ModuleCode: row.ModuleCode, ModuleName: ModuleName(row.ModuleCode),
			Source: row.Source, StartsAt: row.StartsAt, ExpiresAt: row.ExpiresAt, State: state,
		}
		prev, ok := byModule[row.ModuleCode]
		if !ok || stateRank(state) < stateRank(prev.State) ||
			(stateRank(state) == stateRank(prev.State) && row.ExpiresAt.After(prev.ExpiresAt)) {
			byModule[row.ModuleCode] = candidate
		}
	}
	rank := 0
	for _, m := range byModule {
		view.Modules = append(view.Modules, m)
		if view.ExpiresAt == nil || m.ExpiresAt.Before(*view.ExpiresAt) {
			t := m.ExpiresAt
			view.ExpiresAt = &t
		}
		if r := stateRank(m.State); r > rank {
			rank = r
			view.State = m.State
		}
		if m.State == "grace" || m.State == "expired" {
			g := m.ExpiresAt.Add(graceDuration)
			if view.GraceUntil == nil || g.After(*view.GraceUntil) {
				view.GraceUntil = &g
			}
		}
	}
	sort.Slice(view.Modules, func(i, j int) bool { return view.Modules[i].ModuleCode < view.Modules[j].ModuleCode })
	if view.State == "" {
		view.State = "active"
	}
	return view, nil
}

// EntitlementSnapshot 是小程序授权契约：modules 保留可读入口，module_states
// 给出逐模块读写状态，供客户端在本地时钟越过边界时即时降级。
type EntitlementSnapshot struct {
	Modules      []string                `json:"modules"`
	ExpiresAt    *time.Time              `json:"expires_at"`
	ModuleStates map[string]ModuleAccess `json:"module_states"`
}

// Snapshot 返回当前园所的完整模块状态。未购买模块也出现在 module_states 中，
// 但不会进入 modules，避免把「未开通」与「到期只读」混为一谈。
func (s *EntitlementService) Snapshot(ctx context.Context, kindergartenID uint64) (*EntitlementSnapshot, error) {
	access, err := s.Resolve(ctx, kindergartenID)
	if err != nil {
		return nil, err
	}

	view := &EntitlementSnapshot{
		Modules:      []string{"base"},
		ModuleStates: map[string]ModuleAccess{"base": access["base"]},
	}
	var soonest, expiredSoonest *time.Time
	for _, module := range moduleCatalog {
		if module.Category != "premium" {
			continue
		}
		a, purchased := access[module.Code]
		if !purchased {
			view.ModuleStates[module.Code] = ModuleAccess{State: "unpurchased", ReadOnly: true}
			continue
		}
		view.Modules = append(view.Modules, module.Code)
		view.ModuleStates[module.Code] = a
		if a.ExpiresAt == nil {
			continue
		}
		if a.State == "expired" {
			if expiredSoonest == nil || a.ExpiresAt.Before(*expiredSoonest) {
				t := *a.ExpiresAt
				expiredSoonest = &t
			}
			continue
		}
		if soonest == nil || a.ExpiresAt.Before(*soonest) {
			t := *a.ExpiresAt
			soonest = &t
		}
	}
	if soonest == nil {
		soonest = expiredSoonest
	}
	view.ExpiresAt = soonest
	return view, nil
}

// EntitlementModules 供旧调用方裁剪入口：返回可读模块（含到期只读模块）。
func (s *EntitlementService) EntitlementModules(ctx context.Context, kindergartenID uint64) ([]string, *time.Time, error) {
	view, err := s.Snapshot(ctx, kindergartenID)
	if err != nil {
		return nil, nil, err
	}
	return view.Modules, view.ExpiresAt, nil
}

func stateRank(state string) int {
	switch state {
	case "active":
		return 0
	case "grace":
		return 1
	default:
		return 2
	}
}
