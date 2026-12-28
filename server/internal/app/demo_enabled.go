//go:build demo

package app

import (
	"errors"
	"log/slog"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"kindergarten-server/internal/config"
	"kindergarten-server/internal/demo"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/pkg/response"
)

// In a local preview the CLI owns the one-time school onboarding.
// Application registration and release actions stay in the delivery system.
func restrictDemoEnrollment(prefix string) gin.HandlerFunc {
	return func(c *gin.Context) {
		path := strings.TrimPrefix(c.FullPath(), prefix)
		if (c.Request.Method == "POST" && path == "/kindergartens") ||
			(c.Request.Method != "GET" && (path == "/kindergartens/:id/miniapps" || path == "/kindergartens/:id/miniapps/actions")) {
			response.ErrForbidden(c, "单园演示不允许新增园所或更改微信应用")
			c.Abort()
			return
		}
		c.Next()
	}
}

func registerDemo(router *gin.Engine, platform *gin.RouterGroup, db *gorm.DB) {
	platform.Use(restrictDemoEnrollment(platform.BasePath()))
	if images, err := demo.PortraitAssets(); err == nil && len(images) > 0 {
		router.GET("/demo-art/portrait/:file", func(c *gin.Context) {
			logo, allowed := demo.ActivePortraitAssets(db.WithContext(c.Request.Context()))
			if !allowed {
				c.Status(404)
				return
			}
			c.Header("Cache-Control", "private, no-store")
			if c.Param("file") == "brand.webp" && len(logo) > 0 {
				c.Data(200, "image/webp", logo)
				return
			}
			b, ok := images[c.Param("file")]
			if !ok {
				c.Status(404)
				return
			}
			c.Data(200, "image/jpeg", b)
		})
	}
	router.GET("/demo-art/:file", func(c *gin.Context) {
		file := c.Param("file")
		id, err := strconv.Atoi(strings.TrimSuffix(file, ".png"))
		if err != nil || id < 1 || id > demo.MaxArtID || !strings.HasSuffix(file, ".png") {
			c.Status(404)
			return
		}
		c.Header("Cache-Control", "public, max-age=86400")
		c.Data(200, "image/png", demo.Art(id))
	})
	platform.POST("/demo", func(c *gin.Context) {
		var req struct {
			Action   string
			Revision int
		}
		if err := c.ShouldBindJSON(&req); err != nil {
			response.ErrValidation(c, "请求格式错误")
			return
		}
		actor := middleware.GetPlatformAdminID(c)
		result, err := demo.Run(db.WithContext(c.Request.Context()), req.Action, actor, req.Revision)
		switch {
		case err == nil:
			response.OK(c, result)
		case errors.Is(err, demo.ErrBrand), errors.Is(err, demo.ErrModule):
			response.Err(c, 409, 40901, err.Error())
		case errors.Is(err, demo.ErrGuard):
			response.ErrForbidden(c, "请检查演示账号、园所和数据绑定")
		case errors.Is(err, demo.ErrBusy) || errors.Is(err, demo.ErrConflict):
			response.Err(c, 409, 40901, err.Error())
		default:
			slog.Error("demo failed", "operator", actor, "error", err)
			response.Err(c, 500, 50001, "准备失败，变更已回滚，请联系维护人员")
		}
	})
}

func validateDemoTarget(db *gorm.DB, cfg *config.Config) error {
	return demo.ValidateInstalledWorkspace(db, "http://"+cfg.App.HTTPAddr, strings.TrimPrefix(cfg.WeChat.TeacherAppID, "demo_teacher_"))
}
