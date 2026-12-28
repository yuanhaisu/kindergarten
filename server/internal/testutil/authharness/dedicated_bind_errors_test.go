package authharness_test

import (
	"errors"
	"testing"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

const bindDiagnostic = "synthetic-bind-diagnostic"

func requireBindFailure(t *testing.T, res *authharness.Response, status int, hidden ...string) {
	t.Helper()
	require.Equal(t, status, res.Status)
	require.Equal(t, status*100, res.EnvelopeCode(t))
	for _, value := range append(hidden, bindDiagnostic, `"token"`, `"refresh_token"`, `"user"`) {
		require.NotContains(t, string(res.Body), value)
	}
}

// The entry-point lookup and the post-commit reads run outside the
// authentication and transfer transactions. Fail exactly one such read.
func onBindRead(t *testing.T, h *authharness.Harness, table string, run func(*gorm.DB)) {
	t.Helper()
	const name = "test:dedicated_bind_read"
	hit := false
	require.NoError(t, h.DB.Callback().Query().Before("gorm:query").Register(name, func(tx *gorm.DB) {
		if !hit && tx.Statement.Table == table && tx.Statement.ConnPool == h.DB.Statement.ConnPool {
			hit = true
			run(tx)
		}
	}))
	t.Cleanup(func() {
		require.NoError(t, h.DB.Callback().Query().Remove(name))
		require.True(t, hit, "expected a read on %s", table)
	})
}

func TestDedicatedBindReadFailureAndRecovery(t *testing.T) {
	for _, role := range []string{"teacher", "parent"} {
		for _, table := range []string{"clients", "users", "user_identities"} {
			t.Run(role+"/"+table, func(t *testing.T) {
				h := authharness.New(t)
				g := newDMPLab(t, h).open()
				phone, oid := uniquePhone(), uniqueOpenID("recovery")
				target := g.roster(role, phone)
				p := g.pending(role, oid)
				var inv *domain.TeacherInvitation
				path, action, code := phoneBindPath, "bind_parent_phone", uniqueCode("phone")
				body := map[string]string{"wx_phone_code": code}
				if role == "parent" {
					h.WeChat.StubAppPhone(g.app(role), code, phone)
				} else {
					inv = g.invite(target.ID)
					path, action, code = inviteBindPath, "bind_invite", inv.Token
					body = map[string]string{"invite_code": code}
				}
				calls := len(h.WeChat.Calls())
				refresh := h.Redis.CountPrefix("refresh:")
				assertEffects := func(committed int) {
					t.Helper()
					var receipts int64
					require.NoError(t, h.DB.Table("miniapp_bindings").Where("kindergarten_id=? AND source_user_id=? AND target_user_id=?", g.kg.ID, p.User.ID, target.ID).Count(&receipts).Error)
					require.EqualValues(t, committed, receipts)
					g.assertAudit(target.ID, action, committed, code, phone, oid)
					if inv == nil {
						require.Len(t, h.WeChat.Calls(), calls+committed)
						return
					}
					require.NoError(t, h.DB.First(inv, inv.ID).Error)
					if committed == 0 {
						require.EqualValues(t, domain.TeacherInvitationPending, inv.Status)
					} else {
						require.EqualValues(t, domain.TeacherInvitationUsed, inv.Status)
					}
				}
				onBindRead(t, h, table, func(tx *gorm.DB) {
					_ = tx.AddError(errors.New(bindDiagnostic))
				})
				failed := h.PostJSONWithToken(t, path, p.Token, body)
				requireBindFailure(t, failed, 503, code, phone, oid)
				require.Equal(t, refresh, h.Redis.CountPrefix("refresh:"))
				if table == "clients" {
					assertEffects(0)
				} else {
					assertEffects(1)
				}
				retry := h.PostJSONWithToken(t, path, p.Token, body)
				require.Equal(t, 200, retry.Status)
				var login service.LoginResult
				retry.DecodeData(t, &login)
				require.Equal(t, target.ID, login.User.ID)
				require.Equal(t, 200, h.Get(t, "/api/v1/common/user/profile", login.Token).Status)
				assertEffects(1)
			})
		}
	}
}

func TestDedicatedBindReadRevocation(t *testing.T) {
	for _, stage := range []string{"disabled_client", "missing_user", "missing_identity", "changed_openid"} {
		t.Run(stage, func(t *testing.T) {
			h := authharness.New(t)
			g := newDMPLab(t, h).open()
			phone, oid := uniquePhone(), uniqueOpenID("revoked")
			uid := g.roster("parent", phone).ID
			p := g.pending("parent", oid)
			app := g.app("parent")
			calls := len(h.WeChat.Calls())
			refresh := h.Redis.CountPrefix("refresh:")
			want, committed := 401, 1
			switch stage {
			case "disabled_client":
				want, committed = 403, 0
				onBindRead(t, h, "clients", func(*gorm.DB) {
					require.NoError(t, h.DB.Model(&domain.Client{}).Where("app_id=?", app).Update("status", domain.ClientStatusDisabled).Error)
				})
			case "missing_user":
				onBindRead(t, h, "users", func(*gorm.DB) {
					require.NoError(t, h.DB.Delete(&domain.User{}, uid).Error)
				})
			default:
				onBindRead(t, h, "user_identities", func(*gorm.DB) {
					q := h.DB.Where("user_id=? AND app_id=?", uid, app)
					if stage == "missing_identity" {
						require.NoError(t, q.Delete(&domain.UserIdentity{}).Error)
					} else {
						require.NoError(t, q.Model(&domain.UserIdentity{}).Update("open_id", uniqueOpenID("changed")).Error)
					}
				})
			}
			requireBindFailure(t, g.claimPhone(p.Token, phone), want, oid, phone)
			require.Len(t, h.WeChat.Calls(), calls+committed)
			require.Equal(t, refresh, h.Redis.CountPrefix("refresh:"))
			g.assertAudit(uid, "bind_parent_phone", committed)
		})
	}
}
