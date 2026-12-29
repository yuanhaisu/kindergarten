package handler

import (
	"errors"

	"github.com/gin-gonic/gin"

	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/service"
	"kindergarten-server/pkg/media"
	"kindergarten-server/pkg/response"
)

// ScopePrivateMedia is installed after the signed request grant, and before
// portal context resolution. No principal is stored on the shared handler.
func (h *Handler) ScopePrivateMedia(c *gin.Context) {
	claims := middleware.GetClaims(c)
	ctx, scoped, err := h.authSvc.MediaContext(c.Request.Context(), h.fileSvc, claims, c.FullPath())
	if err != nil {
		mediaFailure(c, err)
		return
	}
	if scoped {
		c.Request = c.Request.WithContext(ctx)
		response.SetRequestMedia(c, func(refs []media.Reference) (map[media.Reference]string, bool) {
			urls, err := h.authSvc.ResolveMedia(c.Request.Context(), claims, refs)
			if err != nil {
				mediaFailure(c, err)
				return nil, false
			}
			return urls, true
		})
	}
	c.Next()
}

func mediaFailure(c *gin.Context, err error) {
	c.Abort()
	switch {
	case errors.Is(err, service.ErrTokenRevoked):
		response.ErrUnauthorized(c, "当前授权已失效，请重新登录")
	case errors.Is(err, service.ErrParentForbidden), errors.Is(err, service.ErrTeacherForbidden), errors.Is(err, service.ErrMediaForbidden):
		response.ErrForbidden(c, "当前身份无权访问该媒体")
	default:
		response.ErrUnavailable(c, "媒体授权暂不可用")
	}
}
