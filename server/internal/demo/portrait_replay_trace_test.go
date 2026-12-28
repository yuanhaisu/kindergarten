package demo

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/config"
	d "kindergarten-server/internal/domain"
	repo "kindergarten-server/internal/repository"
	svc "kindergarten-server/internal/service"
)

// Exercise only the disposable fixture. Neither messages nor external clients
// are wired. Preserve just the three counts from each task-detail read.
func traceFamilyActivity(t *testing.T, db *gorm.DB, r Roster, school uint64) [3][3]int64 {
	t.Helper()
	ctx := context.Background()
	check := func(ok bool, label string) {
		t.Helper()
		require.True(t, ok, label) // Never report SQL errors, keys or payloads.
	}
	check(db != nil && school > 0 && len(r.Groups) >= 2 && len(r.Groups[0].Students) >= 2 && len(r.Groups[1].Students) >= 2, "fixture")
	day := time.Now().In(zone)
	slots, err := rehearsalSlots(db, school)
	check(err == nil, "fixture slots")
	prefix := rehearsalPrefix(day, slots)
	g, h := r.Groups[0], r.Groups[1]
	sid := g.Students[1]
	teachers := svc.NewTeacherPortalService(db, nil, nil, nil, nil, nil, config.FaceConfig{})
	parents := svc.NewParentPortalService(db, repo.NewParentRepo(db), repo.NewUserRoleRepo(db), repo.NewStudentRepo(db), repo.NewClassRepo(db), nil, nil, nil)
	director := svc.NewTaskService(repo.NewTaskRepo(db), nil, nil, db)
	tc, err := teachers.ResolveContext(ctx, g.Teacher, school)
	check(err == nil && tc != nil && tc.ClassID == g.Class, "class teacher")
	other, err := teachers.ResolveContext(ctx, h.Teacher, school)
	check(err == nil && other != nil && other.ClassID == h.Class && h.Class != g.Class, "control teacher")
	mine, err := parents.ResolveTaskContext(ctx, r.LeaveParent, school, sid)
	check(err == nil && mine != nil && mine.CurrentStudent != nil && mine.CurrentStudent.ID == sid && mine.CurrentStudent.Name == "小满", "target family")
	peer, err := parents.ResolveTaskContext(ctx, r.Parent, school, g.Students[0])
	check(err == nil && peer != nil && peer.CurrentStudent != nil && peer.CurrentStudent.ClassID == g.Class && peer.CurrentStudent.ID != sid && peer.UserID != mine.UserID, "same class peer family")

	type activity struct {
		prompt                          rehearsalPrompt
		task, checkin, response, target uint64
		reply                           string
	}
	first := activity{prompt: rehearsalPrompts[0], task: slots[prefix+"task/0"], checkin: slots[prefix+"checkin/0"], reply: openingReply}
	control := activity{prompt: rehearsalPrompts[1], task: slots[prefix+"task/1"], checkin: slots[prefix+"checkin/1"], response: slots[prefix+"response/1"], reply: rehearsalPrompts[1].reply}
	check(first.prompt.title == "怎样让纸筒慢下来？" && first.task > 0 && first.checkin > 0 && control.task > 0 && control.checkin > 0 && control.response > 0, "initial pair")
	recordID := func(row map[string]any) uint64 {
		t.Helper()
		id, ok := row["id"].(uint64)
		check(ok && id > 0, "missing result")
		return id
	}
	silent := func(row map[string]any) {
		t.Helper()
		check(row["notified_count"] == 0 && row["notify_failed_count"] == 0, "message delivery disabled")
	}
	schoolStats := func(submitted, pending int64, rate string) any {
		t.Helper()
		row, err := director.GetTaskStats(ctx, school, "", "")
		check(err == nil && row["total_checkins"] == submitted && row["pending_count"] == pending && row["response_rate"] == rate, "school statistics")
		return row["participation_rate"]
	}
	metrics := func(a activity, class string, want [3]int64, rate any) [3]int64 {
		t.Helper()
		row, err := director.GetTaskDetail(ctx, school, a.task)
		check(err == nil && row["title"] == a.prompt.title && row["class_name"] == class && row["target_student_id"] == a.target, "director task identity")
		var got [3]int64
		for i, field := range []string{"submission_count", "responded_count", "pending_count"} {
			n, ok := row[field].(int64)
			check(ok && n == want[i], "director task count")
			got[i] = n
		}
		check(row["response_rate"] == rate, "director response rate")
		if a.target != 0 {
			participation := "0%"
			if a.checkin != 0 {
				participation = "100%"
			}
			check(row["participation_rate"] == participation, "individual participation")
		}
		return got
	}
	checkSubmission := func(row map[string]any, a activity) {
		t.Helper()
		check(row["id"] == a.checkin && row["response_id"] == a.response && row["content"] == a.prompt.submission && row["public_visible"] == false, "private submission")
	}
	checkReply := func(row map[string]any, a activity, sticker string) {
		t.Helper()
		check(row["id"] == a.response && row["content"] == a.reply && row["ritual"] == d.TaskRitualSticker && row["sticker_key"] == sticker, "teacher response")
	}
	inbox := func(who *svc.TeacherPortalContext, a activity, student uint64, sticker string) {
		t.Helper()
		for _, status := range []string{"pending", "responded"} {
			list, err := teachers.TaskCheckins(ctx, who, a.task, status)
			rows, ok := list["list"].([]map[string]any)
			count := 0
			if a.checkin != 0 && (status == "responded") == (a.response != 0) {
				count = 1
			}
			check(err == nil && ok && list["total"] == count && len(rows) == count, "teacher queue "+status)
			if count == 0 {
				continue
			}
			row := rows[0]
			check(row["student_id"] == student, "teacher student")
			checkSubmission(row, a)
			reply, ok := row["response"].(map[string]any)
			check(ok == (a.response != 0), "teacher response presence")
			if ok {
				checkReply(reply, a, sticker)
			}
		}
	}
	controlUnchanged := func() {
		t.Helper()
		metrics(control, "小一班", [3]int64{1, 1, 0}, "100%")
		inbox(other, control, h.Students[1], "clap")
	}
	// Verify the actual entry point, not just a deep link with a known task ID.
	listed := func(pc *svc.ParentPortalContext, a activity, visible, unread bool) {
		t.Helper()
		page, err := parents.ListTasks(ctx, pc, 1, 20)
		rows, ok := page["list"].([]map[string]any)
		check(err == nil && ok && len(rows) > 0 && len(rows) < 20, "family active tasks")
		seen := false
		for _, row := range rows {
			if row["id"] != a.task {
				continue
			}
			check(visible && !seen && row["target_student_id"] == a.target && row["title"] == a.prompt.title, "family list scope")
			check(row["submitted_current_period"] == (a.checkin != 0) && row["responded"] == (a.response != 0) && row["has_unread_response"] == unread, "family list state")
			seen = true
		}
		check(seen == visible, "family invitation")
	}
	detail := func(a activity, unread bool) {
		t.Helper()
		listed(mine, a, true, unread)
		if a.target != 0 {
			listed(peer, a, false, false)
		}
		row, err := parents.GetTask(ctx, mine, a.task)
		check(err == nil && row["id"] == a.task && row["target_student_id"] == a.target && row["allow_public"] == false, "parent task scope")
		check(row["title"] == a.prompt.title && row["description"] == a.prompt.description && row["learning_link"] == a.prompt.link, "parent task content")
		check(row["submitted_current_period"] == (a.checkin != 0) && row["responded"] == (a.response != 0) && row["has_unread_response"] == unread, "parent task state")
		if a.checkin == 0 {
			check(row["current_checkin"] == nil, "no initial submission")
		} else {
			current, ok := row["current_checkin"].(map[string]any)
			check(ok, "current submission")
			checkSubmission(current, a)
		}
		replies, ok := row["responses"].([]map[string]any)
		if a.response == 0 {
			check(ok && len(replies) == 0, "no initial response")
			return
		}
		check(ok && len(replies) == 1, "single family response")
		checkReply(replies[0], a, "star")
		author, ok := replies[0]["teacher"].(map[string]any)
		check(ok && author["nickname"] == "林老师", "response author")
	}
	respond := func(a *activity) {
		t.Helper()
		row, err := teachers.RespondTask(ctx, tc, a.task, a.checkin, d.TaskRitualSticker, "star", a.reply, 0)
		check(err == nil, "teacher reply")
		silent(row)
		a.response = recordID(row)
		inbox(tc, *a, sid, "star")
		detail(*a, true)
		// Equal millisecond timestamps are intentionally considered unread.
		// Mark only after the detail and response have actually been read.
		time.Sleep(2 * time.Millisecond)
		mark, err := parents.MarkTaskRead(ctx, mine, a.task)
		at, ok := mark["last_read_at"].(string)
		check(err == nil && ok && at != "", "explicit mark")
		detail(*a, false)
	}

	before := schoolStats(2, 1, "50%")
	controlUnchanged()
	metrics(first, "中一班", [3]int64{1, 0, 1}, "0%")
	inbox(tc, first, sid, "star")
	detail(first, false)
	respond(&first)
	metrics(first, "中一班", [3]int64{1, 1, 0}, "100%")
	check(schoolStats(2, 0, "100%") == before && before != nil, "unchanged school participation")
	controlUnchanged()
	t.Log("PASS seed_reply school_rollup control_class")

	var phases [3][3]int64
	p := followUp(1)
	check(p.title == "毛巾铺在哪儿？", "follow-up prompt")
	last := time.Date(day.Year(), day.Month()+1, 0, 0, 0, 0, 0, zone)
	task, err := teachers.CreateTask(ctx, tc, svc.TeacherTaskInput{
		TargetStudentID: sid, Title: p.title, Description: &p.description, LearningLink: p.link,
		StartDate: day.Format(time.DateOnly), EndDate: last.Format(time.DateOnly),
	})
	check(err == nil, "create follow-up")
	silent(task)
	a := activity{prompt: p, task: recordID(task), target: sid, reply: experimentReply}
	check(a.task != first.task && a.task != control.task, "new task")
	detail(a, false)
	inbox(tc, a, sid, "star")
	phases[0] = metrics(a, "中一班", [3]int64{}, nil)
	schoolStats(2, 0, "100%")
	t.Log("PASS private_invitation no_submission")

	_, err = parents.ResolveTaskContext(ctx, r.Parent, school, sid)
	check(errors.Is(err, svc.ErrParentForbidden), "peer child switch denied")
	_, err = parents.GetTask(ctx, peer, a.task)
	check(errors.Is(err, svc.ErrParentNotFound), "peer detail denied")
	_, err = parents.CheckinTask(ctx, peer, a.task, p.submission, 0)
	check(errors.Is(err, svc.ErrParentNotFound), "peer submission denied")
	_, err = teachers.GetTask(ctx, other, a.task)
	check(errors.Is(err, svc.ErrTeacherNotFound), "other class task denied")

	submission, err := parents.CheckinTask(ctx, mine, a.task, p.submission, 0)
	check(err == nil, "family submit")
	a.checkin = recordID(submission)
	_, err = parents.CheckinHistory(ctx, peer, a.task, 1, 10)
	check(errors.Is(err, svc.ErrParentNotFound), "peer history denied")
	_, err = teachers.TaskCheckins(ctx, other, a.task, "pending")
	check(errors.Is(err, svc.ErrTeacherNotFound), "other class inbox denied")
	_, err = teachers.RespondTask(ctx, other, a.task, a.checkin, d.TaskRitualSticker, "star", a.reply, 0)
	check(errors.Is(err, svc.ErrTeacherNotFound), "other class reply denied")
	detail(a, false)
	inbox(tc, a, sid, "star")
	phases[1] = metrics(a, "中一班", [3]int64{1, 0, 1}, "0%")
	schoolStats(3, 1, "66%")
	t.Log("PASS family_submission teacher_pending peer_denied other_class_denied")

	respond(&a)
	_, err = teachers.RespondTask(ctx, tc, a.task, a.checkin, d.TaskRitualSticker, "star", a.reply, 0)
	check(errors.Is(err, svc.ErrTaskRespondConflict), "duplicate response rejected")
	_, err = parents.GetTask(ctx, peer, a.task)
	check(errors.Is(err, svc.ErrParentNotFound), "peer response denied")
	_, err = teachers.TaskCheckins(ctx, other, a.task, "responded")
	check(errors.Is(err, svc.ErrTeacherNotFound), "other class responses denied")
	detail(a, false)
	inbox(tc, a, sid, "star")
	phases[2] = metrics(a, "中一班", [3]int64{1, 1, 0}, "100%")
	schoolStats(3, 0, "100%")
	controlUnchanged()
	check(time.Now().In(zone).Format(time.DateOnly) == day.Format(time.DateOnly), "business day changed")
	t.Log("PASS teacher_responded family_reread explicit_read duplicate_denied no_delivery")
	return phases
}
