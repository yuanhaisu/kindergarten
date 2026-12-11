package app

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/config"
	handler "kindergarten-server/internal/handler/http"
	"kindergarten-server/internal/rbac"
)

func noticeRouterEngine(t *testing.T, consent fakeConsentChecker) (*gin.Engine, error) {
	t.Helper()
	_, filename, _, ok := runtime.Caller(0)
	require.True(t, ok)
	serverRoot := filepath.Clean(filepath.Join(filepath.Dir(filename), "..", ".."))
	enforcer, err := rbac.NewEnforcer(&config.CasbinConfig{
		Enable: true, ModelPath: filepath.Join(serverRoot, "configs", "rbac_model.conf"),
		PolicyPath: filepath.Join(serverRoot, "configs", "rbac_policy.csv"),
	})
	if err != nil {
		return nil, err
	}
	return NewRouter(
		&AppHandler{inner: &handler.Handler{}, tokenRevoker: allowAllRevoker{}, tenantEpochs: zeroTenantEpochs{}, consent: consent},
		enforcer, JWTSecret(testJWTSecret), PlatformJWTSecret(testPlatformJWTSecret), nil, nil, nil, nil,
	)
}

func TestRouterTeacherNoticePreviewAndRemindRegistered(t *testing.T) {
	server, err := noticeRouterEngine(t, fakeConsentChecker{})
	require.NoError(t, err)
	routes := make(map[string]bool)
	for _, route := range server.Routes() {
		routes[route.Method+" "+route.Path] = true
	}
	require.True(t, routes["POST /api/v1/teacher/notices/preview"])
	require.True(t, routes["POST /api/v1/teacher/notices/:id/remind"])
}

func TestRouterTeacherNoticeRemindRequiresConsent(t *testing.T) {
	server, err := noticeRouterEngine(t, fakeConsentChecker{enforced: true, consented: false})
	require.NoError(t, err)
	token, err := auth.SignClientAccess([]byte(testJWTSecret), "7", []string{"teacher"}, 1,
		auth.ClientScope{AppID: "wx_teacher_test", Kind: "shared"}, time.Minute)
	require.NoError(t, err)

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/teacher/notices/202/remind", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	server.ServeHTTP(w, req)
	require.Equal(t, http.StatusForbidden, w.Code, w.Body.String())
	var env struct {
		Code int `json:"code"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &env))
	require.Equal(t, 40301, env.Code)
}

func TestRouterTeacherNoticeRemindRejectsParentRole(t *testing.T) {
	server, err := noticeRouterEngine(t, fakeConsentChecker{enforced: true, consented: true})
	require.NoError(t, err)
	token, err := auth.SignClientAccess([]byte(testJWTSecret), "7", []string{"parent"}, 1,
		auth.ClientScope{AppID: "wx_parent_test", Kind: "shared"}, time.Minute)
	require.NoError(t, err)

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/teacher/notices/202/remind", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	server.ServeHTTP(w, req)
	require.Equal(t, http.StatusForbidden, w.Code, w.Body.String())
}
