package authharness_test

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/testutil/authharness"
)

func pairOperator(t *testing.T, h *authharness.Harness) (string, string) {
	t.Helper()
	operator := domain.PlatformAdmin{Username: fmt.Sprintf("pair-operator-%d", time.Now().UnixNano()), Status: 1}
	require.NoError(t, h.DB.Create(&operator).Error)
	t.Cleanup(func() { h.HardDelete(t, &domain.PlatformAdmin{}, "id=?", operator.ID) })
	token, err := auth.SignPlatformAccess(h.PlatformSecret, strconv.FormatUint(operator.ID, 10), time.Hour)
	require.NoError(t, err)
	return token, operator.Username
}

func TestMiniappRegistrationAuditUsesPlatformOperatorAndSafeReason(t *testing.T) {
	h := authharness.New(t)
	token, operator := pairOperator(t, h)
	kg := seedKindergartenEntry(t, h, "pair-audit", domain.AppChannelDedicated, uniquePublicCode("audit"))
	t.Cleanup(func() {
		require.NoError(t, h.DB.Exec("DELETE FROM miniapp_pairs WHERE kindergarten_id=?", kg.ID).Error)
		h.HardDelete(t, &domain.Client{}, "scope_kind=? AND scope_id=?", domain.ClientScopeKindergarten, kg.ID)
		h.HardDelete(t, &domain.PlatformOperationLog{}, "kindergarten_id=? AND module=?", kg.ID, "miniapps")
	})
	path := fmt.Sprintf("/api/v1/platform/kindergartens/%d/miniapps", kg.ID)
	submit := func(reason string) *authharness.Response {
		return h.PutJSONWithToken(t, path, token, map[string]any{
			"revision": 0, "reason": reason,
			"teacher": map[string]string{"app_id": fmt.Sprintf("wx%016x", kg.ID*2), "name": "老师示例"},
			"parent":  map[string]string{"app_id": fmt.Sprintf("wx%016x", kg.ID*2+1), "name": "家长示例"},
		})
	}
	reasons := []string{"初次确认内部备注甲", "重复确认内部备注乙"}
	require.Equal(t, http.StatusOK, submit(reasons[0]).Status)
	require.Equal(t, http.StatusConflict, submit(reasons[1]).Status)
	var rows []domain.PlatformOperationLog
	require.NoError(t, h.DB.Where("kindergarten_id=? AND module=?", kg.ID, "miniapps").Order("id").Find(&rows).Error)
	require.Len(t, rows, 2)
	for i, row := range rows {
		assert.False(t, strings.Contains(row.Detail, reasons[i]))
		assert.Equal(t, operator, row.Operator)
		assert.Equal(t, "192.0.2.1", row.IP) // httptest.NewRequest 的测试地址
		require.NotEmpty(t, row.RequestID)
		var detail struct {
			Reason string
			Result string
		}
		require.NoError(t, json.Unmarshal([]byte(row.Detail), &detail))
		assert.Equal(t, "初次登记两端", detail.Reason)
		require.Equal(t, []string{"success", "failed"}[i], detail.Result)
	}
	query := fmt.Sprintf("/api/v1/platform/logs?operator=%s&module=miniapps&kindergarten_id=%d", operator, kg.ID)
	logs := h.Get(t, query, token)
	require.Equal(t, http.StatusOK, logs.Status)
	var page struct {
		List  []domain.PlatformOperationLog
		Total int
	}
	logs.DecodeData(t, &page)
	require.Equal(t, 2, page.Total)
	require.Len(t, page.List, 2)
	for _, reason := range reasons {
		require.False(t, strings.Contains(string(logs.Body), reason))
	}
	// Actions and registration must share redaction and operator lookup, even
	// if a stale revision is rejected before contacting WeChat.
	op := map[string]any{"revision": 42, "action": "verify", "role": "teacher", "reason": "private-key=example"}
	require.Equal(t, http.StatusUnprocessableEntity, h.PostJSONWithToken(t, path+"/actions", token, op).Status)
	op["reason"] = "合成凭据复查"
	require.Equal(t, http.StatusConflict, h.PostJSONWithToken(t, path+"/actions", token, op).Status)
	var action domain.PlatformOperationLog
	require.NoError(t, h.DB.Where("kindergarten_id=? AND module=?", kg.ID, "miniapps").Order("id DESC").First(&action).Error)
	assert.Equal(t, operator, action.Operator)
	assert.Equal(t, "192.0.2.1", action.IP)
	assert.NotContains(t, action.Detail, op["reason"].(string))
	assert.Contains(t, action.Detail, "核验应用凭据")
}

func TestPlatformKindergartenListDistinguishesPairUnavailable(t *testing.T) {
	for _, target := range []string{"miniapp_pairs", "kindergartens"} {
		t.Run(target, func(t *testing.T) {
			h := authharness.New(t)
			token, _ := pairOperator(t, h)
			kg := seedKindergartenEntry(t, h, "pair-retry", domain.AppChannelDedicated, uniquePublicCode("retry"))
			path := "/api/v1/platform/kindergartens?keyword=" + kg.Name
			require.Equal(t, http.StatusOK, h.Get(t, path, token).Status)
			const name = "test:pair_summary_unavailable"
			called := false
			inject := func(tx *gorm.DB) {
				if tx.Statement.Table == target || (tx.Statement.TableExpr != nil && strings.Contains(tx.Statement.TableExpr.SQL, target)) {
					called = true
					_ = tx.AddError(errors.New("fixture read unavailable"))
				}
			}
			// 汇总使用 Scan，普通列表使用 Count/Find。
			require.NoError(t, h.DB.Callback().Row().Before("gorm:row").Register(name, inject))
			require.NoError(t, h.DB.Callback().Query().Before("gorm:query").Register(name, inject))
			t.Cleanup(func() {
				_ = h.DB.Callback().Row().Remove(name)
				_ = h.DB.Callback().Query().Remove(name)
			})
			resp := h.Get(t, path, token)
			require.True(t, called)
			if target == "miniapp_pairs" {
				require.Equal(t, http.StatusServiceUnavailable, resp.Status)
				require.Equal(t, 50300, resp.EnvelopeCode(t))
			} else {
				require.Equal(t, http.StatusInternalServerError, resp.Status)
			}
		})
	}
}
