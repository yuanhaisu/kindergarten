package repository

import (
	"context"
	"sort"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/domain"
)

type AttendanceRepo struct {
	db *gorm.DB
}

func NewAttendanceRepo(db *gorm.DB) *AttendanceRepo {
	return &AttendanceRepo{db: db}
}

func (r *AttendanceRepo) CountByKindergarten(ctx context.Context, kindergartenID uint64) (int64, error) {
	var total int64
	err := r.db.WithContext(ctx).Model(&domain.Attendance{}).
		Where("kindergarten_id = ? AND deleted_at IS NULL", kindergartenID).
		Count(&total).Error
	return total, err
}

func (r *AttendanceRepo) CountByDateRange(
	ctx context.Context,
	kindergartenID uint64,
	fromInclusive, toExclusive time.Time,
) (int64, error) {
	var total int64
	err := r.db.WithContext(ctx).Model(&domain.Attendance{}).
		Where("kindergarten_id = ? AND deleted_at IS NULL AND date >= ? AND date < ?",
			kindergartenID, fromInclusive, toExclusive).
		Count(&total).Error
	return total, err
}

type AttendanceStudentBrief struct {
	ID      uint64 `gorm:"column:id"`
	ClassID uint64 `gorm:"column:class_id"`
}

func (r *AttendanceRepo) ListActiveStudents(ctx context.Context, kindergartenID uint64) ([]AttendanceStudentBrief, error) {
	var rows []AttendanceStudentBrief
	err := r.db.WithContext(ctx).Model(&domain.Student{}).
		Select("id, class_id").
		Where("kindergarten_id = ? AND status = 1 AND deleted_at IS NULL", kindergartenID).
		Order("class_id ASC, id ASC").
		Scan(&rows).Error
	return rows, err
}

func (r *AttendanceRepo) UpsertBatch(ctx context.Context, rows []domain.Attendance) error {
	if len(rows) == 0 {
		return nil
	}
	return r.db.WithContext(ctx).
		Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "student_id"}, {Name: "date"}},
			DoNothing: true,
		}).
		CreateInBatches(rows, 200).Error
}

// AttendanceRecordJoinRow 出勤明细列表行。
type AttendanceRecordJoinRow struct {
	ClassID                uint64
	Conflict               bool
	Decision, ReviewerName string
	ResolvedAt             *time.Time
	ReviewerID             uint64
	StartDate, EndDate     time.Time
	ID                     uint64                  `gorm:"column:id"`
	StudentID              uint64                  `gorm:"column:student_id"`
	StudentName            string                  `gorm:"column:student_name"`
	StudentAvatar          string                  `gorm:"column:student_avatar"`
	ClassName              string                  `gorm:"column:class_name"`
	Date                   time.Time               `gorm:"column:date"`
	Status                 domain.AttendanceStatus `gorm:"column:status"`
	CheckInTime            *time.Time              `gorm:"column:check_in_time"`
	Remark                 string                  `gorm:"column:remark"`
}

// EffectiveRecords overlays approved leave without changing the source punches.
func (r *AttendanceRepo) EffectiveRecords(ctx context.Context, kg uint64, classID *uint64, from, to time.Time) ([]AttendanceRecordJoinRow, error) {
	return r.effectiveRecords(ctx, kg, classID, nil, from, to, false)
}

// DailyRecords uses the same decisions as the principal's report, scoped before querying.
func (r *AttendanceRepo) DailyRecords(ctx context.Context, kg uint64, classID, studentID *uint64, day time.Time) (map[uint64]AttendanceRecordJoinRow, error) {
	rows, err := r.effectiveRecords(ctx, kg, classID, studentID, day, day.AddDate(0, 0, 1), true)
	if err != nil {
		return nil, err
	}
	result := make(map[uint64]AttendanceRecordJoinRow, len(rows))
	for _, row := range rows {
		result[row.StudentID] = row
	}
	return result, nil
}

func (r *AttendanceRepo) attendanceSources(ctx context.Context, kg uint64, classID, studentID *uint64, from, to time.Time) (attendances, leaves *gorm.DB) {
	query := func(table string) *gorm.DB {
		q := r.db.WithContext(ctx).Table(table+" AS a").
			Joins("JOIN students s ON s.id=a.student_id AND s.kindergarten_id=a.kindergarten_id AND s.status=1 AND s.deleted_at IS NULL").
			Joins("JOIN classes c ON c.id=a.class_id AND c.kindergarten_id=a.kindergarten_id AND c.deleted_at IS NULL").
			Where("a.kindergarten_id=? AND a.deleted_at IS NULL", kg)
		if studentID != nil {
			q = q.Where("a.student_id=?", *studentID)
		}
		if classID != nil && *classID > 0 {
			q = q.Where("a.class_id=?", *classID)
		}
		return q
	}
	attendances = query("attendances").
		Joins("LEFT JOIN attendance_resolutions ar ON ar.kindergarten_id=a.kindergarten_id AND ar.student_id=a.student_id AND ar.day=a.date AND ar.attendance_id=a.id").
		Where("a.date >= ? AND a.date < ?", from, to)
	leaves = query("leave_requests").
		Where("a.status=? AND a.start_date < ? AND a.end_date >= ?", domain.LeaveStatusApproved, to, from)
	return attendances, leaves
}

func (r *AttendanceRepo) effectiveRecords(ctx context.Context, kg uint64, classID, studentID *uint64, from, to time.Time, daily bool) ([]AttendanceRecordJoinRow, error) {
	attendance, approvedLeave := r.attendanceSources(ctx, kg, classID, studentID, from, to)
	projection := "a.student_id,a.class_id,s.name AS student_name,s.avatar AS student_avatar,c.name AS class_name,"
	if daily && studentID == nil && classID != nil && *classID > 0 {
		// For a class-day lookup, index merge can scan the kindergarten's and
		// most of the table's live rows before applying the date filter.
		projection = "/*+ NO_INDEX_MERGE(a) */ " + projection
	}
	var rows, leaves []AttendanceRecordJoinRow
	if err := attendance.
		Joins("LEFT JOIN users reviewer ON reviewer.id=ar.reviewer_id").
		Select(projection + "a.id,a.date,a.status,a.check_in_time,a.remark,ar.decision,ar.created_at AS resolved_at,ar.reviewer_id," + RosterNicknameSQL("reviewer", "a.kindergarten_id", "") + " AS reviewer_name").Scan(&rows).Error; err != nil {
		return nil, err
	}
	if err := approvedLeave.Select(projection + "a.start_date,a.end_date").Scan(&leaves).Error; err != nil {
		return nil, err
	}
	return overlayLeaves(rows, leaves, from, to), nil
}

func attendanceCalendarDay(date time.Time, loc *time.Location) time.Time {
	y, m, d := date.In(loc).Date()
	return time.Date(y, m, d, 0, 0, 0, 0, loc)
}

func attendanceFirstLeaveDay(start, from time.Time) time.Time {
	day := attendanceCalendarDay(start, from.Location())
	if day.Before(from) {
		return from
	}
	return day
}

func attendanceStatusDuringLeave(status domain.AttendanceStatus, keepPresent bool) domain.AttendanceStatus {
	if !keepPresent {
		return domain.AttendanceLeave
	}
	if status == domain.AttendanceLate {
		return domain.AttendanceLate
	}
	return domain.AttendancePresent
}

func overlayLeaves(rows, leaves []AttendanceRecordJoinRow, from, to time.Time) []AttendanceRecordJoinRow {
	type key struct {
		student uint64
		date    string
	}
	index := map[key]int{}
	const layout = "2006-01-02"
	for i, row := range rows {
		index[key{row.StudentID, row.Date.In(from.Location()).Format(layout)}] = i
	}
	for _, leave := range leaves {
		start := attendanceFirstLeaveDay(leave.StartDate, from)
		for day := start; day.Before(to) && !day.After(leave.EndDate); day = day.AddDate(0, 0, 1) {
			k := key{leave.StudentID, day.Format(layout)}
			if i, ok := index[k]; ok {
				row := &rows[i]
				keepPresent := row.Decision == "present"
				if !keepPresent {
					row.Conflict = row.Decision == "" && (row.Conflict || hasArrival(row.Status, row.CheckInTime))
				}
				row.Status = attendanceStatusDuringLeave(row.Status, keepPresent)
			} else {
				leave.Date = day
				leave.Status = domain.AttendanceLeave
				index[k] = len(rows)
				rows = append(rows, leave)
			}
		}
	}
	return rows
}

func (r *AttendanceRepo) ListRecords(ctx context.Context, kg uint64, classID *uint64, from, to time.Time, filter string, offset, limit int) ([]AttendanceRecordJoinRow, int64, error) {
	rows, err := r.EffectiveRecords(ctx, kg, classID, from, to)
	if err != nil {
		return nil, 0, err
	}
	selected := rows[:0]
	for _, row := range rows {
		switch filter {
		case "present":
			if row.Status != domain.AttendancePresent && row.Status != domain.AttendanceLate {
				continue
			}
		case "leave":
			if row.Status != domain.AttendanceLeave {
				continue
			}
		case "absent":
			if row.Status != domain.AttendanceAbsent {
				continue
			}
		}
		selected = append(selected, row)
	}
	sort.Slice(selected, func(i, j int) bool {
		if selected[i].ID != selected[j].ID {
			return selected[i].ID > selected[j].ID
		}
		return selected[i].StudentID < selected[j].StudentID
	})
	total := len(selected)
	offset = min(offset, total)
	return selected[offset:min(offset+limit, total)], int64(total), nil
}

func (r *AttendanceRepo) ListForExport(ctx context.Context, kg uint64, classID *uint64, from, to time.Time) ([]AttendanceRecordJoinRow, error) {
	rows, err := r.EffectiveRecords(ctx, kg, classID, from, to)
	sort.Slice(rows, func(i, j int) bool {
		a, b := rows[i], rows[j]
		if !a.Date.Equal(b.Date) {
			return a.Date.Before(b.Date)
		}
		if a.ClassName != b.ClassName {
			return a.ClassName < b.ClassName
		}
		return a.StudentName < b.StudentName
	})
	return rows, err
}
