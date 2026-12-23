package main

import (
	"testing"

	"kindergarten-server/internal/config"
)

func TestLaunchDisablesFaceRecognition(t *testing.T) {
	for _, provider := range []string{"mock", "tencent"} {
		for _, enabled := range []bool{true, false} {
			cfg := &config.Config{Face: config.FaceConfig{Enabled: enabled, Provider: provider}}
			applyLaunchPolicy(cfg)
			if cfg.Face.Enabled || cfg.Face.Provider != provider {
				t.Fatal("launch must disable enrollment and search while preserving the deletion provider")
			}
		}
	}
}
