package handler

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

func TestTeacherPickupVerificationErrorMapping(t *testing.T) {
	gin.SetMode(gin.TestMode)
	cases := []struct {
		name   string
		err    error
		status int
		code   int
	}{
		{name: "unauthorized", err: service.ErrTeacherAuthorizationInvalid, status: http.StatusForbidden, code: 40310},
		{name: "invalid qr", err: service.ErrTeacherInvalidQRCode, status: http.StatusUnprocessableEntity, code: 42210},
		{name: "expired", err: service.ErrTeacherVerificationExpired, status: http.StatusConflict, code: 40910},
		{name: "cancelled", err: service.ErrTeacherVerificationCancelled, status: http.StatusConflict, code: 40911},
		{name: "confirmed", err: service.ErrTeacherVerificationConfirmed, status: http.StatusConflict, code: 40912},
		{name: "in progress", err: service.ErrTeacherVerificationInProgress, status: http.StatusConflict, code: 40913},
		{name: "not found", err: service.ErrTeacherNotFound, status: http.StatusNotFound, code: 40400},
		{name: "invalid params", err: service.ErrTeacherInvalidParams, status: http.StatusUnprocessableEntity, code: 42200},
		{name: "remark required", err: service.ErrTeacherRemarkRequired, status: http.StatusUnprocessableEntity, code: 42220},
		{name: "database", err: errors.New("database unavailable"), status: http.StatusInternalServerError, code: 50000},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Request = httptest.NewRequest(http.MethodPost, "/teacher/pickup/verify", nil)

			teacherPickupVerificationErr(c, tc.err, "核验失败")

			require.Equal(t, tc.status, w.Code)
			var body struct {
				Code    int    `json:"code"`
				Message string `json:"message"`
				Data    any    `json:"data"`
			}
			require.NoError(t, json.Unmarshal(w.Body.Bytes(), &body))
			assert.Equal(t, tc.code, body.Code)
			assert.Nil(t, body.Data)
			assert.NotContains(t, body.Message, "奶奶")
			assert.NotContains(t, body.Message, "张三")
		})
	}
}
