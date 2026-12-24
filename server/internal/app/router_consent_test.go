package app

import (
	"context"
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

type fakeConsentChecker struct {
	enforced  bool
	consented bool
}

func (f fakeConsentChecker) ConsentEnforced() bool { return f.enforced }

func (f fakeConsentChecker) HasConsented(context.Context, uint64) (bool, error) {
	return f.consented, nil
}

// teacher 获得 /doctor/* 能力后，该路由组必须与 teacher/parent 一样强制同意门禁，
// 否则未同意政策的老师可以读取幼儿健康数据。
func TestRouterDoctorRoutesRequireConsentForTeacher(t *testing.T) {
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
			consent:      fakeConsentChecker{enforced: true, consented: false},
		},
		enforcer,
		JWTSecret(testJWTSecret),
		PlatformJWTSecret(testPlatformJWTSecret),
		nil, nil, nil, nil,
	)
	require.NoError(t, err)

	token, err := auth.SignClientAccess(
		[]byte(testJWTSecret), "7", []string{"teacher"}, 1,
		auth.ClientScope{AppID: "wx_teacher_test", Kind: "shared"}, time.Minute,
	)
	require.NoError(t, err)

	for _, tc := range []struct {
		method string
		path   string
		body   string
	}{
		{http.MethodGet, "/api/v1/doctor/health/queue?date=2026-12-09", ""},
		{http.MethodPost, "/api/v1/doctor/health/checks/batch", `{"date":"2026-12-09","idempotency_key":"consent-test","items":[]}`},
		{http.MethodPost, "/api/v1/doctor/health/check/ensure", `{"date":"2026-12-09","pickup_record_id":1}`},
	} {
		t.Run(tc.method+" "+tc.path, func(t *testing.T) {
			w := httptest.NewRecorder()
			req := httptest.NewRequest(tc.method, tc.path, strings.NewReader(tc.body))
			req.Header.Set("Authorization", "Bearer "+token)
			req.Header.Set("Content-Type", "application/json")
			engine.ServeHTTP(w, req)

			require.Equal(t, http.StatusForbidden, w.Code, w.Body.String())
			var env struct {
				Code int `json:"code"`
			}
			require.NoError(t, json.Unmarshal(w.Body.Bytes(), &env))
			require.Equal(t, 40301, env.Code)
		})
	}
}

// 空 Handler 保证请求在调用业务服务之前就被同意门禁拦截。
func newUnconsentedRouter(t *testing.T) http.Handler {
	t.Helper()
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
			consent:      fakeConsentChecker{enforced: true, consented: false},
		},
		enforcer,
		JWTSecret(testJWTSecret),
		PlatformJWTSecret(testPlatformJWTSecret),
		nil, nil, nil, nil,
	)
	require.NoError(t, err)

	return engine
}

func TestRouterAlbumRoutesRequireConsent(t *testing.T) {
	engine := newUnconsentedRouter(t)
	for _, tc := range []struct{ role, path string }{
		{"parent", "/api/v1/parent/class-albums"},
		{"teacher", "/api/v1/teacher/albums"},
		{"admin", "/api/v1/admin/albums"},
	} {
		for _, path := range []string{tc.path, tc.path + "/1"} {
			t.Run(path, func(t *testing.T) {
				var token string
				var err error
				if tc.role == "admin" {
					token, err = auth.SignAccess([]byte(testJWTSecret), "7", []string{tc.role}, 1, time.Minute)
				} else {
					token, err = auth.SignClientAccess([]byte(testJWTSecret), "7", []string{tc.role}, 1,
						auth.ClientScope{AppID: "wx_" + tc.role + "_test", Kind: "shared"}, time.Minute)
				}
				require.NoError(t, err)
				req := httptest.NewRequest(http.MethodGet, path, nil)
				req.Header.Set("Authorization", "Bearer "+token)
				req.Header.Set("terminal_from", tc.role)
				w := httptest.NewRecorder()
				engine.ServeHTTP(w, req)
				require.Equal(t, http.StatusForbidden, w.Code)
				var env struct {
					Code int             `json:"code"`
					Data json.RawMessage `json:"data"`
				}
				require.NoError(t, json.Unmarshal(w.Body.Bytes(), &env))
				require.Equal(t, 40301, env.Code)
				require.JSONEq(t, "null", string(env.Data))
			})
		}
	}
}

// TC-NEW-MSG-0001：消息含幼儿标题/正文，五个端点都必须在 Casbin 放行后先过 consent。
func TestRouterMessageRoutesRequireConsent(t *testing.T) {
	engine := newUnconsentedRouter(t)
	token, err := auth.SignClientAccess(
		[]byte(testJWTSecret), "7", []string{"parent"}, 1,
		auth.ClientScope{AppID: "wx_parent_test", Kind: "shared"}, time.Minute,
	)
	require.NoError(t, err)

	cases := []struct {
		method string
		path   string
	}{
		{http.MethodGet, "/api/v1/common/messages?student_id=12"},
		{http.MethodGet, "/api/v1/common/messages/unread-count?student_id=12"},
		{http.MethodGet, "/api/v1/common/messages/1?student_id=12"},
		{http.MethodPut, "/api/v1/common/messages/1/read?student_id=12"},
		{http.MethodPut, "/api/v1/common/messages/read-all?student_id=12"},
	}
	for _, tc := range cases {
		t.Run(tc.method+" "+tc.path, func(t *testing.T) {
			w := httptest.NewRecorder()
			req := httptest.NewRequest(tc.method, tc.path, strings.NewReader(`{}`))
			req.Header.Set("Authorization", "Bearer "+token)
			req.Header.Set("Content-Type", "application/json")
			engine.ServeHTTP(w, req)

			require.Equal(t, http.StatusForbidden, w.Code, w.Body.String())
			var env struct {
				Code int             `json:"code"`
				Data json.RawMessage `json:"data"`
			}
			require.NoError(t, json.Unmarshal(w.Body.Bytes(), &env))
			require.Equal(t, 40301, env.Code)
			require.JSONEq(t, `null`, string(env.Data), "consent 拒绝不得携带消息数据")
			require.NotContains(t, w.Body.String(), "标题")
			require.NotContains(t, w.Body.String(), "正文")
		})
	}
}
