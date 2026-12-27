package handler

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestPairRequestRejectsAmbiguousWrites(t *testing.T) {
	for _, input := range []string{
		`{"revision":0,"revision":1}`,
		`{"revision":0,"Revision":1}`,
		`{"revision":0,"revi\u017fion":1}`,
		`{"reviſion":1}`,
		`{"teacher":{"name":"one","n\u0061me":"two"}}`,
		`{"teacher":{"name":null}}`,
		`{"teacher":{"secret":"never accepted"}}`,
		`{"revision":1} {}`,
		`{"teacher":{"name":"` + strings.Repeat("x", 4096) + `"}}`,
	} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPut, "/", strings.NewReader(input))
		var r struct {
			Revision uint64 `json:"revision"`
			Teacher  struct {
				Name string `json:"name"`
			} `json:"teacher"`
		}
		require.False(t, readPairRequest(c, &r))
	}
}
