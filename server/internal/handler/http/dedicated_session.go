package handler

import (
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/service"
	"kindergarten-server/pkg/response"
)

// A membership may change between session validation and a directory read.
// Preserve the same retry and reauthentication semantics on both paths.
func writeDirectoryError(c *gin.Context, err error) bool {
	switch {
	case errors.Is(err, service.ErrTokenRevoked):
		response.ErrUnauthorized(c, "当前身份或版本已失效，请重新登录")
	case errors.Is(err, service.ErrAuthStorageUnavailable):
		response.ErrUnavailable(c, "暂时无法核实成员关系，请稍后再试")
	default:
		return false
	}
	return true
}

func (h *Handler) RequireDedicatedSession(c *gin.Context) {
	claims := middleware.GetClaims(c)
	if claims == nil || (claims.ClientScopeKind != domain.ClientScopeKindergarten && claims.Dedicated == nil) {
		c.Next()
		return
	}
	ctx, err := h.authSvc.DedicatedRequest(c.Request.Context(), claims)
	if errors.Is(err, service.ErrTokenRevoked) && c.Request.Method == http.MethodPost {
		switch c.FullPath() {
		case "/api/v1/common/user/bind-parent-phone":
			ctx, err = h.authSvc.DedicatedBindRetry(c.Request.Context(), claims, domain.ClientRoleParent)
		case "/api/v1/common/user/bind-invite":
			ctx, err = h.authSvc.DedicatedBindRetry(c.Request.Context(), claims, domain.ClientRoleTeacher)
		}
	}
	if err != nil {
		c.Abort()
		if errors.Is(err, service.ErrAuthStorageUnavailable) {
			response.ErrUnavailable(c, "授权服务暂不可用，请稍后再试")
		} else {
			response.ErrUnauthorized(c, "当前身份或版本已失效，请重新登录")
		}
		return
	}
	if claims.Dedicated != nil && claims.Dedicated.AlbumReadOnly &&
		(len(c.Request.Header.Values("Upgrade")) > 0 || !service.AlbumReadOnlyRoute(c.Request.Method, c.FullPath())) {
		c.Abort()
		response.ErrForbidden(c, "当前身份仅可查看保留的班级相册")
		return
	}
	c.Request = c.Request.WithContext(ctx)
	response.GuardSession(c, func() (int, response.Envelope) {
		if failure := service.DedicatedWriteDenial(ctx); failure != nil {
			if errors.Is(failure, service.ErrAuthStorageUnavailable) {
				return http.StatusServiceUnavailable, response.Envelope{Code: 50300, Message: "授权服务暂不可用，请稍后再试"}
			}
			return http.StatusUnauthorized, response.Envelope{Code: 40100, Message: "当前身份或版本已失效，请重新登录"}
		}
		return 0, response.Envelope{}
	})
	c.Next()
}
