package demo

import (
	"fmt"

	"gorm.io/gorm"
	d "kindergarten-server/internal/domain"
)

func rehearsalPicture(index int, base string, log d.GrowthDailyLog) d.GrowthMedia {
	url := asset(base, 402+index)
	m := d.GrowthMedia{KindergartenID: log.KindergartenID, ClassID: log.ClassID, LogID: &log.ID, UploaderID: log.CreatorID, FileURL: url, ThumbURL: url, FileType: "image", FileName: []string{"垫高坡道", "比画落点"}[index-1] + "（演示插图）.png", RefDesc: "虚构活动插图，非幼儿实拍"}
	m.CreatedAt = log.CreatedAt
	return m
}

// A private log controls who can read the text. Only the teacher's separate
// manual confirmation can make a particular illustration show up in the feed.
func seedRehearsalMedia(tx *gorm.DB, r Roster, run RunLog, slots map[string]uint64, save func(string, uint64) error) error {
	if len(r.Groups) == 0 || len(r.Groups[0].Students) < 3 || r.Base == "" || run.School == 0 || run.ID == 0 {
		return ErrGuard
	}
	g := r.Groups[0]
	for i := 1; i <= 2; i++ {
		logKey := fmt.Sprintf("rehab/v1/log/0/0/%d", i)
		mediaKey := fmt.Sprintf("rehab/v1/media/%d", i)
		id := slots[logKey]
		if id == 0 {
			return ErrGuard
		}
		if slots[mediaKey] != 0 {
			continue
		} // Never replace a deleted or edited attachment.
		var log d.GrowthDailyLog
		err := tx.Model(&d.GrowthDailyLog{}).
			Joins("JOIN demo_items i ON i.school=growth_daily_logs.kindergarten_id AND i.record_id=growth_daily_logs.id").
			Where("i.slot=? AND i.run_id=? AND growth_daily_logs.id=? AND growth_daily_logs.kindergarten_id=? AND growth_daily_logs.class_id=? AND growth_daily_logs.creator_id=? AND growth_daily_logs.target_type=2", logKey, run.ID, id, run.School, g.Class, g.Teacher).
			Take(&log).Error
		if err != nil {
			return fmt.Errorf("演示插图只能随原始观察一起生成: %w", err)
		}
		var targets []d.GrowthLogStudent
		if err := tx.Where("log_id=?", id).Find(&targets).Error; err != nil {
			return err
		}
		if len(targets) != 1 || targets[0].StudentID != g.Students[i] {
			return ErrGuard
		}
		var count int64
		if err := tx.Unscoped().Model(&d.GrowthMedia{}).Where("log_id=?", id).Count(&count).Error; err != nil {
			return err
		}
		if count != 0 {
			return ErrGuard
		}
		media := rehearsalPicture(i, r.Base, log)
		if err := tx.Create(&media).Error; err != nil {
			return err
		}
		if err := save(mediaKey, media.ID); err != nil {
			return err
		}
	}
	return nil
}
