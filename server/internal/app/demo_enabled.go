//go:build demo

package app

import (
	"errors"
	"log/slog"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"kindergarten-server/internal/demo"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/pkg/response"
)

func registerDemo(router *gin.Engine, platform *gin.RouterGroup, db *gorm.DB) {
	router.GET("/demo-art/:file", func(c *gin.Context) {
		file := c.Param("file")
		id, err := strconv.Atoi(strings.TrimSuffix(file, ".png"))
		if err != nil || id < 1 || id > 402 || !strings.HasSuffix(file, ".png") {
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

func validateDemoTarget(db *gorm.DB) error { return demo.Guard(db) }
