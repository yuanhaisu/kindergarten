package authharness_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

// A binding receipt should still be usable after the bound account has
// acquired a profile. The original pending session cannot resolve its media.
func TestDedicatedBindingReplayAfterAvatar(t *testing.T) {
	for _, role := range []string{domain.ClientRoleParent, domain.ClientRoleTeacher} {
		t.Run(role, func(t *testing.T) {
			h := authharness.New(t)
			g := newDMPLab(t, h).open()
			phone := uniquePhone()
			user := g.roster(role, phone)
			pending := g.pending(role, uniqueOpenID("avatar-receipt"))
			var path, action string
			fields := map[string]any{}
			if role == domain.ClientRoleParent {
				path, action = phoneBindPath, "bind_parent_phone"
				code := uniqueCode("avatar-receipt")
				h.WeChat.StubAppPhone(g.app(role), code, phone)
				fields["wx_phone_code"] = code
				fields["kindergarten_id"] = g.kg.ID
			} else {
				path, action = inviteBindPath, "bind_invite"
				fields["invite_code"] = g.invite(user.ID).Token
			}
			bind := func() *service.LoginResult {
				t.Helper()
				var result service.LoginResult
				expectBusiness(t, h.PostJSONWithToken(t, path, pending.Token, fields), 200, &result)
				require.NotNil(t, result.User)
				require.Equal(t, user.ID, result.User.ID)
				require.NotEmpty(t, result.Token)
				require.NotEmpty(t, result.RefreshToken)
				require.Empty(t, result.User.Avatar)
				return &result
			}
			first := bind()
			t.Cleanup(func() {
				require.NoError(t, h.DB.Exec("DELETE FROM dedicated_user_profiles WHERE user_id=?", user.ID).Error)
			})
			expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/common/consent", first.Token, map[string]string{"policy_version": service.CurrentPrivacyPolicyVersion}), 200, nil)
			const avatar = "https://wx.qlogo.cn/receipt-fixture"
			expectBusiness(t, h.PutJSONWithToken(t, "/api/v1/common/user/avatar", first.Token, map[string]string{"avatar": avatar}), 200, nil)
			calls := len(h.WeChat.Calls())
			retry := bind()
			require.Len(t, h.WeChat.Calls(), calls)
			g.assertAudit(user.ID, action, 1)
			var profile service.ProfileInfo
			expectBusiness(t, h.Get(t, "/api/v1/common/user/profile", retry.Token), 200, &profile)
			require.Equal(t, avatar, profile.Avatar)
			require.Equal(t, 401, h.Get(t, "/api/v1/common/user/profile", pending.Token).Status)
		})
	}
}
