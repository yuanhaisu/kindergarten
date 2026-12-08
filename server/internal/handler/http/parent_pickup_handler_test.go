package handler

// 接送接口的孩子上下文前置校验：删除授权人必须显式带 student_id，
// 显式传入的 student_id 必须是合法数字。两者都在触达 service 之前返回，
// 零值 Handler 即可覆盖（避免为了让服务层返回 422 而构造整条依赖链）。

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/service"
)

func TestParentPickupDeleteAuthorizedPerson_RequiresStudentID(t *testing.T) {
	gin.SetMode(gin.TestMode)
	h := &Handler{}
	r := gin.New()
	r.DELETE("/parent/pickup/authorized-persons/:id", h.ParentDeleteAuthorizedPerson)

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodDelete, "/parent/pickup/authorized-persons/1", nil)
	r.ServeHTTP(w, req)

	require.Equal(t, http.StatusUnprocessableEntity, w.Code)
	var body struct {
		Code    int    `json:"code"`
		Message string `json:"message"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &body))
	assert.Equal(t, 42200, body.Code)
	assert.Contains(t, body.Message, "student_id")
}

func TestParentPickupUpdateAuthorizedPerson_RejectsMalformedStudentID(t *testing.T) {
	gin.SetMode(gin.TestMode)
	h := &Handler{}
	r := gin.New()
	r.PUT("/parent/pickup/authorized-persons/:id", h.ParentUpdateAuthorizedPerson)

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPut, "/parent/pickup/authorized-persons/1?student_id=abc", nil)
	r.ServeHTTP(w, req)

	require.Equal(t, http.StatusUnprocessableEntity, w.Code)
	var body struct {
		Code    int    `json:"code"`
		Message string `json:"message"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &body))
	assert.Equal(t, 42200, body.Code)
	assert.Contains(t, body.Message, "无效的 student_id")
}

// TC-NEW-PKU-075 designate 仅把参数错误映射 42200，数据库/未知错误必须映射 50000。
func TestParentPickupDesignateErrorMapping(t *testing.T) {
	gin.SetMode(gin.TestMode)
	cases := []struct {
		name   string
		err    error
		status int
		code   int
	}{
		{name: "forbidden", err: service.ErrParentForbidden, status: http.StatusForbidden, code: 40300},
		{name: "completed", err: service.ErrParentPickupCompleted, status: http.StatusConflict, code: 40900},
		{name: "invalid params", err: service.ErrParentInvalidParams, status: http.StatusUnprocessableEntity, code: 42200},
		{name: "database", err: errors.New("database unavailable"), status: http.StatusInternalServerError, code: 50000},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Request = httptest.NewRequest(http.MethodPost, "/parent/pickup/designate?student_id=1", nil)

			respondParentPickupDesignateError(c, tc.err)

			require.Equal(t, tc.status, w.Code)
			var body struct {
				Code int `json:"code"`
			}
			require.NoError(t, json.Unmarshal(w.Body.Bytes(), &body))
			assert.Equal(t, tc.code, body.Code)
		})
	}
}
