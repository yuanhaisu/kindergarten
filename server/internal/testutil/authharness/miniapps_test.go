package authharness_test

import (
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/testutil/authharness"
)

func TestMiniappRegistrationRequiresPlatformAndLimitsTenantView(t *testing.T) {
	h := authharness.New(t)
	kg := seedKindergartenEntry(t, h, "pair-a", domain.AppChannelDedicated, uniquePublicCode("pair"))
	other := seedKindergartenEntry(t, h, "pair-b", domain.AppChannelDedicated, uniquePublicCode("pair"))
	t.Cleanup(func() {
		require.NoError(t, h.DB.Exec("DELETE FROM miniapp_pairs WHERE kindergarten_id=?", kg.ID).Error)
		h.HardDelete(t, &domain.Client{}, "scope_kind=? AND scope_id=?", domain.ClientScopeKindergarten, kg.ID)
		h.HardDelete(t, &domain.PlatformOperationLog{}, "kindergarten_id=? AND module=?", kg.ID, "miniapps")
	})
	platform, err := auth.SignPlatformAccess(h.PlatformSecret, "dmp-test-operator", time.Hour)
	require.NoError(t, err)
	// Do not let an operator admit real users before member isolation is wired.
	preflight := h.PostJSONWithToken(t, "/api/v1/platform/kindergartens", platform, map[string]any{
		"app_channel": "dedicated", "name": "未启用专属园", "principal": "验收园长", "phone": "10000000000", "admin_password": "TestOnly1",
	})
	require.Equal(t, http.StatusForbidden, preflight.Status)
	admin := adminSupportToken(t, h, kg.ID)
	path := fmt.Sprintf("/api/v1/platform/kindergartens/%d/miniapps", kg.ID)
	const local = "/api/v1/admin/kindergarten/miniapps"
	teacher := fmt.Sprintf("wx%016x", kg.ID*2)
	parent := fmt.Sprintf("wx%016x", kg.ID*2+1)
	body := map[string]any{"revision": 0, "reason": "登记", "teacher": map[string]string{"app_id": teacher, "name": "老师示例"}, "parent": map[string]string{"app_id": parent, "name": "家长示例"}}
	require.Equal(t, http.StatusUnauthorized, h.PutJSONWithToken(t, path, admin, body).Status)
	require.Equal(t, http.StatusUnauthorized, h.Get(t, local, platform).Status)
	body["secret"] = "must-not-echo"
	bad := h.PutJSONWithToken(t, path, platform, body)
	require.Equal(t, http.StatusUnprocessableEntity, bad.Status)
	require.NotContains(t, string(bad.Body), "must-not-echo")
	delete(body, "secret")
	res := h.PutJSONWithToken(t, path, platform, body)
	require.Equal(t, http.StatusOK, res.Status, string(res.Body))
	require.Contains(t, string(res.Body), teacher)
	require.NotContains(t, string(res.Body), "credential_ref")
	require.Equal(t, http.StatusConflict, h.PutJSONWithToken(t, path, platform, body).Status)
	require.Equal(t, http.StatusOK, h.Get(t, path, platform).Status)
	mine := h.Get(t, local, admin)
	require.Equal(t, http.StatusOK, mine.Status, string(mine.Body))
	var result map[string]any
	mine.DecodeData(t, &result)
	require.Equal(t, map[string]any{
		"teacher": map[string]any{"name": "老师示例", "available": false},
		"parent":  map[string]any{"name": "家长示例", "available": false},
	}, result)
	require.Equal(t, http.StatusForbidden, h.Get(t, local+fmt.Sprintf("?kindergarten_id=%d", other.ID), admin).Status)
	otherRes := h.Get(t, local, adminSupportToken(t, h, other.ID))
	require.Equal(t, http.StatusOK, otherRes.Status)
	require.NotContains(t, string(otherRes.Body), "老师示例")
	actions := path + "/actions"
	operation := map[string]any{"action": "suspend", "role": "teacher", "revision": 1, "reason": "验收停用"}
	require.Equal(t, http.StatusUnauthorized, h.PostJSONWithToken(t, actions, admin, operation).Status)
	operation["release_version"] = ""
	require.Equal(t, http.StatusUnprocessableEntity, h.PostJSONWithToken(t, actions, platform, operation).Status)
	delete(operation, "release_version")
	operation["role"] = "parent"
	operation["reason"] = "https://invalid.test/?secret=must-not-echo"
	denied := h.PostJSONWithToken(t, actions, platform, operation)
	require.Equal(t, http.StatusUnprocessableEntity, denied.Status)
	require.NotContains(t, string(denied.Body), "must-not-echo")
	operation["reason"] = "终止测试"
	accepted := h.PostJSONWithToken(t, actions, platform, operation)
	require.Equal(t, http.StatusOK, accepted.Status, string(accepted.Body))
	require.NotContains(t, string(accepted.Body), "fingerprint")
	require.Equal(t, http.StatusConflict, h.PostJSONWithToken(t, actions, platform, operation).Status)
	operation["revision"] = 2
	operation["action"] = "resume"
	require.Equal(t, http.StatusServiceUnavailable, h.PostJSONWithToken(t, actions, platform, operation).Status)
}
