package config

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

const (
	MiniappProfileEnv = "KINDERGARTEN_MINIAPP_PROFILE"
	ContainerConfig   = "/etc/kindergarten/app.ini"
	credentialMount   = "/run/kindergarten/credentials"
	releaseMount      = "/run/kindergarten/releases"
)

var errMiniappDeployment = errors.New("invalid miniapp deployment profile, environment, credentials or code version")

// LoadForAPI is shared by the API and its offline preflight. Migrations and
// seed commands deliberately keep using Load and have no access to these mounts.
func LoadForAPI(path, profile string) (*Config, error) {
	if profile == "" && path == ContainerConfig {
		return nil, errMiniappDeployment
	}
	cfg, err := load(path, profile)
	if err != nil {
		// INI syntax errors can contain a line from the supplied configuration.
		return nil, errMiniappDeployment
	}
	if path == ContainerConfig && profile != "shared-staging" &&
		(cfg.Clients.DedicatedDirectory != credentialMount || cfg.Clients.ReleaseDirectory != releaseMount ||
			!readOnlyMiniappMount(credentialMount) || !readOnlyMiniappMount(releaseMount)) {
		return nil, errMiniappDeployment
	}
	return cfg, nil
}

func (c *Config) validateMiniapps(profile string, explicitCodeVersion bool) error {
	clients, wx := c.Clients, c.WeChat
	switch profile {
	case "shared-staging":
		if clients.Environment != "" || clients.DedicatedDirectory != "" || clients.ReleaseDirectory != "" {
			return errMiniappDeployment
		}
		return nil
	case "production":
		if wx.CodeEnvVersion != "release" {
			return errMiniappDeployment
		}
	case "staging":
		if wx.CodeEnvVersion != "trial" && wx.CodeEnvVersion != "develop" {
			return errMiniappDeployment
		}
	default:
		return errMiniappDeployment
	}
	if !explicitCodeVersion || clients.Environment != profile ||
		wx != (WeChatConfig{CodeEnvVersion: wx.CodeEnvVersion}) ||
		!separateMiniappDirectories(clients.DedicatedDirectory, clients.ReleaseDirectory) {
		return errMiniappDeployment
	}
	return nil
}

// Check the mounts, never enumerate files here. One bad application's record
// must not prevent the other kindergartens from starting.
func separateMiniappDirectories(keys, records string) bool {
	var mounts [2]os.FileInfo
	for i, dir := range []string{keys, records} {
		if !filepath.IsAbs(dir) || filepath.Clean(dir) != filepath.FromSlash(dir) {
			return false
		}
		info, err := os.Lstat(dir)
		if err != nil || !info.IsDir() {
			return false
		}
		if runtime.GOOS != "windows" && info.Mode().Perm() != 0500 && info.Mode().Perm() != 0700 {
			return false
		}
		mounts[i] = info
	}
	if os.SameFile(mounts[0], mounts[1]) {
		return false
	}
	keys = filepath.Clean(keys) + string(os.PathSeparator)
	records = filepath.Clean(records) + string(os.PathSeparator)
	if runtime.GOOS == "windows" {
		keys, records = strings.ToLower(keys), strings.ToLower(records)
	}
	return !strings.HasPrefix(keys, records) && !strings.HasPrefix(records, keys)
}
