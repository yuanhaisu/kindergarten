package authharness_test

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

func invitationTeachers(h *authharness.Harness) *service.TeacherService {
	return service.NewTeacherService(h.DB, repository.NewTeacherRepo(h.DB), repository.NewClassRepo(h.DB),
		repository.NewUserRepo(h.DB), repository.NewUserRoleRepo(h.DB), repository.NewKindergartenRepo(h.DB),
		repository.NewOperationLogRepo(h.DB), repository.NewTeacherInvitationRepo(h.DB), h.WeChat, h.Pairs)
}

func submitInvitation(t *testing.T, h *authharness.Harness, token, code string) *authharness.Response {
	t.Helper()
	return h.PostJSONWithToken(t, "/api/v1/common/user/bind-invite", token, map[string]string{"invite_code": code})
}

func assertBoundKindergarten(t *testing.T, h *authharness.Harness, result *service.LoginResult, kgID uint64) {
	t.Helper()
	claims, err := auth.ParseAccess(h.Secret, result.Token)
	require.NoError(t, err)
	require.Equal(t, kgID, claims.KindergartenID)
	require.NotEmpty(t, result.User.Roles)
	for _, role := range result.User.Roles {
		require.NotNil(t, role.KindergartenID)
		require.Equal(t, kgID, *role.KindergartenID)
	}
	raw, err := auth.PeekRefresh(context.Background(), h.RedisClient, result.RefreshToken)
	require.NoError(t, err)
	scope, err := auth.DecodeRefreshScope(raw)
	require.NoError(t, err)
	require.Equal(t, kgID, scope.KindergartenID)
}

func TestTeacherBindInviteRequiresCurrentEmploymentInInvitingKindergarten(t *testing.T) {
	for _, mode := range []string{"valid_second", "no_role", "no_profile", "resigned", "suspended"} {
		t.Run(mode, func(t *testing.T) {
			h := authharness.New(t)
			kg := seedKindergartenWithChannel(t, h, "邀请园", domain.AppChannelShared)
			f := setupTeacherBind(t, h, teacherBindOptions{})
			// 另一园的老师角色始终有效，并且先录入。邀请只对本园有效。
			if mode != "no_role" {
				require.NoError(t, h.DB.Create(&domain.UserRole{
					UserID: f.Teacher.ID, Role: domain.ClientRoleTeacher, KindergartenID: &kg.ID,
				}).Error)
			}
			if mode != "no_profile" {
				profile := domain.TeacherProfile{UserID: f.Teacher.ID, KindergartenID: kg.ID, JoinDate: time.Now(), Status: 1}
				if mode == "resigned" {
					profile.Status = 2
				}
				require.NoError(t, h.DB.Create(&profile).Error)
			}
			if mode == "suspended" {
				require.NoError(t, h.DB.Model(kg).Update("status", "suspended").Error)
			}
			require.NoError(t, h.DB.Model(f.Invitation).Updates(map[string]any{
				"kindergarten_id": kg.ID, "created_at": time.Now(),
			}).Error)
			resp := submitInvitation(t, h, f.PendingTok, f.InviteToken)
			if mode == "valid_second" {
				require.Equal(t, 200, resp.Status)
				var login service.LoginResult
				resp.DecodeData(t, &login)
				assertBoundKindergarten(t, h, &login, kg.ID)
				return
			}
			assertRowCount(t, h, &domain.User{}, 1, "id = ?", f.PendingID)
			assertRowCount(t, h, &domain.UserIdentity{}, 1, "user_id = ?", f.PendingID)
			assertRowCount(t, h, &domain.UserIdentity{}, 0, "user_id = ?", f.Teacher.ID)
			assertRowCount(t, h, &domain.TeacherInvitation{}, 1, "id = ? AND status = ?", f.Invitation.ID, domain.TeacherInvitationPending)
			if mode == "suspended" {
				require.Equal(t, 403, resp.Status)
			} else {
				require.Equal(t, 40020, resp.EnvelopeCode(t))
			}
		})
	}
}

func TestTeacherBindInviteRejectsBoundSessionForNewInvitation(t *testing.T) {
	h := authharness.New(t)
	f := setupTeacherBind(t, h, teacherBindOptions{})
	first := submitInvitation(t, h, f.PendingTok, f.InviteToken)
	require.Equal(t, 200, first.Status)
	var login service.LoginResult
	first.DecodeData(t, &login)
	t.Cleanup(func() { h.HardDelete(t, &domain.TeacherInvitation{}, "user_id = ?", f.Teacher.ID) })
	fresh, err := invitationTeachers(h).RegenerateTeacherInvitation(context.Background(), f.KG.ID, 1, f.Teacher.ID)
	require.NoError(t, err)
	for _, token := range []string{login.Token, f.PendingTok} {
		resp := submitInvitation(t, h, token, fresh.Token)
		require.Equal(t, 401, resp.Status)
		require.Equal(t, 40100, resp.EnvelopeCode(t))
	}
	assertRowCount(t, h, &domain.TeacherInvitation{}, 1, "user_id = ? AND status = ?", f.Teacher.ID, domain.TeacherInvitationPending)
}

func TestTeacherBindInvitePostCommitFailure(t *testing.T) {
	for _, mode := range []string{"storage", "consent", "employment", "late_employment"} {
		t.Run(mode, func(t *testing.T) {
			h := authharness.New(t)
			f := setupTeacherBind(t, h, teacherBindOptions{})
			var identity domain.UserIdentity
			require.NoError(t, h.DB.Where("user_id = ?", f.PendingID).First(&identity).Error)
			before := h.Redis.CountPrefix("refresh:")
			consumed, failed := false, false
			changed := onInvitationConsumed(t, h, func(*gorm.DB) error {
				consumed = true
				if mode == "storage" {
					failed = true
					h.Redis.SetFailWrites(true)
				}
				return nil
			})
			const name = "test:after_binding_commit"
			require.NoError(t, h.DB.Callback().Query().After("gorm:query").Register(name, func(tx *gorm.DB) {
				if !consumed || failed {
					return
				}
				if mode == "consent" && tx.Statement.Table == "user_consents" {
					failed = true
					_ = tx.AddError(errors.New("consent lookup failure"))
				}
				if (mode == "employment" && tx.Statement.Table == "user_roles") ||
					(mode == "late_employment" && tx.Statement.Table == "user_consents") {
					failed = true
					// 此处是已提交后的独立写入。未签署协议时原查询本身会带
					// ErrRecordNotFound，不能将其错误状态带入园方的操作。
					res := h.DB.Model(&domain.TeacherProfile{}).
						Where("user_id = ? AND kindergarten_id = ?", f.Teacher.ID, f.KG.ID).Update("status", 2)
					require.NoError(t, res.Error)
					require.EqualValues(t, 1, res.RowsAffected)
				}
			}))
			t.Cleanup(func() { _ = h.DB.Callback().Query().Remove(name) })
			resp := submitInvitation(t, h, f.PendingTok, f.InviteToken)
			changed()
			require.True(t, failed)
			require.False(t, strings.Contains(string(resp.Body), "refresh_token"))
			require.Equal(t, before, h.Redis.CountPrefix("refresh:"))
			assertRowCount(t, h, &domain.UserIdentity{}, 1, "id = ? AND user_id = ?", identity.ID, f.Teacher.ID)
			assertRowCount(t, h, &domain.TeacherInvitation{}, 1, "id = ? AND status = ?", f.Invitation.ID, domain.TeacherInvitationUsed)
			if mode == "employment" || mode == "late_employment" {
				require.Equal(t, 40020, resp.EnvelopeCode(t))
				return
			}
			require.Equal(t, 500, resp.Status)
			h.Redis.SetFailWrites(false)
			// 提交完成后不恢复旧邀请。原微信重新登录即可取得同一账号。
			replay := submitInvitation(t, h, f.PendingTok, f.InviteToken)
			require.Equal(t, 40021, replay.EnvelopeCode(t))
			login := loginWithClient(t, h, f.AppID, f.OpenID)
			require.Equal(t, f.Teacher.ID, login.User.ID)
			assertBoundKindergarten(t, h, login, f.KG.ID)
		})
	}
}

func TestBindParentPhoneRecoversAfterSessionStoreFailure(t *testing.T) {
	h := authharness.New(t)
	appID, openID := uniqueAppID("recovery"), uniqueOpenID("recovery")
	seedSharedClient(t, h, appID, domain.ClientRoleParent)
	kg := seedKindergartenWithChannel(t, h, "选择园", domain.AppChannelShared)
	target := seedParentAccount(t, h, uniquePhone(), kg)
	pending := pendingLogin(t, h, appID, openID)
	cleanupBindUsers(t, h, appID, openID, pending.User.ID, target.ID)
	bind := func() *authharness.Response {
		code := uniqueCode("recovery")
		h.WeChat.StubPhoneNumber(code, target.Phone)
		return h.PostJSONWithToken(t, "/api/v1/common/user/bind-parent-phone", pending.Token,
			map[string]any{"wx_phone_code": code, "kindergarten_id": kg.ID})
	}
	const name = "test:parent_after_merge"
	failed := false
	require.NoError(t, h.DB.Callback().Update().After("gorm:update").Register(name, func(tx *gorm.DB) {
		if !failed && tx.Statement.Table == "user_identities" && tx.RowsAffected == 1 {
			failed = true
			h.Redis.SetFailWrites(true)
		}
	}))
	t.Cleanup(func() { _ = h.DB.Callback().Update().Remove(name) })
	before := h.Redis.CountPrefix("refresh:")
	first := bind()
	require.True(t, failed)
	require.Equal(t, 500, first.Status)
	require.False(t, strings.Contains(string(first.Body), "refresh_token"))
	require.Equal(t, before, h.Redis.CountPrefix("refresh:"))
	h.Redis.SetFailWrites(false)
	retry := bind()
	require.Equal(t, 200, retry.Status)
	var result service.ParentBindPhoneResult
	retry.DecodeData(t, &result)
	require.Equal(t, target.ID, result.User.ID)
	assertBoundKindergarten(t, h, result.LoginResult, kg.ID)
	assertRowCount(t, h, &domain.UserIdentity{}, 1, "app_id = ? AND user_id = ?", appID, target.ID)
}

func TestBindParentPhoneRechecksSelectedEnrollment(t *testing.T) {
	for _, mode := range []string{"phone", "role", "profile", "deleted_profile", "channel", "suspended", "client", "retry_phone", "retry_role", "late_phone"} {
		t.Run(mode, func(t *testing.T) {
			h := authharness.New(t)
			appID, openID := uniqueAppID("enrollment"), uniqueOpenID("enrollment")
			client := seedSharedClient(t, h, appID, domain.ClientRoleParent)
			other := seedKindergartenWithChannel(t, h, "其他园", domain.AppChannelShared)
			kg := seedKindergartenWithChannel(t, h, "选择园", domain.AppChannelShared)
			target := seedParentAccount(t, h, uniquePhone(), other, kg)
			// 共享双角色账号可能因教师资料编辑而更正手机号。
			require.NoError(t, h.DB.Create(&domain.UserRole{
				UserID: target.ID, Role: domain.ClientRoleTeacher, KindergartenID: &kg.ID,
			}).Error)
			pending := pendingLogin(t, h, appID, openID)
			cleanupBindUsers(t, h, appID, openID, pending.User.ID, target.ID)
			child := seedSupportChild(t, h, kg, target.ID, "甲")
			bind := func(token string) *authharness.Response {
				code := uniqueCode("enrollment")
				h.WeChat.StubPhoneNumber(code, target.Phone)
				return h.PostJSONWithToken(t, "/api/v1/common/user/bind-parent-phone", token,
					map[string]any{"wx_phone_code": code, "kindergarten_id": kg.ID})
			}
			owner, token := pending.User.ID, pending.Token
			if mode == "retry_phone" || mode == "retry_role" {
				first := bind(token)
				require.Equal(t, 200, first.Status)
				var result service.ParentBindPhoneResult
				first.DecodeData(t, &result)
				assertBoundKindergarten(t, h, result.LoginResult, kg.ID)
				require.Len(t, result.Kindergartens, 2)
				owner, token = target.ID, result.Token
			}

			// 大多数用例在预读角色后、进入事务前变更资格。late_phone 在合并
			// 提交后、签发前更正号码，既有归属不补写、不回退，也不发凭证。
			phase := "user_roles"
			if mode == "late_phone" {
				phase, owner = "user_consents", target.ID
			}
			const name = "test:change_parent_enrollment"
			changed := false
			require.NoError(t, h.DB.Callback().Query().After("gorm:query").Register(name, func(tx *gorm.DB) {
				if changed || tx.Statement.Table != phase {
					return
				}
				changed = true
				db := h.DB
				var err error
				switch mode {
				case "phone", "retry_phone", "late_phone":
					err = db.Model(&domain.User{}).Where("id = ?", target.ID).Update("phone", uniquePhone()).Error
				case "role", "retry_role":
					err = db.Where("user_id = ? AND kindergarten_id = ? AND role = ?", target.ID, kg.ID, domain.ClientRoleParent).
						Delete(&domain.UserRole{}).Error
				case "profile":
					err = db.Model(&domain.ParentProfile{}).Where("user_id = ? AND kindergarten_id = ?", target.ID, kg.ID).
						Update("status", 2).Error
				case "deleted_profile":
					err = db.Where("user_id = ? AND kindergarten_id = ?", target.ID, kg.ID).Delete(&domain.ParentProfile{}).Error
				case "channel":
					err = db.Model(kg).Update("app_channel", domain.AppChannelDedicated).Error
				case "suspended":
					err = db.Model(kg).Update("status", domain.KindergartenStatusSuspended).Error
				case "client":
					err = db.Model(client).Update("status", domain.ClientStatusDisabled).Error
				}
				require.NoError(t, err)
			}))
			t.Cleanup(func() { _ = h.DB.Callback().Query().Remove(name) })
			before := h.Redis.CountPrefix("refresh:")
			resp := bind(token)
			require.True(t, changed)
			require.Equal(t, before, h.Redis.CountPrefix("refresh:"))
			if mode == "deleted_profile" {
				assertRowCount(t, h, &domain.ParentProfile{}, 0, "user_id = ? AND kindergarten_id = ?", target.ID, kg.ID)
			}
			assertRowCount(t, h, &domain.User{}, 1, "id = ?", owner)
			assertRowCount(t, h, &domain.UserIdentity{}, 1, "user_id = ? AND app_id = ?", owner, appID)
			assertRowCount(t, h, &domain.StudentParent{}, 1, "user_id = ? AND student_id = ?", target.ID, child.ID)
			assertRowCount(t, h, &domain.UserRole{}, 1, "user_id = ? AND kindergarten_id = ?", target.ID, other.ID)
			expected := map[string]int{"channel": 40033, "suspended": 40300, "client": 40300}[mode]
			if expected == 0 {
				expected = 40031
			}
			require.Equal(t, expected, resp.EnvelopeCode(t))
			require.False(t, strings.Contains(string(resp.Body), target.Phone))
		})
	}
}
