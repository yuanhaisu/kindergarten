package demo

import (
	"fmt"
	"time"

	"gorm.io/gorm"

	d "kindergarten-server/internal/domain"
	repo "kindergarten-server/internal/repository"
)

// G01 already has the illustrated timeline. The other five classes follow
// short, age-specific investigations without naming or depicting children.
var classNotes = [...][3]string{
	{ // 小一班
		"小车停在哪里\n收玩具时，一辆小车混进了积木筐。大家蹲在架子前找了好久，最后给小车挑了一个一眼能看见轮子的矮筐。",
		"给车库做个记号\n老师把空筐换了个位置。孩子们画了一辆小车，把画贴在筐边。下午第一次来帮忙的伙伴也找对了地方。",
		"闭园前的最后一辆车\n最后一辆小车进不了筐。孩子们把车头朝向同一边，给它腾出一个空位。回家收玩具时，也可以请孩子给最常玩的那件选个家。",
	},
	{ // 大一班
		"从蓝灯走到书架\n从阅读区的蓝色吊灯出发，两组孩子画了去找绘本的路线。一张图上有三座小木屋，另一张只画了一长排格子。两队约好下次换图走。",
		"地图要从哪头看\n交换地图后，两队在第一处转弯走散了。有人把图转过来，朝着蓝灯摆好。大家在起点画了一盏灯，又添上向前的箭头。",
		"把地图交给新读者\n小读者照图走到了木屋书架，还是找不到那本书。画图的孩子想了想，在第二层格子里补了一只小熊。那是封面上的熊。晚上可以聊聊，什么线索最管用？",
	},
	{ // 中二班
		"一段听不见的节拍\n拍两下手，走两步，轮到老师背过身时，队伍突然停了。孩子们发现，只拍手还不够，后排的伙伴看不到该从哪里开始。",
		"举起手，再放下\n今天的小指挥站到队伍侧面，先等大家看见他，再放下手。原本走得快的孩子也开始回头，等后面的脚步赶上来。",
		"让领拍的人也歇一歇\n最后一轮，孩子们把指挥棒交给旁边的伙伴。新指挥改成轻轻跺脚，大家跟着换了节奏。回家请孩子想个动作，试试家人能不能跟上。",
	},
	{ // 小二班
		"小熊先坐一会儿\n绘本里的小熊第一天来做客，躲在门后不肯出来。孩子们给它搬来一张小椅子，有人轻声说，先坐这里看看也可以。",
		"留一个位置\n今天再讲小熊，孩子们给它选了个能看见朋友的座位，还在旁边放了一本书。老师问它什么时候可以加入，大家说等它自己站起来。",
		"小熊来敲门\n扮小熊的孩子主动敲了敲门。伙伴问，你想一起看书，还是坐在我旁边？小熊这次自己选了书。睡前可以请孩子讲讲小熊做了什么选择。",
	},
	{ // 大二班
		"两盆豆苗的秘密\n窗边两盆豆苗一高一矮。有人觉得是水不同，有人发现其中一盆下午被书架挡住了。大家先用纸条记下今天的高度。",
		"纸条要从哪里量\n同一株豆苗，两个小组剪出了不同长度的纸条。原来一组从盆底开始，一组从泥土表面开始。孩子们商量以后都从土面量。",
		"把猜想留在记录本里\n记录本上多了日照、浇水和高度三栏。大家决定再看几天，先不选哪个答案对。家里有植物的话，可以和孩子一起挑一个固定的观察位置。",
	},
}

func noteSlot(group, position int) string {
	return fmt.Sprintf("notes/v1/G%02d/%02d", group+1, position+1)
}

// Input and output are newest first. Exclude later calendar changes to
// previously occupied dates, even if a class already has attendance.
func latestTeachingDates(dates []time.Time, off map[string]bool, limit int) []time.Time {
	var result []time.Time
	for _, date := range dates {
		t := date.In(zone)
		if len(result) == limit {
			break
		}
		if schoolDay(t, off) {
			result = append(result, t)
		}
	}
	return result
}

func seedPortraitNotes(tx *gorm.DB, r Roster, run RunLog, day time.Time, off map[string]bool, slots map[string]uint64, save func(string, uint64) error) error {
	if len(r.Groups) != len(classNotes)+1 {
		return ErrGuard
	}
	var admin d.UserRole
	if err := tx.Where("kindergarten_id=? AND role='admin'", run.School).First(&admin).Error; err != nil {
		return err
	}
	for group, notes := range classNotes {
		g := r.Groups[group+1]
		n := 0
		for i := range notes {
			if slots[noteSlot(group+1, i)] > 0 {
				if i != n {
					return ErrGuard
				}
				n++
			}
		}
		if n == len(notes) {
			continue
		}
		since := day.AddDate(0, 0, -29)
		if n > 0 {
			var last d.GrowthDailyLog
			if err := tx.Where("id=? AND kindergarten_id=? AND class_id=? AND creator_id=? AND target_type=1 AND sync_to_feed=1", slots[noteSlot(group+1, n-1)], run.School, g.Class, g.Teacher).
				Where(repo.GrowthPublishedSQL).Take(&last).Error; err != nil {
				return err
			}
			if !last.Date.Before(since) {
				since = last.Date.AddDate(0, 0, 1)
			}
		}
		dates, err := classNoteDates(tx, run.School, g, since, day)
		if err != nil {
			return err
		}
		dates = latestTeachingDates(dates, off, len(notes)-n)
		for j := range dates {
			date := dates[len(dates)-1-j]
			id, err := createClassNote(tx, run.School, g, group, admin.UserID, date, notes[n+j])
			if err != nil {
				return err
			}
			if err := save(noteSlot(group+1, n+j), id); err != nil {
				return err
			}
		}
	}
	if r.PortraitMembers == nil {
		return nil
	}
	return seedMonthlyNotes(tx, r, run, day, off, slots, save, admin.UserID)
}

func classNoteDates(tx *gorm.DB, k uint64, g Group, since, day time.Time) ([]time.Time, error) {
	var dates []time.Time
	err := tx.Model(&d.Attendance{}).
		Joins("JOIN students s ON s.id=attendances.student_id AND s.kindergarten_id=attendances.kindergarten_id AND s.class_id=attendances.class_id AND s.enroll_date<=attendances.date AND s.deleted_at IS NULL").
		Where("attendances.kindergarten_id=? AND attendances.class_id=? AND attendances.student_id IN ? AND attendances.status=? AND attendances.date>=? AND attendances.date<?", k, g.Class, g.Students, d.AttendancePresent, since, day).
		Where("NOT EXISTS (SELECT 1 FROM leave_requests lr WHERE lr.kindergarten_id=attendances.kindergarten_id AND lr.student_id=attendances.student_id AND lr.deleted_at IS NULL AND lr.status IN ? AND lr.start_date<DATE_ADD(attendances.date, INTERVAL 1 DAY) AND lr.end_date>=attendances.date)", []d.LeaveStatus{d.LeaveStatusPending, d.LeaveStatusApproved}).
		Group("attendances.date").Order("attendances.date DESC").Pluck("attendances.date", &dates).Error
	if err != nil {
		return nil, err
	}
	return dates, nil
}

func createClassNote(tx *gorm.DB, k uint64, g Group, group int, adminID uint64, date time.Time, note string) (uint64, error) {
	if note == "" || adminID == 0 || g.Class == 0 || g.Teacher == 0 {
		return 0, ErrGuard
	}
	at := date.Add(15*time.Hour + time.Duration(20+group*5)*time.Minute)
	log := d.GrowthDailyLog{KindergartenID: k, ClassID: g.Class, CreatorID: g.Teacher, Date: date, TargetType: 1, SyncToFeed: true, PerformanceTags: "[]", Content: "【虚构演示】" + note}
	log.CreatedAt = at
	if err := tx.Create(&log).Error; err != nil {
		return 0, err
	}
	reviewed := at.Add(5 * time.Minute)
	audit := d.ContentAudit{KindergartenID: k, TargetType: d.AuditTargetGrowth, TargetID: log.ID, SubmitterID: g.Teacher, Status: d.AuditStatusApproved, ReviewedAt: &reviewed, ReviewerID: &adminID}
	audit.CreatedAt = at
	if err := tx.Create(&audit).Error; err != nil {
		return 0, err
	}
	return log.ID, nil
}

func monthlySlot(month time.Time, i int) string {
	return fmt.Sprintf("monthly/v1/%s/C%02d", month.Format("2006-01"), i+1)
}

func monthlyClasses(tx *gorm.DB, k uint64, day time.Time) (map[uint64]bool, error) {
	first := time.Date(day.Year(), day.Month(), 1, 0, 0, 0, 0, zone)
	var ids []uint64
	err := tx.Model(&d.GrowthDailyLog{}).
		Where("kindergarten_id=? AND target_type=1 AND sync_to_feed=1 AND date>=? AND date<=?", k, first, day).
		Where(repo.GrowthPublishedSQL).Distinct("class_id").Pluck("class_id", &ids).Error
	present := make(map[uint64]bool, len(ids))
	for _, id := range ids {
		present[id] = true
	}
	return present, err
}

// Keep the original illustrated archive. Add at most one timely class note,
// never on the current day or over a teacher's own published class update.
func seedMonthlyNotes(tx *gorm.DB, r Roster, run RunLog, day time.Time, off map[string]bool, slots map[string]uint64, save func(string, uint64) error, adminID uint64) error {
	first := time.Date(day.Year(), day.Month(), 1, 0, 0, 0, 0, zone)
	if !day.After(first) {
		return nil
	}
	present, err := monthlyClasses(tx, run.School, day)
	if err != nil {
		return err
	}
	for i, g := range r.Groups {
		key := monthlySlot(day, i)
		if present[g.Class] || slots[key] > 0 {
			continue
		}
		dates, err := classNoteDates(tx, run.School, g, first, day)
		if err != nil {
			return err
		}
		eligible := latestTeachingDates(dates, off, 1)
		if len(eligible) == 0 {
			continue
		}
		id, err := createClassNote(tx, run.School, g, i, adminID, eligible[0], seasonalNote(i, day.Month()))
		if err != nil {
			return err
		}
		if err = save(key, id); err != nil {
			return err
		}
	}
	return nil
}
