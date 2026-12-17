package repository

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"kindergarten-server/internal/domain"
)

var ErrAttendanceConflictChanged = errors.New("attendance conflict unavailable or resolved")

type AttendanceResolution struct {
	ID                                                           uint64
	KindergartenID, StudentID, AttendanceID, LeaveID, ReviewerID uint64
	Day, CreatedAt                                               time.Time
	Decision, Reason                                             string
}

func hasArrival(status domain.AttendanceStatus, punch *time.Time) bool {
	return punch != nil || status == domain.AttendancePresent || status == domain.AttendanceLate
}

// Serialize on the original attendance. Never change either source record.
func (r *AttendanceRepo) ResolveConflict(ctx context.Context, d AttendanceResolution) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		lock := clause.Locking{Strength: "UPDATE"}
		end := d.Day.AddDate(0, 0, 1)
		var a domain.Attendance
		err := tx.Clauses(lock).Where("kindergarten_id=? AND student_id=? AND id=? AND date>=? AND date<?", d.KindergartenID, d.StudentID, d.AttendanceID, d.Day, end).First(&a).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrAttendanceConflictChanged
		}
		if err != nil {
			return err
		}
		if !hasArrival(a.Status, a.CheckInTime) {
			return ErrAttendanceConflictChanged
		}
		var leave domain.LeaveRequest
		err = tx.Clauses(lock).Where("kindergarten_id=? AND student_id=? AND status=? AND start_date<? AND end_date>=?", d.KindergartenID, d.StudentID, domain.LeaveStatusApproved, end, d.Day).First(&leave).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrAttendanceConflictChanged
		}
		if err != nil {
			return err
		}
		d.LeaveID = leave.ID
		var prior AttendanceResolution
		err = tx.Clauses(lock).Where("kindergarten_id=? AND student_id=? AND day=?", d.KindergartenID, d.StudentID, d.Day).First(&prior).Error
		if err == nil {
			return ErrAttendanceConflictChanged
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		return tx.Create(&d).Error
	})
}
