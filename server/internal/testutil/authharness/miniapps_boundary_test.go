package authharness_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

func pairFixture(t *testing.T, h *authharness.Harness, channel string) (*domain.Kindergarten, string, service.PairRegistration) {
	t.Helper()
	kg := seedKindergartenEntry(t, h, "pair-boundary", channel, uniquePublicCode("pair"))
	t.Cleanup(func() {
		require.NoError(t, h.DB.Exec("DELETE FROM miniapp_pairs WHERE kindergarten_id=?", kg.ID).Error)
		h.HardDelete(t, &domain.Client{}, "scope_kind=? AND scope_id=?", domain.ClientScopeKindergarten, kg.ID)
		h.HardDelete(t, &domain.PlatformOperationLog{}, "kindergarten_id=? AND module=?", kg.ID, "miniapps")
	})
	return kg, fmt.Sprintf("/api/v1/platform/kindergartens/%d/miniapps", kg.ID), service.PairRegistration{
		Reason:  "新园入驻",
		Teacher: service.AppRegistration{AppID: fmt.Sprintf("wx%016x", kg.ID*2), Name: "小星星幼儿园·教师端"},
		Parent:  service.AppRegistration{AppID: fmt.Sprintf("wx%016x", kg.ID*2+1), Name: "小星星幼儿园·家长端"},
	}
}

func TestMiniappPublicNamesRejectedBeforeWrite(t *testing.T) {
	for _, role := range []string{"teacher", "parent"} {
		t.Run(role, func(t *testing.T) {
			h := authharness.New(t)
			token, _ := pairOperator(t, h)
			kg, path, valid := pairFixture(t, h, domain.AppChannelDedicated)
			garden := adminSupportToken(t, h, kg.ID)
			for _, value := range []string{
				"app_secret=" + strings.Repeat("z", 32), "TOKEN：fixture", "Bearer fixture",
				"联系" + uniquePhone(), "１３８ ００００ ００００", "证件" + strings.Repeat("1", 17) + "X",
				"https://example.invalid/private", "api.weixin.qq.com/path", "密钥：示例值", "app\u200bsecret=fixture",
				"甲园/老师", "甲园\\老师", "甲园<老师>", "甲\u200b园", "甲\ue001园", "甲\u0378园",
				"HTtp:老师", "HTTPS:老师", "token\u3000:fixture", "wx0123456789abcdef", strings.Repeat("🌳", 65),
			} {
				r := valid
				if role == "teacher" {
					r.Teacher.Name = value
				} else {
					r.Parent.Name = value
				}
				resp := h.PutJSONWithToken(t, path, token, r)
				require.Equal(t, http.StatusUnprocessableEntity, resp.Status)
				require.False(t, strings.Contains(string(resp.Body), value))
			}
			assertRowCount(t, h, &domain.MiniappPair{}, 0, "kindergarten_id=?", kg.ID)
			assertRowCount(t, h, &domain.MiniappEndpoint{}, 0, "kindergarten_id=?", kg.ID)
			assertRowCount(t, h, &domain.Client{}, 0, "scope_kind=? AND scope_id=?", domain.ClientScopeKindergarten, kg.ID)
			assertRowCount(t, h, &domain.PlatformOperationLog{}, 0, "module=? AND kindergarten_id=?", "miniapps", kg.ID)
			local := h.Get(t, "/api/v1/admin/kindergarten/miniapps", garden)
			require.Equal(t, http.StatusOK, local.Status)
			var empty service.GardenPair
			local.DecodeData(t, &empty)
			require.Zero(t, empty)
			valid.Teacher.Name = "Secret Garden International Kindergarten"
			valid.Parent.Name = strings.Repeat("园", 64)
			created := h.PutJSONWithToken(t, path, token, valid)
			require.Equal(t, http.StatusOK, created.Status)
			var detail service.PairDetail
			created.DecodeData(t, &detail)
			require.Equal(t, valid.Teacher.Name, detail.Teacher.Name)
			require.Equal(t, valid.Parent.Name, detail.Parent.Name)
		})
	}
}

func TestMiniappLegacyUnsafeNameCannotLeaveRegistry(t *testing.T) {
	h := authharness.New(t)
	token, _ := pairOperator(t, h)
	kg, path, req := pairFixture(t, h, domain.AppChannelDedicated)
	garden := adminSupportToken(t, h, kg.ID)
	require.Equal(t, http.StatusOK, h.PutJSONWithToken(t, path, token, req).Status)
	for _, role := range []string{"teacher", "parent"} {
		bad := "access_token=fixture"
		update := func(value string) {
			t.Helper()
			row := h.DB.Model(&domain.MiniappEndpoint{}).Where("kindergarten_id=? AND role=?", kg.ID, role).Update("name", value)
			require.NoError(t, row.Error)
			require.EqualValues(t, 1, row.RowsAffected)
		}
		update(bad)
		for _, res := range []*authharness.Response{
			h.Get(t, path, token), h.Get(t, "/api/v1/admin/kindergarten/miniapps", garden),
		} {
			require.False(t, strings.Contains(string(res.Body), bad))
			require.Equal(t, http.StatusServiceUnavailable, res.Status)
			require.Equal(t, 50300, res.EnvelopeCode(t))
		}
		update("星星园")
		require.Equal(t, http.StatusOK, h.Get(t, path, token).Status)
	}
}

func TestMiniappRegistrationKeepsControlledBusinessReasons(t *testing.T) {
	h := authharness.New(t)
	token, _ := pairOperator(t, h)
	kg, path, req := pairFixture(t, h, domain.AppChannelDedicated)
	for i, reason := range []string{"新园入驻", "审批复核后补录", "资料补录：内部备注甲", "其他内部备注乙"} {
		req.Reason = reason
		resp := h.PutJSONWithToken(t, path, token, req)
		want := http.StatusConflict
		if i == 0 {
			want = http.StatusOK
		}
		require.Equal(t, want, resp.Status)
		var row domain.PlatformOperationLog
		require.NoError(t, h.DB.Where("module=? AND kindergarten_id=?", "miniapps", kg.ID).Last(&row).Error)
		var detail struct{ Reason string }
		require.NoError(t, json.Unmarshal([]byte(row.Detail), &detail))
		require.Equal(t, []string{"新园接入", "复核补录", "复核补录", "初次登记两端"}[i], detail.Reason)
		require.False(t, strings.Contains(row.Detail, reason))
		require.False(t, strings.Contains(row.Detail, "内部备注"))
	}
}

func TestMiniappPlatformDistinguishesMissingFromForbidden(t *testing.T) {
	h := authharness.New(t)
	token, _ := pairOperator(t, h)
	for _, mode := range []string{"missing", "deleted", "shared", "empty"} {
		t.Run(mode, func(t *testing.T) {
			channel := domain.AppChannelDedicated
			if mode == "shared" {
				channel = domain.AppChannelShared
			}
			kg, path, req := pairFixture(t, h, channel)
			expectedStatus, expectedCode := 404, 40400
			switch mode {
			case "missing":
				h.HardDelete(t, &domain.Kindergarten{}, "id=?", kg.ID)
			case "deleted":
				require.NoError(t, h.DB.Delete(kg).Error)
			case "shared":
				expectedStatus, expectedCode = 403, 40300
			case "empty":
				res := h.Get(t, path, token)
				require.Equal(t, http.StatusOK, res.Status)
				var detail service.PairDetail
				res.DecodeData(t, &detail)
				require.Zero(t, detail)
				return
			}
			for _, res := range []*authharness.Response{h.Get(t, path, token), h.PutJSONWithToken(t, path, token, req)} {
				require.Equal(t, expectedStatus, res.Status)
				require.Equal(t, expectedCode, res.EnvelopeCode(t))
			}
			assertRowCount(t, h, &domain.MiniappPair{}, 0, "kindergarten_id=?", kg.ID)
			assertRowCount(t, h, &domain.Client{}, 0, "scope_kind=? AND scope_id=?", domain.ClientScopeKindergarten, kg.ID)
		})
	}
}
