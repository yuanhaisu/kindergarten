package demo

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"
	d "kindergarten-server/internal/domain"
	repo "kindergarten-server/internal/repository"
)

//go:embed rehearsal_growth.json
var rehearsalGrowthJSON []byte

type growthLesson struct {
	Class        string
	Observations []string
}

func rehearsalLogSlot(class, week, recipient int) string {
	return fmt.Sprintf("rehab/v1/log/%d/%d/%d", class, week, recipient)
}

func rehearsalGrowthPlan(raw []byte) ([][]growthLesson, error) {
	var plan [][]growthLesson
	if err := json.Unmarshal(raw, &plan); err != nil {
		return nil, err
	}
	if len(plan) != 2 {
		return nil, ErrGuard
	}
	seen := map[string]bool{}
	for _, lessons := range plan {
		if len(lessons) != 3 {
			return nil, ErrGuard
		}
		for _, lesson := range lessons {
			if len(lesson.Observations) != 2 {
				return nil, ErrGuard
			}
			for _, body := range append([]string{lesson.Class}, lesson.Observations...) {
				body = strings.TrimSpace(body)
				if body == "" || seen[body] {
					return nil, ErrGuard
				}
				seen[body] = true
			}
		}
	}
	return plan, nil
}

// Include only completed weeks. Prefer an earlier day within each week to
// leave the latest dates for the separate seven-day observations.
func rehearsalWeeks(day time.Time, dates []time.Time, off map[string]bool) ([3]time.Time, error) {
	var result [3]time.Time
	valid := map[string]bool{}
	for _, dt := range dates {
		valid[dt.In(zone).Format(time.DateOnly)] = true
	}
	monday := day.AddDate(0, 0, -(int(day.Weekday())+6)%7)
	earliest := day.AddDate(0, 0, -29)
	n := len(result)
	for start := monday.AddDate(0, 0, -7); !start.AddDate(0, 0, 4).Before(earliest); start = start.AddDate(0, 0, -7) {
		for i := 0; i < 5; i++ {
			t := start.AddDate(0, 0, i)
			if !t.Before(earliest) && valid[t.Format(time.DateOnly)] && schoolDay(t, off) {
				n--
				result[n] = t
				if n == 0 {
					return result, nil
				}
				break
			}
		}
	}
	return result, fmt.Errorf("近 29 天不足三个已结束且两名幼儿共同出勤的教学周")
}

// A student with two guardians still counts once. Resolve through live
// assignments instead of trusting the row order of the saved roster.
func rehearsalFamiliesReady(tx *gorm.DB, r Roster, k uint64) (bool, error) {
	if len(r.Groups) < 2 || r.Groups[0].Class == r.Groups[1].Class || r.Groups[0].Teacher == r.Groups[1].Teacher {
		return false, nil
	}
	for _, g := range r.Groups[:2] {
		if len(g.Students) < 3 {
			return false, nil
		}
		var n int64
		err := tx.Model(&d.Student{}).
			Joins("JOIN class_teachers ct ON ct.class_id=students.class_id AND ct.user_id=? AND ct.status=1 AND ct.deleted_at IS NULL", g.Teacher).
			Joins("JOIN student_parents sp ON sp.student_id=students.id AND sp.is_primary=1 AND sp.deleted_at IS NULL").
			Joins("JOIN parent_profiles pp ON pp.user_id=sp.user_id AND pp.kindergarten_id=students.kindergarten_id AND pp.status=1 AND pp.deleted_at IS NULL").
			Joins("JOIN user_roles ur ON ur.user_id=sp.user_id AND ur.kindergarten_id=students.kindergarten_id AND ur.role='parent' AND ur.deleted_at IS NULL").
			Where("students.kindergarten_id=? AND students.class_id=? AND students.status=1 AND students.id IN ?", k, g.Class, g.Students[1:3]).
			Distinct("students.id").Count(&n).Error
		if err != nil || n != 2 {
			return false, err
		}
	}
	return true, nil
}

func seedRehearsalGrowth(tx *gorm.DB, r Roster, run RunLog, day time.Time, off map[string]bool, slots map[string]uint64, save func(string, uint64) error) error {
	plan, err := rehearsalGrowthPlan(rehearsalGrowthJSON)
	if err != nil {
		return err
	}
	registered := 0
	for c, lessons := range plan {
		for w := range lessons {
			for i := 0; i < 3; i++ {
				if slots[rehearsalLogSlot(c, w, i)] != 0 {
					registered++
				}
			}
		}
	}
	if registered == 18 {
		return nil
	}
	if registered != 0 {
		return fmt.Errorf("三周成长记录登记不完整，保留已有记录并停止补写")
	}
	ready, err := rehearsalFamiliesReady(tx, r, run.School)
	if err != nil {
		return err
	}
	if !ready {
		return ErrGuard
	}
	var admin d.UserRole
	if err = tx.Where("kindergarten_id=? AND role='admin'", run.School).First(&admin).Error; err != nil {
		return err
	}
	for c, lessons := range plan {
		g := r.Groups[c]
		var dates []time.Time
		// Use attendance as the source of dates. Pending and approved leave both
		// exclude a date even if an earlier batch recorded a check-in.
		err = tx.Model(&d.Attendance{}).
			Joins("JOIN students st ON st.id=attendances.student_id AND st.enroll_date<=attendances.date AND st.deleted_at IS NULL").
			Where("attendances.kindergarten_id=? AND attendances.class_id=? AND attendances.student_id IN ? AND attendances.status=?", run.School, g.Class, g.Students[1:3], d.AttendancePresent).
			Where("attendances.date BETWEEN ? AND ?", day.AddDate(0, 0, -29), day.AddDate(0, 0, -1)).
			Where("NOT EXISTS (SELECT 1 FROM leave_requests lr WHERE lr.kindergarten_id=attendances.kindergarten_id AND lr.student_id=attendances.student_id AND lr.deleted_at IS NULL AND lr.status IN ? AND lr.start_date < DATE_ADD(attendances.date, INTERVAL 1 DAY) AND lr.end_date>=attendances.date)", []d.LeaveStatus{d.LeaveStatusPending, d.LeaveStatusApproved}).
			Group("attendances.date").Having("COUNT(DISTINCT attendances.student_id)=2").Pluck("attendances.date", &dates).Error
		if err != nil {
			return err
		}
		weeks, err := rehearsalWeeks(day, dates, off)
		if err != nil {
			return err
		}
		for w, lesson := range lessons {
			for i, body := range append([]string{lesson.Class}, lesson.Observations...) {
				dt := weeks[w]
				at := dt.Add(14*time.Hour + time.Duration(20+5*i)*time.Minute)
				log := d.GrowthDailyLog{KindergartenID: run.School, ClassID: g.Class, CreatorID: g.Teacher, Date: dt, Content: body, TargetType: 1, SyncToFeed: true, PerformanceTags: "[]"}
				if i > 0 {
					log.TargetType = 2
				}
				log.CreatedAt = at
				if err = tx.Create(&log).Error; err != nil {
					return err
				}
				if i > 0 {
					link := d.GrowthLogStudent{LogID: log.ID, StudentID: g.Students[i]}
					link.CreatedAt = at
					if err = tx.Create(&link).Error; err != nil {
						return err
					}
				}
				reviewed := at.Add(10 * time.Minute)
				audit := d.ContentAudit{KindergartenID: run.School, TargetType: d.AuditTargetGrowth, TargetID: log.ID, SubmitterID: g.Teacher, Status: d.AuditStatusApproved, ReviewedAt: &reviewed, ReviewerID: &admin.UserID}
				audit.CreatedAt = at
				if err = tx.Create(&audit).Error; err != nil {
					return err
				}
				if err = save(rehearsalLogSlot(c, w, i), log.ID); err != nil {
					return err
				}
			}
		}
	}
	return nil
}

// Use the same latest-audit rule as the parent feed. Never replace edited,
// unpublished or deleted records to turn a failed rehearsal check green.
func rehearsalGrowthReady(tx *gorm.DB, r Roster, k uint64) (bool, error) {
	ok, err := rehearsalFamiliesReady(tx, r, k)
	if !ok || err != nil {
		return false, err
	}
	var rows []struct {
		Slot                              string
		ID, ClassID, CreatorID, StudentID uint64
		TargetType                        int8
		SyncToFeed                        bool
	}
	err = tx.Model(&d.GrowthDailyLog{}).
		Select("i.slot, growth_daily_logs.id, growth_daily_logs.class_id, growth_daily_logs.creator_id, growth_daily_logs.target_type, growth_daily_logs.sync_to_feed, COALESCE(s.student_id,0) AS student_id").
		Joins("JOIN demo_items i ON i.record_id=growth_daily_logs.id AND i.school=growth_daily_logs.kindergarten_id").
		Joins("LEFT JOIN growth_log_students s ON s.log_id=growth_daily_logs.id AND s.deleted_at IS NULL").
		Where("i.school=? AND i.slot LIKE 'rehab/v1/log/%'", k).
		Where(repo.GrowthPublishedSQL).
		Where("EXISTS (SELECT 1 FROM content_audits a WHERE a.kindergarten_id=i.school AND a.target_type='growth' AND a.target_id=i.record_id AND a.deleted_at IS NULL)").
		Scan(&rows).Error
	if err != nil || len(rows) != 18 {
		return false, err
	}
	seen := map[uint64]bool{}
	for _, row := range rows {
		if seen[row.ID] {
			return false, nil
		}
		seen[row.ID] = true
		matched := false
		for c, g := range r.Groups[:2] {
			if row.ClassID != g.Class || row.CreatorID != g.Teacher {
				continue
			}
			recipient := 0
			switch {
			case row.TargetType == 1 && row.SyncToFeed && row.StudentID == 0:
			case row.TargetType == 2 && row.StudentID == g.Students[1]:
				recipient = 1
			case row.TargetType == 2 && row.StudentID == g.Students[2]:
				recipient = 2
			default:
				return false, nil
			}
			for w := 0; w < 3; w++ {
				if row.Slot == rehearsalLogSlot(c, w, recipient) {
					matched = true
					break
				}
			}
		}
		if !matched {
			return false, nil
		}
	}
	return true, nil
}
