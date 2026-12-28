package config

import "syscall"

func readOnlyMiniappMount(path string) bool {
	// A read-only directory mode is insufficient when running as root. Check
	// the kernel's ST_RDONLY flag for this mount as well as read/search access.
	const stReadOnly = 1
	var stat syscall.Statfs_t
	return syscall.Statfs(path, &stat) == nil && stat.Flags&stReadOnly != 0 &&
		syscall.Access(path, 4|1) == nil
}
