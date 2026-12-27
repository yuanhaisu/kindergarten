package authharness_test

import (
	"context"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/testutil/authharness"
)

func TestWeChatLoginRejectsOpaqueAliases(t *testing.T) {
	h := authharness.New(t)
	appID := uniqueAppID("exact")
	openID := uniqueOpenID("exact")
	code := uniqueCode("exact")
	seedSharedClient(t, h, appID, domain.ClientRoleParent)
	h.WeChat.StubCode2Session(code, openID, "")
	cleanupIdentityArtifacts(t, h, appID, openID)
	const path = "/api/v1/auth/login/wechat"
	badApp := h.PostJSON(t, path, map[string]string{"app_id": strings.ToUpper(appID), "code": code})
	require.Equal(t, 403, badApp.Status)
	require.Empty(t, h.WeChat.Calls())

	first := loginOK(t, h, appID, code)
	aliasCode := uniqueCode("other")
	h.WeChat.StubCode2Session(aliasCode, strings.ToUpper(openID), "")
	badOpen := h.PostJSON(t, path, map[string]string{"app_id": appID, "code": aliasCode})
	require.Equal(t, 409, badOpen.Status)
	require.Equal(t, 40900, badOpen.EnvelopeCode(t))
	require.NotContains(t, strings.ToLower(string(badOpen.Body)), strings.ToLower(openID))
	require.NotContains(t, string(badOpen.Body), aliasCode)
	require.Equal(t, first.User.ID, loginOK(t, h, appID, code).User.ID)

	// 不同应用可能收到相同字节的 OpenID，二者不能互相冲突或串入同一待绑定账号。
	otherApp := uniqueAppID("another")
	otherCode := uniqueCode("another")
	seedSharedClient(t, h, otherApp, domain.ClientRoleTeacher)
	h.WeChat.StubCode2Session(otherCode, openID, "")
	cleanupIdentityArtifacts(t, h, otherApp, openID)
	require.NotEqual(t, first.User.ID, loginOK(t, h, otherApp, otherCode).User.ID)
}

func TestWeChatLoginRejectsRecreatedIdentityBeforeIssue(t *testing.T) {
	h := authharness.New(t)
	appID, openID := uniqueAppID("login-original"), uniqueOpenID("login-original")
	seedSharedClient(t, h, appID, domain.ClientRoleParent)
	user := seedMember(t, h, appID, openID)
	code := uniqueCode("login-original")
	h.WeChat.StubCode2Session(code, openID, "")

	// 第一次解析完成后，同账号同微信解除再重新绑定，只有行号变化。
	const name = "test:recreate_login_identity"
	var replacement domain.UserIdentity
	require.NoError(t, h.DB.Callback().Query().After("gorm:query").Register(name, func(tx *gorm.DB) {
		if replacement.ID != 0 || tx.Statement.Table != "user_identities" || tx.RowsAffected != 1 {
			return
		}
		db := tx.Session(&gorm.Session{NewDB: true})
		if err := db.Where("user_id = ? AND app_id = ?", user.ID, appID).Delete(&domain.UserIdentity{}).Error; err != nil {
			_ = tx.AddError(err)
			return
		}
		replacement = domain.UserIdentity{UserID: user.ID, AppID: appID, OpenID: openID}
		_ = tx.AddError(db.Create(&replacement).Error)
	}))
	t.Cleanup(func() { _ = h.DB.Callback().Query().Remove(name) })
	resp := h.PostJSON(t, "/api/v1/auth/login/wechat", map[string]string{"app_id": appID, "code": code})
	require.NotZero(t, replacement.ID)
	require.Equal(t, 409, resp.Status)
	require.Equal(t, 40900, resp.EnvelopeCode(t))
	require.NotContains(t, string(resp.Body), "refresh_token")
}

func TestRefreshRejectsChangedOpaqueIdentity(t *testing.T) {
	for _, column := range []string{"app_id", "open_id"} {
		t.Run(column, func(t *testing.T) {
			h := authharness.New(t)
			appID := uniqueAppID("refresh-exact")
			openID := uniqueOpenID("refresh-exact")
			seedSharedClient(t, h, appID, domain.ClientRoleParent)
			user := seedMember(t, h, appID, openID)
			login := loginWithClient(t, h, appID, openID)
			// 模拟历史身份行被原位更正，主键保持不变。
			before := map[string]string{"app_id": appID, "open_id": openID}[column]
			res := h.DB.Model(&domain.UserIdentity{}).Where("user_id = ?", user.ID).
				Update(column, strings.ToUpper(before))
			require.NoError(t, res.Error)
			require.EqualValues(t, 1, res.RowsAffected)
			require.Equal(t, 401, refreshRequest(t, h, login.RefreshToken).Status)
		})
	}
}

func TestTeacherBindInviteRejectsChangedOpaqueIdentity(t *testing.T) {
	h := authharness.New(t)
	f := setupTeacherBind(t, h, teacherBindOptions{})
	res := h.DB.Model(&domain.UserIdentity{}).Where("user_id = ?", f.PendingID).
		Update("open_id", strings.ToUpper(f.OpenID))
	require.NoError(t, res.Error)
	require.EqualValues(t, 1, res.RowsAffected)

	resp := h.PostJSONWithToken(t, "/api/v1/common/user/bind-invite", f.PendingTok, map[string]string{
		"invite_code": f.InviteToken,
	})
	require.Equal(t, 401, resp.Status)
	var inv domain.TeacherInvitation
	require.NoError(t, h.DB.First(&inv, f.Invitation.ID).Error)
	require.EqualValues(t, domain.TeacherInvitationPending, inv.Status)
	var identity domain.UserIdentity
	require.NoError(t, h.DB.Where("user_id = ?", f.PendingID).First(&identity).Error)
	require.Equal(t, strings.ToUpper(f.OpenID), identity.OpenID)
}

func TestBindParentPhoneRejectsChangedOpaqueIdentity(t *testing.T) {
	h := authharness.New(t)
	appID := uniqueAppID("bind-parent-exact")
	openID := uniqueOpenID("bind-parent-exact")
	seedSharedClient(t, h, appID, domain.ClientRoleParent)
	kg := seedKindergartenEntry(t, h, "exact-parent", domain.AppChannelShared, uniquePublicCode("exact"))
	phone := uniquePhone()
	target := seedParentAccount(t, h, phone, kg)
	pending := pendingLogin(t, h, appID, openID)
	cleanupBindUsers(t, h, appID, openID, pending.User.ID, target.ID)
	res := h.DB.Model(&domain.UserIdentity{}).Where("user_id = ?", pending.User.ID).
		Update("open_id", strings.ToUpper(openID))
	require.NoError(t, res.Error)
	require.EqualValues(t, 1, res.RowsAffected)
	code := uniqueCode("bind-phone-exact")
	h.WeChat.StubPhoneNumber(code, phone)
	callCount := len(h.WeChat.Calls())
	resp := h.PostJSONWithToken(t, "/api/v1/common/user/bind-parent-phone", pending.Token, map[string]string{
		"wx_phone_code": code, "public_code": kg.PublicCode,
	})
	require.Equal(t, 401, resp.Status)
	require.Len(t, h.WeChat.Calls(), callCount, "失效身份不能消耗一次性手机号授权码")
	var identity domain.UserIdentity
	require.NoError(t, h.DB.Where("app_id = ?", appID).First(&identity).Error)
	require.Equal(t, pending.User.ID, identity.UserID)
}

func TestRefreshLegacySharedIdentityUpgradesOnRenewal(t *testing.T) {
	h := authharness.New(t)
	appID := uniqueAppID("refresh-legacy")
	openID := uniqueOpenID("refresh-legacy")
	seedSharedClient(t, h, appID, domain.ClientRoleParent)
	user := seedMember(t, h, appID, openID)
	var identity domain.UserIdentity
	require.NoError(t, h.DB.Where("user_id = ?", user.ID).First(&identity).Error)

	// 老版共享载荷仅有身份行 ID。首轮续期允许兼容，后续必须精确核对 OpenID。
	raw, err := auth.EncodeRefreshScope(auth.RefreshScope{
		IdentityID: identity.ID, UID: user.ID, AppID: appID, ScopeKind: domain.ClientScopeShared,
		IssuedAt: time.Now().Unix(),
	})
	require.NoError(t, err)
	key := uniqueCode("legacy")
	require.NoError(t, auth.SaveRefresh(context.Background(), h.RedisClient, key, raw, time.Hour))
	next := refreshOK(t, h, key)
	require.NoError(t, h.DB.Model(&domain.UserIdentity{}).Where("id = ?", identity.ID).
		Update("open_id", strings.ToUpper(openID)).Error)
	require.Equal(t, 401, refreshRequest(t, h, next.RefreshToken).Status)
}

func TestSwitchChecksAccessIdentityBeforeConsumingRefresh(t *testing.T) {
	for _, mode := range []string{"legacy_correction", "replace", "recreate"} {
		t.Run(mode, func(t *testing.T) {
			h := authharness.New(t)
			appID, openID := uniqueAppID("switch-exact"), uniqueOpenID("switch-exact")
			seedSharedClient(t, h, appID, domain.ClientRoleParent)
			a := seedKindergartenWithChannel(t, h, "甲园", domain.AppChannelShared)
			b := seedKindergartenWithChannel(t, h, "乙园", domain.AppChannelShared)
			user := seedMember(t, h, appID, openID,
				memberRole{role: domain.ClientRoleParent, kg: a},
				memberRole{role: domain.ClientRoleParent, kg: b})
			var original domain.UserIdentity
			require.NoError(t, h.DB.Where("user_id = ?", user.ID).First(&original).Error)
			old := loginWithClient(t, h, appID, openID)

			if mode == "legacy_correction" {
				// 旧共享 access 没有行号，refresh 没有指纹，两者仍能交叉核对。
				access, err := auth.SignClientAccess(h.Secret, strconv.FormatUint(user.ID, 10),
					[]string{domain.ClientRoleParent}, a.ID, auth.ClientScope{
						AppID: appID, Kind: domain.ClientScopeShared, OpenID: openID,
					}, time.Hour)
				require.NoError(t, err)
				raw, err := auth.EncodeRefreshScope(auth.RefreshScope{
					IdentityID: original.ID, UID: user.ID, AppID: appID, ScopeKind: domain.ClientScopeShared,
					KindergartenID: a.ID, IssuedAt: time.Now().Unix(),
				})
				require.NoError(t, err)
				key := uniqueCode("legacy-switch")
				require.NoError(t, auth.SaveRefresh(context.Background(), h.RedisClient, key, raw, time.Hour))
				require.NoError(t, h.DB.Model(&original).Update("open_id", strings.ToUpper(openID)).Error)
				require.Equal(t, 401, switchRequest(t, h, access, b.ID, key).Status)
				require.NoError(t, h.DB.Model(&original).Update("open_id", openID).Error)
				switchOK(t, h, access, b.ID, key)
				return
			}

			// 即使账号、应用、园所均未变化，旧 access 也不能配合新绑定的 refresh。
			nextOpenID := openID
			if mode == "replace" {
				nextOpenID = uniqueOpenID("new-binding")
			}
			h.HardDelete(t, &domain.UserIdentity{}, "id = ?", original.ID)
			require.NoError(t, h.DB.Create(&domain.UserIdentity{
				UserID: user.ID, AppID: appID, OpenID: nextOpenID,
			}).Error)
			fresh := loginWithClient(t, h, appID, nextOpenID)
			require.Equal(t, 401, switchRequest(t, h, old.Token, b.ID, fresh.RefreshToken).Status)
			switchOK(t, h, fresh.Token, b.ID, fresh.RefreshToken)
		})
	}
}
