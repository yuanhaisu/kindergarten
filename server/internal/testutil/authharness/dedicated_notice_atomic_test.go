package authharness_test

import (
	"context"
	"database/sql"
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/config"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
)

// Hold one real repeatable-read snapshot while a second connection commits.
// The teacher's write must use the current rows even if its initial view is stale.
func withNoticeSnapshot(t *testing.T, f *scheduledClass, id uint64, run func(*service.TeacherPortalService)) {
	t.Helper()
	err := f.h.DB.Transaction(func(tx *gorm.DB) error {
		repo := repository.NewScopedNoticeRepo(tx, f.pairs)
		portal := service.NewTeacherPortalService(tx, nil, nil, nil, repo, nil, config.FaceConfig{})
		_, err := portal.GetNotice(f.ctx, f.tc, id)
		require.NoError(t, err)
		run(portal)
		return nil
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead})
	require.NoError(t, err)
}

func TestDedicatedNoticeDeleteAfterConcurrentSubmission(t *testing.T) {
	for _, state := range []string{"pending", "scheduled"} {
		t.Run(state, func(t *testing.T) {
			f := newScheduledClass(t)
			draft := int8(domain.NoticeStatusDraft)
			in := service.TeacherNoticeInput{Title: "draft", Status: &draft, ClassIDs: []uint64{f.tc.ClassID}}
			row, err := f.portal.CreateNotice(f.ctx, f.tc, in)
			require.NoError(t, err)
			id := row["id"].(uint64)
			now := time.Now()
			withNoticeSnapshot(t, f, id, func(stale *service.TeacherPortalService) {
				in.Status, in.Content = nil, "submitted"
				in.ScheduleEnabled, in.ScheduledAt = true, now.Add(time.Hour).Format(time.RFC3339)
				result, err := f.portal.UpdateNotice(f.ctx, f.tc, id, in)
				require.NoError(t, err)
				require.Equal(t, domain.NoticeStatusPending, result["status"])
				if state == "scheduled" {
					require.NoError(t, f.decide(id, now, domain.AuditStatusApproved))
				}
				assert.ErrorIs(t, stale.DeleteNotice(f.ctx, f.tc, id), service.ErrTeacherNoticeState)
			})

			// The committed submission must still be reviewable and publish exactly once.
			if state == "pending" {
				require.NoError(t, f.decide(id, now, domain.AuditStatusApproved))
			}
			for _, want := range []bool{true, false} {
				published, err := f.repo.PublishScheduledNotice(context.Background(), id, now.Add(2*time.Hour))
				require.NoError(t, err)
				require.Equal(t, want, published)
			}
			assertRowCount(t, f.h, &domain.NoticeTarget{}, 1, "notice_id=? AND class_id=?", id, f.tc.ClassID)
			var queued int64
			require.NoError(t, f.h.DB.Table("miniapp_notice_dispatches").
				Where("kindergarten_id=? AND notice_id=? AND state='queued'", f.kg.ID, id).Count(&queued).Error)
			require.Zero(t, queued)
		})
	}
}

func TestDedicatedNoticeRemindAfterConcurrentReceipt(t *testing.T) {
	for _, action := range []string{"read", "confirm"} {
		t.Run(action, func(t *testing.T) {
			f := newScheduledClass(t)
			row, err := f.portal.CreateNotice(f.ctx, f.tc, service.TeacherNoticeInput{
				Title: "notice", Content: "published", NeedConfirm: true, ClassIDs: []uint64{f.tc.ClassID},
			})
			require.NoError(t, err)
			id := row["id"].(uint64)
			require.NoError(t, f.decide(id, time.Now(), domain.AuditStatusApproved))
			t.Cleanup(func() {
				f.h.HardDelete(t, &domain.NoticeReadLog{}, "notice_id=?", id)
				f.h.HardDelete(t, &domain.NoticeReminder{}, "notice_id=?", id)
				f.h.HardDelete(t, &domain.Message{}, "kindergarten_id=? AND reference_id=? AND type=?", f.kg.ID, id, domain.MessageTypeNotice)
			})

			db := f.h.DB
			var identity domain.UserIdentity
			require.NoError(t, db.Where("user_id=? AND app_id=?", f.parentID, f.app("parent")).First(&identity).Error)
			claims, err := auth.ParseAccess(f.h.Secret, f.login("parent", identity.OpenID).Token)
			require.NoError(t, err)
			ctx, err := f.h.Auth.DedicatedRequest(context.Background(), claims)
			require.NoError(t, err)
			parent := service.NewParentPortalService(db, repository.NewParentRepo(db), repository.NewUserRoleRepo(db),
				repository.NewStudentRepo(db), repository.NewClassRepo(db), repository.NewPickupRepo(db), repository.NewCalendarRepo(db), f.repo)
			pc, err := parent.ResolveContext(ctx, f.parentID, f.kg.ID, &f.childID)
			require.NoError(t, err)
			withNoticeSnapshot(t, f, id, func(stale *service.TeacherPortalService) {
				if action == "read" {
					require.NoError(t, parent.MarkNoticeRead(ctx, pc, id))
				} else {
					_, err := parent.ConfirmNotice(ctx, pc, id)
					require.NoError(t, err)
				}
				result, err := stale.RemindNotice(f.ctx, f.tc, id)
				require.NoError(t, err)
				assert.EqualValues(t, 0, result["reminded_count"])
				assert.EqualValues(t, 0, result["skipped_count"])
			})
			assertRowCount(t, f.h, &domain.NoticeReadLog{}, 1, "notice_id=? AND user_id=?", id, f.parentID)
			assertRowCount(t, f.h, &domain.NoticeReminder{}, 0, "notice_id=?", id)
			assertRowCount(t, f.h, &domain.Message{}, 0, "kindergarten_id=? AND reference_id=? AND type=?", f.kg.ID, id, domain.MessageTypeNotice)
		})
	}
}

func TestDedicatedNoticeDeleteRollsBackCleanup(t *testing.T) {
	f := newScheduledClass(t)
	draft := int8(domain.NoticeStatusDraft)
	row, err := f.portal.CreateNotice(f.ctx, f.tc, service.TeacherNoticeInput{
		Title: "draft", Status: &draft, ClassIDs: []uint64{f.tc.ClassID},
	})
	require.NoError(t, err)
	id := row["id"].(uint64)
	attachment := &domain.NoticeAttachment{NoticeID: id, FileType: "image", FileURL: "fixture.jpg"}
	require.NoError(t, f.h.DB.Create(attachment).Error)
	t.Cleanup(func() { f.h.HardDelete(t, attachment, "id=?", attachment.ID) })

	// Fail only this request's final cleanup, after the soft delete and attachment removal.
	type faultKey struct{}
	ctx := context.WithValue(f.ctx, faultKey{}, true)
	failure := errors.New("target cleanup failed")
	const hook = "test:notice-target-cleanup"
	deletes := f.h.DB.Callback().Delete()
	require.NoError(t, deletes.Before("gorm:delete").Register(hook, func(q *gorm.DB) {
		if q.Statement.Context.Value(faultKey{}) == true && q.Statement.Table == "notice_targets" {
			_ = q.AddError(failure)
		}
	}))
	defer func() { require.NoError(t, deletes.Remove(hook)) }()

	require.ErrorIs(t, f.portal.DeleteNotice(ctx, f.tc, id), failure)
	detail, err := f.portal.GetNotice(f.ctx, f.tc, id)
	require.NoError(t, err)
	require.Len(t, detail["attachments"], 1)
	require.Len(t, detail["class_names"], 1)
	require.NoError(t, f.portal.DeleteNotice(f.ctx, f.tc, id))
	assertRowCount(t, f.h, &domain.NoticeAttachment{}, 0, "notice_id=?", id)
	assertRowCount(t, f.h, &domain.NoticeTarget{}, 0, "notice_id=?", id)
	require.ErrorIs(t, f.portal.DeleteNotice(f.ctx, f.tc, id), service.ErrTeacherNotFound)
}

func TestDedicatedNoticeDraftRequiresCurrentTeacher(t *testing.T) {
	f := newScheduledClass(t)
	makeDraft := func() uint64 {
		t.Helper()
		draft := int8(domain.NoticeStatusDraft)
		row, err := f.portal.CreateNotice(f.ctx, f.tc, service.TeacherNoticeInput{Title: "draft", Status: &draft})
		require.NoError(t, err)
		return row["id"].(uint64)
	}
	first, second := makeDraft(), makeDraft()
	require.ErrorIs(t, f.portal.DeleteNotice(context.Background(), f.tc, first), service.ErrTeacherForbidden)
	f.act("suspend", "parent", "")
	require.NoError(t, f.portal.DeleteNotice(f.ctx, f.tc, first))
	f.act("suspend", "teacher", "")
	require.ErrorIs(t, f.portal.DeleteNotice(f.ctx, f.tc, second), service.ErrTeacherForbidden)
	assertRowCount(t, f.h, &domain.Notice{}, 1, "id=? AND status=?", second, domain.NoticeStatusDraft)
}
