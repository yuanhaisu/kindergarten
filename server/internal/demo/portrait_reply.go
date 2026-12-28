package demo

import (
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"

	"kindergarten-server/internal/config"
	d "kindergarten-server/internal/domain"
	repo "kindergarten-server/internal/repository"
	svc "kindergarten-server/internal/service"
)

// The monthly class pair remains immutable. Once the teacher has replied,
// an explicit rehearsal can continue the same family's exploration privately.
var portraitFollowUps = [...]rehearsalPrompt{
	{title: "毛巾铺在哪儿？", description: "试着移动毛巾，看看纸筒在哪儿停下来。请记下孩子的一次猜想。", link: "从让纸筒慢下来，到自己决定在哪里停。", submission: "小满把毛巾放在书架前，说这是车站。第一次滚过了头，他把毛巾对折，纸筒停住了。"},
	{title: "纸筒的起跑线", description: "在斜坡上选两处起点，让孩子先猜再试。", link: "我们正在学习只改变一个条件来比较结果。", submission: "爸爸换了个纸筒，小满马上说，得用刚才那一个，这回只换白线的位置。"},
	{title: "谁能过小桥？", description: "用积木搭桥，试试不同大小的玩具车。孩子怎样判断哪辆能过去？", link: "搭桥时，我们会留意桥下的空间。", submission: "小满先没推车，拿起一块积木比了比车顶和桥面，说大车还差一点点。"},
	{title: "让两辆车都能走", description: "两辆车在桥中间相遇，邀请孩子想一种办法。", link: "游戏中遇到分歧，先试着说出彼此的需要。", submission: "我们各推一辆车，谁也过不去。小满在桥边搭了一个小平台，说爸爸可以先停在这里。"},
	{title: "换你来发车", description: "约一个不用说话的发车信号，和孩子交换一次角色。", link: "从跟着信号行动，到自己为同伴设计信号。", submission: "小满一开始只拍手，发现爸爸没看见，就停下来等我抬起头，才又拍了两下。"},
	{title: "画给爸爸的路线", description: "请孩子画一条玩具车的路线，请家人照图走一遍。只记录对话，无需家庭照片。", link: "用图形让别人理解自己的想法。", submission: "我照着图把小车开到了桥下，小满说该走桥上。他给图添了两个向上的箭头，又让我试了一次。"},
}

func followUp(n int) rehearsalPrompt {
	p := portraitFollowUps[(n-1)%len(portraitFollowUps)]
	if round := (n-1)/len(portraitFollowUps) + 1; round > 1 {
		p.title = fmt.Sprintf("%s · 第%d次尝试", p.title, round)
	}
	return p
}

type replyPlan struct {
	next  int // zero until the monthly pair has been prepared
	ready bool
	title string
}

func replyRoot(day time.Time) string {
	return rehearsalRoot + "reply/" + day.In(zone).Format("2006-01") + "/"
}

type replySource struct {
	taskID uint64
	title  string
}

// Each recovery has a contiguous, append-only pair of slots. Deriving the
// sequence from a partial ledger could re-create a previously completed task.
func replySources(day time.Time, slots map[string]uint64) (map[uint64]replySource, error) {
	prefix := rehearsalPrefix(day, slots)
	month := slots[rehearsalRoot+"month/"+day.In(zone).Format("2006-01")]
	root := replyRoot(day)
	n := 0
	for key := range slots {
		if strings.HasPrefix(key, root) {
			n++
		}
	}
	if month == 0 && n == 0 && slots[prefix+"task/0"] == 0 && slots[prefix+"checkin/0"] == 0 {
		return nil, nil
	}
	if month == 0 || month != slots[prefix+"task/0"] || n%2 != 0 {
		return nil, ErrGuard
	}
	sources := map[uint64]replySource{}
	seen := map[uint64]bool{}
	for i := 0; i <= n/2; i++ {
		task, submission := month, slots[prefix+"checkin/0"]
		title := rehearsalPrompts[0].title
		if i > 0 {
			key := fmt.Sprintf("%s%d/", root, i)
			task, submission = slots[key+"task"], slots[key+"checkin"]
			title = followUp(i).title
		}
		if task == 0 || submission == 0 || seen[task] || sources[submission].taskID != 0 {
			return nil, ErrGuard
		}
		seen[task] = true
		sources[submission] = replySource{task, title}
	}
	return sources, nil
}

func inspectPortraitReply(tx *gorm.DB, r Roster, k uint64, day time.Time, slots map[string]uint64) (replyPlan, error) {
	sources, err := replySources(day, slots)
	if err != nil || len(sources) == 0 {
		return replyPlan{}, err
	}
	g := r.Groups[0]
	ids := make([]uint64, 0, len(sources))
	for id := range sources {
		ids = append(ids, id)
	}
	var rows []struct {
		ID, TaskID uint64
		Title      string
	}
	err = tx.Model(&d.TaskCheckIn{}).Select("task_check_ins.id, task_check_ins.task_id, t.title").
		Joins("JOIN parent_tasks t ON t.id=task_check_ins.task_id AND t.deleted_at IS NULL").
		Where("t.kindergarten_id=? AND t.class_id=? AND t.creator_id=? AND t.target_student_id IN ? AND t.status=1 AND t.start_date<=? AND t.end_date>=?", k, g.Class, g.Teacher, []uint64{0, g.Students[1]}, day, day).
		Where("task_check_ins.id IN ? AND task_check_ins.student_id=? AND task_check_ins.user_id=? AND task_check_ins.withdrawn_at IS NULL AND task_check_ins.response_id=0", ids, g.Students[1], r.LeaveParent).
		Order("task_check_ins.id DESC").Scan(&rows).Error
	if err != nil {
		return replyPlan{}, err
	}
	plan := replyPlan{next: len(sources)}
	if len(rows) > 0 {
		row := rows[0]
		source := sources[row.ID]
		if source.taskID != row.TaskID {
			return replyPlan{}, ErrGuard
		}
		plan.ready = true
		// Never return a teacher's free-form title to the platform operator.
		if source.title == row.Title {
			plan.title = source.title
		}
	}
	return plan, nil
}

func restorePortraitReply(tx *gorm.DB, r Roster, run RunLog, day time.Time, slots map[string]uint64, save func(string, uint64) error) error {
	if !r.Portrait {
		return ErrGuard
	}
	plan, err := inspectPortraitReply(tx, r, run.School, day, slots)
	if err != nil || plan.ready {
		return err
	}
	// Both portal services use the wall clock under lock. Never synthesize a
	// real-time submission for another date when a session crosses midnight.
	if plan.next == 0 || day.Format(time.DateOnly) != time.Now().In(zone).Format(time.DateOnly) {
		return ErrConflict
	}
	ctx := tx.Statement.Context
	g, sid := r.Groups[0], r.Groups[0].Students[1]
	teachers := svc.NewTeacherPortalService(tx, nil, nil, nil, nil, nil, config.FaceConfig{})
	tc, err := teachers.ResolveContext(ctx, g.Teacher, run.School)
	if err != nil || tc == nil || tc.ClassID != g.Class {
		return ErrGuard
	}
	parents := svc.NewParentPortalService(tx, repo.NewParentRepo(tx), repo.NewUserRoleRepo(tx), repo.NewStudentRepo(tx), repo.NewClassRepo(tx), nil, nil, nil)
	pc, err := parents.ResolveTaskContext(ctx, r.LeaveParent, run.School, sid)
	if err != nil || pc == nil || pc.CurrentStudent == nil || pc.CurrentStudent.ClassID != g.Class {
		return ErrGuard
	}
	p := followUp(plan.next)
	last := time.Date(day.Year(), day.Month()+1, 0, 0, 0, 0, 0, zone)
	task, err := teachers.CreateTask(ctx, tc, svc.TeacherTaskInput{
		TargetStudentID: sid, Title: p.title, Description: &p.description, LearningLink: p.link,
		StartDate: day.Format(time.DateOnly), EndDate: last.Format(time.DateOnly),
	})
	if err != nil {
		return err
	}
	taskID, ok := task["id"].(uint64)
	if !ok || taskID == 0 || task["notified_count"] != 0 {
		return ErrGuard
	}
	submission, err := parents.CheckinTask(ctx, pc, taskID, p.submission, 0)
	if err != nil {
		return err
	}
	checkID, ok := submission["id"].(uint64)
	if !ok || checkID == 0 || day.Format(time.DateOnly) != time.Now().In(zone).Format(time.DateOnly) {
		return ErrConflict
	}
	key := fmt.Sprintf("%s%d/", replyRoot(day), plan.next)
	if err = save(key+"task", taskID); err != nil {
		return err
	}
	return save(key+"checkin", checkID)
}
