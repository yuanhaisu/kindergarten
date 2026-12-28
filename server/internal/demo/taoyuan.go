package demo

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"time"

	"gorm.io/gorm"
	d "kindergarten-server/internal/domain"
	repo "kindergarten-server/internal/repository"
)

//go:embed taoyuan.json
var storyJSON []byte

type storyBook struct {
	Days                     []struct{ Title, Observation, Question, FollowUp, ClassActivity string }
	FamilyNote, TeacherReply string
}

func leaveFamily(tx *gorm.DB, r Roster, k uint64) (uint64, uint64, error) {
	g := r.Groups[0]
	if r.LeaveParent == 0 {
		return g.Students[0], r.Parent, nil
	}
	if len(g.Students) < 2 || r.LeaveParent == r.Parent || g.Students[1] == g.Students[0] {
		return 0, 0, ErrGuard
	}
	var count int64
	student := tx.Model(&d.Student{}).Select("id").Where("id=? AND kindergarten_id=? AND class_id=? AND status=1", g.Students[1], k, g.Class)
	if err := tx.Model(&d.StudentParent{}).Where("student_id IN (?) AND user_id=?", student, r.LeaveParent).Count(&count).Error; err != nil {
		return 0, 0, err
	}
	if count != 1 {
		return 0, 0, ErrGuard
	}
	return g.Students[1], r.LeaveParent, nil
}

func storySlot(i int) string { return fmt.Sprintf("story/v1/%02d", i+1) }

// The first preparation anchors the story. Future preparations never move it.
func seedStory(tx *gorm.DB, r Roster, run RunLog, day time.Time, off map[string]bool, slots map[string]uint64, save func(string, uint64) error) error {
	var book storyBook
	if err := json.Unmarshal(storyJSON, &book); err != nil {
		return err
	}
	if len(book.Days) != 7 {
		return ErrGuard
	}
	existing := 0
	for i := range book.Days {
		if slots[storySlot(i)] != 0 {
			existing++
		}
	}
	if existing == 7 {
		return nil
	}
	if existing != 0 {
		return fmt.Errorf("七日故事登记不完整，请检查演示库")
	}
	g := r.Groups[0]
	var rows []d.Attendance
	if err := tx.Where("kindergarten_id=? AND class_id=? AND student_id=? AND status=? AND date BETWEEN ? AND ?", run.School, g.Class, g.Students[0], d.AttendancePresent, day.AddDate(0, 0, -29), day.AddDate(0, 0, -1)).Order("date DESC").Find(&rows).Error; err != nil {
		return err
	}
	var dates []time.Time
	for _, a := range rows {
		t := a.Date.In(zone)
		if schoolDay(t, off) && (len(dates) == 0 || !t.Equal(dates[len(dates)-1])) {
			dates = append(dates, t)
		}
		if len(dates) == 7 {
			break
		}
	}
	if len(dates) < 7 {
		return fmt.Errorf("近30天不足7个已完成的在园日，无法建立故事")
	}
	var reviewer d.UserRole
	if err := tx.Where("kindergarten_id=? AND role='admin'", run.School).First(&reviewer).Error; err != nil {
		return err
	}
	for i, s := range book.Days {
		if s.Title == "" || s.Observation == "" || s.Question == "" {
			return ErrGuard
		}
		t := dates[6-i]
		at := t.Add(15*time.Hour + 30*time.Minute)
		entry := d.GrowthDailyLog{KindergartenID: run.School, ClassID: g.Class, CreatorID: g.Teacher, Date: t, Content: s.Title + "\n" + s.Observation + "\n今晚聊一聊 · " + s.Question, PerformanceTags: "[]", TargetType: 2, SyncToFeed: true}
		entry.CreatedAt = at
		if err := tx.Create(&entry).Error; err != nil {
			return err
		}
		link := d.GrowthLogStudent{LogID: entry.ID, StudentID: g.Students[0]}
		link.CreatedAt = at
		if err := tx.Create(&link).Error; err != nil {
			return err
		}
		audit := d.ContentAudit{KindergartenID: run.School, TargetType: d.AuditTargetGrowth, TargetID: entry.ID, SubmitterID: g.Teacher, Status: d.AuditStatusApproved, ReviewedAt: &at, ReviewerID: &reviewer.UserID}
		audit.CreatedAt = at
		if err := tx.Create(&audit).Error; err != nil {
			return err
		}
		if err := save(storySlot(i), entry.ID); err != nil {
			return err
		}
	}
	return nil
}

// storyReady checks the published records as well as the ledger. A manual
// edit may retire a record. Never recreate it or change its audience here.
func storyReady(tx *gorm.DB, r Roster, k uint64) (bool, error) {
	g := r.Groups[0]
	keys := make([]string, 7)
	for i := range keys {
		keys[i] = storySlot(i)
	}
	var total int64
	err := tx.Model(&d.GrowthDailyLog{}).
		Joins("JOIN demo_items i ON i.record_id = growth_daily_logs.id AND i.school = growth_daily_logs.kindergarten_id").
		Where("i.slot IN ? AND growth_daily_logs.kindergarten_id=? AND growth_daily_logs.class_id=? AND growth_daily_logs.target_type=2", keys, k, g.Class).
		Where(repo.GrowthPublishedSQL).
		Where("(SELECT COUNT(*) FROM growth_log_students s WHERE s.deleted_at IS NULL AND s.log_id=growth_daily_logs.id)=1").
		Where("EXISTS (SELECT 1 FROM growth_log_students s WHERE s.deleted_at IS NULL AND s.log_id=growth_daily_logs.id AND s.student_id=?)", g.Students[0]).
		Distinct("growth_daily_logs.id").Count(&total).Error
	return total == 7, err
}
