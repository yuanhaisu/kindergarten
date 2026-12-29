package authharness_test

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/service"
)

// Withdrawing a release file does not need any MySQL lock. Interleave that
// change with the final SQL write, then observe the transaction from outside.
func withdrawNoticeRelease(t *testing.T, f *scheduledClass, table, file string, create bool) func() {
	t.Helper()
	path := filepath.Join(f.directory, file+".json")
	raw, err := os.ReadFile(path)
	require.NoError(t, err)

	return afterNoticeWrite(t, f, table, create, func() { require.NoError(t, os.Remove(path)) },
		func() { require.NoError(t, os.WriteFile(path, raw, 0600)) })
}

func afterNoticeWrite(t *testing.T, f *scheduledClass, table string, create bool, change, reset func()) func() {
	t.Helper()
	const hook = "dmp_test:late_notice_release"
	calls := 0
	withdraw := func(q *gorm.DB) {
		if q.Error != nil || q.RowsAffected < 1 || q.Statement.Table != table || calls > 0 {
			return
		}
		calls++
		change()
	}
	cb := f.h.DB.Callback().Update()
	after := "gorm:update"
	if create {
		cb = f.h.DB.Callback().Create()
		after = "gorm:create"
	}
	require.NoError(t, cb.After(after).Register(hook, withdraw))
	restore := func() {
		t.Helper()
		reset()
		require.Equal(t, 1, calls)
	}
	t.Cleanup(func() { require.NoError(t, cb.Remove(hook)); restore() })
	return restore
}

func TestDedicatedScheduledNoticeLateRelease(t *testing.T) {
	ctx, due := context.Background(), time.Now().Add(2*time.Hour)
	for _, origin := range []string{"teacher", "admin"} {
		t.Run(origin, func(t *testing.T) {
			var f *scheduledClass
			var id uint64
			if origin == "admin" {
				g := queueAdminNotice(t, "notice:manage")
				f, id = g.scheduledClass, g.notice
			} else {
				f = newScheduledClass(t)
				id = f.create()
			}
			restore := withdrawNoticeRelease(t, f, "notices", f.app("parent")+".1", false)
			ok, err := f.repo.PublishScheduledNotice(ctx, id, due)
			require.ErrorIs(t, err, service.ErrPairUnavailable)
			require.False(t, ok)
			assertRowCount(t, f.h, &domain.Notice{}, 1, "id=? AND status=? AND published_at IS NULL", id, domain.NoticeStatusScheduled)
			var count int64
			require.NoError(t, f.h.DB.Table("miniapp_notice_dispatches").Where("notice_id=? AND state='queued' AND origin=?", id, origin).Count(&count).Error)
			require.EqualValues(t, 1, count)
			restore()
			for i := 0; i < 2; i++ {
				ok, err = f.repo.PublishScheduledNotice(ctx, id, due)
				require.NoError(t, err)
				require.Equal(t, i == 0, ok)
			}
		})
	}
	for _, role := range []string{"parent", "teacher"} {
		t.Run("unavailable-"+role, func(t *testing.T) {
			f := newScheduledClass(t)
			id := f.create()
			app := f.app(role)
			target := f.keys[app]
			restore := afterNoticeWrite(t, f, "notices", false, func() { delete(f.keys, app) }, func() { f.keys[app] = target })
			ok, err := f.repo.PublishScheduledNotice(ctx, id, due)
			require.ErrorIs(t, err, service.ErrPairUnavailable)
			require.False(t, ok)
			f.checkDispatch(id, "queued")
			restore()
			ok, err = f.repo.PublishScheduledNotice(ctx, id, due)
			require.NoError(t, err)
			require.True(t, ok)
			f.checkDispatch(id, "published")
		})
	}
	t.Run("admin-independent-of-teacher", func(t *testing.T) {
		g := queueAdminNotice(t, "notice:manage")
		app := g.app("teacher")
		target := g.keys[app]
		restore := afterNoticeWrite(t, g.scheduledClass, "notices", false, func() { delete(g.keys, app) }, func() { g.keys[app] = target })
		ok, err := g.repo.PublishScheduledNotice(ctx, g.notice, due)
		require.NoError(t, err)
		require.True(t, ok)
		restore()
	})
	t.Run("approval", func(t *testing.T) {
		f := newScheduledClass(t)
		id := f.submit()
		restore := withdrawNoticeRelease(t, f, "notices", f.app("teacher")+".1", false)
		require.ErrorIs(t, f.decide(id, due, domain.AuditStatusApproved), service.ErrPairUnavailable)
		assertRowCount(t, f.h, &domain.Notice{}, 1, "id=? AND status=? AND published_at IS NULL", id, domain.NoticeStatusPending)
		assertRowCount(t, f.h, &domain.ContentAudit{}, 1, "kindergarten_id=? AND target_id=? AND status=? AND reviewed_at IS NULL", f.kg.ID, id, domain.AuditStatusPending)
		f.checkDispatch(id, "queued")
		restore()
		require.NoError(t, f.decide(id, due, domain.AuditStatusApproved))
		f.checkDispatch(id, "published")
	})
	t.Run("dispatch", func(t *testing.T) {
		f := newScheduledClass(t)
		restore := withdrawNoticeRelease(t, f, "miniapp_notice_dispatches", fmt.Sprintf("brand-%d-b1", f.kg.ID), true)
		_, err := f.submitNotice()
		require.Error(t, err)
		assertRowCount(t, f.h, &domain.Notice{}, 0, "kindergarten_id=?", f.kg.ID)
		assertRowCount(t, f.h, &domain.ContentAudit{}, 0, "kindergarten_id=?", f.kg.ID)
		restore()
		f.checkDispatch(f.submit(), "queued")
	})
	t.Run("reminder", func(t *testing.T) {
		f := newScheduledClass(t)
		id := f.create()
		ok, err := f.repo.PublishScheduledNotice(ctx, id, due)
		require.NoError(t, err)
		require.True(t, ok)
		restore := withdrawNoticeRelease(t, f, "messages", "compat-"+f.pair.Teacher.BuildSHA256+"-"+f.pair.Parent.BuildSHA256, true)
		_, err = f.portal.RemindNotice(f.ctx, f.tc, id)
		require.ErrorIs(t, err, service.ErrPairUnavailable)
		assertRowCount(t, f.h, &domain.Message{}, 0, "reference_id=?", id)
		assertRowCount(t, f.h, &domain.NoticeReminder{}, 0, "notice_id=?", id)
		restore()
		retry, err := f.h.Auth.DedicatedRequest(ctx, f.claims)
		require.NoError(t, err)
		row, err := f.portal.RemindNotice(retry, f.tc, id)
		require.NoError(t, err)
		require.EqualValues(t, 1, row["reminded_count"])
		assertRowCount(t, f.h, &domain.Message{}, 1, "reference_id=?", id)
	})
}
