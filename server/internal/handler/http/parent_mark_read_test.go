package handler

import (
	"encoding/json"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/service"
)

// 已读接口的错误出口：不可见/不存在必须 404（不写日志由 service 保证），其余保持 500。
func TestParentMarkNoticeReadErrorMapping(t *testing.T) {
	gin.SetMode(gin.TestMode)
	cases := []struct {
		name   string
		err    error
		status int
		code   int
	}{
		{"not found", service.ErrParentNotFound, 404, 40400},
		{"unknown", assert.AnError, 500, 50000},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			writeParentMarkNoticeReadError(c, tc.err)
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

// pending / is_read 共用容错：true/false 解析，缺省与非法值一律不过滤。
func TestParentParseNoticeBoolQuery(t *testing.T) {
	gin.SetMode(gin.TestMode)
	trueVal, falseVal := true, false
	cases := []struct {
		raw  string
		want *bool
	}{
		{"true", &trueVal},
		{" FALSE ", &falseVal},
		{"", nil},
		{"1", nil},
		{"yes", nil},
	}
	for _, tc := range cases {
		got := parseNoticeBoolQuery(tc.raw)
		if tc.want == nil {
			assert.Nil(t, got, "raw=%q 应不过滤", tc.raw)
			continue
		}
		require.NotNil(t, got, "raw=%q 应解析为 %v", tc.raw, *tc.want)
		assert.Equal(t, *tc.want, *got, "raw=%q", tc.raw)
	}
}
