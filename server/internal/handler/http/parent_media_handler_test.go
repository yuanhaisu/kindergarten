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

func TestParentGrowthAlbum_RejectInvalidMonthPairBeforeService(t *testing.T) {
	gin.SetMode(gin.TestMode)
	h := &Handler{}
	r := gin.New()
	r.GET("/parent/growth/album", h.ParentGrowthAlbum)

	for _, query := range []string{
		"?year=2026",
		"?month=3",
		"?year=abc&month=3",
		"?year=2026&month=13",
		"?year=0&month=3",
		"?year=&month=3",
	} {
		t.Run(query, func(t *testing.T) {
			w := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodGet, "/parent/growth/album"+query, nil)
			r.ServeHTTP(w, req)
			require.Equal(t, http.StatusUnprocessableEntity, w.Code, w.Body.String())
			var body struct {
				Code int `json:"code"`
			}
			require.NoError(t, json.Unmarshal(w.Body.Bytes(), &body))
			assert.Equal(t, 42200, body.Code)
		})
	}
}

func TestParentMediaHandlers_RejectMalformedStudentIDBeforeService(t *testing.T) {
	gin.SetMode(gin.TestMode)
	h := &Handler{}
	r := gin.New()
	r.GET("/parent/growth/album", h.ParentGrowthAlbum)
	r.GET("/parent/class-albums", h.ParentListClassAlbums)
	r.GET("/parent/class-albums/:id", h.ParentGetClassAlbum)

	for _, path := range []string{
		"/parent/growth/album",
		"/parent/class-albums",
		"/parent/class-albums/1",
	} {
		for _, raw := range []string{"", "abc", "0", "-1", "1.0", "1e2"} {
			t.Run(path+"?student_id="+raw, func(t *testing.T) {
				w := httptest.NewRecorder()
				req := httptest.NewRequest(http.MethodGet, path+"?student_id="+raw, nil)
				r.ServeHTTP(w, req)
				require.Equal(t, http.StatusUnprocessableEntity, w.Code, w.Body.String())
				var body struct {
					Code int `json:"code"`
				}
				require.NoError(t, json.Unmarshal(w.Body.Bytes(), &body))
				assert.Equal(t, 42200, body.Code)
			})
		}
	}
}
