package rbac

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

// 老师端小程序内置晨检与保健日历；doctor 角色只留在管理后台权限模型。
// 这里真加载生产 Casbin policy，防止前端入口可见但 API 仍 403。
func TestRBAC_TeacherHealthRoutesAllowed(t *testing.T) {
	e := newTestEnforcer(t)

	cases := []struct {
		method string
		path   string
	}{
		{"GET", "/api/v1/doctor/health/queue"},
		{"GET", "/api/v1/doctor/health/check/1"},
		{"PUT", "/api/v1/doctor/health/check/1"},
		{"POST", "/api/v1/doctor/health/check/1/media"},
		{"GET", "/api/v1/doctor/health/today/stats"},
		{"GET", "/api/v1/doctor/calendar/events"},
		{"POST", "/api/v1/doctor/calendar/events"},
		{"PUT", "/api/v1/doctor/calendar/events/1"},
		{"DELETE", "/api/v1/doctor/calendar/events/1"},
	}
	for _, c := range cases {
		assert.Truef(t, enforce(t, e, "teacher", c.path, c.method),
			"teacher 应放行 %s %s", c.method, c.path)
	}
}

func TestRBAC_HealthRoutesKeepRoleBoundaries(t *testing.T) {
	e := newTestEnforcer(t)

	assert.True(t, enforce(t, e, "doctor", "/api/v1/doctor/health/queue", "GET"),
		"管理后台 doctor 角色仍保留 /doctor/* 能力")
	assert.False(t, enforce(t, e, "parent", "/api/v1/doctor/health/queue", "GET"),
		"家长不得访问晨检队列")
	assert.False(t, enforce(t, e, "parent", "/api/v1/doctor/calendar/events", "POST"),
		"家长不得发布园级事件")
	assert.False(t, enforce(t, e, "teacher", "/api/v1/admin/users", "GET"),
		"放行保健路由不得扩大教师到管理端路由")
}
