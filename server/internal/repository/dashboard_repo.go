package repository

import (
	"context"
	"database/sql"
	"slices"
	"time"

	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
)

type DashboardRepo struct {
	db *gorm.DB
}

func NewDashboardRepo(db *gorm.DB) *DashboardRepo {
	return &DashboardRepo{db: db}
}

func (r *DashboardRepo) CountActiveStudents(ctx context.Context, kindergartenID uint64) (int64, error) {
	var n int64
	err := r.db.WithContext(ctx).Model(&domain.Student{}).
		Where("kindergarten_id = ? AND status = ?", kindergartenID, 1).
		Count(&n).Error
	return n, err
}

func (r *DashboardRepo) CountPickupByType(
	ctx context.Context,
	kindergartenID uint64,
	from, to time.Time,
	pickupType domain.PickupType,
) (int64, error) {
	var n int64
	err := r.db.WithContext(ctx).Model(&domain.PickupRecord{}).
		Where("kindergarten_id = ?", kindergartenID).
		Where("date >= ? AND date < ?", from, to).
		Where("type = ?", pickupType).
		Count(&n).Error
	return n, err
}

func (r *DashboardRepo) CountNoticesCreatedBetween(ctx context.Context, kindergartenID uint64, from, to time.Time) (int64, error) {
	var n int64
	err := r.db.WithContext(ctx).Model(&domain.Notice{}).
		Where("kindergarten_id = ?", kindergartenID).
		Where("created_at >= ? AND created_at < ?", from, to).
		Count(&n).Error
	return n, err
}

func (r *DashboardRepo) CountPendingLeaves(ctx context.Context, kindergartenID uint64) (int64, error) {
	var n int64
	err := r.db.WithContext(ctx).Model(&domain.LeaveRequest{}).
		Where("kindergarten_id = ? AND status = ?", kindergartenID, domain.LeaveStatusPending).
		Count(&n).Error
	return n, err
}

func (r *DashboardRepo) CountGrowthLogsByDate(ctx context.Context, kindergartenID uint64, from, to time.Time) (int64, error) {
	var n int64
	err := r.db.WithContext(ctx).Model(&domain.GrowthDailyLog{}).
		Where("kindergarten_id = ?", kindergartenID).
		Where("date >= ? AND date < ?", from, to).
		Count(&n).Error
	return n, err
}

func (r *DashboardRepo) CountParentTasksCreatedBetween(ctx context.Context, kindergartenID uint64, from, to time.Time) (int64, error) {
	var n int64
	err := r.db.WithContext(ctx).Model(&domain.ParentTask{}).
		Where("kindergarten_id = ?", kindergartenID).
		Where("created_at >= ? AND created_at < ?", from, to).
		Count(&n).Error
	return n, err
}

func (r *DashboardRepo) SumPositivePointsInRange(ctx context.Context, kindergartenID uint64, from, to time.Time) (int64, error) {
	var sum int64
	err := r.db.WithContext(ctx).Raw(`
SELECT COALESCE(SUM(pt.points), 0)
FROM point_transactions pt
INNER JOIN students s ON s.id = pt.student_id
WHERE s.kindergarten_id = ?
  AND pt.points > 0
  AND pt.created_at >= ? AND pt.created_at < ?`,
		kindergartenID, from, to).Scan(&sum).Error
	return sum, err
}

func (r *DashboardRepo) CountStudentsCreatedBetween(ctx context.Context, kindergartenID uint64, from, to time.Time) (int64, error) {
	var n int64
	err := r.db.WithContext(ctx).Model(&domain.Student{}).
		Where("kindergarten_id = ?", kindergartenID).
		Where("created_at >= ? AND created_at < ?", from, to).
		Count(&n).Error
	return n, err
}

func (r *DashboardRepo) CountNewParentRolesInMonth(ctx context.Context, kindergartenID uint64, from, to time.Time) (int64, error) {
	var n int64
	err := r.db.WithContext(ctx).Model(&domain.UserRole{}).
		Where("role = ? AND kindergarten_id = ?", "parent", kindergartenID).
		Where("created_at >= ? AND created_at < ?", from, to).
		Count(&n).Error
	return n, err
}

// AttendanceDayAgg 单日出勤聚合（按园所）
func (r *DashboardRepo) AttendanceDayAgg(
	ctx context.Context,
	kindergartenID uint64,
	from, to time.Time,
) (present, leave, absent int64, err error) {
	present, absent, leave, err = r.MonthAttendanceRollup(ctx, kindergartenID, from, to)
	return present, leave, absent, err
}

type ClassRankingRow struct {
	ClassID   uint64
	ClassName string
	Present   int64
	Total     int64
}

func (r *DashboardRepo) ClassRankingToday(ctx context.Context, kindergartenID uint64, dayStart, dayEnd time.Time) ([]ClassRankingRow, error) {
	var classes []domain.Class
	if err := r.db.WithContext(ctx).Where("kindergarten_id = ?", kindergartenID).Find(&classes).Error; err != nil {
		return nil, err
	}
	rows, err := NewAttendanceRepo(r.db).EffectiveRecords(ctx, kindergartenID, nil, dayStart, dayEnd)
	if err != nil {
		return nil, err
	}
	counts := map[uint64]int64{}
	for _, row := range rows {
		if row.Status == domain.AttendancePresent || row.Status == domain.AttendanceLate {
			counts[row.ClassID]++
		}
	}
	out := make([]ClassRankingRow, 0, len(classes))
	classRepo := NewClassRepo(r.db)
	const countBatchSize = 500
	for batch := range slices.Chunk(classes, countBatchSize) {
		classIDs := make([]uint64, len(batch))
		for i, c := range batch {
			classIDs[i] = c.ID
		}
		totals, err := classRepo.CountStudentsByClassIDs(ctx, kindergartenID, classIDs)
		if err != nil {
			return nil, err
		}
		for _, c := range batch {
			out = append(out, ClassRankingRow{
				ClassID: c.ID, ClassName: c.Name, Present: counts[c.ID], Total: totals[c.ID],
			})
		}
	}
	return out, nil
}

type GrowthClassAgg struct {
	ClassID   uint64 `gorm:"column:class_id"`
	ClassName string `gorm:"column:class_name"`
	LogsCount int64  `gorm:"column:logs_count"`
}

func (r *DashboardRepo) GrowthLogsByClass(ctx context.Context, kindergartenID uint64, from, to time.Time) ([]GrowthClassAgg, error) {
	var rows []GrowthClassAgg
	err := r.db.WithContext(ctx).Model(&domain.GrowthDailyLog{}).
		Select("growth_daily_logs.class_id AS class_id, classes.name AS class_name, COUNT(growth_daily_logs.id) AS logs_count").
		Joins("INNER JOIN classes ON classes.id = growth_daily_logs.class_id AND classes.kindergarten_id = ?", kindergartenID).
		Where("growth_daily_logs.kindergarten_id = ?", kindergartenID).
		Where("growth_daily_logs.date >= ? AND growth_daily_logs.date < ?", from, to).
		Group("growth_daily_logs.class_id, classes.name").
		Order("logs_count DESC").
		Limit(10).
		Scan(&rows).Error
	return rows, err
}

func (r *DashboardRepo) CountGrowthLogsInRange(ctx context.Context, kindergartenID uint64, from, to time.Time) (int64, error) {
	var n int64
	err := r.db.WithContext(ctx).Model(&domain.GrowthDailyLog{}).
		Where("kindergarten_id = ?", kindergartenID).
		Where("date >= ? AND date < ?", from, to).
		Count(&n).Error
	return n, err
}

func (r *DashboardRepo) CountGrowthMediaInRange(ctx context.Context, kindergartenID uint64, from, to time.Time) (int64, error) {
	var n int64
	err := r.db.WithContext(ctx).Model(&domain.GrowthMedia{}).
		Where("kindergarten_id = ?", kindergartenID).
		Where("created_at >= ? AND created_at < ?", from, to).
		Count(&n).Error
	return n, err
}

func (r *DashboardRepo) CountGrowthLikesForLogsInRange(ctx context.Context, kindergartenID uint64, from, to time.Time) (int64, error) {
	var n int64
	err := r.db.WithContext(ctx).Table("growth_likes").
		Joins("INNER JOIN growth_daily_logs ON growth_daily_logs.id = growth_likes.log_id").
		Where("growth_daily_logs.kindergarten_id = ?", kindergartenID).
		Where("growth_daily_logs.date >= ? AND growth_daily_logs.date < ?", from, to).
		Count(&n).Error
	return n, err
}

func (r *DashboardRepo) CountGrowthCommentsForLogsInRange(ctx context.Context, kindergartenID uint64, from, to time.Time) (int64, error) {
	var n int64
	err := r.db.WithContext(ctx).Table("growth_comments").
		Joins("INNER JOIN growth_daily_logs ON growth_daily_logs.id = growth_comments.log_id").
		Where("growth_daily_logs.kindergarten_id = ?", kindergartenID).
		Where("growth_daily_logs.date >= ? AND growth_daily_logs.date < ?", from, to).
		Count(&n).Error
	return n, err
}

// AttendanceCounts is the number of effective records for each dashboard status.
type AttendanceCounts struct {
	Present, Leave, Absent int64
}

func (c *AttendanceCounts) add(status domain.AttendanceStatus) {
	switch status {
	case domain.AttendancePresent, domain.AttendanceLate:
		c.Present++
	case domain.AttendanceLeave:
		c.Leave++
	case domain.AttendanceAbsent:
		c.Absent++
	}
}

// AttendanceCountsByDay reads effective statuses without retaining attendance details.
// Callers supply a bounded window of whole days in the business time zone.
func (r *DashboardRepo) AttendanceCountsByDay(ctx context.Context, kg uint64, from, to time.Time) (map[time.Time]AttendanceCounts, error) {
	attendance, approvedLeave := NewAttendanceRepo(r.db).attendanceSources(ctx, kg, nil, nil, from, to)
	loc := from.Location()
	type statusDecision struct {
		status      domain.AttendanceStatus
		keepPresent bool
	}
	type studentStatuses map[uint64]statusDecision
	statuses := make(map[time.Time]studentStatuses)
	statusesForDay := func(day time.Time) studentStatuses {
		students := statuses[day]
		if students == nil {
			students = make(studentStatuses)
			statuses[day] = students
		}
		return students
	}
	punches, err := attendance.Select("a.student_id,a.date,a.status,ar.decision").Rows()
	if err != nil {
		return nil, err
	}
	// Iteration errors, including a close error at EOF, are checked below.
	defer func() { _ = punches.Close() }()
	var student uint64
	var date time.Time
	var status domain.AttendanceStatus
	var decision sql.NullString
	for punches.Next() {
		if err := punches.Scan(&student, &date, &status, &decision); err != nil {
			return nil, err
		}
		students := statusesForDay(attendanceCalendarDay(date, loc))
		students[student] = statusDecision{status: status, keepPresent: decision.String == "present"}
	}
	if err := punches.Err(); err != nil {
		return nil, err
	}

	leaves, err := approvedLeave.Select("a.student_id,a.start_date,a.end_date").Rows()
	if err != nil {
		return nil, err
	}
	defer func() { _ = leaves.Close() }()
	var start, end time.Time
	for leaves.Next() {
		if err := leaves.Scan(&student, &start, &end); err != nil {
			return nil, err
		}

		for day := attendanceFirstLeaveDay(start, from); day.Before(to) && !day.After(end); day = day.AddDate(0, 0, 1) {
			students := statusesForDay(day)
			decision := students[student]
			decision.status = attendanceStatusDuringLeave(decision.status, decision.keepPresent)
			students[student] = decision
		}
	}
	if err := leaves.Err(); err != nil {
		return nil, err
	}

	counts := make(map[time.Time]AttendanceCounts, len(statuses))
	for day, students := range statuses {
		var dayCounts AttendanceCounts
		for _, decision := range students {
			dayCounts.add(decision.status)
		}
		counts[day] = dayCounts
	}
	return counts, nil
}

func (r *DashboardRepo) MonthAttendanceRollup(
	ctx context.Context,
	kindergartenID uint64,
	from, to time.Time,
) (present, absent, leave int64, err error) {
	rows, err := NewAttendanceRepo(r.db).EffectiveRecords(ctx, kindergartenID, nil, from, to)
	var counts AttendanceCounts
	for _, row := range rows {
		counts.add(row.Status)
	}
	return counts.Present, counts.Absent, counts.Leave, err
}

func (r *DashboardRepo) FirstTeacherNickname(ctx context.Context, classID uint64) (string, error) {
	var nick string
	err := r.db.WithContext(ctx).Table("class_teachers AS ct").
		Select(RosterNicknameSQL("users", "cl.kindergarten_id", domain.ClientRoleTeacher)).
		Joins("INNER JOIN users ON users.id = ct.user_id AND users.deleted_at IS NULL").
		Joins("INNER JOIN classes cl ON cl.id=ct.class_id AND cl.deleted_at IS NULL").
		Where("ct.deleted_at IS NULL AND ct.status = 1").
		Where("ct.class_id = ? AND ct.title = ?", classID, domain.TeacherTitleHead).
		Limit(1).
		Scan(&nick).Error
	if err != nil {
		return "", err
	}
	if nick != "" {
		return nick, nil
	}
	err = r.db.WithContext(ctx).Table("class_teachers AS ct").
		Select(RosterNicknameSQL("users", "cl.kindergarten_id", domain.ClientRoleTeacher)).
		Joins("INNER JOIN users ON users.id = ct.user_id AND users.deleted_at IS NULL").
		Joins("INNER JOIN classes cl ON cl.id=ct.class_id AND cl.deleted_at IS NULL").
		Where("ct.deleted_at IS NULL AND ct.status = 1").
		Where("ct.class_id = ?", classID).
		Limit(1).
		Scan(&nick).Error
	return nick, err
}
