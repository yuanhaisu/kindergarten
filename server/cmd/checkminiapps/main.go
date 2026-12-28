// Command checkminiapps only reads the API deployment profile and local mounts.
// Use a separate executable so older images cannot ignore an unknown flag and
// start a second API (and its background workers) in place of a preflight.
package main

import (
	"fmt"
	"os"

	"kindergarten-server/internal/config"
)

func main() {
	path := os.Getenv("CONFIG_PATH")
	if len(os.Args) != 2 || path != config.ContainerConfig ||
		!preflight(path, os.Args[1], os.Getenv(config.MiniappProfileEnv)) {
		fmt.Fprintln(os.Stderr, "miniapp deployment preflight failed")
		os.Exit(1)
	}
}

func preflight(path, target, profile string) bool {
	switch target {
	case "prod":
		if profile != "production" {
			return false
		}
	case "staging":
		if profile != "shared-staging" && profile != "staging" {
			return false
		}
	default:
		return false
	}
	_, err := config.LoadForAPI(path, profile)
	return err == nil
}
