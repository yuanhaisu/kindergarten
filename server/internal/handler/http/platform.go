package handler

import (
	"context"
	"errors"
	"io"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/gin-gonic/gin/binding"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
	"kindergarten-server/pkg/log"
	"kindergarten-server/pkg/pagination"
	"kindergarten-server/pkg/response"
)

// PlatformEpochStore 暴露平台账号的凭证失效存储给路由装配。
// 与 TokenRevoker 同理，走 Handler 以避免改 NewRouter 签名。
func (h *Handler) PlatformEpochStore() auth.PlatformEpochStore {
	if h == nil || h.platformSvc == nil {
		return nil
	}
	return h.platformSvc.EpochStore()
}

// operatorOf 取当前平台账号的用户名，用于操作留痕。
func (h *Handler) operatorOf(c *gin.Context) string {
	idStr := middleware.GetPlatformAdminID(c)
	id, err := strconv.ParseUint(idStr, 10, 64)
	if err != nil {
		return idStr
	}
	return h.platformSvc.AdminUsername(c.Request.Context(), id)
}

// PlatformLogin 平台方登录。
func (h *Handler) PlatformLogin(c *gin.Context) {
	var req struct {
		Username string `json:"username" binding:"required"`
		Password string `json:"password" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, "请求参数不合法")
		return
	}
	res, err := h.platformSvc.Login(c.Request.Context(), req.Username, req.Password)
	if err != nil {
		if err.Error() == "INVALID_CREDENTIALS" {
			response.ErrUnauthorized(c, "用户名或密码错误")
			return
		}
		response.ErrInternal(c, "登录失败")
		return
	}
	response.OK(c, res)
}

// PlatformRefresh 用续期凭证换取新的访问凭证；旧续期凭证在服务端轮换。
// 此端点不接受访问凭证（access 已过期的客户端才能续期），因此挂在
// platformG 之外，与登录同组。
func (h *Handler) PlatformRefresh(c *gin.Context) {
	var req struct {
		RefreshToken string `json:"refresh_token" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, "请求参数不合法")
		return
	}
	res, err := h.platformSvc.Refresh(c.Request.Context(), req.RefreshToken)
	if err != nil {
		if errors.Is(err, service.ErrPlatformAuthStorageUnavailable) {
			log.L(c.Request.Context()).Error("platform refresh storage unavailable", "err", err)
			response.ErrUnavailable(c, "认证服务暂不可用，请稍后再试")
			return
		}
		// 不存在、已消费、已吊销、账号停用与 epoch 失效统一为 401，
		// 不向客户端区分具体原因。
		response.ErrUnauthorized(c, "续期凭证无效或已过期，请重新登录")
		return
	}
	response.OK(c, res)
}

// PlatformLogout 注销平台会话：吊销访问凭证，并在请求带 refresh_token 时
// 一并删除/吊销平台续期凭证（design D5）。
func (h *Handler) PlatformLogout(c *gin.Context) {
	token, ok := strings.CutPrefix(c.GetHeader("Authorization"), "Bearer ")
	if !ok {
		response.ErrUnauthorized(c, "缺少认证凭证")
		return
	}

	var req struct {
		RefreshToken string `json:"refresh_token"`
	}
	// 允许空 body：客户端只发 `{}`，没带续期凭证时仍应吊销访问凭证。
	if err := c.ShouldBindJSON(&req); err != nil && !errors.Is(err, io.EOF) {
		response.ErrValidation(c, err.Error())
		return
	}

	if err := h.platformSvc.Logout(c.Request.Context(), token, req.RefreshToken); err != nil {
		log.L(c.Request.Context()).Error("platform logout revoke failed", "err", err)
		response.ErrUnavailable(c, "认证服务暂不可用，请稍后再试")
		return
	}
	response.OK(c, gin.H{})
}

// PlatformListKindergartens 园所列表（跨园）。
func (h *Handler) PlatformListKindergartens(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("page_size", "20"))
	keyword := c.Query("keyword")
	status := c.Query("status")
	list, total, err := h.platformSvc.ListKindergartens(c.Request.Context(), page, pageSize, keyword, status)
	if errors.Is(err, service.ErrPairUnavailable) {
		pairResponse(c, nil, err)
		return
	}
	if err != nil {
		response.ErrInternal(c, "获取园所列表失败")
		return
	}
	response.OKList(c, list, total, page, pageSize)
}

// PlatformGetKindergarten 园所详情。
func (h *Handler) PlatformGetKindergarten(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		response.ErrValidation(c, "园所 ID 不合法")
		return
	}
	detail, err := h.platformSvc.GetKindergarten(c.Request.Context(), id)
	if err != nil {
		if err.Error() == "KINDERGARTEN_NOT_FOUND" {
			response.ErrNotFound(c, "园所不存在")
			return
		}
		response.ErrInternal(c, "获取园所详情失败")
		return
	}
	response.OK(c, detail)
}

// PlatformOnboardKindergarten 开通园所并创建园长账号。
func (h *Handler) PlatformOnboardKindergarten(c *gin.Context) {
	// Only omission keeps the original shared default. Never silently
	// downgrade an ambiguous or malformed dedicated request to shared.
	req := service.OnboardRequest{AppChannel: domain.AppChannelShared}
	if c.Request.URL.RawQuery != "" || !readPairRequest(c, &req) ||
		req.AppChannel == "" || binding.Validator.ValidateStruct(&req) != nil {
		response.ErrValidation(c, "请求参数不合法")
		return
	}
	// Provisioning only creates the tenant. Both applications stay closed
	// until the registry verifies credentials and both release receipts.
	if req.AppChannel == domain.AppChannelDedicated && !h.pairs.CanProvisionDedicated() {
		response.ErrForbidden(c, "当前环境尚未启用专属园所开通")
		return
	}
	operator := h.operatorOf(c)
	res, err := h.platformSvc.Onboard(c.Request.Context(), req, operator, c.ClientIP())
	if err != nil {
		switch {
		case errors.Is(err, service.ErrPhoneAlreadyAdmin):
			response.ErrConflict(c, "该手机号已是其他园所的管理员")
		case errors.Is(err, service.ErrPhoneExists):
			response.ErrConflict(c, "该手机号已有账号")
		case strings.HasPrefix(err.Error(), "INVALID_PHONE:"):
			response.ErrValidation(c, "手机号格式不正确")
		case strings.HasPrefix(err.Error(), "WEAK_PASSWORD:"):
			response.ErrValidation(c, "初始密码强度不足")
		case errors.Is(err, service.ErrAuthStorageUnavailable):
			response.ErrUnavailable(c, "认证服务暂不可用，请稍后再试")
		default:
			response.ErrInternal(c, "开通园所失败")
		}
		return
	}
	response.Created(c, res)
}

// PlatformSetKindergartenStatus 启用或停用园所。
func (h *Handler) PlatformSetKindergartenStatus(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		response.ErrValidation(c, "园所 ID 不合法")
		return
	}
	var req struct {
		Status string `json:"status" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, "请求参数不合法")
		return
	}
	if err := h.platformSvc.SetKindergartenStatus(c.Request.Context(), id, req.Status, h.operatorOf(c), c.ClientIP()); err != nil {
		switch err.Error() {
		case "KINDERGARTEN_NOT_FOUND":
			response.ErrNotFound(c, "园所不存在")
		case "INVALID_STATUS":
			response.ErrValidation(c, "状态取值不合法")
		default:
			response.ErrInternal(c, "更新园所状态失败")
		}
		return
	}
	response.OK(c, gin.H{"updated_at": time.Now().Format(time.RFC3339)})
}

// PlatformListLogs 平台操作留痕。支持按时间范围、操作人、模块与目标园所检索。
func (h *Handler) PlatformListLogs(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("page_size", "20"))
	f := repository.PlatformLogFilter{
		Operator: c.Query("operator"),
		Module:   c.Query("module"),
		Page:     page,
		PageSize: pageSize,
	}
	if v := c.Query("kindergarten_id"); v != "" {
		id, err := strconv.ParseUint(v, 10, 64)
		if err != nil {
			response.ErrValidation(c, "园所 ID 不合法")
			return
		}
		f.KindergartenID = id
	}
	if v := c.Query("from"); v != "" {
		t, err := time.Parse(time.RFC3339, v)
		if err != nil {
			response.ErrValidation(c, "from 时间格式不合法：需要 RFC 3339")
			return
		}
		f.From = &t
	}
	if v := c.Query("to"); v != "" {
		t, err := time.Parse(time.RFC3339, v)
		if err != nil {
			response.ErrValidation(c, "to 时间格式不合法：需要 RFC 3339")
			return
		}
		f.To = &t
	}
	list, total, err := h.platformSvc.ListLogs(c.Request.Context(), f)
	if err != nil {
		response.ErrInternal(c, "获取操作记录失败")
		return
	}
	response.OKList(c, list, total, page, pageSize)
}

// ==================== 套餐目录 ====================

// planCatalogService 是套餐目录 handler 依赖的行为集合。抽成接口让分页契约
// 可以用测试替身验证，不必为了跑 handler 测试而连开发库。
type planCatalogService interface {
	ListModules() []service.ModuleDef
	ListPlans(ctx context.Context, status string, pq pagination.Query) ([]service.PlanRow, int64, int, int, error)
	Create(ctx context.Context, req service.PlanRequest, operator, ip string) (*domain.Plan, error)
	Update(ctx context.Context, id uint64, req service.PlanRequest, operator, ip string) error
	ListTiers(ctx context.Context, planID uint64) ([]domain.PlanTier, error)
	ReplaceTiers(ctx context.Context, planID uint64, tiers []domain.PlanTier, operator, ip string) error
}

func (h *Handler) PlatformListModules(c *gin.Context) {
	response.OK(c, gin.H{"list": h.planSvc.ListModules()})
}

func (h *Handler) PlatformListPlans(c *gin.Context) {
	var q pagination.Query
	_ = c.ShouldBindQuery(&q)
	q.Normalize()
	list, total, page, pageSize, err := h.planSvc.ListPlans(c.Request.Context(), c.Query("status"), q)
	if err != nil {
		response.ErrInternal(c, "获取套餐列表失败")
		return
	}
	response.OKList(c, list, total, page, pageSize)
}

func (h *Handler) PlatformCreatePlan(c *gin.Context) {
	var req service.PlanRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, "请求参数不合法")
		return
	}
	plan, err := h.planSvc.Create(c.Request.Context(), req, h.operatorOf(c), c.ClientIP())
	if err != nil {
		writePlanCreateError(c, err)
		return
	}
	response.Created(c, gin.H{"id": plan.ID})
}

// writePlanCreateError 是新建套餐错误的唯一映射出口。
func writePlanCreateError(c *gin.Context, err error) {
	writePlanError(c, err, planErrorPolicy{
		codeExistsConflict: true,
		// 创建入口把 PLAN_* 参数校验错误（编码/名称必填等）也收敛为 422；
		// 与拆分前一致：PLAN_NOT_FOUND 在创建路径同样落到「参数不合法」。
		extraInvalidPrefix: "PLAN_",
		fallback:           "创建套餐失败",
	})
}

func (h *Handler) PlatformUpdatePlan(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		response.ErrValidation(c, "套餐 ID 不合法")
		return
	}
	var req service.PlanRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, "请求参数不合法")
		return
	}
	if err := h.planSvc.Update(c.Request.Context(), id, req, h.operatorOf(c), c.ClientIP()); err != nil {
		writePlanUpdateError(c, err)
		return
	}
	response.OK(c, gin.H{"updated_at": time.Now().Format(time.RFC3339)})
}

// writePlanUpdateError 是修改套餐错误的唯一映射出口。
func writePlanUpdateError(c *gin.Context, err error) {
	writePlanError(c, err, planErrorPolicy{
		notFound: true,
		fallback: "更新套餐失败",
	})
}

// planErrorPolicy 描述创建/更新两个入口的错误映射差异；其余分支完全一致。
// 刻意保留各自的差异（例如 PLAN_CODE_EXISTS 在更新入口仍落到通用 500），
// 本次只做去重，不改变任何已发布行为。
type planErrorPolicy struct {
	// notFound 为真时把 PLAN_NOT_FOUND 映射成 404（仅更新入口有「不存在」语义）。
	notFound bool
	// codeExistsConflict 为真时把 PLAN_CODE_EXISTS 映射成 409（仅创建入口会返回）。
	codeExistsConflict bool
	// extraInvalidPrefix 是入口特有的「参数不合法」错误前缀。
	extraInvalidPrefix string
	// fallback 是未识别错误的通用文案，两个入口各自不同。
	fallback string
}

// writePlanError 是套餐创建/更新共用的错误映射出口，避免两个 switch 各自漂移。
func writePlanError(c *gin.Context, err error, policy planErrorPolicy) {
	msg := err.Error()
	switch {
	case policy.notFound && msg == "PLAN_NOT_FOUND":
		response.ErrNotFound(c, "套餐不存在")
	case policy.codeExistsConflict && msg == "PLAN_CODE_EXISTS":
		response.ErrConflict(c, "套餐编码已存在")
	case errors.Is(err, service.ErrPlanPriceNotPositive):
		response.ErrValidation(c, "套餐价格必须大于 0")
	case strings.HasPrefix(msg, "UNKNOWN_MODULE"), strings.HasPrefix(msg, "INVALID_"),
		policy.extraInvalidPrefix != "" && strings.HasPrefix(msg, policy.extraInvalidPrefix):
		response.ErrValidation(c, "套餐参数不合法")
	default:
		response.ErrInternal(c, policy.fallback)
	}
}

func (h *Handler) PlatformListPlanTiers(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		response.ErrValidation(c, "套餐 ID 不合法")
		return
	}
	tiers, err := h.planSvc.ListTiers(c.Request.Context(), id)
	if err != nil {
		response.ErrInternal(c, "获取档位失败")
		return
	}
	response.OK(c, gin.H{"list": tiers})
}

func (h *Handler) PlatformReplacePlanTiers(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		response.ErrValidation(c, "套餐 ID 不合法")
		return
	}
	var req struct {
		List []domain.PlanTier `json:"list" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, "请求参数不合法")
		return
	}
	if err := h.planSvc.ReplaceTiers(c.Request.Context(), id, req.List, h.operatorOf(c), c.ClientIP()); err != nil {
		writePlanTierError(c, err)
		return
	}
	response.OK(c, gin.H{"updated_at": time.Now().Format(time.RFC3339)})
}

// writePlanTierError 是档位保存错误的唯一映射出口：覆盖校验失败必须
// 返回具体原因，管理端据此展示可操作的修复提示。
func writePlanTierError(c *gin.Context, err error) {
	switch {
	case err.Error() == "PLAN_NOT_FOUND":
		response.ErrNotFound(c, "套餐不存在")
	case err.Error() == "INVALID_TIER":
		response.ErrValidation(c, "档位序号必须从 1 开始")
	case err.Error() == "DUPLICATE_TIER":
		response.ErrValidation(c, "档位序号不能重复")
	case err.Error() == "INVALID_TIER_RANGE":
		response.ErrValidation(c, "档位人数区间不合法：上限不能小于下限")
	case errors.Is(err, service.ErrTierCoverageEmpty):
		response.ErrValidation(c, "至少需要配置一个档位，且第一档必须从 0 人开始")
	case errors.Is(err, service.ErrTierCoverageNotFromZero):
		response.ErrValidation(c, "档位必须从 0 人开始：第一档的人数下限应为 0")
	case errors.Is(err, service.ErrTierCoverageGap):
		response.ErrValidation(c, "档位区间不连续：后一档的人数下限必须等于前一档上限 + 1")
	case errors.Is(err, service.ErrTierCoverageOverlap):
		response.ErrValidation(c, "档位区间重叠：后一档的人数下限必须等于前一档上限 + 1")
	case errors.Is(err, service.ErrTierCoverageBoundedTop):
		response.ErrValidation(c, "最高档必须无上限：请把最高档的人数上限填为 0")
	case errors.Is(err, service.ErrTierCoverageUnboundedNotLast):
		response.ErrValidation(c, "只有最高档可以无上限：无上限的档位必须排在最后")
	default:
		response.ErrInternal(c, "保存档位失败")
	}
}
