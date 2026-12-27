package app

import (
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"
	"kindergarten-server/internal/config"
)

func TestDedicatedConfigurationSeparatesCredentialsAndReleaseProofs(t *testing.T) {
	base := t.TempDir()
	cfg := &config.Config{}
	require.False(t, validDedicatedConfig(cfg))
	cfg.Clients = config.ClientConfig{Environment: "staging", DedicatedDirectory: filepath.Join(base, "keys"), ReleaseDirectory: filepath.Join(base, "evidence")}
	cfg.WeChat.CodeEnvVersion = "trial"
	require.True(t, validDedicatedConfig(cfg))
	cfg.WeChat.CodeEnvVersion = "release"
	require.False(t, validDedicatedConfig(cfg))
	cfg.Clients.Environment = "production"
	require.True(t, validDedicatedConfig(cfg))
	cfg.WeChat.CodeEnvVersion = "develop"
	require.False(t, validDedicatedConfig(cfg))
	cfg.WeChat.CodeEnvVersion = "release"
	cfg.Clients.ReleaseDirectory = cfg.Clients.DedicatedDirectory
	require.False(t, validDedicatedConfig(cfg))
	cfg.Clients.ReleaseDirectory = "relative"
	require.False(t, validDedicatedConfig(cfg))
	cfg.Clients.ReleaseDirectory = filepath.Join(base, "evidence")
	cfg.Clients.Environment = "unknown"
	require.False(t, validDedicatedConfig(cfg))
}
