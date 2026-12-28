package authharness_test

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/issuance"
	"kindergarten-server/internal/service"
)

func (f *scheduledClass) checkDispatch(id uint64, state string) {
	t := f.t
	t.Helper()
	var rows []struct {
		KindergartenID, ActorID uint64
		Origin, State, Reason   string
	}
	require.NoError(t, f.h.DB.Table("miniapp_notice_dispatches").
		Select("kindergarten_id,actor_id,origin,state,reason").Where("notice_id=?", id).Find(&rows).Error)
	require.Len(t, rows, 1)
	require.Equal(t, f.kg.ID, rows[0].KindergartenID)
	require.Equal(t, f.tc.UserID, rows[0].ActorID)
	require.Equal(t, "teacher", rows[0].Origin)
	require.Equal(t, state, rows[0].State)
	if state == "cancelled" {
		require.Equal(t, "authority_changed", rows[0].Reason)
		assertRowCount(t, f.h, &domain.Notice{}, 1, "id=? AND status=? AND scheduled_at IS NULL AND published_at IS NULL", id, domain.NoticeStatusDraft)
	} else {
		require.Empty(t, rows[0].Reason)
		if state == "published" {
			assertRowCount(t, f.h, &domain.Notice{}, 1, "id=? AND status=? AND published_at IS NOT NULL", id, domain.NoticeStatusPublished)
		}
	}
}

// Race two workers on the same approved pair of jobs. Neither worker can
// claim unrelated rows from other fixtures, including on a failed test run.
func raceNoticeJobs(t *testing.T, a, b *scheduledClass, change func()) {
	t.Helper()
	left, right := a.create(), b.create()
	a.checkDispatch(left, "queued")
	b.checkDispatch(right, "queued")
	change()
	due := time.Now().Add(2 * time.Hour)
	type result struct {
		published bool
		err       error
	}
	start := make(chan struct{})
	done := make(chan result, 4)
	calls := len(a.h.WeChat.Calls())
	for _, worker := range []*scheduledClass{a, b} {
		for _, id := range []uint64{left, right} {
			go func() {
				<-start
				ok, err := worker.repo.PublishScheduledNotice(context.Background(), id, due)
				done <- result{ok, err}
			}()
		}
	}
	close(start)
	var published int
	for range 4 {
		r := <-done
		if r.err != nil {
			t.Errorf("publish failed: %v", r.err)
		}
		if r.published {
			published++
		}
	}
	require.Equal(t, 1, published)
	a.checkDispatch(left, "cancelled")
	b.checkDispatch(right, "published")
	for _, id := range []uint64{left, right} {
		assertRowCount(t, a.h, &domain.ContentAudit{}, 1, "target_id=? AND target_type=? AND status=?", id, domain.AuditTargetNotice, domain.AuditStatusApproved)
		ok, err := b.repo.PublishScheduledNotice(context.Background(), id, due)
		require.NoError(t, err)
		require.False(t, ok)
	}
	_, err := a.portal.RemindNotice(a.ctx, a.tc, right)
	require.ErrorIs(t, err, service.ErrTeacherNotFound)
	for i := range 2 {
		row, err := b.portal.RemindNotice(b.ctx, b.tc, right)
		require.NoError(t, err)
		require.EqualValues(t, 1-i, row["reminded_count"])
	}
	assertRowCount(t, a.h, &domain.NoticeReminder{}, 1, "notice_id IN ?", []uint64{left, right})
	assertRowCount(t, a.h, &domain.Message{}, 1, "reference_id IN ? AND type=?", []uint64{left, right}, domain.MessageTypeNotice)
	assertRowCount(t, b.h, &domain.Message{}, 1, "reference_id=? AND student_id=? AND user_id=? AND kindergarten_id=? AND context=?", right, b.childID, b.parentID, b.kg.ID, domain.MessageContextChild)
	require.Equal(t, calls, len(a.h.WeChat.Calls()), "in-app notices must not call WeChat")
}

func TestDedicatedScheduledNoticeRevokedBeforeLock(t *testing.T) {
	f := newScheduledClass(t)
	id := f.create()
	// Pause after the due job has been selected, but before its transaction
	// obtains the garden lock. Revoke and resume on another connection.
	type dispatchKey struct{}
	ctx := context.WithValue(context.Background(), dispatchKey{}, true)
	const hook = "test:notice-dispatch-before-lock"
	query := f.h.DB.Callback().Query()
	fired := false
	require.NoError(t, query.Before("gorm:query").Register(hook, func(q *gorm.DB) {
		_, locked := q.Statement.Clauses["FOR"]
		_, garden := q.Statement.Dest.(*domain.Kindergarten)
		if fired || !locked || !garden || q.Statement.Context.Value(dispatchKey{}) != true {
			return
		}
		fired = true
		f.act("suspend", "parent", "")
		f.act("resume", "parent", "")
	}))
	defer func() { require.NoError(t, query.Remove(hook)) }()
	ok, err := f.repo.PublishScheduledNotice(ctx, id, time.Now().Add(2*time.Hour))
	require.NoError(t, err)
	require.True(t, fired)
	require.False(t, ok)
	f.checkDispatch(id, "cancelled")
	next := f.create()
	ok, err = f.repo.PublishScheduledNotice(ctx, next, time.Now().Add(2*time.Hour))
	require.NoError(t, err)
	require.True(t, ok)
	f.checkDispatch(next, "published")
}

func (f *scheduledClass) releaseTeacher() {
	g := f.dmpGarden
	a, b := g.pair.Teacher, g.pair.Parent
	next := fmt.Sprintf("f%063x", g.kg.ID)
	now := time.Now().UTC().Add(-time.Hour)
	g.write(a.AppID+".2", issuance.Receipt{
		Target:      issuance.Target{KindergartenID: g.kg.ID, AppID: a.AppID, PeerID: b.AppID, Role: "teacher", Name: a.Name},
		Environment: "staging", ReleaseVersion: "2", BrandVersion: a.BrandVersion, BrandSHA256: strings.Repeat("f", 64),
		BuildSHA256: next, ReviewRef: "fixture", PublishedAt: now,
	})
	g.write("compat-"+next+"-"+b.BuildSHA256, issuance.Compatibility{
		KindergartenID: g.kg.ID, Environment: "staging", TeacherBuild: next, ParentBuild: b.BuildSHA256,
		CheckedAt: now.Add(time.Minute), EvidenceRef: "fixture", Compatible: true,
	})
	g.write("upgrade-"+next, issuance.Upgrade{KindergartenID: g.kg.ID, Environment: "staging",
		TeacherBefore: a.BuildSHA256, TeacherAfter: next, ParentBefore: b.BuildSHA256, ParentAfter: b.BuildSHA256})
	g.act("release", "teacher", "2")
}

// TC-DMP-0019. Four independently bound accounts share the synthetic phone
// and OpenID value. Swap the garden whose permission changes and keep the
// other garden's original login throughout every retry.
func TestDedicatedScheduledNoticeTwoGardens(t *testing.T) {
	for i, name := range []string{"first", "second"} {
		t.Run(name, func(t *testing.T) {
			lab := newBusinessLab(t)
			oid := uniqueOpenID("queue")
			x, y := lab.bindPair(oid)
			if i == 1 {
				x, y = y, x
			}
			a := x.scheduledClass(x.teacher, x.child, x.parentID)
			b := y.scheduledClass(y.teacher, y.child, y.parentID)
			raceNoticeJobs(t, a, b, func() {
				a.act("suspend", "parent", "")
				a.act("resume", "parent", "")
			})
			raceNoticeJobs(t, a, b, func() {
				key := a.keys[a.app("parent")]
				key.Version++
				key.Fingerprint = strings.Repeat("b", 64)
				a.keys[key.AppID] = key
				a.act("verify", "parent", "")
			})
			raceNoticeJobs(t, a, b, a.releaseTeacher)
			a.act("rollback", "teacher", "1")
			a.ctx = mediaContext(t, a.dmpGarden, "teacher", oid)
			x.parent = x.login("parent", oid)
			raceNoticeJobs(t, a, b, func() {
				path := fmt.Sprintf("%s/%d", childrenPath, x.child.ID)
				expectBusiness(t, lab.h.Do(t, "DELETE", path, x.parent.Token, nil), 200, nil)
				y.checkChildren(t, y.child.ID)
			})
		})
	}
}
