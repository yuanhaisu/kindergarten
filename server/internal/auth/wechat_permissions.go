//go:build !windows

package auth

import "os"

func privateWeChatPath(_ string, info os.FileInfo) bool {
	mode := info.Mode().Perm()
	if info.IsDir() {
		return mode == 0700 || mode == 0500
	}
	return mode == 0600 || mode == 0400
}
