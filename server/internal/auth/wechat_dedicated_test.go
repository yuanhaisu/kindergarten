package auth

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/testutil/fakeredis"
)

const (
	demoTeacher = "wx00000000000a0101"
	demoParent  = "wx00000000000a0102"
)

func installWechatFixture(t *testing.T, dir string, target WeChatTarget, secret string) {
	t.Helper()
	// Go creates TempDir subdirectories with 0777 minus the host umask.
	if runtime.GOOS != "windows" {
		require.NoError(t, os.Chmod(dir, 0700))
	}
	content := fmt.Sprintf(`{"app_id":%q,"role":%q,"version":%d,"secret":%q}`, target.AppID, target.Role, target.Version, secret)
	require.NoError(t, os.WriteFile(filepath.Join(dir, target.AppID+".json"), []byte(content), 0600))
}

// Obtain the same snapshot that the service would store. The verification
// client deliberately has no cache so the client under test starts cold.
func verifiedFixture(t *testing.T, dir, environment string, input WeChatTarget) WeChatTarget {
	t.Helper()
	w := NewWeChatClient("", "", "", "", "trial", nil).WithDedicated(dir, environment)
	stubHTTP(w, `{"access_token":"fixture","expires_in":7200}`)
	target, err := w.VerifyDedicated(context.Background(), input.AppID, input.Role)
	require.NoError(t, err)
	require.Equal(t, input.Version, target.Version)
	require.Equal(t, input.AppID, target.AppID)
	require.Equal(t, input.Role, target.Role)
	return target
}

func TestWeChatErrorsNeverExposeURLOrRawUpstream(t *testing.T) {
	dir := t.TempDir()
	target := WeChatTarget{AppID: demoParent, Role: "parent", Version: 1}
	installWechatFixture(t, dir, target, "fixture-secret")
	target = verifiedFixture(t, dir, "test", target)
	ctx := WithWeChatTarget(context.Background(), target)
	for _, failure := range []string{"transport", "upstream", "redirect", "bad-status", "malformed"} {
		t.Run(failure, func(t *testing.T) {
			w := NewWeChatClient("", "", "", "", "trial", nil).WithDedicated(dir, "test")
			w.client = &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				if r.URL.Host != "api.weixin.qq.com" {
					t.Fatal("redirect should never be followed")
				}
				switch failure {
				case "transport":
					return nil, errors.New("fixture-transport")
				case "redirect":
					resp, _ := wechatFixtureResponse("")
					resp.StatusCode = http.StatusTemporaryRedirect
					resp.Header.Set("Location", "https://example.invalid/")
					return resp, nil
				case "upstream":
					return wechatFixtureResponse(`{"errcode":40029,"errmsg":"fixture-secret fixture-query"}`)
				case "bad-status":
					resp, _ := wechatFixtureResponse(`{"openid":"unexpected"}`)
					resp.StatusCode = http.StatusInternalServerError
					return resp, nil
				default:
					return wechatFixtureResponse(`{"openid":"unexpected"}{}`)
				}
			})}
			_, err := w.Code2Session(ctx, "fixture-query", "parent")
			assert.Error(t, err)
			if failure == "upstream" {
				assert.ErrorIs(t, err, ErrInvalidLoginCode)
			} else {
				assert.NotErrorIs(t, err, ErrInvalidLoginCode)
			}
			assert.NotContains(t, fmt.Sprint(err), "fixture-")
			assert.NotContains(t, fmt.Sprint(err), "https://")
			v, err := w.VerifyDedicated(context.Background(), demoParent, "parent")
			assert.Error(t, err)
			assert.Zero(t, v)
			assert.NotContains(t, fmt.Sprint(err), "fixture-")
			assert.NotContains(t, fmt.Sprint(err), "https://")
		})
	}
}

func TestDedicatedPhoneVerificationBypassesCacheAndIsolatesEnvironment(t *testing.T) {
	dir := t.TempDir()
	target := WeChatTarget{AppID: demoParent, Role: "parent", Version: 7}
	installWechatFixture(t, dir, target, "sample")
	target = verifiedFixture(t, dir, "staging", target)
	ctx := WithWeChatTarget(context.Background(), target)
	w := NewWeChatClient("shared-teacher", "a", "shared-parent", "b", "trial", fakeredis.New(t).Client(t)).WithDedicated(dir, "staging")
	fetches := 0
	var consumed []string
	w.client = &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		q := r.URL.Query()
		switch r.URL.Path {
		case "/cgi-bin/token":
			require.Equal(t, demoParent, q.Get("appid"))
			require.Equal(t, "sample", q.Get("secret"))
			fetches++
			return wechatFixtureResponse(fmt.Sprintf(`{"access_token":"sample-%d","expires_in":7200}`, fetches))
		case "/wxa/business/getuserphonenumber":
			consumed = append(consumed, q.Get("access_token"))
			return wechatFixtureResponse(`{"phone_info":{"purePhoneNumber":"synthetic"}}`)
		default:
			t.Fatalf("unexpected endpoint %s", r.URL.Path)
		}
		return nil, nil
	})}
	for range 2 {
		phone, err := w.GetPhoneNumber(ctx, "sample")
		require.NoError(t, err)
		require.Equal(t, "synthetic", phone.PhoneInfo.PurePhoneNumber)
	}
	require.Equal(t, 1, fetches)
	v, err := w.VerifyDedicated(context.Background(), demoParent, "parent")
	require.NoError(t, err)
	require.Equal(t, target, v)
	require.Equal(t, 2, fetches)
	prod := w.WithDedicated(dir, "production")
	_, err = prod.GetPhoneNumber(ctx, "wrong-environment")
	require.ErrorIs(t, err, ErrDedicatedWeChatUnavailable)
	verifiedProd := verifiedFixture(t, dir, "production", target)
	_, err = prod.GetPhoneNumber(WithWeChatTarget(ctx, verifiedProd), "prod")
	require.NoError(t, err)
	require.Equal(t, 3, fetches)
	target.Version++
	installWechatFixture(t, dir, target, "sample")
	_, err = w.GetPhoneNumber(ctx, "stale")
	require.ErrorIs(t, err, ErrDedicatedWeChatUnavailable)
	target = verifiedFixture(t, dir, "staging", target)
	_, err = w.GetPhoneNumber(WithWeChatTarget(ctx, target), "fresh")
	require.NoError(t, err)
	require.Equal(t, []string{"sample-1", "sample-1", "sample-3", "sample-4"}, consumed)
	_, err = w.GetAccessToken(WithWeChatTarget(ctx, target), "shared-parent", "b")
	require.ErrorIs(t, err, ErrDedicatedWeChatUnavailable)
	_, err = w.GetWXACodeUnlimit(WithWeChatTarget(ctx, target), "scene", "page")
	require.ErrorIs(t, err, ErrDedicatedWeChatUnavailable)
	require.Equal(t, 4, fetches)
}

func TestDedicatedVerificationDistinguishesCredentialRejection(t *testing.T) {
	dir := t.TempDir()
	target := WeChatTarget{AppID: demoParent, Role: "parent", Version: 7}
	installWechatFixture(t, dir, target, "fixture-secret")
	target = verifiedFixture(t, dir, "staging", target)
	for _, tc := range []struct {
		code     int
		rejected bool
	}{{40001, true}, {40125, true}, {40013, true}, {-1, false}, {45009, false}, {40029, false}} {
		w := NewWeChatClient("", "", "", "", "trial", nil).WithDedicated(dir, "staging")
		stubHTTP(w, fmt.Sprintf("{\"errcode\":%d,\"errmsg\":\"fixture-secret\"}", tc.code))
		value, err := w.VerifyDedicated(context.Background(), demoParent, "parent")
		require.Error(t, err)
		require.NotContains(t, err.Error(), "fixture-secret")
		if tc.rejected {
			require.ErrorIs(t, err, ErrDedicatedCredentialRejected)
			require.True(t, target == value, "must identify the exact rejected snapshot")
		} else {
			require.NotErrorIs(t, err, ErrDedicatedCredentialRejected)
			require.Zero(t, value)
		}
	}
}

func wechatFixtureResponse(body string) (*http.Response, error) {
	return &http.Response{
		StatusCode: http.StatusOK,
		Header:     make(http.Header),
		Body:       io.NopCloser(strings.NewReader(body)),
	}, nil
}

func TestDedicatedWrongSnapshotRejectsAllCallsBeforeUpstream(t *testing.T) {
	dir := t.TempDir()
	target := WeChatTarget{AppID: demoParent, Role: "parent", Version: 7}
	installWechatFixture(t, dir, target, "approved")
	w := NewWeChatClient("", "", "", "", "trial", fakeredis.New(t).Client(t)).WithDedicated(dir, "test")
	stubHTTP(w, `{"access_token":"synthetic-old","expires_in":7200}`)
	approved, err := w.VerifyDedicated(context.Background(), demoParent, "parent")
	require.NoError(t, err)
	require.Regexp(t, "^[a-f0-9]{64}$", approved.Fingerprint)
	require.True(t, w.DedicatedReady(approved))
	wire, err := json.Marshal(approved)
	require.NoError(t, err)
	require.NotContains(t, string(wire), approved.Fingerprint)
	require.NotContains(t, fmt.Sprintf("%+v %#v", approved, approved), approved.Fingerprint)

	w.client = &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
		t.Error("unverified target attempted to contact WeChat")
		return nil, errors.New("unexpected")
	})}
	reject := func(client *WeChatClient, stale WeChatTarget) {
		t.Helper()
		ctx := WithWeChatTarget(context.Background(), stale)
		assert.False(t, client.DedicatedReady(stale))
		_, err := client.Code2Session(ctx, "code", "parent")
		assert.ErrorIs(t, err, ErrDedicatedWeChatUnavailable)
		_, err = client.GetPhoneNumber(ctx, "code")
		assert.ErrorIs(t, err, ErrDedicatedWeChatUnavailable)
		_, err = client.GetParentWXACodeUnlimit(ctx, "scene", "page", "trial")
		assert.ErrorIs(t, err, ErrDedicatedWeChatUnavailable)
	}
	reject(w, target) // Version without the verified fingerprint.
	reject(w.WithDedicated(dir, "another-env"), approved)
	// Copying the old fingerprint onto edited registry metadata cannot
	// authorize a different client, role or version using the same secret.
	for _, altered := range []WeChatTarget{
		{AppID: demoTeacher, Role: "parent", Version: 7, Fingerprint: approved.Fingerprint},
		{AppID: demoParent, Role: "teacher", Version: 7, Fingerprint: approved.Fingerprint},
		{AppID: demoParent, Role: "parent", Version: 8, Fingerprint: approved.Fingerprint},
	} {
		installWechatFixture(t, dir, altered, "approved")
		reject(w, altered)
	}
	installWechatFixture(t, dir, target, "different-same-version")
	reject(w, approved)
	// A separate instance with the new file must not reuse the old token,
	// even when its local verification has the same numeric version.
	changed := verifiedFixture(t, dir, "test", target)
	require.NotEqual(t, approved.Fingerprint, changed.Fingerprint)
	w.client = &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		if r.URL.Path == "/cgi-bin/token" {
			require.Equal(t, "different-same-version", r.URL.Query().Get("secret"))
			return wechatFixtureResponse(`{"access_token":"synthetic-new","expires_in":7200}`)
		}
		require.Equal(t, "synthetic-new", r.URL.Query().Get("access_token"))
		return wechatFixtureResponse(`{"phone_info":{"purePhoneNumber":"fixture"}}`)
	})}
	_, err = w.GetPhoneNumber(WithWeChatTarget(context.Background(), changed), "code")
	require.NoError(t, err)
}

// Block the Redis command after the adapter's initial credential check.
type weChatCacheGate struct {
	command string
	started chan struct{}
	release chan struct{}
}

func (g *weChatCacheGate) DialHook(next redis.DialHook) redis.DialHook { return next }
func (g *weChatCacheGate) ProcessPipelineHook(next redis.ProcessPipelineHook) redis.ProcessPipelineHook {
	return next
}
func (g *weChatCacheGate) ProcessHook(next redis.ProcessHook) redis.ProcessHook {
	return func(ctx context.Context, cmd redis.Cmder) error {
		if cmd.Name() == g.command {
			close(g.started)
			select {
			case <-g.release:
			case <-ctx.Done():
				return ctx.Err()
			}
		}
		return next(ctx, cmd)
	}
}

func TestDedicatedRotationDuringCacheIO(t *testing.T) {
	for _, operation := range []string{"verify", "phone", "qr", "cancel", "same-version", "read-miss"} {
		t.Run(operation, func(t *testing.T) {
			dir := t.TempDir()
			target := WeChatTarget{AppID: demoParent, Role: "parent", Version: 7}
			installWechatFixture(t, dir, target, "before")
			target = verifiedFixture(t, dir, "test", target)
			gate := &weChatCacheGate{command: "set", started: make(chan struct{}), release: make(chan struct{})}
			if operation == "read-miss" {
				gate.command = "get"
			}
			rdb := fakeredis.New(t).Client(t)
			rdb.AddHook(gate)
			w := NewWeChatClient("", "", "", "", "trial", rdb).WithDedicated(dir, "test")
			w.client = &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				if operation == "read-miss" || r.URL.Path != "/cgi-bin/token" {
					t.Error("stale credential used after blocked Redis operation")
				}
				return wechatFixtureResponse(`{"access_token":"synthetic-old","expires_in":7200}`)
			})}
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			done := make(chan error, 1)
			go func() {
				var err error
				switch operation {
				case "verify", "cancel", "same-version":
					var snapshot WeChatTarget
					snapshot, err = w.VerifyDedicated(ctx, demoParent, "parent")
					assert.Zero(t, snapshot)
				case "phone", "read-miss":
					_, err = w.GetPhoneNumber(WithWeChatTarget(ctx, target), "code")
				case "qr":
					_, err = w.GetParentWXACodeUnlimit(WithWeChatTarget(ctx, target), "scene", "page", "trial")
				}
				done <- err
			}()
			select {
			case <-gate.started:
			case err := <-done:
				t.Fatalf("did not attempt Redis %s: %v", gate.command, err)
			case <-ctx.Done():
				t.Fatal(ctx.Err())
			}
			if operation == "cancel" {
				cancel()
				require.ErrorIs(t, <-done, context.Canceled)
				return
			}
			rotated := target
			if operation != "same-version" {
				rotated.Version++
			}
			installWechatFixture(t, dir, rotated, "after")
			close(gate.release)
			require.ErrorIs(t, <-done, ErrDedicatedWeChatUnavailable)
		})
	}
}

func TestDedicatedCodesSelectEnvironmentAndApplication(t *testing.T) {
	dir := t.TempDir()
	w := NewWeChatClient("", "", "", "", "trial", fakeredis.New(t).Client(t)).WithDedicated(dir, "staging")
	var apps, versions, consumed []string
	w.client = &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		if r.URL.Path == "/cgi-bin/token" {
			app := r.URL.Query().Get("appid")
			apps = append(apps, app)
			return wechatFixtureResponse(fmt.Sprintf(`{"access_token":"fixture-%s","expires_in":7200}`, app))
		}
		require.Equal(t, "/wxa/getwxacodeunlimit", r.URL.Path)
		var posted struct {
			Env string `json:"env_version"`
		}
		require.NoError(t, json.NewDecoder(r.Body).Decode(&posted))
		versions = append(versions, posted.Env)
		consumed = append(consumed, r.URL.Query().Get("access_token"))
		return wechatFixtureResponse("\x89PNG\r\n\x1a\nfixture")
	})}
	for _, target := range []WeChatTarget{{AppID: demoTeacher, Role: "teacher", Version: 1}, {AppID: demoParent, Role: "parent", Version: 1}, {AppID: "wx00000000000b0102", Role: "parent", Version: 1}} {
		installWechatFixture(t, dir, target, "sample")
		target = verifiedFixture(t, dir, "staging", target)
		ctx := WithWeChatTarget(context.Background(), target)
		if target.Role == "teacher" {
			_, err := w.GetWXACodeUnlimit(ctx, "scene", "pages/index/index")
			require.NoError(t, err)
		} else {
			_, err := w.GetParentWXACodeUnlimit(ctx, "scene", "pages/index/index", "")
			require.NoError(t, err)
		}
	}
	require.Equal(t, []string{demoTeacher, demoParent, "wx00000000000b0102"}, apps)
	require.Equal(t, []string{"trial", "trial", "trial"}, versions)
	require.Equal(t, []string{"fixture-" + demoTeacher, "fixture-" + demoParent, "fixture-wx00000000000b0102"}, consumed)
}

func TestDedicatedCredentialRotationRejectsLateToken(t *testing.T) {
	dir := t.TempDir()
	first := WeChatTarget{AppID: demoParent, Role: "parent", Version: 1}
	next := WeChatTarget{AppID: demoParent, Role: "parent", Version: 2}
	installWechatFixture(t, dir, first, "first")
	first = verifiedFixture(t, dir, "test", first)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	w := NewWeChatClient("", "", "", "", "trial", fakeredis.New(t).Client(t)).WithDedicated(dir, "test")
	started, release := make(chan struct{}), make(chan struct{})
	w.client = &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		q := r.URL.Query()
		if r.URL.Path == "/cgi-bin/token" {
			if q.Get("secret") == "first" {
				close(started)
				select {
				case <-release:
				case <-ctx.Done():
					return nil, ctx.Err()
				}
				return wechatFixtureResponse(`{"access_token":"late","expires_in":7200}`)
			}
			select {
			case <-release:
				return nil, errors.New("fresh token cache unexpectedly missed")
			default:
			}
			return wechatFixtureResponse(`{"access_token":"new","expires_in":7200}`)
		}
		if q.Get("access_token") != "new" {
			return nil, errors.New("unexpected stale token")
		}
		return wechatFixtureResponse(`{"phone_info":{"purePhoneNumber":"fixture"}}`)
	})}
	done := make(chan error, 1)
	go func() {
		_, err := w.GetPhoneNumber(WithWeChatTarget(ctx, first), "before")
		done <- err
	}()
	select {
	case <-started:
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	installWechatFixture(t, dir, next, "second")
	next = verifiedFixture(t, dir, "test", next)
	_, err := w.GetPhoneNumber(WithWeChatTarget(ctx, next), "after")
	require.NoError(t, err)
	close(release)
	require.ErrorIs(t, <-done, ErrDedicatedWeChatUnavailable)
	_, err = w.GetPhoneNumber(WithWeChatTarget(ctx, next), "later")
	require.NoError(t, err)
}

func TestDedicatedSessionUsesOnlyExactTarget(t *testing.T) {
	target := WeChatTarget{AppID: demoTeacher, Role: "teacher", Version: 2}
	ctx := WithWeChatTarget(context.Background(), target)
	w := newTestClient()
	calls := 0
	w.client = &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		calls++
		q := r.URL.Query()
		require.Equal(t, demoTeacher, q.Get("appid"))
		require.Equal(t, "fixture+&", q.Get("secret"))
		require.Equal(t, "abc+&", q.Get("js_code"))
		return wechatFixtureResponse(`{"openid":"teacher-demo"}`)
	})}
	_, err := w.Code2Session(ctx, "abc+&", "teacher")
	require.Error(t, err)
	dir := t.TempDir()
	installWechatFixture(t, dir, target, "fixture+&")
	target = verifiedFixture(t, dir, "test", target)
	ctx = WithWeChatTarget(context.Background(), target)
	w = w.WithDedicated(dir, "test")
	require.True(t, w.DedicatedReady(target))
	user, err := w.Code2Session(ctx, "abc+&", "teacher")
	require.NoError(t, err)
	require.Equal(t, "teacher-demo", user.OpenID)
	_, err = w.Code2Session(ctx, "abc", "parent")
	require.Error(t, err)
	target.Version++
	installWechatFixture(t, dir, target, "replacement")
	_, err = w.Code2Session(ctx, "abc", "teacher")
	require.Error(t, err)
	require.Equal(t, 1, calls)
}

func TestDedicatedReadinessRequiresRestrictedExactCredential(t *testing.T) {
	dir := t.TempDir()
	target := WeChatTarget{AppID: demoParent, Role: "parent", Version: 1}
	w := newTestClient().WithDedicated(dir, "test")
	w.client = &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
		t.Fatal("local readiness must not call WeChat")
		return nil, nil
	})}
	path := filepath.Join(dir, target.AppID+".json")
	installWechatFixture(t, dir, target, "sample")
	target = verifiedFixture(t, dir, "test", target)
	good, err := os.ReadFile(path)
	require.NoError(t, err)
	require.True(t, w.DedicatedReady(target))
	for label, content := range map[string]string{
		"unknown":    strings.Replace(string(good), "{", `{"extra":"x",`, 1),
		"duplicate":  strings.Replace(string(good), "{", `{"version":2,`, 1),
		"case":       strings.Replace(string(good), "secret", "SECRET", 1),
		"trailing":   string(good) + " {}",
		"whitespace": strings.Replace(string(good), "sample", " sample", 1),
		"huge":       string(good) + strings.Repeat(" ", 8192),
		"role":       strings.Replace(string(good), "parent", "teacher", 1),
		"wrongApp":   strings.Replace(string(good), demoParent, demoTeacher, 1),
	} {
		require.NoError(t, os.WriteFile(path, []byte(content), 0600))
		require.False(t, w.DedicatedReady(target), label)
	}
	require.NoError(t, os.WriteFile(path, good, 0600))
	require.False(t, w.WithDedicated(dir, "").DedicatedReady(target))
	require.False(t, w.WithDedicated("relative", "test").DedicatedReady(target))
	for _, bad := range []WeChatTarget{{}, {AppID: "../" + demoParent, Role: "parent", Version: 1}, {AppID: demoParent, Role: "parent"}, {AppID: demoParent, Role: "ambiguous", Version: 1}} {
		require.False(t, w.DedicatedReady(bad))
		_, err := w.Code2Session(WithWeChatTarget(context.Background(), bad), "demo", "parent")
		require.ErrorIs(t, err, ErrDedicatedWeChatUnavailable)
	}
	if runtime.GOOS != "windows" {
		require.NoError(t, os.Chmod(path, 0644))
		require.False(t, w.DedicatedReady(target))
		require.NoError(t, os.Chmod(path, 0700))
		require.False(t, w.DedicatedReady(target))
		require.NoError(t, os.Chmod(path, 0600))
		require.NoError(t, os.Chmod(dir, 0777))
		require.False(t, w.DedicatedReady(target))
		require.NoError(t, os.Chmod(dir, 0700))
		require.NoError(t, os.Rename(path, path+".orig"))
		require.NoError(t, os.Symlink(path+".orig", path))
		require.False(t, w.DedicatedReady(target))
	}
}
