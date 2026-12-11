package app

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	handler "kindergarten-server/internal/handler/http"
)

// 登记表必须覆盖全部已注册管理端路由，否则 NewRouter 返回错误（wire-admin-permissions
// 任务 2.3 / TC-NEW-PERM-0007 正例）。用空 Handler 构建：注册只取方法值，不调用服务，
// resolver 传 nil 也不影响注册与自检。
func TestAdminPermissionRegistryCoversAllRoutes(t *testing.T) {
	engine, err := NewRouter(&AppHandler{inner: &handler.Handler{}}, nil, JWTSecret("test-secret"), PlatformJWTSecret("test-platform-secret"), nil, nil, nil, nil)
	require.NoError(t, err, "登记表存在缺口时 NewRouter 必须报错并列出缺口路由")
	assert.NotNil(t, engine)
}

// DGO-S3b/AQR-S3/S4/S6/S7/DGO-S7：/admin/diet 当前注册 4 条集体对象 + 2 条基本参数
// 选项 + 8 条食物 + 7 条菜谱 + 8 条周食谱/模板 + 2 条营养分析；旧的 /diet/config 已移除。
// 路由漏登记权限码会让 NewRouter 启动失败（fail-closed），因此本用例同时覆盖权限登记
// 与精确路由集合；后续 slice 新增 diet 路由时必须同步更新此断言。
func TestRouterPerm_DietConfigRoutesRegistered(t *testing.T) {
	engine, err := NewRouter(&AppHandler{inner: &handler.Handler{}}, nil, JWTSecret("test-secret"), PlatformJWTSecret("test-platform-secret"), nil, nil, nil, nil)
	require.NoError(t, err, "diet 路由漏登记权限码时 NewRouter 必须启动失败")

	var got []string
	for _, rt := range engine.Routes() {
		if strings.HasPrefix(rt.Path, "/api/v1/admin/diet") {
			got = append(got, rt.Method+" "+rt.Path)
		}
	}
	assert.ElementsMatch(t, []string{
		"GET /api/v1/admin/diet/group-objects",
		"POST /api/v1/admin/diet/group-objects",
		"GET /api/v1/admin/diet/group-objects/:id",
		"PUT /api/v1/admin/diet/group-objects/:id",

		"GET /api/v1/admin/diet/academic-years",
		"GET /api/v1/admin/diet/classes",

		"GET /api/v1/admin/diet/food-categories",
		"GET /api/v1/admin/diet/foods",
		"POST /api/v1/admin/diet/foods",
		"POST /api/v1/admin/diet/foods/batch-delete",
		"GET /api/v1/admin/diet/foods/:id",
		"PUT /api/v1/admin/diet/foods/:id",
		"DELETE /api/v1/admin/diet/foods/:id",
		"GET /api/v1/admin/diet/foods/:id/replace-candidates",

		"GET /api/v1/admin/diet/recipes",
		"POST /api/v1/admin/diet/recipes",
		"GET /api/v1/admin/diet/recipes/suggest",
		"POST /api/v1/admin/diet/recipes/merge",
		"GET /api/v1/admin/diet/recipes/:id",
		"PUT /api/v1/admin/diet/recipes/:id",
		"DELETE /api/v1/admin/diet/recipes/:id",

		"GET /api/v1/admin/diet/plans",
		"POST /api/v1/admin/diet/plans",
		"GET /api/v1/admin/diet/plans/:id",
		"PUT /api/v1/admin/diet/plans/:id",
		"DELETE /api/v1/admin/diet/plans/:id",
		"POST /api/v1/admin/diet/plans/:id/clear",
		"GET /api/v1/admin/diet/templates",
		"GET /api/v1/admin/diet/templates/:id",

		"GET /api/v1/admin/diet/plans/:id/analysis",
		"GET /api/v1/admin/diet/plans/:id/analysis/export",
	}, got, "diet 组当前应恰好 31 条路由：4 集体对象 + 2 选项 + 8 食物 + 7 菜谱 + 8 周食谱/模板 + 2 营养分析")
}

// TC-NEW-MSG-0001：详情路由必须真实注册；NewRouter 同时执行 admin 权限与 premium module
// 登记自检，因此这里也覆盖 module gate 的注册缺口门禁。
func TestRouterMessageRoutesRegistered(t *testing.T) {
	engine, err := NewRouter(&AppHandler{inner: &handler.Handler{}}, nil, JWTSecret("test-secret"), PlatformJWTSecret("test-platform-secret"), nil, nil, nil, nil)
	require.NoError(t, err)

	var got []string
	for _, rt := range engine.Routes() {
		if strings.HasPrefix(rt.Path, "/api/v1/common/messages") {
			got = append(got, rt.Method+" "+rt.Path)
		}
	}
	assert.ElementsMatch(t, []string{
		"GET /api/v1/common/messages",
		"GET /api/v1/common/messages/unread-count",
		"GET /api/v1/common/messages/:id",
		"PUT /api/v1/common/messages/:id/read",
		"PUT /api/v1/common/messages/read-all",
	}, got)
}
