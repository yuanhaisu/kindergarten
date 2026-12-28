package demo

import (
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	d "kindergarten-server/internal/domain"
	repo "kindergarten-server/internal/repository"
	svc "kindergarten-server/internal/service"
)

// Each entry is an example activity, not a claim about the real school's
// curriculum. The rest of the grid stays free for the principal to edit.
type portraitWeek struct {
	grade, slot        string
	morning, afternoon [5]string
	start, end         [2]string
}

var portraitWeeks = []portraitWeek{
	{
		grade: "小班", slot: "timetable/v1/junior",
		morning:   [5]string{"给玩具找个家", "听一听，谁在敲门", "小手印变花朵", "小熊请客", "玩具回家走哪条路"},
		afternoon: [5]string{"找找相同的图案", "小脚踩圆点", "把花送给朋友", "一人一只小碗", "我来收玩具"},
		start:     [2]string{"09:00", "15:00"}, end: [2]string{"09:15", "15:15"},
	},
	{
		grade: "中班", slot: "timetable/v1/middle",
		morning:   [5]string{"纸筒会停在哪儿", "从同一条线松手", "弯弯的小路", "会停下来的节拍", "给小车搭一座桥"},
		afternoon: [5]string{"绘本里的山坡", "换块布再滚一次", "门后住着谁", "这回我来领拍", "轮到你来发车"},
		start:     [2]string{"09:20", "15:20"}, end: [2]string{"09:40", "15:40"},
	},
	{
		grade: "大班", slot: "timetable/v1/senior",
		morning:   [5]string{"给阅读区画张地图", "书架到底有多长", "给绘本分个家", "设计一张借书卡", "今天我当图书管理员"},
		afternoon: [5]string{"沿着地图找绘本", "用积木再量一次", "画一个大家都懂的标记", "两人合作办借阅", "给小班讲一本书"},
		start:     [2]string{"09:45", "15:00"}, end: [2]string{"10:10", "15:25"},
	},
}

func (w portraitWeek) entries() []svc.TimetableEntryInput {
	out := make([]svc.TimetableEntryInput, 0, 10)
	for day := range w.morning {
		for p, title := range []string{w.morning[day], w.afternoon[day]} {
			out = append(out, svc.TimetableEntryInput{
				Weekday: day + 1, Period: p + 1, Title: title, Location: "本班活动室",
				StartTime: w.start[p], EndTime: w.end[p],
			})
		}
	}
	return out
}

// Called inside prepare's workspace transaction. The template and its marker
// must commit together. Never opt into calendar sync or run a daily scheduler.
func seedPortraitTimetables(tx *gorm.DB, r Roster, run RunLog, slots map[string]uint64, save func(string, uint64) error) error {
	if !r.Portrait || run.Action != "prepare" {
		return nil
	}
	if tx == nil || run.School == 0 || len(r.Groups) != portraitClassCount || slots == nil || save == nil {
		return ErrGuard
	}
	if _, ok := tx.Statement.ConnPool.(gorm.TxCommitter); !ok {
		return ErrGuard
	}
	k, ctx := run.School, tx.Statement.Context
	complete := true
	for _, week := range portraitWeeks {
		if slots[week.slot] == 0 {
			complete = false
			break
		}
	}
	if complete {
		return nil
	}
	// SaveTemplate automatically resyncs if enabled. Lock the official
	// setting on both reads so it cannot change between the check and save.
	lock := clause.Locking{Strength: "UPDATE"}
	timetable := svc.NewTimetableService(tx.Clauses(lock), repo.NewCalendarRepo(tx),
		repo.NewTimetableRepo(tx), repo.NewKindergartenAppSettingRepo(tx))
	setting, err := timetable.GetSetting(ctx, k)
	if err != nil || setting["timetable_enabled"] != false {
		return err
	}
	ids := make([]uint64, 0, len(r.Groups))
	for _, g := range r.Groups {
		ids = append(ids, g.Class)
	}
	var classes []d.Class
	if err := tx.Clauses(lock).Select("id", "grade").Where("kindergarten_id=? AND id IN ? AND status=1", k, ids).Find(&classes).Error; err != nil {
		return err
	}
	if len(classes) != len(ids) {
		return ErrGuard
	}
	for _, w := range portraitWeeks {
		if _, done := slots[w.slot]; done {
			continue
		}
		var group []uint64
		for _, c := range classes {
			if c.Grade == w.grade {
				group = append(group, c.ID)
			}
		}
		if len(group) == 0 {
			continue
		}
		// A cleared grade or class override is a manual choice too. Lock the
		// range before calling the official full-replacement operation.
		var template d.TimetableTemplate
		q := tx.Unscoped().Clauses(lock).Select("id").Where("kindergarten_id=? AND grade=?", k, w.grade).Limit(1).Find(&template)
		if q.Error != nil {
			return q.Error
		}
		if q.RowsAffected != 0 {
			continue
		}
		q = tx.Unscoped().Clauses(lock).Select("id").Where("kindergarten_id=? AND class_id IN ?", k, group).Limit(1).Find(&d.TimetableOverride{})
		if q.Error != nil {
			return q.Error
		}
		if q.RowsAffected != 0 {
			continue
		}
		if _, err := timetable.SaveTemplate(ctx, k, w.grade, w.entries()); err != nil {
			return err
		}
		if err := tx.Select("id").Where("kindergarten_id=? AND grade=?", k, w.grade).First(&template).Error; err != nil {
			return err
		}
		if err := save(w.slot, template.ID); err != nil {
			return err
		}
	}
	return nil
}
