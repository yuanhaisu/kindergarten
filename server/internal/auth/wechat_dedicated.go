package auth

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
)

// WeChatTarget comes from the server-side pairing and credential verification
// records. A target with any missing field must not select shared credentials.
type WeChatTarget struct {
	AppID       string `json:"app_id"`
	Role        string `json:"role"`
	Version     uint64 `json:"version"`
	Fingerprint string `json:"-"`
}

// Keep verification material out of logs, including contexts formatted by fmt.
func (WeChatTarget) String() string          { return "WeChatTarget{redacted}" }
func (target WeChatTarget) GoString() string { return target.String() }

type weChatTargetKey struct{}

// WeChatApplicationID exposes only the selected public app identifier to adapters.
func WeChatApplicationID(ctx context.Context) string {
	target, _ := ctx.Value(weChatTargetKey{}).(WeChatTarget)
	return target.AppID
}

func WithWeChatTarget(ctx context.Context, target WeChatTarget) context.Context {
	return context.WithValue(ctx, weChatTargetKey{}, target)
}

var (
	ErrDedicatedWeChatUnavailable  = errors.New("dedicated WeChat credential unavailable")
	ErrDedicatedCredentialRejected = errors.New("dedicated WeChat credential rejected")
	weChatAppID                    = regexp.MustCompile(`^wx[0-9a-f]{16}$`)
	weChatEnvironment              = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_-]{0,31}$`)
)

// WithDedicated configures a copy; service wiring must use the returned client.
func (w *WeChatClient) WithDedicated(directory, environment string) *WeChatClient {
	next := *w
	next.directory = directory
	next.environment = environment
	return &next
}

type weChatCredential struct {
	WeChatTarget
	Secret string `json:"secret"`
}

const maxWeChatCredentialSize = 4096

func (w *WeChatClient) loadDedicated(appID, role string) (weChatCredential, error) {
	if w == nil || !weChatAppID.MatchString(appID) || (role != "teacher" && role != "parent") ||
		!filepath.IsAbs(w.directory) || !weChatEnvironment.MatchString(w.environment) {
		return weChatCredential{}, ErrDedicatedWeChatUnavailable
	}
	raw, err := readWeChatFile(filepath.Clean(w.directory), appID+".json")
	if err != nil {
		return weChatCredential{}, ErrDedicatedWeChatUnavailable
	}
	// Decode the exact keys, including duplicate detection. encoding/json's
	// default struct decoding folds key case and accepts repeated keys.
	var entry weChatCredential
	fields := map[string]any{"app_id": &entry.AppID, "role": &entry.Role, "version": &entry.Version, "secret": &entry.Secret}
	dec := json.NewDecoder(bytes.NewReader(raw))
	if tok, err := dec.Token(); err != nil || tok != json.Delim('{') {
		return weChatCredential{}, ErrDedicatedWeChatUnavailable
	}
	for dec.More() {
		tok, err := dec.Token()
		k, ok := tok.(string)
		if err != nil || !ok || fields[k] == nil || dec.Decode(fields[k]) != nil {
			return weChatCredential{}, ErrDedicatedWeChatUnavailable
		}
		delete(fields, k)
	}
	if tok, err := dec.Token(); err != nil || tok != json.Delim('}') || len(fields) != 0 {
		return weChatCredential{}, ErrDedicatedWeChatUnavailable
	}
	if _, err := dec.Token(); err != io.EOF || entry.AppID != appID || entry.Role != role || entry.Version == 0 || entry.Secret == "" {
		return weChatCredential{}, ErrDedicatedWeChatUnavailable
	}
	for _, r := range entry.Secret {
		if r < '!' || r > '~' {
			return weChatCredential{}, ErrDedicatedWeChatUnavailable
		}
	}
	// All contextual fields exclude NUL. A verification is specific to the
	// deployment, application, role, revision and exact secret that was tested.
	mac := hmac.New(sha256.New, []byte(entry.Secret))
	_, _ = fmt.Fprintf(mac, "kindergarten/wechat-credential/v1\x00%s\x00%s\x00%s\x00%d", w.environment, entry.AppID, entry.Role, entry.Version)
	entry.Fingerprint = hex.EncodeToString(mac.Sum(nil))
	return entry, nil
}

// Open within the configured directory, reject symbolic links and compare
// file identity before reading. Never return file errors or JSON text.
func readWeChatFile(directory, name string) ([]byte, error) {
	dir, err := os.Lstat(directory)
	if err != nil || !dir.IsDir() || !privateWeChatPath(directory, dir) {
		return nil, ErrDedicatedWeChatUnavailable
	}
	root, err := os.OpenRoot(directory)
	if err != nil {
		return nil, ErrDedicatedWeChatUnavailable
	}
	defer func() { _ = root.Close() }()
	current, err := root.Stat(".")
	if err != nil || !os.SameFile(dir, current) {
		return nil, ErrDedicatedWeChatUnavailable
	}
	info, err := root.Lstat(name)
	if err != nil || !info.Mode().IsRegular() || info.Size() < 1 || info.Size() > maxWeChatCredentialSize {
		return nil, ErrDedicatedWeChatUnavailable
	}
	f, err := root.Open(name)
	if err != nil {
		return nil, ErrDedicatedWeChatUnavailable
	}
	defer func() { _ = f.Close() }()
	opened, err := f.Stat()
	if err != nil || !os.SameFile(info, opened) || !privateWeChatPath(filepath.Join(directory, name), opened) {
		return nil, ErrDedicatedWeChatUnavailable
	}
	raw, err := io.ReadAll(io.LimitReader(f, maxWeChatCredentialSize+1))
	if err != nil || len(raw) > maxWeChatCredentialSize || int64(len(raw)) != opened.Size() {
		return nil, ErrDedicatedWeChatUnavailable
	}
	return raw, nil
}

// DedicatedReady verifies only that the selected file still matches the
// authorized snapshot. It does not publish a version or contact WeChat.
func (w *WeChatClient) DedicatedReady(target WeChatTarget) bool {
	entry, err := w.loadDedicated(target.AppID, target.Role)
	return err == nil && entry.WeChatTarget == target
}

// VerifyDedicated bypasses the cache. On a definitive credential rejection
// only, return the exact failed snapshot for conditional revocation. Neither
// success nor revocation may be committed against a different registration.
func (w *WeChatClient) VerifyDedicated(ctx context.Context, appID, role string) (WeChatTarget, error) {
	entry, err := w.loadDedicated(appID, role)
	if err != nil {
		return WeChatTarget{}, err
	}
	if active, ok := ctx.Value(weChatTargetKey{}).(WeChatTarget); ok && active != entry.WeChatTarget {
		return WeChatTarget{}, ErrDedicatedWeChatUnavailable
	}
	if _, err := w.accessToken(ctx, entry, true); err != nil {
		if errors.Is(err, ErrDedicatedCredentialRejected) {
			return entry.WeChatTarget, err
		}
		return WeChatTarget{}, err
	}
	return entry.WeChatTarget, nil
}

func (w *WeChatClient) checkActive(ctx context.Context, entry weChatCredential) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if entry.Version == 0 {
		return nil
	}
	current, err := w.loadDedicated(entry.AppID, entry.Role)
	if err != nil || current != entry {
		return ErrDedicatedWeChatUnavailable
	}
	return nil
}

func (w *WeChatClient) resolveCredential(ctx context.Context, role string) (weChatCredential, error) {
	target, dedicated := ctx.Value(weChatTargetKey{}).(WeChatTarget)
	if !dedicated {
		id, secret, err := w.credentials(role)
		return weChatCredential{WeChatTarget: WeChatTarget{AppID: id, Role: role}, Secret: secret}, err
	}
	if role != target.Role {
		return weChatCredential{}, ErrDedicatedWeChatUnavailable
	}
	entry, err := w.loadDedicated(target.AppID, target.Role)
	if err != nil || entry.WeChatTarget != target {
		return weChatCredential{}, ErrDedicatedWeChatUnavailable
	}
	return entry, nil
}
