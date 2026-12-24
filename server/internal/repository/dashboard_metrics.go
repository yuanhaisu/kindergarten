package repository

import (
	"context"
	"time"

	"kindergarten-server/internal/domain"
)

type LeaveTypeCount struct {
	LeaveType string
	Total     int64
}

func (r *DashboardRepo) ApprovedLeaveTypes(ctx context.Context, kg uint64, start, end time.Time) ([]LeaveTypeCount, error) {
	// start_date 是日历日期。不要让驱动按 DSN 时区转换业务日零点。
	var rows []LeaveTypeCount
	err := r.db.WithContext(ctx).Model(&domain.LeaveRequest{}).
		Select("leave_type, COUNT(*) AS total").
		Where("kindergarten_id = ? AND status = ? AND start_date >= ? AND start_date < ?", kg, domain.LeaveStatusApproved, start.Format(time.DateOnly), end.Format(time.DateOnly)).
		Group("leave_type").Scan(&rows).Error
	return rows, err
}

type NoticeReadTotals struct {
	ReadTotal   int64
	TargetTotal int64
}

// Sum unique parents per notice, so siblings in different target classes count once.
func (r *DashboardRepo) PublishedNoticeReads(ctx context.Context, kg uint64, start, end time.Time) (NoticeReadTotals, error) {
	var totals NoticeReadTotals
	err := r.db.WithContext(ctx).Raw(`
 SELECT COALESCE(SUM(read_users),0) AS read_total, COALESCE(SUM(parent_total),0) AS target_total
 FROM (
   SELECT n.id, COUNT(DISTINCT sp.user_id) AS parent_total,
          COUNT(DISTINCT rl.user_id) AS read_users
   FROM notices n
   JOIN notice_targets t ON t.notice_id = n.id AND t.kindergarten_id = n.kindergarten_id AND t.deleted_at IS NULL
   `+noticeRecipientJoins+`
   WHERE n.kindergarten_id = ? AND n.status = ? AND n.deleted_at IS NULL
     AND n.published_at >= ? AND n.published_at < ?
   GROUP BY n.id
 ) monthly`, kg, domain.NoticeStatusPublished, start, end).Scan(&totals).Error
	return totals, err
}
