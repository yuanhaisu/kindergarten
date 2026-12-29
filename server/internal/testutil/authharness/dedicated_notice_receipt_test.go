package authharness_test

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
)

func (f *scheduledClass) publishedForConfirmation() uint64 {
	t := f.t
	t.Helper()
	row, err := f.portal.CreateNotice(f.ctx, f.tc, service.TeacherNoticeInput{
		Title: "synthetic", Content: "synthetic", NeedConfirm: true, ClassIDs: []uint64{f.tc.ClassID},
	})
	require.NoError(t, err)
	id := row["id"].(uint64)
	require.NoError(t, f.decide(id, time.Now(), domain.AuditStatusApproved))
	t.Cleanup(func() { f.h.HardDelete(t, &domain.NoticeReadLog{}, "notice_id=?", id) })
	return id
}

func (f *scheduledClass) parentReceiptContext(selected uint64) (*service.ParentPortalService, context.Context, *service.ParentPortalContext) {
	t, db := f.t, f.h.DB
	t.Helper()
	var identity domain.UserIdentity
	require.NoError(t, db.Where("user_id=? AND app_id=?", f.parentID, f.app("parent")).First(&identity).Error)
	parent := service.NewParentPortalService(db, repository.NewParentRepo(db), repository.NewUserRoleRepo(db),
		repository.NewStudentRepo(db), repository.NewClassRepo(db), repository.NewPickupRepo(db), repository.NewCalendarRepo(db), f.repo)
	ctx := mediaContext(t, f.dmpGarden, "parent", identity.OpenID)
	pc, err := parent.ResolveContext(ctx, f.parentID, f.kg.ID, &selected)
	require.NoError(t, err)
	return parent, ctx, pc
}

// A notice is visible at family scope. The selected child stays enrolled
// while a different child loses the only link to the targeted class.
func TestDedicatedScheduledNoticeStaleSibling(t *testing.T) {
	for _, change := range []string{"unlink", "transfer"} {
		t.Run(change, func(t *testing.T) {
			f := newScheduledClass(t)
			selected := seedSupportChild(t, f.h, f.kg, f.parentID, "selected")
			require.NotEqual(t, f.tc.ClassID, selected.ClassID)
			id, control := f.publishedForConfirmation(), f.publishedForConfirmation()
			parent, ctx, pc := f.parentReceiptContext(selected.ID)
			require.Len(t, pc.Students, 2)
			check := func(want int64) {
				t.Helper()
				list, err := parent.ListNotices(ctx, pc, "", 1, 10)
				require.NoError(t, err)
				assert.EqualValues(t, want, list["total"])
				assert.EqualValues(t, want, list["unread_count"])
				assert.EqualValues(t, want, list["pending_count"])
				feed, err := parent.ListHomeFeeds(ctx, pc, 1, 10)
				require.NoError(t, err)
				assert.EqualValues(t, want, feed["total"])
				home, err := parent.HomeOverview(ctx, pc)
				require.NoError(t, err)
				summary := home["today_summary"].(map[string]any)
				assert.EqualValues(t, want, summary["pending_confirm_count"])
				if want == 0 {
					assert.EqualValues(t, 0, summary["new_notice_count"])
				}
			}
			check(2)
			_, err := parent.GetNotice(ctx, pc, id)
			require.NoError(t, err)
			require.NoError(t, parent.MarkNoticeRead(ctx, pc, control))
			_, err = parent.ConfirmNotice(ctx, pc, control)
			require.NoError(t, err)
			if change == "unlink" {
				require.NoError(t, f.h.DB.Where("user_id=? AND student_id=?", f.parentID, f.childID).Delete(&domain.StudentParent{}).Error)
			} else {
				require.NoError(t, f.h.DB.Model(&domain.Student{}).Where("id=?", f.childID).Update("class_id", selected.ClassID).Error)
				t.Cleanup(func() {
					require.NoError(t, f.h.DB.Model(&domain.Student{}).Where("id=?", f.childID).Update("class_id", f.tc.ClassID).Error)
				})
			}
			check(0)
			_, err = parent.GetNotice(ctx, pc, id)
			assert.ErrorIs(t, err, service.ErrParentNotFound)
			assert.ErrorIs(t, parent.MarkNoticeRead(ctx, pc, id), service.ErrParentNotFound)
			_, err = parent.ConfirmNotice(ctx, pc, id)
			assert.ErrorIs(t, err, service.ErrParentNotFound)
			assertRowCount(t, f.h, &domain.NoticeReadLog{}, 0, "notice_id=?", id)
			assertRowCount(t, f.h, &domain.NoticeReadLog{}, 1, "notice_id=? AND user_id=? AND confirmed_at IS NOT NULL", control, f.parentID)
		})
	}
}

func TestDedicatedScheduledNoticeReceiptRevoked(t *testing.T) {
	for _, change := range []string{"suspend", "unavailable"} {
		t.Run(change, func(t *testing.T) {
			f := newScheduledClass(t)
			id := f.publishedForConfirmation()
			parent, ctx, pc := f.parentReceiptContext(f.childID)
			want := service.ErrTokenRevoked
			if change == "suspend" {
				f.act("suspend", "parent", "")
			} else {
				delete(f.keys, f.app("parent"))
				want = service.ErrAuthStorageUnavailable
			}
			require.ErrorIs(t, parent.MarkNoticeRead(ctx, pc, id), want)
			require.ErrorIs(t, service.DedicatedWriteDenial(ctx), want)
			_, err := parent.ConfirmNotice(ctx, pc, id)
			require.ErrorIs(t, err, want)
			assertRowCount(t, f.h, &domain.NoticeReadLog{}, 0, "notice_id=?", id)
		})
	}
}

// Hold the real parent transaction after it locks the notice. If it did
// not take the garden first, let the teacher acquire it before resuming.
// Both calls must commit and a read-first notice must never be reminded.
func TestDedicatedScheduledNoticeReceiptAndReminder(t *testing.T) {
	for _, action := range []string{"read", "confirm"} {
		t.Run(action, func(t *testing.T) {
			f := newScheduledClass(t)
			db := f.h.DB
			id := f.publishedForConfirmation()
			parent, parentCtx, pc := f.parentReceiptContext(f.childID)

			type requestKey struct{}
			parentCtx, cancelParent := context.WithTimeout(context.WithValue(parentCtx, requestKey{}, "parent"), 15*time.Second)
			defer cancelParent()
			teacherCtx, cancelTeacher := context.WithTimeout(context.WithValue(f.ctx, requestKey{}, "teacher"), 15*time.Second)
			defer cancelTeacher()
			var parentFirst bool
			held, release := make(chan struct{}), make(chan struct{})
			var unlocked sync.Once
			resume := func() { unlocked.Do(func() { close(release) }) }
			defer resume()
			const hook = "test:notice-receipt"
			query := db.Callback().Query()
			require.NoError(t, query.Before("gorm:query").Register(hook, func(q *gorm.DB) {
				_, locked := q.Statement.Clauses["FOR"]
				_, garden := q.Statement.Dest.(*domain.Kindergarten)
				if locked && garden && q.Statement.Context.Value(requestKey{}) == "teacher" && parentFirst {
					// The parent already owns the garden, so the teacher must wait.
					resume()
				}
			}))
			defer func() { require.NoError(t, query.Remove(hook)) }()
			require.NoError(t, query.After("gorm:query").Register(hook+"_after", func(q *gorm.DB) {
				if _, locked := q.Statement.Clauses["FOR"]; !locked || q.Error != nil {
					return
				}
				switch q.Statement.Context.Value(requestKey{}) {
				case "parent":
					switch q.Statement.Dest.(type) {
					case *domain.Kindergarten:
						parentFirst = true
					case *domain.Notice:
						close(held)
						select {
						case <-release:
						case <-parentCtx.Done():
						}
					}
				case "teacher":
					if _, garden := q.Statement.Dest.(*domain.Kindergarten); garden {
						resume()
					}
				}
			}))
			defer func() { require.NoError(t, query.Remove(hook+"_after")) }()
			receipt := make(chan error, 1)
			go func() {
				if action == "read" {
					receipt <- parent.MarkNoticeRead(parentCtx, pc, id)
				} else {
					_, err := parent.ConfirmNotice(parentCtx, pc, id)
					receipt <- err
				}
			}()
			select {
			case <-held:
			case err := <-receipt:
				t.Fatalf("parent did not lock notice: %v", err)
			case <-parentCtx.Done():
				receiptErr := <-receipt
				t.Fatalf("parent did not reach notice lock: %v (receipt: %v)", parentCtx.Err(), receiptErr)
			}
			reminder, err := f.portal.RemindNotice(teacherCtx, f.tc, id)
			resume()
			receiptErr := <-receipt
			require.NoError(t, err)
			require.NoError(t, receiptErr)
			require.True(t, parentFirst)
			require.EqualValues(t, 0, reminder["reminded_count"])
			check := "notice_id=? AND user_id=? AND read_at IS NOT NULL"
			if action == "confirm" {
				check += " AND confirmed_at IS NOT NULL"
			}
			assertRowCount(t, f.h, &domain.NoticeReadLog{}, 1, check, id, f.parentID)
			assertRowCount(t, f.h, &domain.NoticeReminder{}, 0, "notice_id=?", id)
			assertRowCount(t, f.h, &domain.Message{}, 0, "reference_id=? AND type=?", id, domain.MessageTypeNotice)
		})
	}
}
