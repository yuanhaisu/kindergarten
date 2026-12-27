//go:build demo

package app

import (
	"net"
	"strconv"
	"strings"

	"github.com/go-sql-driver/mysql"
	"kindergarten-server/internal/config"
	"kindergarten-server/internal/demo"
)

// This build is the offline operator preview only. Device acceptance uses the
// normal application and the delivery team's isolated registration process.
const localDemoBuild = true

func loopbackPort(addr string) bool {
	host, port, err := net.SplitHostPort(addr)
	n, e := strconv.ParseUint(port, 10, 16)
	return err == nil && e == nil && n > 0 && net.ParseIP(host).IsLoopback()
}

func validateLocalRuntime(cfg *config.Config) error {
	if cfg == nil || !loopbackPort(cfg.App.HTTPAddr) || !loopbackPort(cfg.Redis.Addr) {
		return demo.ErrGuard
	}
	if cfg.Clients.Environment != "" || cfg.Clients.DedicatedDirectory != "" || cfg.Clients.ReleaseDirectory != "" {
		return demo.ErrGuard
	}
	ds, err := mysql.ParseDSN(cfg.MySQL.DSN)
	if err != nil || ds.Net != "tcp" || !loopbackPort(ds.Addr) || ds.User != "demo_runner" || ds.DBName != "kindergarten_demo" {
		return demo.ErrGuard
	}
	w, o, f := cfg.WeChat, cfg.OSS, cfg.Face
	key := strings.TrimPrefix(w.TeacherAppID, "demo_teacher_")
	switch key {
	case "standard", "link", "taoyuan", "portrait":
	default:
		return demo.ErrGuard
	}
	if w.TeacherAppID != "demo_teacher_"+key || w.ParentAppID != "demo_parent_"+key ||
		w.TeacherSecret != "" || w.ParentSecret != "" || w.AppID != "" || w.Secret != "" ||
		o.Endpoint != "" || o.BucketName != "" || o.AccessKeyID != "" || o.AccessKeySecret != "" ||
		f.Enabled || (f.Provider != "" && f.Provider != "mock") || f.SecretID != "" || f.SecretKey != "" {
		return demo.ErrGuard
	}
	return nil
}
