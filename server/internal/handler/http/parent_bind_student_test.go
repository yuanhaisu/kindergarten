package handler

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/config"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
)

// 覆盖真实 handler → service → repository 路径：服务端已无家长角色时，
// 绑定接口必须返回客户端实际收到的 403/40300 envelope，而不是文档中的 40302。
func TestParentBindStudent_NoParentRoleReturnsActualEnvelope(t *testing.T) {
	gin.SetMode(gin.TestMode)
	cfgPath := filepath.Join("..", "..", "..", "configs", "app.ini")
	if _, err := os.Stat(cfgPath); err != nil {
		t.Skip("跳过：本地无 DB 配置")
	}
	cfg, err := config.Load(cfgPath)
	if err != nil || cfg.MySQL.DSN == "" {
		t.Skip("跳过：本地无可用 DB 配置")
	}
	db, err := gorm.Open(mysql.Open(cfg.MySQL.DSN), &gorm.Config{
		Logger: gormlogger.Default.LogMode(gormlogger.Silent),
	})
	if err != nil {
		t.Skipf("跳过：无法连接开发库: %v", err)
	}
	sqlDB, err := db.DB()
	require.NoError(t, err)
	t.Cleanup(func() { _ = sqlDB.Close() })

	svc := service.NewParentPortalService(db,
		repository.NewParentRepo(db), repository.NewUserRoleRepo(db),
		repository.NewStudentRepo(db), repository.NewClassRepo(db),
		repository.NewPickupRepo(db), repository.NewCalendarRepo(db),
		repository.NewNoticeRepo(db))
	h := &Handler{parentPortalSvc: svc}

	userID := uint64(time.Now().UnixNano())
	kindergartenID := userID + 1
	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set(middleware.CtxClaimsKey, &auth.AccessClaims{
			UserID:         strconv.FormatUint(userID, 10),
			Roles:          []string{"parent"},
			KindergartenID: kindergartenID,
		})
		c.Next()
	})
	r.POST("/parent/students/bind", h.ParentBindStudent)

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/parent/students/bind",
		strings.NewReader(`{"student_no":"ABC_123"}`))
	req.Header.Set("Content-Type", "application/json")
	r.ServeHTTP(w, req)

	require.Equal(t, http.StatusForbidden, w.Code)
	assert.JSONEq(t,
		`{"code":40300,"message":"未绑定家长身份,请联系管理员","data":null}`,
		w.Body.String())
}
