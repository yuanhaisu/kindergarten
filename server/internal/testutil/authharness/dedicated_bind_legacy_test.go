package authharness_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/testutil/authharness"
)

func (g *dmpGarden) claimPhone(token, phone string) *authharness.Response {
	g.t.Helper()
	code := uniqueCode("history")
	g.h.WeChat.StubAppPhone(g.app("parent"), code, phone)
	return g.h.PostJSONWithToken(g.t, phoneBindPath, token, map[string]string{"wx_phone_code": code})
}

// TC-DMP-0011. The roster can change while WeChat verifies a number.
// Only a second unresolved parent in this garden makes the claim ambiguous.
func TestDedicatedBindParentRechecksLegacyPhone(t *testing.T) {
	for _, scenario := range []string{"unresolved", "reviewed", "teacher", "other_garden"} {
		t.Run(scenario, func(t *testing.T) {
			h := authharness.New(t)
			lab := newDMPLab(t, h)
			g := lab.open()
			kg := g.kg
			if scenario == "other_garden" {
				kg = lab.open().kg
			}
			phone, oid := uniquePhone(), uniqueOpenID("legacy-bind")
			target := g.roster("parent", phone)
			pending := g.pending("parent", oid)
			t.Cleanup(func() {
				h.HardDelete(t, &domain.OperationLog{}, "kindergarten_id=?", g.kg.ID)
				require.NoError(t, h.DB.Exec("DELETE FROM miniapp_bindings WHERE kindergarten_id=?", g.kg.ID).Error)
			})
			raw := "+86 " + phone[:3] + "-" + phone[3:7] + "-" + phone[7:]
			var legacy *domain.User
			h.WeChat.BeforePhoneResponse = func() {
				if scenario == "teacher" {
					legacy = seedMember(t, h, "", "", memberRole{"teacher", kg})
					require.NoError(t, h.DB.Model(legacy).Update("phone", raw).Error)
					return
				}
				legacy = seedParentAccount(t, h, raw, kg)
				seedSupportChild(t, h, kg, legacy.ID, "legacy")
				if scenario == "reviewed" {
					// Its verified local contact now differs from the global login.
					c := &domain.DedicatedContact{KindergartenID: kg.ID, Role: "parent", UserID: legacy.ID, Phone: uniquePhone(), Active: true, Confirmed: true, AuthVersion: 1}
					require.NoError(t, h.DB.Create(c).Error)
					t.Cleanup(func() { h.HardDelete(t, c, "id=?", c.ID) })
				}
			}
			r := g.claimPhone(pending.Token, phone)
			require.NotNil(t, legacy)
			if scenario == "unresolved" {
				require.Equal(t, 409, r.Status)
				require.Equal(t, 40900, r.EnvelopeCode(t))
				login := g.login("parent", oid)
				require.Equal(t, pending.User.ID, login.User.ID)
				require.Empty(t, login.User.Roles)
				g.assertAudit(target.ID, "bind_parent_phone", 0)
				return
			}
			require.Equal(t, 200, r.Status)
			require.Equal(t, target.ID, g.login("parent", oid).User.ID)
			g.assertAudit(target.ID, "bind_parent_phone", 1, phone, oid)
		})
	}
}
