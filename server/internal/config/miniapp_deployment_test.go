package config

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// Render only synthetic inputs. Nothing in the developer's shell may supply a
// real app ID, credential or service address to these fixtures.
func deploymentINI(t *testing.T, vars map[string]string) string {
	t.Helper()
	template, err := os.ReadFile("../../../deploy/config/app.ini.tmpl")
	if err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"WECHAT_APP_ID", "WECHAT_SECRET", "WECHAT_TEACHER_APP_ID", "WECHAT_TEACHER_SECRET", "WECHAT_PARENT_APP_ID", "WECHAT_PARENT_SECRET"} {
		t.Setenv(key, "")
	}
	ini := os.Expand(string(template), func(key string) string { return vars[key] })
	file := filepath.Join(t.TempDir(), "app.ini")
	if err := os.WriteFile(file, []byte(ini), 0600); err != nil {
		t.Fatal(err)
	}
	return file
}

func miniappMount(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	if err := os.Chmod(dir, 0700); err != nil {
		t.Fatal(err)
	}
	return filepath.ToSlash(dir)
}

func TestMiniappDeploymentTemplate(t *testing.T) {
	const keys, records = "/run/kindergarten/credentials", "/run/kindergarten/releases"
	for _, pair := range []struct{ environment, version string }{
		{"production", "release"}, {"staging", "trial"}, {"staging", "develop"},
	} {
		t.Run(pair.version, func(t *testing.T) {
			path := deploymentINI(t, map[string]string{
				"CLIENTS_ENVIRONMENT":         pair.environment,
				"CLIENTS_DEDICATED_DIRECTORY": keys,
				"CLIENTS_RELEASE_DIRECTORY":   records,
				"WECHAT_CODE_ENV_VERSION":     pair.version,
			})
			cfg, err := Load(path)
			if err != nil {
				t.Fatal(err)
			}
			if cfg.Clients.Environment != pair.environment || cfg.Clients.DedicatedDirectory != keys ||
				cfg.Clients.ReleaseDirectory != records || cfg.WeChat != (WeChatConfig{CodeEnvVersion: pair.version}) {
				t.Fatalf("incorrect deployment mapping (environment=%v keys=%v records=%v version=%v)", cfg.Clients.Environment == pair.environment,
					cfg.Clients.DedicatedDirectory == keys, cfg.Clients.ReleaseDirectory == records, cfg.WeChat.CodeEnvVersion == pair.version)
			}
		})
	}
	t.Run("legacy shared staging", func(t *testing.T) {
		path := deploymentINI(t, map[string]string{
			"WECHAT_TEACHER_APP_ID": "teacher-fixture", "WECHAT_TEACHER_SECRET": "dummy-teacher",
			"WECHAT_PARENT_APP_ID": "parent-fixture", "WECHAT_PARENT_SECRET": "dummy-parent",
		})
		cfg, err := Load(path)
		if err != nil {
			t.Fatal(err)
		}
		if cfg.Clients != (ClientConfig{}) || cfg.WeChat.CodeEnvVersion != "release" {
			t.Fatal("legacy defaults changed")
		}
		for _, role := range []string{"teacher", "parent"} {
			id, secret, err := cfg.WeChat.Credential(role)
			if err != nil || id != role+"-fixture" || !strings.HasSuffix(secret, role) {
				t.Fatal("legacy credentials lost")
			}
		}
	})
}

func TestMiniappAPIRejectsEmptyOrMixedDeployment(t *testing.T) {
	for _, tc := range []struct{ name, profile, environment, version string }{
		{"empty production", "production", "", ""},
		{"legacy production", "production", "", "release"},
		{"prod label in INI", "production", "prod", "release"},
		{"staging on prod", "production", "staging", "trial"},
		{"prod on staging", "staging", "production", "release"},
		{"wrong production code", "production", "production", "trial"},
		{"missing production code", "production", "production", ""},
		{"wrong staging code", "staging", "staging", "release"},
		{"missing staging code", "staging", "staging", ""},
		{"unknown deployment", "other", "production", "release"},
		{"dedicated settings in shared", "shared-staging", "staging", "trial"},
		{"unknown environment", "staging", "other", "trial"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			path := deploymentINI(t, map[string]string{
				"CLIENTS_ENVIRONMENT": tc.environment, "WECHAT_CODE_ENV_VERSION": tc.version,
				"CLIENTS_DEDICATED_DIRECTORY": miniappMount(t),
				"CLIENTS_RELEASE_DIRECTORY":   miniappMount(t),
			})
			if _, err := LoadForAPI(path, tc.profile); err == nil {
				t.Fatal("incompatible client environment accepted")
			}
		})
	}
	for _, profile := range []string{"production", "staging"} {
		t.Run(profile, func(t *testing.T) {
			version := "release"
			if profile == "staging" {
				version = "develop"
			}
			path := deploymentINI(t, map[string]string{
				"CLIENTS_ENVIRONMENT": profile, "WECHAT_CODE_ENV_VERSION": version,
				"CLIENTS_DEDICATED_DIRECTORY": miniappMount(t),
				"CLIENTS_RELEASE_DIRECTORY":   miniappMount(t),
			})
			if _, err := LoadForAPI(path, profile); err != nil {
				t.Fatal(err)
			}
			for _, key := range []string{"WECHAT_APP_ID", "WECHAT_SECRET", "WECHAT_TEACHER_APP_ID", "WECHAT_TEACHER_SECRET", "WECHAT_PARENT_APP_ID", "WECHAT_PARENT_SECRET"} {
				t.Run(key, func(t *testing.T) {
					t.Setenv(key, "dummy-secret")
					if _, err := LoadForAPI(path, profile); err == nil || strings.Contains(err.Error(), "dummy-secret") {
						t.Fatal("shared values must be rejected without disclosure")
					}
				})
			}
		})
	}
}

func TestMiniappAPIDirectories(t *testing.T) {
	keys, records := miniappMount(t), miniappMount(t)
	if err := os.Mkdir(keys+"/nested", 0700); err != nil {
		t.Fatal(err)
	}
	file := keys + "/wrong-kind"
	if err := os.WriteFile(file, []byte("dummy"), 0600); err != nil {
		t.Fatal(err)
	}
	cases := map[string][2]string{
		"neither": {}, "no credentials": {"", records}, "no evidence": {keys, ""},
		"credentials not mounted": {keys + "/absent", records}, "evidence not mounted": {keys, records + "/absent"},
		"same": {keys, keys}, "alias": {keys, keys + "/."}, "relative": {"keys", records},
		"nested evidence": {keys, keys + "/nested"}, "nested credentials": {keys + "/nested", keys},
		"regular file": {file, records},
	}
	if runtime.GOOS != "windows" {
		link := records + "-link"
		if err := os.Symlink(records, link); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if err := os.Remove(link); err != nil {
				t.Errorf("remove test symlink: %v", err)
			}
		})
		cases["symlink"] = [2]string{keys, link}
		public := miniappMount(t)
		if err := os.Chmod(public, 0755); err != nil {
			t.Fatal(err)
		}
		cases["permissive credentials"] = [2]string{public, records}
	}
	for name, dirs := range cases {
		t.Run(name, func(t *testing.T) {
			path := deploymentINI(t, map[string]string{
				"CLIENTS_ENVIRONMENT": "production", "WECHAT_CODE_ENV_VERSION": "release",
				"CLIENTS_DEDICATED_DIRECTORY": dirs[0], "CLIENTS_RELEASE_DIRECTORY": dirs[1],
			})
			if _, err := LoadForAPI(path, "production"); err == nil {
				t.Fatal("unsafe mount accepted")
			}
			if _, err := Load(path); err != nil {
				t.Fatal("migrate and seedbase must not need miniapp mounts")
			}
		})
	}
}
