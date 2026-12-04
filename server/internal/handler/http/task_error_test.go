package handler

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/service"
)

func TestTeacherUpdateTaskInputBindsMinimalSafeFields(t *testing.T) {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPut, "/teacher/tasks/1", strings.NewReader(`{
		"description":"只改说明",
		"requirements":["记录一句话"],
		"allow_public":false,
		"allow_late_submission":true
	}`))
	c.Request.Header.Set("Content-Type", "application/json")

	var req service.UpdateTeacherTaskInput
	require.NoError(t, c.ShouldBindJSON(&req))
	assert.Nil(t, req.Title)
	assert.Nil(t, req.LearningLink)
	assert.Nil(t, req.TargetStudentID)
	require.NotNil(t, req.Description)
	assert.Equal(t, "只改说明", *req.Description)
	require.NotNil(t, req.Requirements)
	assert.Equal(t, []string{"记录一句话"}, *req.Requirements)
	require.NotNil(t, req.AllowPublic)
	assert.False(t, *req.AllowPublic)
	require.NotNil(t, req.AllowLateSubmission)
	assert.True(t, *req.AllowLateSubmission)

	var explicit service.UpdateTeacherTaskInput
	require.NoError(t, json.Unmarshal([]byte(`{"target_student_id":0}`), &explicit))
	require.NotNil(t, explicit.TargetStudentID)
	assert.Zero(t, *explicit.TargetStudentID)
}

func TestParentTaskCheckinWriteInputBindsVersionAndMediaPresence(t *testing.T) {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPut, "/parent/tasks/checkins/1", strings.NewReader(`{
		"content":"保留图片","version":1
	}`))
	c.Request.Header.Set("Content-Type", "application/json")
	var preserved parentTaskCheckinWriteReq
	require.NoError(t, c.ShouldBindJSON(&preserved))
	assert.Nil(t, preserved.MediaFileID)
	assert.EqualValues(t, 1, preserved.Version)

	var cleared parentTaskCheckinWriteReq
	require.NoError(t, json.Unmarshal([]byte(`{"content":"清空图片","media_file_id":0,"version":1}`), &cleared))
	require.NotNil(t, cleared.MediaFileID)
	assert.Zero(t, *cleared.MediaFileID)

	var missingVersion parentTaskCheckinWriteReq
	c.Request = httptest.NewRequest(http.MethodPut, "/parent/tasks/checkins/1", strings.NewReader(`{"content":"缺少版本"}`))
	c.Request.Header.Set("Content-Type", "application/json")
	assert.Error(t, c.ShouldBindJSON(&missingVersion), "HTTP binding 必须拒绝缺失 version")
}

func TestParentTaskCheckinErrorMapsWriteConflicts(t *testing.T) {
	gin.SetMode(gin.TestMode)
	cases := []struct {
		name   string
		err    error
		status int
		code   int
	}{
		{"not found", service.ErrParentNotFound, 404, 40400},
		{"other child", service.ErrParentForbidden, 403, 40300},
		{"invalid content", service.ErrParentInvalidParams, 422, 42200},
		{"version conflict", service.ErrTaskCheckinVersionConflict, 409, 40900},
		{"state conflict", service.ErrTaskCheckinStateConflict, 409, 40900},
		{"period conflict", service.ErrTaskCheckinPeriodConflict, 409, 40900},
		{"legacy task", service.ErrTaskCheckinNotRecord, 409, 40900},
		{"busy", service.ErrTaskBusy, 503, 50300},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			parentTaskCheckinErr(c, tc.err, "fallback")
			require.Equal(t, tc.status, w.Code)
			var body struct {
				Code    int    `json:"code"`
				Message string `json:"message"`
			}
			require.NoError(t, json.Unmarshal(w.Body.Bytes(), &body))
			assert.Equal(t, tc.code, body.Code)
			assert.NotEmpty(t, body.Message)
			assert.NotEqual(t, "fallback", body.Message)
		})
	}
}

func TestParentTaskCheckinHistoryErrorMapsReadConflicts(t *testing.T) {
	gin.SetMode(gin.TestMode)
	cases := []struct {
		name   string
		err    error
		status int
		code   int
	}{
		{"not found", service.ErrParentNotFound, 404, 40400},
		{"other child", service.ErrParentForbidden, 403, 40300},
		{"invalid params", service.ErrParentInvalidParams, 422, 42200},
		{"internal", errors.New("db failed"), 500, 50000},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Request = httptest.NewRequest(http.MethodGet, "/parent/tasks/checkins/1/history", nil)
			parentTaskCheckinHistoryErr(c, tc.err)
			require.Equal(t, tc.status, w.Code)
			var body struct {
				Code    int    `json:"code"`
				Message string `json:"message"`
			}
			require.NoError(t, json.Unmarshal(w.Body.Bytes(), &body))
			assert.Equal(t, tc.code, body.Code)
			assert.NotEmpty(t, body.Message)
		})
	}
}

func TestTeacherTaskCheckinHistoryErrorMapsReadConflicts(t *testing.T) {
	gin.SetMode(gin.TestMode)
	cases := []struct {
		name   string
		err    error
		status int
		code   int
	}{
		{"not found", service.ErrTeacherNotFound, 404, 40400},
		{"forbidden", service.ErrTeacherForbidden, 403, 40300},
		{"invalid params", service.ErrTeacherInvalidParams, 422, 42200},
		{"internal", errors.New("db failed"), 500, 50000},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Request = httptest.NewRequest(http.MethodGet, "/teacher/tasks/1/checkins/2/history", nil)
			teacherTaskCheckinHistoryErr(c, tc.err)
			require.Equal(t, tc.status, w.Code)
			var body struct {
				Code    int    `json:"code"`
				Message string `json:"message"`
			}
			require.NoError(t, json.Unmarshal(w.Body.Bytes(), &body))
			assert.Equal(t, tc.code, body.Code)
			assert.NotEmpty(t, body.Message)
			assert.NotEqual(t, "fallback", body.Message)
		})
	}
}

func TestTaskCheckinC5T5TeacherHistoryPageSizeLimit(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for _, tc := range []struct {
		name     string
		query    string
		wantPage int
		wantSize int
	}{
		{name: "default", wantPage: 1, wantSize: 20},
		{name: "below limit", query: "?page=2&page_size=7", wantPage: 2, wantSize: 7},
		{name: "at limit", query: "?page=3&page_size=50", wantPage: 3, wantSize: 50},
		{name: "above limit", query: "?page=4&page_size=100", wantPage: 4, wantSize: 50},
		{name: "far above limit", query: "?page=5&page_size=500", wantPage: 5, wantSize: 50},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodGet, "/teacher/tasks/1/checkins/2/history"+tc.query, nil)
			page, pageSize := teacherTaskCheckinHistoryPage(c)
			assert.Equal(t, tc.wantPage, page)
			assert.Equal(t, tc.wantSize, pageSize)
		})
	}
}

// writeTaskError 是管理端任务错误的唯一映射出口；新增哨兵必须在这里有明确位置。
func TestWriteTaskErrorMapsTaskSentinels(t *testing.T) {
	gin.SetMode(gin.TestMode)
	cases := []struct {
		name   string
		err    error
		status int
		code   int
	}{
		{"title too long", service.ErrTaskTitleTooLong, 422, 42200},
		{"activity task single delete", service.ErrTaskActivityDeleteForbidden, 422, 42200},
		{"activity task single edit", service.ErrTaskActivityEditForbidden, 422, 42200},
		{"activity field forbidden", service.ErrTaskActivityFieldForbidden, 422, 42200},
		{"activity duplicate class", service.ErrTaskActivityDuplicateClass, 422, 42200},
		{"activity classes invalid", service.ErrTaskActivityClassesInvalid, 422, 42200},
		{"activity too many classes", service.ErrTaskActivityTooManyClasses, 422, 42200},
		{"activity id forbidden", service.ErrTaskActivityIDForbidden, 422, 42200},
		{"activity not found", service.ErrTaskActivityNotFound, 404, 40400},
		{"structural lock", service.ErrTaskStructuralLocked, 422, 42200},
		{"bad requirements", errors.New("BAD_REQUIREMENTS"), 422, 42200},
		{"task busy", service.ErrTaskBusy, 503, 50300},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			writeTaskError(c, tc.err, "fallback")
			require.Equal(t, tc.status, w.Code)
			var body struct {
				Code    int    `json:"code"`
				Message string `json:"message"`
			}
			require.NoError(t, json.Unmarshal(w.Body.Bytes(), &body))
			assert.Equal(t, tc.code, body.Code)
			assert.NotEmpty(t, body.Message)
			assert.NotEqual(t, "fallback", body.Message, "哨兵必须映射到具体文案，不能落到 fallback")
			if errors.Is(tc.err, service.ErrTaskActivityFieldForbidden) {
				assert.Equal(t, "活动只能批量修改标题、说明、提交要求、学习关联、公开开关、补交开关与结束状态", body.Message)
			}
		})
	}
}
