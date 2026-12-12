package middleware

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/service"
)

func TestModuleForRouteTeacherAchievementsUseGrowth(t *testing.T) {
	for _, path := range []string{
		"/api/v1/teacher/achievements",
		"/api/v1/teacher/achievements/25/grant",
	} {
		assert.Equal(t, "growth", ModuleForRoute("POST", path), path)
	}
}

func TestModuleForRouteTeacherPickupVerificationStaysBase(t *testing.T) {
	for _, path := range []string{
		"/api/v1/teacher/pickup/verify",
		"/api/v1/teacher/pickup/confirm",
		"/api/v1/teacher/pickup/verifications/1/cancel",
	} {
		assert.Equal(t, "base", ModuleForRoute("POST", path), path)
	}
}

func TestModuleForRouteParentClassAlbumsUseAlbum(t *testing.T) {
	for _, path := range []string{
		"/api/v1/parent/class-albums",
		"/api/v1/parent/class-albums/25",
	} {
		assert.Equal(t, "album", ModuleForRoute("GET", path), path)
	}
}

func TestModuleForRouteAdminAchievementsStayBase(t *testing.T) {
	for _, path := range []string{
		"/api/v1/admin/achievements",
		"/api/v1/admin/achievements/25",
	} {
		assert.Equal(t, "base", ModuleForRoute("POST", path), path)
	}
}

type recordingModuleAuthorizer struct {
	decision service.ModuleDecision
	calls    int
	module   string
	isWrite  bool
}

func (a *recordingModuleAuthorizer) Decide(_ context.Context, _ uint64, module string, isWrite bool) (service.ModuleDecision, error) {
	a.calls++
	a.module = module
	a.isWrite = isWrite
	return a.decision, nil
}

func TestModuleGateParentClassAlbumListUsesAlbum(t *testing.T) {
	gin.SetMode(gin.TestMode)
	authz := &recordingModuleAuthorizer{decision: service.ModuleDecision{Allowed: false, Reason: "not_purchased"}}
	engine := gin.New()
	group := engine.Group("/api/v1")
	group.Use(func(c *gin.Context) {
		c.Set(CtxClaimsKey, &auth.AccessClaims{UserID: "1", KindergartenID: 7})
		c.Next()
	})
	group.Use(ModuleGate(authz))
	group.GET("/parent/class-albums", func(c *gin.Context) { c.Status(http.StatusNoContent) })

	w := httptest.NewRecorder()
	engine.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/v1/parent/class-albums", nil))
	assert.Equal(t, http.StatusForbidden, w.Code)
	assert.Equal(t, 1, authz.calls)
	assert.Equal(t, "album", authz.module)
	assert.False(t, authz.isWrite)
}

func TestModuleGateParentClassAlbumExpiredReadOnlyAllowed(t *testing.T) {
	gin.SetMode(gin.TestMode)
	authz := &recordingModuleAuthorizer{decision: service.ModuleDecision{Allowed: true, Reason: "read_only"}}
	engine := gin.New()
	group := engine.Group("/api/v1")
	group.Use(func(c *gin.Context) {
		c.Set(CtxClaimsKey, &auth.AccessClaims{UserID: "1", KindergartenID: 7})
		c.Next()
	})
	group.Use(ModuleGate(authz))
	group.GET("/parent/class-albums", func(c *gin.Context) { c.Status(http.StatusNoContent) })

	w := httptest.NewRecorder()
	engine.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/v1/parent/class-albums", nil))
	assert.Equal(t, http.StatusNoContent, w.Code)
	assert.Equal(t, 1, authz.calls)
	assert.Equal(t, "album", authz.module)
	assert.False(t, authz.isWrite)
}

func TestModuleGateTeacherNoticePreviewAndRemindStayBase(t *testing.T) {
	gin.SetMode(gin.TestMode)
	authz := &recordingModuleAuthorizer{decision: service.ModuleDecision{Allowed: false, Reason: "not_purchased"}}
	engine := gin.New()
	group := engine.Group("/api/v1")
	group.Use(func(c *gin.Context) {
		c.Set(CtxClaimsKey, &auth.AccessClaims{UserID: "1", KindergartenID: 7})
		c.Next()
	})
	group.Use(ModuleGate(authz))
	group.POST("/teacher/notices/preview", func(c *gin.Context) { c.Status(http.StatusNoContent) })
	group.POST("/teacher/notices/:id/remind", func(c *gin.Context) { c.Status(http.StatusNoContent) })

	for _, path := range []string{"/api/v1/teacher/notices/preview", "/api/v1/teacher/notices/202/remind"} {
		w := httptest.NewRecorder()
		engine.ServeHTTP(w, httptest.NewRequest(http.MethodPost, path, nil))
		assert.Equal(t, http.StatusNoContent, w.Code, path)
	}
	assert.Zero(t, authz.calls, "通知归 base，不得调用 premium module authorizer")
}

func TestModuleGateTeacherAchievementGrantUsesGrowth(t *testing.T) {
	gin.SetMode(gin.TestMode)
	authz := &recordingModuleAuthorizer{decision: service.ModuleDecision{Allowed: false, Reason: "not_purchased"}}
	engine := gin.New()
	group := engine.Group("/api/v1")
	group.Use(func(c *gin.Context) {
		c.Set(CtxClaimsKey, &auth.AccessClaims{UserID: "1", KindergartenID: 7})
		c.Next()
	})
	group.Use(ModuleGate(authz))
	group.POST("/teacher/achievements/:id/grant", func(c *gin.Context) { c.Status(http.StatusNoContent) })
	group.POST("/admin/achievements", func(c *gin.Context) { c.Status(http.StatusNoContent) })

	teacher := httptest.NewRecorder()
	engine.ServeHTTP(teacher, httptest.NewRequest(http.MethodPost, "/api/v1/teacher/achievements/25/grant", nil))
	assert.Equal(t, http.StatusForbidden, teacher.Code)
	assert.Equal(t, 1, authz.calls)
	assert.Equal(t, "growth", authz.module)
	assert.True(t, authz.isWrite)

	admin := httptest.NewRecorder()
	engine.ServeHTTP(admin, httptest.NewRequest(http.MethodPost, "/api/v1/admin/achievements", nil))
	assert.Equal(t, http.StatusNoContent, admin.Code, "admin achievements 仍归 base，不得被成长模块授权拦截")
	assert.Equal(t, 1, authz.calls, "base 路由不应调用 module authorizer")
}
