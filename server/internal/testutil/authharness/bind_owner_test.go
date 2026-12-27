package authharness_test

import (
	"fmt"
	"sync/atomic"
	"testing"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

// 同一次家长登录只能认领一个预录账号。即便两份手机号授权都有效，
// 另一个账号上的监护、角色和档案也必须留在原处。
func TestBindParentPhonePreservesBothAccounts(t *testing.T) {
	for _, mode := range []string{"pending_retry", "bound_retry", "concurrent"} {
		t.Run(mode, func(t *testing.T) {
			h := authharness.New(t)
			appID, openID := uniqueAppID("bind-owner"), uniqueOpenID("bind-owner")
			seedSharedClient(t, h, appID, domain.ClientRoleParent)
			kg := seedKindergartenEntry(t, h, "bind-owner", domain.AppChannelShared, uniquePublicCode("bo"))
			first := seedParentAccount(t, h, uniquePhone(), kg)
			second := seedParentAccount(t, h, uniquePhone(), kg)
			children := map[uint64]uint64{
				first.ID:  seedSupportChild(t, h, kg, first.ID, "甲").ID,
				second.ID: seedSupportChild(t, h, kg, second.ID, "乙").ID,
			}
			pending := pendingLogin(t, h, appID, openID)
			cleanupBindUsers(t, h, appID, openID, pending.User.ID, first.ID, second.ID)
			var seq atomic.Uint32
			bind := func(token, phone string) *authharness.Response {
				code := fmt.Sprintf("owner-%d", seq.Add(1))
				h.WeChat.StubPhoneNumber(code, phone)
				return h.PostJSONWithToken(t, "/api/v1/common/user/bind-parent-phone", token,
					map[string]string{"wx_phone_code": code, "public_code": kg.PublicCode})
			}

			var success, rejected *authharness.Response
			if mode == "concurrent" {
				start := make(chan struct{})
				results := make(chan *authharness.Response, 2)
				for _, account := range []*domain.User{first, second} {
					go func(user *domain.User) {
						<-start
						results <- bind(pending.Token, user.Phone)
					}(account)
				}
				close(start)
				success, rejected = <-results, <-results
				if success.Status != 200 {
					success, rejected = rejected, success
				}
			} else {
				success = bind(pending.Token, first.Phone)
				require.Equal(t, 200, success.Status)
				var bound service.ParentBindPhoneResult
				success.DecodeData(t, &bound)
				require.Equal(t, first.ID, bound.User.ID)
				// 首次响应丢失后，原待绑定凭证仍可重试同一目标。
				require.Equal(t, 200, bind(pending.Token, first.Phone).Status)
				token := pending.Token
				if mode == "bound_retry" {
					token = bound.Token
				}
				rejected = bind(token, second.Phone)
			}
			require.Equal(t, 200, success.Status)
			var winner service.ParentBindPhoneResult
			success.DecodeData(t, &winner)
			require.Contains(t, children, winner.User.ID)
			for userID, childID := range children {
				assertRowCount(t, h, &domain.User{}, 1, "id = ?", userID)
				assertRowCount(t, h, &domain.UserRole{}, 1, "user_id = ? AND kindergarten_id = ?", userID, kg.ID)
				assertRowCount(t, h, &domain.ParentProfile{}, 1, "user_id = ? AND kindergarten_id = ?", userID, kg.ID)
				assertRowCount(t, h, &domain.StudentParent{}, 1, "user_id = ? AND student_id = ?", userID, childID)
			}
			assertRowCount(t, h, &domain.UserIdentity{}, 1, "app_id = ? AND user_id = ?", appID, winner.User.ID)
			require.Equal(t, 401, rejected.Status)
		})
	}
}

func TestBindParentPhoneRequiresOriginalPendingAccount(t *testing.T) {
	for _, changed := range []string{"role", "child", "another_app", "another_app_during_merge", "recreated_identity"} {
		t.Run(changed, func(t *testing.T) {
			h := authharness.New(t)
			appID, openID := uniqueAppID("bind-origin"), uniqueOpenID("bind-origin")
			seedSharedClient(t, h, appID, domain.ClientRoleParent)
			kg := seedKindergartenEntry(t, h, "bind-origin", domain.AppChannelShared, uniquePublicCode("or"))
			target := seedParentAccount(t, h, uniquePhone(), kg)
			pending := pendingLogin(t, h, appID, openID)
			userID := pending.User.ID
			cleanupBindUsers(t, h, appID, openID, userID, target.ID)
			switch changed {
			case "role":
				require.NoError(t, h.DB.Create(&domain.UserRole{
					UserID: userID, Role: domain.ClientRoleTeacher, KindergartenID: &kg.ID,
				}).Error)
			case "child":
				seedSupportChild(t, h, kg, userID, "甲")
			case "another_app":
				require.NoError(t, h.DB.Create(&domain.UserIdentity{
					UserID: userID, AppID: uniqueAppID("other"), OpenID: uniqueOpenID("other"),
				}).Error)
			case "another_app_during_merge":
				// 身份表没有到账号的外键。模拟核对来源后、迁移前新增另一端身份。
				const name = "test:another_app_before_transfer"
				added := false
				require.NoError(t, h.DB.Callback().Update().Before("gorm:update").Register(name, func(tx *gorm.DB) {
					if tx.Statement.Table != "user_identities" || added {
						return
					}
					extra := &domain.UserIdentity{UserID: userID, AppID: uniqueAppID("during"), OpenID: uniqueOpenID("during")}
					_ = tx.AddError(tx.Session(&gorm.Session{NewDB: true}).Create(extra).Error)
					added = extra.ID != 0
				}))
				t.Cleanup(func() {
					_ = h.DB.Callback().Update().Remove(name)
					require.True(t, added)
				})
			case "recreated_identity":
				h.HardDelete(t, &domain.UserIdentity{}, "user_id = ?", userID)
				require.NoError(t, h.DB.Create(&domain.UserIdentity{
					UserID: userID, AppID: appID, OpenID: openID,
				}).Error)
			}
			code := uniqueCode("bind-origin")
			h.WeChat.StubPhoneNumber(code, target.Phone)
			resp := h.PostJSONWithToken(t, "/api/v1/common/user/bind-parent-phone", pending.Token,
				map[string]string{"wx_phone_code": code})
			require.Equal(t, 401, resp.Status)
			assertRowCount(t, h, &domain.User{}, 1, "id = ?", userID)
			assertRowCount(t, h, &domain.UserIdentity{}, 1, "user_id = ? AND app_id = ?", userID, appID)
			assertRowCount(t, h, &domain.UserIdentity{}, 0, "user_id = ?", target.ID)
		})
	}
}
