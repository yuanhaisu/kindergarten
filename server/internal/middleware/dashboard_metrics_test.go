package middleware

import "testing"

func TestDashboardMetricPermissions(t *testing.T) {
	for metric, code := range map[string]string{"notice-read-rate": "notice:view", "leave-reasons": "attendance:view"} {
		route := "GET /api/v1/admin/dashboard/" + metric
		if got := adminRoutePermission[route]; got != code {
			t.Errorf("%s requires %q, got %q", route, code, got)
		}
	}
}
