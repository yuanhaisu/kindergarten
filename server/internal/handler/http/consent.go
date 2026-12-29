package handler

import (
	"errors"

	"github.com/gin-gonic/gin"

	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/service"
	"kindergarten-server/pkg/log"
	"kindergarten-server/pkg/response"
)

type consentReq struct {
	PolicyVersion string `json:"policy_version" binding:"required"`
}

func consentFailure(c *gin.Context, err error, fallback string) {
	if claims := middleware.GetClaims(c); claims != nil && claims.Dedicated != nil {
		switch {
		case errors.Is(err, service.ErrTokenRevoked):
			response.ErrUnauthorized(c, "当前身份或版本已失效，请重新登录")
			return
		case errors.Is(err, service.ErrAuthStorageUnavailable):
			response.ErrUnavailable(c, "授权服务暂不可用，请稍后再试")
			return
		}
	}
	response.ErrInternal(c, fallback)
}

// GetConsent 返回当前政策版本与本人同意状态。未同意时也返回 200，
// 客户端据此决定是否进入阻断页。
func (h *Handler) GetConsent(c *gin.Context) {
	uid := middleware.GetUserID(c)
	if uid == 0 {
		response.ErrUnauthorized(c, "缺少认证凭证")
		return
	}
	status, err := h.authSvc.ConsentStatus(c.Request.Context(), uid)
	if err != nil {
		consentFailure(c, err, "读取同意状态失败")
		return
	}
	response.OK(c, status)
}

// PostConsent 记录同意。source 优先取 terminal_from 请求头；角色为空时，
// 仅允许用令牌绑定的客户端作用域回查同一来源端，防止未绑定账号自称其他端。
func (h *Handler) PostConsent(c *gin.Context) {
	var req consentReq
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	uid := middleware.GetUserID(c)
	if uid == 0 {
		response.ErrUnauthorized(c, "缺少认证凭证")
		return
	}

	scope, _ := middleware.GetClientScope(c)
	source, ok, err := h.authSvc.ResolveConsentSource(
		c.Request.Context(),
		middleware.GetRoles(c),
		scope,
		c.GetHeader("terminal_from"),
	)
	if err != nil {
		log.L(c.Request.Context()).Error("resolve consent source failed", "err", err)
		response.ErrInternal(c, "读取账号来源失败，请稍后重试")
		return
	}
	if !ok {
		response.ErrBadRequest(c, 40031, "无法识别账号来源端")
		return
	}
	status, err := h.authSvc.RecordConsent(
		c.Request.Context(),
		uid,
		req.PolicyVersion,
		source,
		c.ClientIP(),
		c.Request.UserAgent(),
	)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrConsentVersionMismatch):
			response.ErrBadRequest(c, 40030, "隐私政策已更新，请刷新后重试")
		case errors.Is(err, service.ErrConsentSourceInvalid):
			response.ErrBadRequest(c, 40031, "无法识别账号来源端")
		default:
			consentFailure(c, err, "记录同意失败")
		}
		return
	}
	response.OK(c, status)
}
