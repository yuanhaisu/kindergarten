package demo

import (
	"gorm.io/gorm"
	d "kindergarten-server/internal/domain"
	"time"
)

// K6 previously appeared only in group shots. A dedicated solo illustration
// keeps the full attendance of every shared scene intact.
var portraitExtra = portraitEntry{"D13", "两只手都松开了", "阿禾把双手放在膝盖上，蹲在桥后面。蓝车从桥下滑了出来。他笑着说：“这回不用我扶了！”我问他想把这座桥留给谁试试。", 5, 2, []int{6}}

func installedPortraits() []portraitEntry {
	if !PortraitHasExtra() {
		return portraits
	}
	return append(portraits[:len(portraits):len(portraits)], portraitExtra)
}

func seedPortraitExtra(tx *gorm.DB, r Roster, run RunLog, slots map[string]uint64, save func(string, uint64) error) error {
	if !r.Portrait || len(r.Groups) == 0 || len(r.Groups[0].Students) < 6 {
		return ErrGuard
	}
	if slots[portraitRoot+portraitExtra.key] != 0 {
		if !PortraitHasExtra() {
			return ErrGuard
		}
		return nil
	}
	if !PortraitHasExtra() {
		return nil
	}
	// Keep the original timeline on upgrades. A missing or altered source
	// relationship must never be replaced with an invented attendance date.
	g := r.Groups[0]
	var anchor d.GrowthDailyLog
	var admin d.UserRole
	if err := tx.Where("id=? AND kindergarten_id=? AND class_id=? AND creator_id=? AND target_type=2 AND sync_to_feed=1", slots[portraitRoot+"D12"], run.School, g.Class, r.Authors[1]).Take(&anchor).Error; err != nil {
		return err
	}
	if anchor.Date.IsZero() || anchor.Date.AddDate(0, 0, 1).After(run.CreatedAt) {
		return ErrGuard
	}
	if err := tx.Where("kindergarten_id=? AND role='admin'", run.School).First(&admin).Error; err != nil {
		return err
	}
	var n int64
	if err := tx.Model(&d.Attendance{}).Joins("JOIN growth_log_students gs ON gs.student_id=attendances.student_id AND gs.log_id=?", anchor.ID).
		Where("attendances.kindergarten_id=? AND attendances.class_id=? AND attendances.student_id=? AND attendances.date=? AND attendances.status=?", run.School, g.Class, g.Students[5], anchor.Date, d.AttendancePresent).Count(&n).Error; err != nil {
		return err
	}
	if n != 1 {
		return ErrGuard
	}
	return storePortrait(tx, r, run, save, portraitExtra, anchor.Date, len(portraits), admin.UserID)
}

func storePortrait(tx *gorm.DB, r Roster, run RunLog, save func(string, uint64) error, p portraitEntry, date time.Time, i int, reviewer uint64) error {
	g := r.Groups[0]
	author := r.Authors[p.author-1]
	at := date.Add(16*time.Hour + time.Duration(15+i)*time.Minute)
	log := d.GrowthDailyLog{KindergartenID: run.School, ClassID: g.Class, CreatorID: author, Date: date, TargetType: 1, SyncToFeed: true, PerformanceTags: "[]", Content: p.content()}
	if len(p.children) > 0 {
		log.TargetType = 2

	}
	log.CreatedAt = at
	if e := tx.Create(&log).Error; e != nil {
		return e
	}
	for _, j := range p.children {
		link := d.GrowthLogStudent{LogID: log.ID, StudentID: g.Students[j-1]}
		link.CreatedAt = at
		if e := tx.Create(&link).Error; e != nil {
			return e
		}
	}
	if len(p.children) > 0 {
		url := portraitURL(r.Base, p.key)
		m := d.GrowthMedia{KindergartenID: run.School, ClassID: g.Class, LogID: &log.ID, UploaderID: author, FileURL: url, ThumbURL: url, FileName: p.key + "-AI.jpg", FileType: "image", RefDesc: "AI 生成的虚构教学示意图"}
		m.CreatedAt = at
		if e := tx.Create(&m).Error; e != nil {
			return e
		}
	}
	review := at.Add(5 * time.Minute)
	a := d.ContentAudit{KindergartenID: run.School, TargetType: d.AuditTargetGrowth, TargetID: log.ID, SubmitterID: author, Status: d.AuditStatusApproved, ReviewedAt: &review, ReviewerID: &reviewer}
	a.CreatedAt = at
	if e := tx.Create(&a).Error; e != nil {
		return e
	}
	if e := save(portraitRoot+p.key, log.ID); e != nil {
		return e
	}
	return nil
}
