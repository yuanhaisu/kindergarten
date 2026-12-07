package app

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/config"
	handler "kindergarten-server/internal/handler/http"
	"kindergarten-server/internal/rbac"
)

// 缺失客户端作用域的 roles=[] 凭证会在 CasbinRBAC 被拒绝，不能把 handler 单测
// 绕过中间件后得到的 40031 写进契约。这里走生产路由与完整认证链固定真实行为。
func TestRouterConsentMissingClientScopeIsForbidden(t *testing.T) {
	_, filename, _, ok := runtime.Caller(0)
	require.True(t, ok)
	serverRoot := filepath.Clean(filepath.Join(filepath.Dir(filename), "..", ".."))
	enforcer, err := rbac.NewEnforcer(&config.CasbinConfig{
		Enable:     true,
		ModelPath:  filepath.Join(serverRoot, "configs", "rbac_model.conf"),
		PolicyPath: filepath.Join(serverRoot, "configs", "rbac_policy.csv"),
	})
	require.NoError(t, err)

	engine, err := NewRouter(
		&AppHandler{
			inner:        &handler.Handler{},
			tokenRevoker: allowAllRevoker{},
			tenantEpochs: zeroTenantEpochs{},
		},
		enforcer,
		JWTSecret(testJWTSecret),
		PlatformJWTSecret(testPlatformJWTSecret),
		nil, nil, nil, nil,
	)
	require.NoError(t, err)

	token, err := auth.SignAccess([]byte(testJWTSecret), "7", nil, 0, time.Minute)
	require.NoError(t, err)

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/common/consent", strings.NewReader(`{"policy_version":"v1"}`))
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("terminal_from", "parent")
	engine.ServeHTTP(w, req)

	require.Equal(t, http.StatusForbidden, w.Code, w.Body.String())
	var env struct {
		Code int `json:"code"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &env))
	require.Equal(t, 40300, env.Code)
}
