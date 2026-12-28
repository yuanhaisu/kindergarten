//go:build !linux

package config

// The deployed container contract is Linux-only. Local development uses
// its own configuration path and does not assert a Linux mount policy.
func readOnlyMiniappMount(string) bool { return false }
