package handler

// 接送接口的孩子上下文前置校验：删除授权人必须显式带 student_id，
// 显式传入的 student_id 必须是合法数字。两者都在触达 service 之前返回，
// 零值 Handler 即可覆盖（避免为了让服务层返回 422 而构造整条依赖链）。

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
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
