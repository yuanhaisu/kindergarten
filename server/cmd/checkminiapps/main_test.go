package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestPreflightMatchesScriptTargetAndMountedProfile(t *testing.T) {
	for _, key := range []string{"WECHAT_APP_ID", "WECHAT_SECRET", "WECHAT_TEACHER_APP_ID", "WECHAT_TEACHER_SECRET", "WECHAT_PARENT_APP_ID", "WECHAT_PARENT_SECRET"} {
		t.Setenv(key, "")
	}
	keys, records := t.TempDir(), t.TempDir()
	for _, dir := range []string{keys, records} {
		if err := os.Chmod(dir, 0700); err != nil {
			t.Fatal(err)
		}
	}
	mounts := "dedicated_directory = `" + filepath.ToSlash(keys) + "`\nrelease_directory = `" + filepath.ToSlash(records) + "`\n"
	prod := "[wechat]\ncode_env_version=release\n[clients]\nenvironment=production\n" + mounts
	staging := "[wechat]\ncode_env_version=trial\n[clients]\nenvironment=staging\n" + mounts
	shared := "[wechat]\nteacher_app_id=dummy-teacher\nparent_app_id=dummy-parent\n"
	for _, tc := range []struct {
		name, target, profile, content string
		allow                          bool
	}{
		{"production", "prod", "production", prod, true},
		{"trial", "staging", "staging", staging, true},
		{"legacy staging", "staging", "shared-staging", shared, true},
		{"missing compose profile", "prod", "", prod, false},
		{"missing client configuration", "prod", "production", "", false},
		{"shared compose on production host", "prod", "shared-staging", shared, false},
		{"dedicated staging on production host", "prod", "staging", staging, false},
		{"production compose on staging host", "staging", "production", prod, false},
		{"missing staging override", "staging", "shared-staging", staging, false},
		{"stale staging ini", "staging", "staging", shared, false},
		{"unknown target", "other", "production", prod, false},
		{"invalid config", "prod", "production", "dummy-secret", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "app.ini")
			if err := os.WriteFile(path, []byte(tc.content), 0600); err != nil {
				t.Fatal(err)
			}
			if preflight(path, tc.target, tc.profile) != tc.allow {
				t.Fatal("wrong target or configuration decision")
			}
		})
	}
}
