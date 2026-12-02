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

// writeTaskError 是管理端任务错误的**唯一**映射出口（CreateTask / UpdateTask /
// DeleteTask / 活动三个端点 / 公开列表都走它）。
//
// C-2 的独立审查正是在这里发现问题：DeleteTask 曾经自带一份映射表，
// 新增的「活动任务不能单删」落到 default → 500，而契约要求 422。
// 这条用例把「新哨兵必须在唯一出口里有位置」钉成可回归的断言。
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
		})
	}
}
