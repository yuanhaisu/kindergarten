package authharness_test

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"testing"

	"github.com/redis/go-redis/v9"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/testutil/authharness"
)

const sourceFailure = "synthetic-private-diagnostic"

func requireSessionFailure(t *testing.T, res *authharness.Response, status int, hidden ...string) {
	t.Helper()
	require.Equal(t, status, res.Status)
	require.Equal(t, status*100, res.EnvelopeCode(t))
	for _, field := range append(hidden, sourceFailure, `"token"`, `"refresh_token"`, `"user"`) {
		require.False(t, strings.Contains(string(res.Body), field), "unexpected session data in error")
	}
}

// Only intercept a standalone read, never a query in the login transaction.
func onSessionQuery(t *testing.T, h *authharness.Harness, table string, run func(*gorm.DB)) {
	t.Helper()
	const name = "test:session_query"
	var hit bool
	require.NoError(t, h.DB.Callback().Query().Before("gorm:query").Register(name, func(tx *gorm.DB) {
		if !hit && tx.Statement.ConnPool == h.DB.Statement.ConnPool && tx.Statement.Table == table {
			hit = true
			run(tx)
		}
	}))
	t.Cleanup(func() {
		require.NoError(t, h.DB.Callback().Query().Remove(name))
		require.True(t, hit, "expected a query on %s", table)
	})
}

func failSessionQuery(tx *gorm.DB) {
	_ = tx.AddError(errors.New(sourceFailure))
}

// Let the fake Redis server commit SET first. This can model a lost reply
// or a revocation committed while the application is waiting for Redis.
type afterRefreshSave func(key string) error

func (afterRefreshSave) DialHook(next redis.DialHook) redis.DialHook { return next }
func (afterRefreshSave) ProcessPipelineHook(next redis.ProcessPipelineHook) redis.ProcessPipelineHook {
	return next
}
func (saved afterRefreshSave) ProcessHook(next redis.ProcessHook) redis.ProcessHook {
	return func(ctx context.Context, cmd redis.Cmder) error {
		err := next(ctx, cmd)
		if err == nil && cmd.Name() == "set" && strings.HasPrefix(cmd.Args()[1].(string), "refresh:") {
			return saved(cmd.Args()[1].(string))
		}
		return err
	}
}

func TestDedicatedSessionRefreshStoreFailure(t *testing.T) {
	for _, stage := range []string{"consume", "login_save", "renew_save"} {
		t.Run(stage, func(t *testing.T) {
			h := authharness.New(t)
			g := newDMPLab(t, h).open()
			oid := uniqueOpenID("store")
			seedMember(t, h, g.app("parent"), oid)
			var token string
			if stage != "login_save" {
				token = g.login("parent", oid).RefreshToken
			}
			if stage == "consume" {
				// EXISTS still succeeds. GETDEL fails before deletion.
				h.Redis.SetFailWrites(true)
				requireSessionFailure(t, refreshRequest(t, h, token), 503, token)
				h.Redis.SetFailWrites(false)
				refreshOK(t, h, token)
				requireSessionFailure(t, refreshRequest(t, h, token), 401)
				return
			}
			var saved bool
			h.RedisClient.AddHook(afterRefreshSave(func(string) error {
				saved = true
				return errors.New(sourceFailure)
			}))
			var res *authharness.Response
			if stage == "login_save" {
				res = h.PostJSON(t, "/api/v1/auth/login/wechat", g.credentials("parent", oid))
			} else {
				res = refreshRequest(t, h, token)
				requireSessionFailure(t, refreshRequest(t, h, token), 401)
			}
			require.True(t, saved)
			requireSessionFailure(t, res, 503, oid)
			require.Zero(t, h.Redis.CountPrefix("refresh:"))
		})
	}
}

func TestDedicatedSessionUndeliveredRefreshCleanup(t *testing.T) {
	for _, cause := range []string{"lost_reply", "renew", "revoked", "already_missing"} {
		t.Run(cause, func(t *testing.T) {
			h := authharness.New(t)
			g := newDMPLab(t, h).open()
			app, oid := g.app("teacher"), uniqueOpenID("cleanup")
			u := seedMember(t, h, app, oid, memberRole{"teacher", g.kg})
			member := g.member(u.ID, "teacher", uniquePhone())
			var old, pending string
			if cause == "renew" {
				old = g.login("teacher", oid).RefreshToken
			}
			wantStatus, wantWarnings := 503, 1
			if cause == "revoked" {
				wantStatus = 401
			} else if cause == "already_missing" {
				wantWarnings = 0
			}
			h.RedisClient.AddHook(afterRefreshSave(func(key string) error {
				pending = strings.TrimPrefix(key, "refresh:")
				if cause == "already_missing" {
					n, err := h.RedisClient.Del(context.Background(), key).Result()
					require.NoError(t, err)
					require.EqualValues(t, 1, n)
				} else {
					h.Redis.SetFailWrites(true) // GETDEL fails after the new grant was stored.
				}
				if cause == "revoked" {
					return h.DB.Model(member).Update("auth_version", member.AuthVersion+1).Error
				}
				return errors.New(sourceFailure)
			}))
			logs := captureLogs(t)
			var res *authharness.Response
			input := old
			if old != "" {
				res = refreshRequest(t, h, old)
			} else {
				req := g.credentials("teacher", oid)
				input = req["code"].(string)
				res = h.PostJSON(t, "/api/v1/auth/login/wechat", req)
			}
			h.Redis.SetFailWrites(false)
			require.NotEmpty(t, pending)
			requireSessionFailure(t, res, wantStatus, input, pending, oid, app, "simulated getdel failure")
			if old != "" {
				requireSessionFailure(t, refreshRequest(t, h, old), 401, old)
			}
			if exists, ttl := h.Redis.Exists("refresh:" + pending); exists {
				require.Positive(t, ttl, "an undelivered grant must expire even during an outage")
			}
			logs.mu.Lock()
			defer logs.mu.Unlock()
			warnings := 0
			for _, record := range logs.records {
				if record.Level == slog.LevelWarn && record.Message == "undelivered refresh cleanup failed" {
					require.Zero(t, record.NumAttrs())
					warnings++
				}
				for _, private := range []string{input, pending, oid, app, sourceFailure, "simulated getdel failure"} {
					require.False(t, strings.Contains(record.Message, private))
					record.Attrs(func(a slog.Attr) bool {
						require.False(t, strings.Contains(a.String(), private))
						return true
					})
				}
			}
			require.Equal(t, wantWarnings, warnings)
		})
	}
}

func TestDedicatedSessionLoginRegistryFailure(t *testing.T) {
	h := authharness.New(t)
	g := newDMPLab(t, h).open()
	req := g.credentials("teacher", uniqueOpenID("lookup"))
	const path = "/api/v1/auth/login/wechat"
	onSessionQuery(t, h, "clients", failSessionQuery)
	requireSessionFailure(t, h.PostJSON(t, path, req), 503, req["code"].(string))

	req["kindergarten_id"] = g.kg.ID + 1
	requireSessionFailure(t, h.PostJSON(t, path, req), 403)
	req["kindergarten_id"] = g.kg.ID
	req["app_id"] = uniqueAppID("unknown")
	requireSessionFailure(t, h.PostJSON(t, path, req), 403)
	require.Empty(t, h.WeChat.Calls())
	require.Zero(t, h.Redis.CountPrefix("refresh:"))
}

func TestDedicatedSessionLoginBeforeIssue(t *testing.T) {
	for _, stage := range []string{"unbind", "user_identities", "user_roles", "kindergartens"} {
		t.Run(stage, func(t *testing.T) {
			h := authharness.New(t)
			g := newDMPLab(t, h).open()
			oid := uniqueOpenID("committed")
			app := g.app("teacher")
			u := seedMember(t, h, app, oid, memberRole{"teacher", g.kg})
			g.member(u.ID, "teacher", uniquePhone())
			want := 503
			if stage == "unbind" {
				want = 409
				onSessionQuery(t, h, "user_identities", func(*gorm.DB) {
					r := h.DB.Where("user_id=? AND app_id=?", u.ID, app).Delete(&domain.UserIdentity{})
					require.NoError(t, r.Error)
					require.EqualValues(t, 1, r.RowsAffected)
				})
			} else {
				onSessionQuery(t, h, stage, failSessionQuery)
			}
			req := g.credentials("teacher", oid)
			res := h.PostJSON(t, "/api/v1/auth/login/wechat", req)
			requireSessionFailure(t, res, want, oid, req["code"].(string))
			require.Zero(t, h.Redis.CountPrefix("refresh:"))
		})
	}
}

func TestDedicatedSessionLoginAfterRefreshSave(t *testing.T) {
	for _, tc := range []struct {
		stage string
		want  int
	}{{"suspend", 403}, {"revoked", 401}, {"unavailable", 503}} {
		t.Run(tc.stage, func(t *testing.T) {
			h := authharness.New(t)
			g := newDMPLab(t, h).open()
			oid := uniqueOpenID("late")
			u := seedMember(t, h, g.app("teacher"), oid, memberRole{"teacher", g.kg})
			member := g.member(u.ID, "teacher", uniquePhone())
			var saved bool
			h.RedisClient.AddHook(afterRefreshSave(func(string) error {
				saved = true
				require.Equal(t, 1, h.Redis.CountPrefix("refresh:"))
				switch tc.stage {
				case "suspend":
					g.act("suspend", "teacher", "")
				case "revoked":
					require.NoError(t, h.DB.Model(member).Update("auth_version", member.AuthVersion+1).Error)
				case "unavailable":
					delete(g.keys, g.app("teacher"))
				}
				return nil
			}))
			req := g.credentials("teacher", oid)
			res := h.PostJSON(t, "/api/v1/auth/login/wechat", req)
			require.True(t, saved)
			require.Zero(t, h.Redis.CountPrefix("refresh:"))
			requireSessionFailure(t, res, tc.want, oid, req["code"].(string))
		})
	}
}

func TestDedicatedSessionRefreshSourceFailure(t *testing.T) {
	for _, table := range []string{"users", "user_roles", "clients", "user_identities", "kindergartens", "missing_identity"} {
		t.Run(table, func(t *testing.T) {
			h := authharness.New(t)
			g := newDMPLab(t, h).open()
			oid := uniqueOpenID("renew")
			app := g.app("teacher")
			u := seedMember(t, h, app, oid, memberRole{"teacher", g.kg})
			g.member(u.ID, "teacher", uniquePhone())
			token := g.login("teacher", oid).RefreshToken
			if table == "missing_identity" {
				h.HardDelete(t, &domain.UserIdentity{}, "user_id=? AND app_id=?", u.ID, app)
				requireSessionFailure(t, refreshRequest(t, h, token), 401, oid, token)
				require.Zero(t, h.Redis.CountPrefix("refresh:"))
				return
			}
			logs := captureLogs(t)
			onSessionQuery(t, h, table, failSessionQuery)
			requireSessionFailure(t, refreshRequest(t, h, token), 503, oid, token)
			// GETDEL succeeded. Never restore a consumed token after a lookup failure.
			requireSessionFailure(t, refreshRequest(t, h, token), 401)
			require.Zero(t, h.Redis.CountPrefix("refresh:"))
			logs.mu.Lock()
			defer logs.mu.Unlock()
			for _, record := range logs.records {
				require.NotContains(t, record.Message, sourceFailure)
				record.Attrs(func(a slog.Attr) bool {
					require.NotContains(t, a.String(), sourceFailure)
					return true
				})
			}
		})
	}
}
