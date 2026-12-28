package authharness_test

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
)

// Submit through the normal review path so a dedicated garden has its own
// durable proof. Changing only the due date below avoids sleeping in tests.
func (f *scheduledClass) queueOtherGarden(kg *domain.Kindergarten) uint64 {
	t, h := f.t, f.h
	t.Helper()
	admin := seedMember(t, h, "", "", memberRole{"admin", kg})
	require.NoError(t, h.DB.Model(&domain.UserRole{}).Where("kindergarten_id=? AND user_id=?", kg.ID, admin.ID).Update("admin_role", "super_admin").Error)
	class := &domain.Class{KindergartenID: kg.ID, Name: "synthetic"}
	require.NoError(t, h.DB.Create(class).Error)
	t.Cleanup(func() {
		require.NoError(t, h.DB.Exec("DELETE FROM miniapp_notice_dispatches WHERE kindergarten_id=?", kg.ID).Error)
		h.HardDelete(t, &domain.OperationLog{}, "kindergarten_id=?", kg.ID)
		h.HardDelete(t, &domain.ContentAudit{}, "kindergarten_id=?", kg.ID)
		h.HardDelete(t, &domain.NoticeTarget{}, "kindergarten_id=?", kg.ID)
		h.HardDelete(t, &domain.Notice{}, "kindergarten_id=?", kg.ID)
		h.HardDelete(t, class, "id=?", class.ID)
	})
	ctx := context.Background()
	svc := service.NewNoticeService(f.repo, repository.NewOperationLogRepo(h.DB))
	when := time.Now().Add(time.Hour).Format(time.RFC3339)
	row, err := svc.CreateNotice(ctx, kg.ID, admin.ID, service.CreateNoticeReq{
		Title: "synthetic", Content: "synthetic", Category: "other", ClassIDs: []uint64{class.ID}, ScheduledAt: &when,
	}, "", "")
	require.NoError(t, err)
	id := row["id"].(uint64)
	now := time.Now()
	if domain.NoticeStatus(row["status"].(int)) == domain.NoticeStatusPending {
		require.NoError(t, f.repo.DecideNotice(ctx, &domain.ContentAudit{
			KindergartenID: kg.ID, TargetID: id, ReviewerID: &admin.ID, Status: domain.AuditStatusApproved, ReviewedAt: &now,
		}))
	}
	return id
}

// TC-DMP-0019: a full page of transient failures must not block the next
// garden. Equal millisecond timestamps exercise the ID tie-breaker.
func TestDedicatedScheduledNoticeQueueIsolation(t *testing.T) {
	f := newScheduledClass(t)
	ctx := context.Background()
	ids := make([]uint64, 100)
	for i := range ids {
		ids[i] = f.create()
	}
	other := f.open()
	next := f.queueOtherGarden(other.kg)
	shared := seedKindergartenWithChannel(t, f.h, "synthetic", domain.AppChannelShared)
	last := f.queueOtherGarden(shared)
	due := time.Now().Add(-time.Minute).Truncate(time.Millisecond)
	result := f.h.DB.Model(&domain.Notice{}).Where("id IN ? AND status=?", append(ids, next, last), domain.NoticeStatusScheduled).Update("scheduled_at", due)
	require.NoError(t, result.Error)
	require.EqualValues(t, 102, result.RowsAffected)

	app := f.app("parent")
	key := f.keys[app]
	delete(f.keys, app)
	s := service.NewNoticeSchedulerForApp(f.repo)
	run := func(want int) {
		t.Helper()
		published, err := s.RunOnce(ctx)
		require.NoError(t, err)
		require.Equal(t, want, published)
	}
	run(0)
	run(2)
	for kg, id := range map[uint64]uint64{other.kg.ID: next, shared.ID: last} {
		n, err := f.repo.FindNoticeByID(ctx, kg, id)
		require.NoError(t, err)
		require.NotNil(t, n)
		require.Equal(t, domain.NoticeStatusPublished, n.Status)
		require.NotNil(t, n.PublishedAt)
	}
	assertRowCount(t, f.h, &domain.Notice{}, 100, "kindergarten_id=? AND status=? AND published_at IS NULL", f.kg.ID, domain.NoticeStatusScheduled)
	f.keys[app] = key
	run(100)
	run(0)
	assertRowCount(t, f.h, &domain.Notice{}, 100, "kindergarten_id=? AND status=? AND published_at IS NOT NULL", f.kg.ID, domain.NoticeStatusPublished)
}
