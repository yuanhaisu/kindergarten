package oss

import (
	"net/url"
	"path"
	"strings"
)

// ManagedKey discards all client-supplied signature and image-processing
// parameters. Resolve the host before converting a URL to a storage key.
func (s *Storage) ManagedKey(ref string) (string, bool) {
	ref = strings.TrimSpace(ref)
	if ref == "" || strings.ContainsAny(ref, "#\\\x00\r\n") {
		return "", false
	}
	var key string
	if strings.Contains(ref, "://") {
		if s == nil {
			return "", false
		}
		u, err := url.Parse(ref)
		if err != nil || u.User != nil || (u.Scheme != "https" && u.Scheme != "http") {
			return "", false
		}
		// The V1 SDK escapes key separators. url.Parse decodes once, and
		// the checks below reject traversal and any residual encoding.
		if u.RawPath != "" && strings.NewReplacer("%2F", "/", "%2f", "/").Replace(u.RawPath) != u.Path {
			return "", false
		}
		parsed := s.ParseRef(ref)
		if !parsed.OSS {
			return "", false
		}
		key = parsed.Key
	} else {
		key, _, _ = strings.Cut(ref, "?")
	}
	if key == "" || key == "." || key == ".." || strings.HasPrefix(key, "/") || strings.HasPrefix(key, "../") || path.Clean(key) != key || strings.ContainsAny(key, "%?#:\\\x00\r\n") {
		return "", false
	}
	return key, true
}

// ReservedPrivateRef is a deny-only guard for old shared and public paths.
// Membership, file provenance and a current business relation are still
// required to access these objects. A path prefix can never grant access.
func ReservedPrivateRef(ref string) bool {
	ref = strings.TrimSpace(ref)
	if u, err := url.Parse(ref); err == nil {
		ref = u.Path
	}
	canonical := path.Clean("/" + strings.ReplaceAll(ref, "\\", "/"))
	return strings.HasPrefix(canonical, "/private/")
}

func TrustedAvatar(ref string) bool {
	u, err := url.Parse(ref)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Fragment != "" || u.Port() != "" {
		return false
	}
	host := strings.ToLower(u.Host)
	return host == "qlogo.cn" || strings.HasSuffix(host, ".qlogo.cn") || host == "qpic.cn" || strings.HasSuffix(host, ".qpic.cn")
}
