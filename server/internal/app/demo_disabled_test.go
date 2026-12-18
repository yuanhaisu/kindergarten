//go:build !demo

package app

import (
	"github.com/gin-gonic/gin"
	"testing"
)

func TestNormalBuildExcludesDemo(t *testing.T) {
	engine := gin.New()
	registerDemo(engine, engine.Group("/api/v1/platform"), nil)
	if len(engine.Routes()) != 0 {
		t.Fatal("demo route in standard build")
	}
}
