package demo

import (
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"

	d "kindergarten-server/internal/domain"
	repo "kindergarten-server/internal/repository"
)

const rehearsalRoot = "rehab/v1/"

// Preserve the first pair of task IDs. Later months get separate activities;
// a consumed task is never "restored" by changing a family's submission.
func rehearsalPrefix(day time.Time, slots map[string]uint64) string {
	first := slots[rehearsalRoot+"task/0"]
	month := day.In(zone).Format("2006-01")
	if first == 0 || slots[rehearsalRoot+"month/"+month] == first {
		return rehearsalRoot
	}
	return rehearsalRoot + month + "/"
}

type rehearsalPrompt struct{ title, description, link, submission, reply string }

var rehearsalPrompts = [...]rehearsalPrompt{
	{"怎样让纸筒慢下来？", "请和孩子试一试，让纸筒分别滚过地板和地垫，记下孩子说的一句话。", "在班级坡道游戏里，我们正在找让纸筒停稳的办法。", "孩子把纸筒放在地垫上，说这里像刹车。", ""},
	{"给玩具找个家", "收拾玩具时，请孩子决定哪些放在一起，说说孩子的分法。", "我们在练习自己整理材料，也在试着让伙伴能找得到。", "孩子把积木放进矮筐，车子停在旁边，说这样能看清轮子。", "小宇想到下次怎样找到车子了。下次整理时，我想请小宇为小车选一个大家都看得懂的标记。"},
}

// All fixture timestamps belong to the statistics month. At the very start
// of a month, compress the intervals instead of scheduling a future reply.
func rehearsalTimes(now time.Time) (publish, submit, respond time.Time) {
	now = now.In(zone)
	first := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, zone)
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, zone)
	publish = today.Add(-9 * time.Hour)
	submit = today.Add(-5 * time.Hour)
	respond = today.Add(8 * time.Hour)
	if respond.After(now) {
		respond = now
	}
	if publish.Before(first) {
		interval := now.Sub(first) / 4
		publish = first.Add(interval)
		submit = publish.Add(interval)
		respond = submit.Add(interval)
	}
	return
}

func seedRehearsalTasks(tx *gorm.DB, r Roster, run RunLog, day time.Time, slots map[string]uint64, save func(string, uint64) error) error {
	if run.School == 0 || r.LeaveParent == 0 || len(r.Groups) < 2 || r.Groups[0].Class == r.Groups[1].Class || run.CreatedAt.In(zone).Format(time.DateOnly) != day.In(zone).Format(time.DateOnly) {
		return ErrGuard
	}
	// Losing the initial month marker must not make the current month look
	// like a new cohort and silently duplicate an existing task pair.
	if first := slots[rehearsalRoot+"task/0"]; first != 0 {
		markers := 0
		for key, id := range slots {
			if strings.HasPrefix(key, rehearsalRoot+"month/") && id == first {
				markers++
			}
		}
		if markers != 1 {
			return fmt.Errorf("亲子任务月份登记异常，请检查桃园演示库")
		}
	}
	prefix := rehearsalPrefix(day, slots)
	monthKey := rehearsalRoot + "month/" + day.In(zone).Format("2006-01")
	keys := []string{"task/0", "task/1", "checkin/0", "checkin/1", "response/1"}
	found := 0
	for _, key := range keys {
		if slots[prefix+key] != 0 {
			found++
		}
	}
	if found > 0 {
		if found != len(keys) || slots[monthKey] != slots[prefix+"task/0"] {
			return fmt.Errorf("亲子任务登记不完整，请检查桃园演示库")
		}
		return nil
	}
	if slots[monthKey] != 0 {
		return ErrGuard
	}

	publish, submit, respond := rehearsalTimes(run.CreatedAt)
	for i, prompt := range rehearsalPrompts {
		g := r.Groups[i]
		if len(g.Students) < 2 {
			return ErrGuard
		}
		sid := g.Students[1]
		var parents []d.StudentParent
		if err := tx.Where("student_id=? AND is_primary=1", sid).Find(&parents).Error; err != nil {
			return err
		}
		if len(parents) != 1 || parents[0].UserID == 0 || (i == 0 && parents[0].UserID != r.LeaveParent) {
			return ErrGuard
		}
		user := parents[0].UserID
		var active int64
		if err := tx.Model(&d.ParentProfile{}).Where("kindergarten_id=? AND user_id=? AND status=1", run.School, user).Count(&active).Error; err != nil {
			return err
		}
		if active != 1 {
			return ErrGuard
		}

		// Snapshot the notification denominators, not message deliveries. No
		// message, webhook or push service is involved in building fixtures.
		var targets, recipients int64
		query := func() *gorm.DB {
			return tx.Model(&d.StudentParent{}).Joins("JOIN students s ON s.id=student_parents.student_id AND s.deleted_at IS NULL").
				Where("s.kindergarten_id=? AND s.class_id=?", run.School, g.Class).Distinct("student_parents.user_id")
		}
		if err := query().Count(&targets).Error; err != nil {
			return err
		}
		if err := query().Where("s.id=? AND s.status=1", sid).Count(&recipients).Error; err != nil {
			return err
		}
		if targets < recipients || recipients < 1 {
			return ErrGuard
		}
		all, child := int(targets), int(recipients)
		base := func(at time.Time) d.BaseModel { return d.BaseModel{CreatedAt: at, UpdatedAt: at} }
		date := func(at time.Time) time.Time { return time.Date(at.Year(), at.Month(), at.Day(), 0, 0, 0, 0, zone) }
		task := d.ParentTask{BaseModel: base(publish), KindergartenID: run.School, ClassID: g.Class, CreatorID: g.Teacher,
			Title: prompt.title, Description: prompt.description, LearningLink: prompt.link, Requirements: "[]",
			Frequency: d.TaskFrequencyOnce, StartDate: date(publish), EndDate: time.Date(publish.Year(), publish.Month()+1, 0, 0, 0, 0, 0, zone),
			RecognitionRitual: d.TaskRitualSticker, StarScope: d.TaskStarScopeTask, Status: 1, NotifyTargetCount: &all}
		if err := tx.Create(&task).Error; err != nil {
			return err
		}
		if err := save(fmt.Sprintf("%stask/%d", prefix, i), task.ID); err != nil {
			return err
		}
		if i == 0 {
			if err := save(monthKey, task.ID); err != nil {
				return err
			}
		}
		c := d.TaskCheckIn{BaseModel: base(submit), TaskID: task.ID, StudentID: sid, UserID: user, Date: date(submit), Content: prompt.submission, Version: 1}
		if err := tx.Create(&c).Error; err != nil {
			return err
		}
		if err := save(fmt.Sprintf("%scheckin/%d", prefix, i), c.ID); err != nil {
			return err
		}
		if err := tx.Create(&d.TaskCheckInState{BaseModel: base(submit), TaskID: task.ID, StudentID: sid, LastCheckInDate: &c.Date}).Error; err != nil {
			return err
		}
		added, err := repo.AppendTaskCheckInRevision(tx.Statement.Context, tx, &d.TaskCheckInRevision{
			BaseModel: base(submit), KindergartenID: run.School, TaskID: task.ID, CheckInID: c.ID, StudentID: sid, Version: 1,
			Content: c.Content, EventType: d.TaskCheckInRevisionSubmitted, ActorUserID: user, EventAt: submit, SupplementsSnapshot: []d.TaskResponseSnapshot{},
		})
		if err != nil {
			return err
		}
		if !added {
			return ErrGuard
		}
		if prompt.reply != "" {
			reply := d.TaskResponse{BaseModel: base(respond), KindergartenID: run.School, TaskID: task.ID, TeacherID: g.Teacher,
				ResponseType: d.TaskResponseSingle, Ritual: d.TaskRitualSticker, StickerKey: "clap", Content: prompt.reply, NotifyTargetCount: &child}
			if err := tx.Create(&reply).Error; err != nil {
				return err
			}
			if err := tx.Model(&c).UpdateColumn("response_id", reply.ID).Error; err != nil {
				return err
			}
			if err := save(fmt.Sprintf("%sresponse/%d", prefix, i), reply.ID); err != nil {
				return err
			}
		}
	}
	return nil
}
