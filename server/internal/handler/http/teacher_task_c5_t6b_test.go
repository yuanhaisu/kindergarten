package handler

import (
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
)

func TestTeacherTaskC5T6BFilterPrecedence(t *testing.T) {
	gin.SetMode(gin.TestMode)
	cases := []struct {
		name string
		url  string
		want string
	}{
		{name: "new filter wins", url: "/teacher/tasks?filter=pending&status=ended", want: "pending"},
		{name: "legacy status remains", url: "/teacher/tasks?status=active", want: "active"},
		{name: "unknown new filter does not fall back", url: "/teacher/tasks?filter=unknown&status=ended", want: "unknown"},
		{name: "empty new filter means all", url: "/teacher/tasks?filter=&status=ended", want: ""},
		{name: "missing means all", url: "/teacher/tasks", want: ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest("GET", tc.url, nil)
			assert.Equal(t, tc.want, teacherTaskListFilter(c))
		})
	}
}
