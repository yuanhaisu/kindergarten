package app

import (
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/config"
	"kindergarten-server/internal/service"
)

func TestPairProductionRejectsSharedConfigurationBeforeSync(t *testing.T) {
	cfg := &config.Config{}
	cfg.Clients = config.ClientConfig{Environment: "production", DedicatedDirectory: t.TempDir(), ReleaseDirectory: t.TempDir()}
	// Invalid startup configuration must stop before a database connection.
	clients := service.NewConfiguredClientService(nil, cfg)
	for _, shared := range []config.WeChatConfig{
		{TeacherAppID: "fixture-teacher", TeacherSecret: "sample", ParentAppID: "fixture-parent", ParentSecret: "sample"},
		{AppID: "fixture-id"}, {Secret: "sample"}, {ParentSecret: "sample"}, {TeacherAppID: "fixture-id"},
	} {
		shared.CodeEnvVersion = "release"
		cfg.WeChat = shared
		err := syncClientRegistry(clients, cfg)
		require.ErrorContains(t, err, "shared WeChat configuration")
		require.NotContains(t, err.Error(), "fixture")
	}
	cfg.WeChat = config.WeChatConfig{CodeEnvVersion: "trial"}
	require.ErrorContains(t, syncClientRegistry(clients, cfg), "invalid dedicated miniapp")
}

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
