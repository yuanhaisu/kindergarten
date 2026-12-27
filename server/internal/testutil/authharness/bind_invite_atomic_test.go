package authharness_test

import (
	"errors"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

// 在邀请实际被消费时注入一次数据库变动，不依赖 goroutine 调度或延时。
// 合并搬迁历史引用时也会更新邀请表，但本用例的待绑定账号没有邀请。
func onInvitationConsumed(t *testing.T, h *authharness.Harness, change func(*gorm.DB) error) func() {
	t.Helper()
	const name = "test:after_invitation_consumed"
	called := false
	require.NoError(t, h.DB.Callback().Update().After("gorm:update").Register(name, func(tx *gorm.DB) {
		if tx.Statement.Table != "teacher_invitations" || tx.RowsAffected != 1 || called {
			return
		}
		called = true
		if err := change(tx.Session(&gorm.Session{NewDB: true})); err != nil {
			_ = tx.AddError(err)
		}
	}))
	t.Cleanup(func() { _ = h.DB.Callback().Update().Remove(name) })
	return func() { require.True(t, called, "必须实际执行消费时的数据库变动") }
}

func TestTeacherBindInviteConsumptionFailureRollsBackMerge(t *testing.T) {
	h := authharness.New(t)
	f := setupTeacherBind(t, h, teacherBindOptions{})
	changed := onInvitationConsumed(t, h, func(*gorm.DB) error {
		return errors.New("injected invitation write failure")
	})
	resp := h.PostJSONWithToken(t, "/api/v1/common/user/bind-invite", f.PendingTok,
		map[string]string{"invite_code": f.InviteToken})
	changed()
	require.Equal(t, 500, resp.Status)
	assertRowCount(t, h, &domain.TeacherInvitation{}, 1, "id = ? AND status = ?", f.Invitation.ID, domain.TeacherInvitationPending)
	assertRowCount(t, h, &domain.User{}, 1, "id = ?", f.PendingID)
	assertRowCount(t, h, &domain.UserIdentity{}, 1, "user_id = ?", f.PendingID)
	assertRowCount(t, h, &domain.UserIdentity{}, 0, "user_id = ?", f.Teacher.ID)
}

func TestTeacherBindInviteDoesNotRestoreOrAdoptIdentity(t *testing.T) {
	for _, mode := range []string{"unbind", "replace", "recreate", "correct_in_place"} {
		t.Run(mode, func(t *testing.T) {
			h := authharness.New(t)
			f := setupTeacherBind(t, h, teacherBindOptions{})
			t.Cleanup(func() { h.HardDelete(t, &domain.UserIdentity{}, "user_id = ?", f.Teacher.ID) })
			var original domain.UserIdentity
			require.NoError(t, h.DB.Where("user_id = ?", f.PendingID).First(&original).Error)
			replacement := domain.UserIdentity{UserID: f.Teacher.ID, AppID: f.AppID, OpenID: f.OpenID}
			changed := onInvitationConsumed(t, h, func(tx *gorm.DB) error {
				if mode == "correct_in_place" {
					return tx.Model(&domain.UserIdentity{}).Where("id = ?", original.ID).
						Update("open_id", strings.ToUpper(original.OpenID)).Error
				}
				if err := tx.Delete(&domain.UserIdentity{}, original.ID).Error; err != nil {
					return err
				}
				if mode == "unbind" {
					return nil
				}
				if mode == "replace" {
					replacement.OpenID = uniqueOpenID("replacement")
				}
				return tx.Create(&replacement).Error
			})
			resp := h.PostJSONWithToken(t, "/api/v1/common/user/bind-invite", f.PendingTok,
				map[string]string{"invite_code": f.InviteToken})
			changed()
			switch mode {
			case "unbind":
				assertRowCount(t, h, &domain.UserIdentity{}, 0, "app_id = ?", f.AppID)
			case "correct_in_place":
				var current domain.UserIdentity
				require.NoError(t, h.DB.First(&current, original.ID).Error)
				require.True(t, strings.ToUpper(original.OpenID) == current.OpenID)
			default:
				assertRowCount(t, h, &domain.UserIdentity{}, 1, "id = ? AND user_id = ?", replacement.ID, f.Teacher.ID)
			}
			require.Equal(t, 401, resp.Status)
			require.NotContains(t, string(resp.Body), "refresh_token")
		})
	}
}

func TestTeacherBindInviteConcurrentApplicants(t *testing.T) {
	h := authharness.New(t)
	f := setupTeacherBind(t, h, teacherBindOptions{})
	otherOpenID := uniqueOpenID("second-teacher")
	other := pendingLogin(t, h, f.AppID, otherOpenID)
	t.Cleanup(func() {
		h.HardDelete(t, &domain.UserIdentity{}, "app_id = ? AND open_id = ?", f.AppID, otherOpenID)
		h.HardDelete(t, &domain.User{}, "id = ?", other.User.ID)
	})
	type attempt struct {
		source uint64
		resp   *authharness.Response
	}
	start := make(chan struct{})
	done := make(chan attempt, 2)
	for uid, token := range map[uint64]string{f.PendingID: f.PendingTok, other.User.ID: other.Token} {
		go func() {
			<-start
			resp := h.PostJSONWithToken(t, "/api/v1/common/user/bind-invite", token,
				map[string]string{"invite_code": f.InviteToken})
			done <- attempt{uid, resp}
		}()
	}
	close(start)
	winner, loser := <-done, <-done
	if winner.resp.Status != 200 {
		winner, loser = loser, winner
	}
	require.Equal(t, 200, winner.resp.Status)
	var result service.LoginResult
	winner.resp.DecodeData(t, &result)
	require.Equal(t, f.Teacher.ID, result.User.ID)
	require.Contains(t, []int{40021, 40900}, loser.resp.EnvelopeCode(t))
	assertRowCount(t, h, &domain.TeacherInvitation{}, 1, "id = ? AND status = ?", f.Invitation.ID, domain.TeacherInvitationUsed)
	assertRowCount(t, h, &domain.UserIdentity{}, 1, "user_id = ?", f.Teacher.ID)
	assertRowCount(t, h, &domain.UserIdentity{}, 1, "user_id = ?", loser.source)
	assertRowCount(t, h, &domain.UserRole{}, 0, "user_id = ?", loser.source)
}
