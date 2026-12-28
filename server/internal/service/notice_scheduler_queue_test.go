package service

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
)

func runNoticePage(t *testing.T, s *NoticeScheduler, want int) {
	t.Helper()
	published, err := s.RunOnce(context.Background())
	require.NoError(t, err)
	require.Equal(t, want, published)
}

// 新到期通知持续填满队尾时，恢复的旧通知和游标之前的补入项也必须轮到。
func TestNoticeSchedulerQueueRotationUnderArrivals(t *testing.T) {
	f := newSchedulerFixture(t)
	first := time.Now().Add(-time.Hour).Truncate(time.Millisecond)
	later := first.Add(time.Millisecond)
	earlier := first.Add(-time.Millisecond)
	add := func(due time.Time) uint64 {
		return f.createNotice(t, "轮转", domain.NoticeStatusScheduled, &due, nil)
	}
	// 第二页的编号比第一页小，只有按时间和编号共同定位才能扫到。
	tail1, tail2 := add(later), add(later)
	failed, head := add(first), add(first)
	repo := &failOnePublishRepo{NoticeSchedulerRepo: f.repo, failID: failed}
	s := NewNoticeScheduler(repo, 0)
	s.limit = 2
	runNoticePage(t, s, 1)
	require.Equal(t, domain.NoticeStatusPublished, reloadNotice(t, f.db, head).Status)

	repo.failID = 0
	late := add(earlier)
	next1, next2 := add(later), add(later)
	runNoticePage(t, s, 2)
	for _, id := range []uint64{tail1, tail2} {
		require.Equal(t, domain.NoticeStatusPublished, reloadNotice(t, f.db, id).Status)
	}
	runNoticePage(t, s, 2)
	for _, id := range []uint64{late, failed} {
		require.Equal(t, domain.NoticeStatusPublished, reloadNotice(t, f.db, id).Status)
	}
	for _, id := range []uint64{next1, next2} {
		require.Equal(t, domain.NoticeStatusScheduled, reloadNotice(t, f.db, id).Status)
	}
	runNoticePage(t, s, 2)
	runNoticePage(t, s, 0)
}

// 同一实例同时 RunOnce 不能竞争游标，两个独立实例碰到同一条也只能有一次成功。
func TestNoticeSchedulerQueueConcurrentInstances(t *testing.T) {
	f := newSchedulerFixture(t)
	due := time.Now().Add(-time.Minute)
	failed := f.createNotice(t, "重试", domain.NoticeStatusScheduled, &due, nil)
	next := f.createNotice(t, "后续", domain.NoticeStatusScheduled, &due, nil)
	type result struct {
		n   int
		err error
	}
	start := make(chan struct{})
	results := make(chan result, 4)
	for range 2 {
		s := NewNoticeScheduler(failOnePublishRepo{NoticeSchedulerRepo: f.repo, failID: failed}, 0)
		s.limit = 1
		for range 2 {
			go func() {
				<-start
				n, err := s.RunOnce(context.Background())
				results <- result{n, err}
			}()
		}
	}
	close(start)
	published := 0
	for range 4 {
		r := <-results
		assert.NoError(t, r.err)
		published += r.n
	}
	require.Equal(t, 1, published)
	require.Equal(t, domain.NoticeStatusScheduled, reloadNotice(t, f.db, failed).Status)
	stamp := reloadNotice(t, f.db, next).PublishedAt
	require.NotNil(t, stamp)
	runNoticePage(t, f.scheduler, 1)
	require.Equal(t, stamp, reloadNotice(t, f.db, next).PublishedAt)
}

func TestNoticeSchedulerQueueVanishedTailAndScanError(t *testing.T) {
	f := newSchedulerFixture(t)
	due := time.Now().Add(-time.Minute)
	future := time.Now().Add(time.Hour)
	head := f.createNotice(t, "重试", domain.NoticeStatusScheduled, &due, nil)
	next := f.createNotice(t, "后续", domain.NoticeStatusScheduled, &due, nil)
	gone := f.createNotice(t, "删除", domain.NoticeStatusScheduled, &due, nil)
	f.createNotice(t, "撤回", domain.NoticeStatusRevoked, &due, nil)
	f.createNotice(t, "未来", domain.NoticeStatusScheduled, &future, nil)
	repo := &failOnePublishRepo{NoticeSchedulerRepo: f.repo, failID: head}
	s := NewNoticeScheduler(repo, 0)
	s.limit = 1
	runNoticePage(t, s, 0)

	repo.failID = 0
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err := s.RunOnce(ctx)
	require.ErrorIs(t, err, context.Canceled)
	runNoticePage(t, s, 1)
	require.Equal(t, domain.NoticeStatusPublished, reloadNotice(t, f.db, next).Status)
	require.NoError(t, f.db.Delete(&domain.Notice{}, gone).Error)
	// 队尾全都失效，不能空等一轮或重复处理已发布的通知。
	runNoticePage(t, s, 1)
	require.Equal(t, domain.NoticeStatusPublished, reloadNotice(t, f.db, head).Status)
	runNoticePage(t, s, 0)
}

type cancelNoticePageRepo struct {
	NoticeSchedulerRepo
	cancel context.CancelFunc
}

func (r cancelNoticePageRepo) PublishScheduledNotice(ctx context.Context, id uint64, now time.Time) (bool, error) {
	ok, err := r.NoticeSchedulerRepo.PublishScheduledNotice(ctx, id, now)
	r.cancel()
	return ok, err
}

func TestNoticeSchedulerQueueInterruptedPage(t *testing.T) {
	f := newSchedulerFixture(t)
	due := time.Now().Add(-time.Minute)
	ids := make([]uint64, 4)
	for i := range ids {
		ids[i] = f.createNotice(t, "中途取消", domain.NoticeStatusScheduled, &due, nil)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	s := NewNoticeScheduler(cancelNoticePageRepo{NoticeSchedulerRepo: f.repo, cancel: cancel}, 0)
	s.limit = 2
	n, err := s.RunOnce(ctx)
	require.ErrorIs(t, err, context.Canceled)
	require.Equal(t, 1, n)
	// 重试必须从尚未处理的第二条开始，已提交的第一条不会被重发。
	runNoticePage(t, s, 2)
	require.Equal(t, domain.NoticeStatusPublished, reloadNotice(t, f.db, ids[1]).Status)
	require.Equal(t, domain.NoticeStatusScheduled, reloadNotice(t, f.db, ids[3]).Status)
	runNoticePage(t, s, 1)
	runNoticePage(t, s, 0)
}
