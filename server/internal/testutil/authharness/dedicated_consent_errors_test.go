package authharness_test

import (
	"errors"
	"testing"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

func TestDedicatedBindConsentFailure(t *testing.T) {
	for _, stage := range []string{"suspend", "transfer", "grant", "get", "read", "create", "read_after_create"} {
		t.Run(stage, func(t *testing.T) {
			h := authharness.New(t)
			g := newDMPLab(t, h).open()
			oid := uniqueOpenID("consent-failure")
			pending := g.pending("teacher", oid)
			inv := g.invite(g.roster("teacher", uniquePhone()).ID)
			const path = "/api/v1/common/consent"
			const name = "test:dedicated_consent_failure"
			want := 503
			hit, firstRead := false, true
			callback := h.DB.Callback().Query()
			before := "gorm:query"
			if stage == "create" {
				callback = h.DB.Callback().Create()
				before = "gorm:create"
			}
			require.NoError(t, callback.Before(before).Register(name, func(tx *gorm.DB) {
				if hit {
					return
				}
				switch stage {
				case "suspend", "transfer", "grant":
					// Pause only the consent write's garden lock, after
					// authentication but before its first database read.
					if _, locked := tx.Statement.Clauses["FOR"]; !locked || tx.Statement.Table != "kindergartens" {
						return
					}
				default:
					if tx.Statement.Table != "miniapp_consents" {
						return
					}
					if stage == "read_after_create" && firstRead {
						firstRead = false
						return
					}
				}
				hit = true
				switch stage {
				case "suspend":
					want = 401
					g.act("suspend", "teacher", "")
				case "transfer":
					want = 401
					other := h.PostJSONWithToken(t, inviteBindPath, pending.Token, map[string]string{"invite_code": inv.Token})
					require.Equal(t, 200, other.Status)
				default:
					_ = tx.AddError(errors.New(bindDiagnostic))
				}
			}))
			defer func() { require.NoError(t, callback.Remove(name)) }()
			var res *authharness.Response
			body := map[string]string{"policy_version": service.CurrentPrivacyPolicyVersion}
			if stage == "get" {
				res = h.Get(t, path, pending.Token)
			} else {
				res = h.PostJSONWithToken(t, path, pending.Token, body)
			}
			require.True(t, hit)
			requireBindFailure(t, res, want, oid, inv.Token)
			var count int64
			require.NoError(t, h.DB.Table("miniapp_consents").Where("kindergarten_id=?", g.kg.ID).Count(&count).Error)
			require.Zero(t, count)
			if want == 503 {
				require.Equal(t, 200, h.PostJSONWithToken(t, path, pending.Token, body).Status)
				require.Equal(t, 200, h.Get(t, path, pending.Token).Status)
			}
		})
	}
}
