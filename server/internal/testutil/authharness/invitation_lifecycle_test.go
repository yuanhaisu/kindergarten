package authharness_test

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

func teacherLifecycle(t *testing.T, h *authharness.Harness) (*teacherBindFixture, *service.TeacherService) {
	t.Helper()
	f := setupTeacherBind(t, h, teacherBindOptions{})
	t.Cleanup(func() {
		h.HardDelete(t, &domain.TeacherInvitation{}, "user_id = ?", f.Teacher.ID)
		h.HardDelete(t, &domain.OperationLog{}, "kindergarten_id = ? AND module = ?", f.KG.ID, "teachers")
	})
	return f, invitationTeachers(h)
}

func TestTeacherInvitationEndsWithEmployment(t *testing.T) {
	for _, mode := range []string{"delete", "resign"} {
		t.Run(mode, func(t *testing.T) {
			ctx := context.Background()
			h := authharness.New(t)
			other := seedKindergartenWithChannel(t, h, "留任园", domain.AppChannelShared)
			f, svc := teacherLifecycle(t, h)
			uid, kg := f.Teacher.ID, f.KG.ID
			// 多张历史待用邀请均需作废，已使用的记录及其他园的邀请必须保留。
			for _, item := range []struct {
				kg     uint64
				status int8
			}{{kg, domain.TeacherInvitationPending}, {kg, domain.TeacherInvitationUsed}, {other.ID, domain.TeacherInvitationPending}} {
				require.NoError(t, h.DB.Create(&domain.TeacherInvitation{
					UserID: uid, KindergartenID: item.kg, Token: uniqueCode("employment"),
					Status: item.status, ExpiresAt: time.Now().Add(time.Hour),
				}).Error)
			}
			status := func(value int8) {
				t.Helper()
				_, err := svc.UpdateTeacherStatus(ctx, kg, 1, uid, service.UpdateTeacherStatusReq{Status: value}, "", "")
				require.NoError(t, err)
			}
			if mode == "delete" {
				require.NoError(t, svc.DeleteTeacher(ctx, kg, 1, uid, "", ""))
			} else {
				status(2)
			}
			const where = "user_id = ? AND kindergarten_id = ? AND status = ?"
			assertRowCount(t, h, &domain.TeacherInvitation{}, 0, where, uid, kg, domain.TeacherInvitationPending)
			assertRowCount(t, h, &domain.TeacherInvitation{}, 1, where, uid, kg, domain.TeacherInvitationUsed)
			assertRowCount(t, h, &domain.TeacherInvitation{}, 1, where, uid, other.ID, domain.TeacherInvitationPending)
			info, err := svc.GetTeacherInvitation(ctx, kg, uid)
			require.NoError(t, err)
			require.Nil(t, info)
			_, err = svc.RegenerateTeacherInvitation(ctx, kg, 1, uid)
			require.Error(t, err)
			before := len(h.WeChat.Calls())
			_, err = svc.GenerateInviteQRCode(ctx, kg, uid)
			require.Error(t, err)
			require.Len(t, h.WeChat.Calls(), before)
			var fresh string
			if mode == "delete" {
				req := decodeReq[service.CreateTeacherReq](t, fmt.Sprintf(
					`{"real_name":"老师","nickname":"老师","phone":%q,"join_date":"2026-09-01","class_assignments":[{"class_id":%d,"title":"head"}]}`,
					f.Teacher.Phone, f.Class.ID))
				created, err := svc.CreateTeacher(ctx, kg, 1, req, "", "")
				require.NoError(t, err)
				require.Equal(t, uid, created.ID)
				fresh = created.InviteCode
			} else {
				status(1)
				issued, err := svc.RegenerateTeacherInvitation(ctx, kg, 1, uid)
				require.NoError(t, err)
				fresh = issued.Token
			}
			old := submitInvitation(t, h, f.PendingTok, f.InviteToken)
			require.Equal(t, 40020, old.EnvelopeCode(t))
			assertRowCount(t, h, &domain.UserIdentity{}, 1, "user_id = ?", f.PendingID)
			assertRowCount(t, h, &domain.TeacherInvitation{}, 1, where, uid, kg, domain.TeacherInvitationPending)
			resp := submitInvitation(t, h, f.PendingTok, fresh)
			require.Equal(t, 200, resp.Status)
			var login service.LoginResult
			resp.DecodeData(t, &login)
			assertBoundKindergarten(t, h, &login, kg)
		})
	}
}

func TestTeacherInvitationRevocationIsAtomic(t *testing.T) {
	for _, mode := range []string{"delete", "resign", "replace"} {
		t.Run(mode, func(t *testing.T) {
			ctx := context.Background()
			h := authharness.New(t)
			f, svc := teacherLifecycle(t, h)
			uid, kg := f.Teacher.ID, f.KG.ID
			const name = "test:invitation_revocation_failure"
			failure := errors.New("invitation revocation failure")
			require.NoError(t, h.DB.Callback().Delete().Before("gorm:delete").Register(name, func(tx *gorm.DB) {
				if tx.Statement.Table == "teacher_invitations" {
					_ = tx.AddError(failure)
				}
			}))
			t.Cleanup(func() { _ = h.DB.Callback().Delete().Remove(name) })
			var err error
			switch mode {
			case "delete":
				err = svc.DeleteTeacher(ctx, kg, 1, uid, "", "")
			case "resign":
				_, err = svc.UpdateTeacherStatus(ctx, kg, 1, uid, service.UpdateTeacherStatusReq{Status: 2}, "", "")
			case "replace":
				_, err = svc.RegenerateTeacherInvitation(ctx, kg, 1, uid)
			}
			require.ErrorIs(t, err, failure)
			assertRowCount(t, h, &domain.TeacherInvitation{}, 1, "user_id = ? AND status = ?", uid, domain.TeacherInvitationPending)
			assertRowCount(t, h, &domain.UserRole{}, 1, "user_id = ? AND kindergarten_id = ?", uid, kg)
			assertRowCount(t, h, &domain.TeacherProfile{}, 1, "user_id = ? AND kindergarten_id = ? AND status = 1", uid, kg)
			assertRowCount(t, h, &domain.ClassTeacher{}, 1, "user_id = ? AND class_id = ?", uid, f.Class.ID)
		})
	}
}

func TestTeacherInvitationPredatingCurrentEmployment(t *testing.T) {
	ctx := context.Background()
	h := authharness.New(t)
	f, svc := teacherLifecycle(t, h)
	// 升级前遗留的旧邀请可能仍是 pending，但创建时间早于这一次入职。
	require.NoError(t, h.DB.Model(f.Invitation).Update("created_at", time.Now().Add(-time.Hour)).Error)
	resp := submitInvitation(t, h, f.PendingTok, f.InviteToken)
	require.Equal(t, 40020, resp.EnvelopeCode(t))
	assertRowCount(t, h, &domain.UserIdentity{}, 1, "user_id = ?", f.PendingID)
	assertRowCount(t, h, &domain.TeacherInvitation{}, 1, "id = ? AND status = ?", f.Invitation.ID, domain.TeacherInvitationPending)
	info, err := svc.GetTeacherInvitation(ctx, f.KG.ID, f.Teacher.ID)
	require.NoError(t, err)
	require.Nil(t, info)
	h.WeChat.StubAnyWXACode([]byte("test image"))
	_, err = svc.GenerateInviteQRCode(ctx, f.KG.ID, f.Teacher.ID)
	require.NoError(t, err)
	fresh, err := svc.GetTeacherInvitation(ctx, f.KG.ID, f.Teacher.ID)
	require.NoError(t, err)
	require.NotNil(t, fresh)
	require.True(t, fresh.Token != f.InviteToken)
	_, err = svc.GenerateInviteQRCode(ctx, f.KG.ID, f.Teacher.ID)
	require.NoError(t, err)
	reused, err := svc.GetTeacherInvitation(ctx, f.KG.ID, f.Teacher.ID)
	require.NoError(t, err)
	require.NotNil(t, reused)
	require.True(t, fresh.Token == reused.Token)
}

func TestTeacherEditPreservesConcurrentCorrection(t *testing.T) {
	h := authharness.New(t)
	f, svc := teacherLifecycle(t, h)
	uid, kg := f.Teacher.ID, f.KG.ID
	corrected := uniquePhone()
	changed := false
	const name = "test:teacher_concurrent_correction"
	require.NoError(t, h.DB.Callback().Query().After("gorm:query").Register(name, func(tx *gorm.DB) {
		if tx.Statement.Table != "users" || changed {
			return
		}
		changed = true
		db := tx.Session(&gorm.Session{NewDB: true})
		_ = tx.AddError(db.Model(&domain.User{}).Where("id = ?", uid).Update("phone", corrected).Error)
		_, err := svc.UpdateTeacherStatus(context.Background(), kg, 1, uid, service.UpdateTeacherStatusReq{Status: 2}, "", "")
		_ = tx.AddError(err)
	}))
	t.Cleanup(func() { _ = h.DB.Callback().Query().Remove(name) })
	_, err := svc.UpdateTeacher(context.Background(), kg, 1, uid, service.UpdateTeacherReq{Education: "本科"}, "", "")
	require.NoError(t, err)
	require.True(t, changed)
	assertRowCount(t, h, &domain.User{}, 1, "id = ? AND phone = ?", uid, corrected)
	assertRowCount(t, h, &domain.TeacherProfile{}, 1, "user_id = ? AND kindergarten_id = ? AND status = 2", uid, kg)
	assertRowCount(t, h, &domain.TeacherInvitation{}, 0, "user_id = ? AND status = ?", uid, domain.TeacherInvitationPending)
}
