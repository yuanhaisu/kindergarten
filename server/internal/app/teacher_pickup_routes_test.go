package app

import (
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"

	handlerhttp "kindergarten-server/internal/handler/http"
)

func TestTeacherPickupVerificationRoutesRegistered(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	h := &handlerhttp.Handler{}
	registerTeacherRoutes(r.Group("/api/v1/teacher"), h)

	routes := map[string]bool{}
	for _, route := range r.Routes() {
		routes[route.Method+" "+route.Path] = true
	}
	for _, route := range []string{
		"POST /api/v1/teacher/pickup/scan",
		"POST /api/v1/teacher/pickup/verify",
		"POST /api/v1/teacher/pickup/confirm",
		"POST /api/v1/teacher/pickup/verifications/:id/cancel",
	} {
		assert.True(t, routes[route], route)
	}
}
