package handler

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
)

// 契约 api-teacher/04-notices.md 要求通知的参数/状态错误返回 400
// （定时时间非法、发布不完整、附件超限、删除非草稿、撤回非已发布），
// 而成长、任务等其它老师端契约仍写 422——所以必须走通知专属出口，
// 共用的 teacherPortalErr 不能跟着改。
func TestTeacherNoticeErrorMapsInvalidParamsTo400(t *testing.T) {
	gin.SetMode(gin.TestMode)

	cases := []struct {
		name   string
		err    error
		status int
		code   int
	}{
		{"invalid params", service.ErrTeacherInvalidParams, 400, 40014},
		{"notice state", service.ErrTeacherNoticeState, 400, 40012},
		{"changed audience", repository.ErrNoticeAuthorityChanged, 409, 40900},
		{"parent app suspended", fmt.Errorf("reminder: %w", service.ErrPairForbidden), 403, 40300},
		{"target class outside grant", fmt.Errorf("assignment: %w", service.ErrTokenRevoked), 403, 40300},
		{"pair evidence", service.ErrPairUnavailable, 503, 50300},
		{"authorization source", service.ErrAuthStorageUnavailable, 503, 50300},
		{"not found", service.ErrTeacherNotFound, 404, 40400},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			teacherNoticeErr(c, tc.err, "fallback")
			require.Equal(t, tc.status, w.Code)
			var body struct {
				Code int `json:"code"`
			}
			require.NoError(t, json.Unmarshal(w.Body.Bytes(), &body))
			assert.Equal(t, tc.code, body.Code)
		})
	}
}

// 共用出口保持 422：任务、成长等模块的契约没有改，不能被通知的 400 带崩。
func TestTeacherPortalErrKeeps422ForOtherModules(t *testing.T) {
	gin.SetMode(gin.TestMode)
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	teacherPortalErr(c, service.ErrTeacherInvalidParams, "fallback")
	require.Equal(t, 422, w.Code)
	var body struct {
		Code int `json:"code"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &body))
	assert.Equal(t, 42200, body.Code)
}

// TC-NEW-PKU-219 教师审核 CAS 冲突必须映射为契约的 PICKUP_AUTH_NOT_PENDING（HTTP 400/40040）。
func TestTeacherPortalErrMapsPickupAuthNotPendingTo40040(t *testing.T) {
	gin.SetMode(gin.TestMode)
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	teacherPortalErr(c, service.ErrTeacherPickupAuthNotPending, "fallback")
	require.Equal(t, 400, w.Code)
	var body struct {
		Code int `json:"code"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &body))
	assert.Equal(t, 40040, body.Code)
}

// 通知列表 status 契约（api-teacher/04-notices.md）：只接受 0..4 与 unconfirmed，
// 5/-1 等非法值必须 400/40014，不能落成 200 空列表。
func TestTeacherNoticeListQueryStatus(t *testing.T) {
	gin.SetMode(gin.TestMode)
	cases := []struct {
		name    string
		query   string
		wantOK  bool
		wantVal int8
	}{
		{"draft", "?status=0", true, 0},
		{"scheduled", "?status=1", true, 1},
		{"published", "?status=2", true, 2},
		{"revoked", "?status=3", true, 3},
		{"pending", "?status=4", true, 4},
		{"invalid", "?status=5", false, 0},
		{"negative", "?status=-1", false, 0},
		{"non_numeric", "?status=abc", false, 0},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Request = httptest.NewRequest("GET", "/teacher/notices"+tc.query, nil)

			filter, ok := parseTeacherNoticeListQuery(c)
			require.Equal(t, tc.wantOK, ok)
			if !tc.wantOK {
				require.Equal(t, 400, w.Code)
				var body struct {
					Code int `json:"code"`
				}
				require.NoError(t, json.Unmarshal(w.Body.Bytes(), &body))
				assert.Equal(t, 40014, body.Code)
				return
			}
			require.NotNil(t, filter.Status)
			assert.Equal(t, tc.wantVal, *filter.Status)
			assert.False(t, filter.Unconfirmed)
		})
	}
}

// unconfirmed 不是 notices.status 取值，仍走聚合筛选；category 原样透传。
func TestTeacherNoticeListQueryUnconfirmedAndCategory(t *testing.T) {
	gin.SetMode(gin.TestMode)
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest("GET", "/teacher/notices?status=unconfirmed&category=homework", nil)

	filter, ok := parseTeacherNoticeListQuery(c)
	require.True(t, ok)
	assert.Nil(t, filter.Status)
	assert.True(t, filter.Unconfirmed)
	assert.Equal(t, "homework", filter.Category)

	// 不带 status：两个条件都不生效，仍返回全部。
	w = httptest.NewRecorder()
	c, _ = gin.CreateTestContext(w)
	c.Request = httptest.NewRequest("GET", "/teacher/notices", nil)
	filter, ok = parseTeacherNoticeListQuery(c)
	require.True(t, ok)
	assert.Nil(t, filter.Status)
	assert.False(t, filter.Unconfirmed)
}

func TestDedicatedContactDirectoryHTTP(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for _, tc := range []struct {
		name   string
		source error
		status int
	}{
		{"session", service.ErrTokenRevoked, 401},
		{"directory", service.ErrAuthStorageUnavailable, 503},
	} {
		t.Run(tc.name, func(t *testing.T) {
			for _, render := range []func(*gin.Context, error){
				func(c *gin.Context, err error) { teacherPortalErr(c, err, "fallback") },
				teacherTaskCheckinHistoryErr,
			} {
				w := httptest.NewRecorder()
				c, _ := gin.CreateTestContext(w)
				c.Request = httptest.NewRequest("GET", "/", nil)
				render(c, fmt.Errorf("internal member detail: %w", tc.source))
				assert.Equal(t, tc.status, w.Code)
				assert.NotContains(t, w.Body.String(), "internal member detail")
			}
		})
	}
}
