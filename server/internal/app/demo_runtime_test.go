//go:build demo

package app

import (
	"crypto/rand"
	"github.com/gin-gonic/gin"
	"kindergarten-server/internal/config"
	"net/http/httptest"
	"testing"
)

func TestLocalIsolation(t *testing.T) {
	var good config.Config
	good.App.HTTPAddr = "127.0.0.1:18342"
	good.Redis.Addr = "127.0.0.1:36342"
	good.MySQL.DSN = "demo_runner@tcp(127.0.0.1:34342)/kindergarten_demo"
	good.WeChat.TeacherAppID, good.WeChat.ParentAppID = "demo_teacher_portrait", "demo_parent_portrait"
	if !localDemoBuild || validateLocalRuntime(&good) != nil {
		t.Fatal("local preview rejected")
	}
	for name, change := range map[string]func(*config.Config){
		"real release directory": func(c *config.Config) { c.Clients.ReleaseDirectory = "registry" },
		"dedicated credentials":  func(c *config.Config) { c.Clients.DedicatedDirectory = "directory" },
		"other environment":      func(c *config.Config) { c.Clients.Environment = "staging" },
		"public HTTP":            func(c *config.Config) { c.App.HTTPAddr = ":8080" },
		"remote redis":           func(c *config.Config) { c.Redis.Addr = "cache:6379" },
		"wrong database":         func(c *config.Config) { c.MySQL.DSN = "demo_runner@tcp(127.0.0.1:34342)/other" },
		"remote database":        func(c *config.Config) { c.MySQL.DSN = "demo_runner@tcp(database:3306)/kindergarten_demo" },
		"role mismatch":          func(c *config.Config) { c.WeChat.ParentAppID = "demo_parent_link" },
		"wechat":                 func(c *config.Config) { c.WeChat.TeacherSecret = rand.Text() },
		"legacy wx":              func(c *config.Config) { c.WeChat.Secret = rand.Text() },
		"storage":                func(c *config.Config) { c.OSS.Endpoint = "example.invalid" },
		"face":                   func(c *config.Config) { c.Face.SecretID = rand.Text() },
	} {
		t.Run(name, func(t *testing.T) {
			bad := good
			change(&bad)
			if validateLocalRuntime(&bad) == nil {
				t.Fatal("unsafe configuration accepted")
			}
		})
	}
}

func TestLocalIsolationEnrollment(t *testing.T) {
	router := gin.New()
	platform := router.Group("/api/v1/platform")
	registerDemo(router, platform, nil)
	dummy := func(c *gin.Context) { c.Status(204) }
	for _, entry := range []struct {
		method, path, url string
		want              int
	}{
		{"POST", "/kindergartens", "/kindergartens", 403},
		{"PUT", "/kindergartens/:id/miniapps", "/kindergartens/3/miniapps", 403},
		{"POST", "/kindergartens/:id/miniapps/actions", "/kindergartens/3/miniapps/actions", 403},
		{"GET", "/kindergartens/:id/miniapps", "/kindergartens/3/miniapps", 204},
		{"GET", "/kindergartens", "/kindergartens", 204},
		{"POST", "/auth/logout", "/auth/logout", 204},
	} {
		platform.Handle(entry.method, entry.path, dummy)
		res := httptest.NewRecorder()
		router.ServeHTTP(res, httptest.NewRequest(entry.method, platform.BasePath()+entry.url, nil))
		if res.Code != entry.want {
			t.Errorf("local %s %s returned %d", entry.method, entry.path, res.Code)
		}
	}
}
