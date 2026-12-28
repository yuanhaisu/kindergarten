package demo

import (
	"fmt"
	"gorm.io/gorm"
	d "kindergarten-server/internal/domain"
	repo "kindergarten-server/internal/repository"
	"time"
)

type portraitEntry struct {
	key, title, body string
	day, author      int   // day from the start of the sequence, teacher number from T1
	children         []int // K1 through K6. Empty means a class-wide text only note.
}

var portraits = []portraitEntry{
	{"D01", "老师，你看！", "朵朵把纸筒举到胸前，问我为什么它能从木板上一直滚到书架边。她想再试一次，这回要记下停在哪里。", 0, 1, []int{1}},
	{"D02", "从同一条线松手", "朵朵把纸筒放到斜坡上，阿禾用手扶稳木板，小满拿红积木记落点。三个人商量好，每次都从同一个地方松手。", 1, 2, []int{1, 2, 6}},
	{"D03", "这一页也有斜坡", "离园前，朵朵拉着妈妈翻到小山那页。她用手指沿山坡滑下去，又退回山顶，说要让纸筒也走一遍。", 1, 1, []int{1}},
	{"D04", "把实验带回家", "小满给爸爸看自己画的坡道，请爸爸猜纸筒会停在哪儿。他把手指挪得更远，想回家试试地垫能不能让它慢下来。", 1, 2, []int{2}},
	{"D05", "弯弯的小路", "米粒在牛皮纸上画了一条弯路，又在尽头添了一扇蓝门。我问她门后有什么，她翻过纸，说要在背面接着画。", 2, 1, []int{3}},
	{"D06", "门后住着谁", "米粒指着画上的小门，爸爸看着她，问里面住着谁。她把纸翻到背面，讲起还没画完的故事。", 2, 1, []int{3}},
	{"D07", "脚步也能打拍子", "我拍两下手，安安迈两步。第二轮，他先举起手掌示意我停下来，等我停住才往前走。", 3, 2, []int{4}},
	{"D08", "这回我来领拍", "安安和妈妈一起学大象走路。看见妈妈还在往前走，他放慢脚步，举起手掌。妈妈停下来，两个人笑了。", 4, 2, []int{4}},
	{"D09", "哪一盆需要水", "桐桐把水壶放回托盘，指给我看左边的土颜色浅。她摸了摸两盆土，决定只给左边的豆苗浇一点水。", 4, 3, []int{5}},
	{"D10", "还差一把勺子", "桐桐指着餐垫上的空位。阿禾先数了两只碗，又看了看勺子，抬头问我能不能再拿一把。", 4, 3, []int{5, 6}},
	{"D11", "桥下留一条路", "蓝色小车在桥墩旁卡住了。阿禾请小满按住桥面，自己把右边的桥墩往外挪了一点，再拿同一辆车试。", 5, 2, []int{2, 6}},
	{"D12", "轮到你来发车", "阿禾把蓝色小车交给安安，自己在桥的另一侧等。安安拍了两下手，看见阿禾点头才放车。", 5, 2, []int{4, 6}},
	{"C1", "纸筒会停在哪儿", "今天中一班用胶带标记起点，用积木标记落点。回家可以问问孩子，如果把木板换成毛巾，纸筒还会滚那么远吗？", 1, 2, nil},
	{"C2", "会停下来的节拍", "两步一停的游戏里，孩子们轮流领拍。今晚请孩子当指挥，家人试试看能不能和他同时停下来。", 3, 2, nil},
	{"C3", "给小车搭一座桥", "桥面要稳，桥下也要留够位置。孩子们试了调整桥墩间距，也试了轮流发车。可以请孩子用两本书和一块纸板演示。", 5, 2, nil},
}

const portraitRoot = "portrait/v1/"

func (p portraitEntry) content() string {
	text := "【虚构演示】" + p.title + "\n" + p.body
	if len(p.children) > 0 {
		text += "\n配图为 AI 生成示意。"
	}
	return text
}

// The original version is intentionally literal. Match the entire stored
// copy, including punctuation and whitespace, never just a title or slot.
var previousCopy = map[string]string{
	"D02": "【虚构演示】从同一条线松手\n朵朵扶住纸筒，阿禾在坡上贴了短短的起点线，小满拿红积木记落点。三个人商量好，每次都从白线松手。\n配图为 AI 生成示意。",
	"D06": "【虚构演示】门后住着谁\n米粒把画举给爸爸看。爸爸指着小门问里面住着谁，她把纸翻到背面，讲起还没画完的故事。\n配图为 AI 生成示意。",
}

// Called only after portraitReady verifies the complete published set,
// ownership, intended audience and media. Leave all human edits untouched.
func portraitCopy(tx *gorm.DB, r Roster, k uint64, apply bool) (pending, preserved int, err error) {
	for _, p := range portraits {
		old, ok := previousCopy[p.key]
		if !ok {
			continue
		}
		var log d.GrowthDailyLog
		slot := tx.Table("demo_items").Select("record_id").Where("school=? AND slot=?", k, portraitRoot+p.key)
		if err = tx.Select("id", "content").Where("id IN (?) AND kindergarten_id=? AND class_id=? AND creator_id=?", slot, k, r.Groups[0].Class, r.Authors[p.author-1]).Take(&log).Error; err != nil {
			return 0, 0, err
		}
		switch log.Content {
		case p.content():
			continue
		case old:
			pending++
		default:
			preserved++
			continue
		}
		if apply {
			// Compare and swap on the original text to avoid losing an edit made
			// between inspection and this update under a case-insensitive collation.
			res := tx.Model(&d.GrowthDailyLog{}).
				Where("id=? AND kindergarten_id=? AND class_id=? AND creator_id=? AND BINARY content=?", log.ID, k, r.Groups[0].Class, r.Authors[p.author-1], old).
				Update("content", p.content())
			if res.Error != nil {
				return 0, 0, res.Error
			}
			if res.RowsAffected != 1 {
				return 0, 0, ErrConflict
			}
		}
	}
	return pending, preserved, nil
}

func portraitReady(tx *gorm.DB, r Roster, k uint64) (bool, error) {
	if len(r.Groups[0].Students) < 6 {
		return false, ErrGuard
	}
	g := r.Groups[0]
	for _, p := range installedPortraits() {
		var count int64
		q := tx.Model(&d.GrowthDailyLog{}).Joins("JOIN demo_items i ON i.record_id=growth_daily_logs.id AND i.school=growth_daily_logs.kindergarten_id").Where("i.slot=? AND i.school=? AND growth_daily_logs.class_id=? AND growth_daily_logs.creator_id=? AND growth_daily_logs.sync_to_feed=1", portraitRoot+p.key, k, g.Class, r.Authors[p.author-1])
		if len(p.children) == 0 {
			q = q.Where("growth_daily_logs.target_type=1")
		} else {
			q = q.Where("growth_daily_logs.target_type=2").Joins("JOIN growth_media m ON m.log_id=growth_daily_logs.id AND m.deleted_at IS NULL AND m.kindergarten_id=i.school AND m.class_id=growth_daily_logs.class_id AND BINARY m.file_url=? AND BINARY m.thumb_url=BINARY m.file_url AND m.file_type='image'", portraitURL(r.Base, p.key))
		}
		var ids []uint64
		if e := q.Where(repo.GrowthPublishedSQL).Pluck("growth_daily_logs.id", &ids).Error; e != nil {
			return false, e
		}
		if len(ids) != 1 {
			return false, nil
		}
		if len(p.children) > 0 {
			var tagged []uint64
			if err := tx.Model(&d.GrowthMediaStudent{}).
				Joins("JOIN growth_media m ON m.id=growth_media_students.media_id AND m.deleted_at IS NULL").
				Where("m.kindergarten_id=? AND m.log_id=? AND BINARY m.file_url=? AND growth_media_students.status=? AND growth_media_students.manual_confirmed=1", k, ids[0], portraitURL(r.Base, p.key), d.MediaStudentStatusConfirmed).
				Pluck("growth_media_students.student_id", &tagged).Error; err != nil {
				return false, err
			}
			// Never count a partially tagged group as a valid solo photo.
			if !validPortraitTags(g, p, tagged) {
				return false, nil
			}
		}
		var links []d.GrowthLogStudent
		if e := tx.Where("log_id=?", ids[0]).Find(&links).Error; e != nil {
			return false, e
		}
		if len(links) != len(p.children) {
			return false, nil
		}
		for _, i := range p.children {
			found := false
			for _, l := range links {
				if l.StudentID == g.Students[i-1] {
					found = true
				}
			}
			if !found {
				return false, nil
			}
		}
		if e := tx.Model(&d.ContentAudit{}).Where("kindergarten_id=? AND target_id=? AND target_type=? AND status=?", k, ids[0], d.AuditTargetGrowth, d.AuditStatusApproved).Count(&count).Error; e != nil {
			return false, e
		}
		if count == 0 {
			return false, nil
		}
	}
	return true, nil
}

func seedPortrait(tx *gorm.DB, r Roster, run RunLog, day time.Time, off map[string]bool, slots map[string]uint64, save func(string, uint64) error) error {
	g := r.Groups[0]
	if len(g.Students) < 6 {
		return ErrGuard
	}
	n := 0
	for _, p := range portraits {
		if slots[portraitRoot+p.key] != 0 {
			n++
		}
	}
	if n == len(portraits) {
		return nil
	}
	if n != 0 {
		return ErrGuard
	}
	var admin d.UserRole
	if e := tx.Where("kindergarten_id=? AND role='admin'", run.School).First(&admin).Error; e != nil {
		return e
	}
	for _, id := range r.Authors {
		var teacher d.ClassTeacher
		if e := tx.Where("user_id=? AND class_id=? AND status=1", id, g.Class).Take(&teacher).Error; e != nil {
			return e
		}
	}
	var dates []time.Time
	e := tx.Model(&d.Attendance{}).Joins("JOIN students s ON s.id=attendances.student_id AND s.enroll_date<=attendances.date AND s.deleted_at IS NULL").
		Where("attendances.kindergarten_id=? AND attendances.class_id=? AND attendances.student_id IN ? AND attendances.status=? AND attendances.date>=? AND attendances.date<?", run.School, g.Class, g.Students[:6], d.AttendancePresent, day.AddDate(0, 0, -29), day).
		Where("NOT EXISTS (SELECT 1 FROM leave_requests lr WHERE lr.kindergarten_id=attendances.kindergarten_id AND lr.student_id=attendances.student_id AND lr.deleted_at IS NULL AND lr.status IN ? AND lr.start_date<DATE_ADD(attendances.date, INTERVAL 1 DAY) AND lr.end_date>=attendances.date)", []d.LeaveStatus{d.LeaveStatusPending, d.LeaveStatusApproved}).
		Group("attendances.date").Having("COUNT(DISTINCT attendances.student_id)=6").Order("attendances.date DESC").Pluck("attendances.date", &dates).Error
	if e != nil {
		return e
	}
	dates = latestTeachingDates(dates, off, 6)
	if len(dates) != 6 {
		return fmt.Errorf("缺少六个已结束的共同出勤日")
	}
	for i, p := range portraits {
		date := dates[5-p.day]
		if err := storePortrait(tx, r, run, save, p, date, i, admin.UserID); err != nil {
			return err
		}
	}
	return nil
}

func validPortraitTags(g Group, p portraitEntry, tagged []uint64) bool {
	if len(tagged) == 0 {
		return true
	}
	if len(tagged) != len(p.children) {
		return false
	}
	expected := map[uint64]bool{}
	for _, index := range p.children {
		if index <= 0 || index > len(g.Students) {
			return false
		}
		expected[g.Students[index-1]] = true
	}
	for _, id := range tagged {
		if !expected[id] {
			return false
		}
		delete(expected, id)
	}
	return true
}
