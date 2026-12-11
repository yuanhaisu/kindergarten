package handler

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestParentClassEndpoints_RequireExplicitStudentIDBeforeService(t *testing.T) {
	gin.SetMode(gin.TestMode)
	h := &Handler{}

	for _, endpoint := range []struct {
		name    string
		handler gin.HandlerFunc
	}{
		{name: "info", handler: h.ParentClassInfo},
		{name: "calendar", handler: h.ParentClassCalendar},
	} {
		t.Run(endpoint.name, func(t *testing.T) {
			router := gin.New()
			router.Use(gin.Recovery())
			router.GET("/parent/class/"+endpoint.name, endpoint.handler)

			for _, tc := range []struct {
				name  string
				query string
			}{
				{name: "missing"},
				{name: "empty", query: "?student_id="},
				{name: "malformed", query: "?student_id=abc"},
				{name: "zero", query: "?student_id=0"},
				{name: "negative", query: "?student_id=-1"},
			} {
				t.Run(tc.name, func(t *testing.T) {
					w := httptest.NewRecorder()
					req := httptest.NewRequest(http.MethodGet, "/parent/class/"+endpoint.name+tc.query, nil)
					router.ServeHTTP(w, req)

					require.Equal(t, http.StatusUnprocessableEntity, w.Code)
					var body struct {
						Code int `json:"code"`
					}
					require.NoError(t, json.Unmarshal(w.Body.Bytes(), &body))
					assert.Equal(t, 42200, body.Code)
				})
			}
		})
	}
}
