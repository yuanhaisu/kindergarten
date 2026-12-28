package demo

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"testing"
	"time"

	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"kindergarten-server/internal/config"
	d "kindergarten-server/internal/domain"
	repo "kindergarten-server/internal/repository"
	svc "kindergarten-server/internal/service"
)

func TestPortraitReplyLedger(t *testing.T) {
	day := time.Date(2026, 12, 31, 18, 0, 0, 0, zone)
	slots := map[string]uint64{rehearsalRoot + "month/2026-12": 2, rehearsalRoot + "task/0": 2, rehearsalRoot + "checkin/0": 3}
	key := replyRoot(day) + "1/"
	slots[key+"task"] = 4
	slots[key+"checkin"] = 5
	sources, err := replySources(day, slots)
	if err != nil || len(sources) != 2 || sources[3].taskID != 2 || sources[5].title != followUp(1).title {
		t.Fatal("incorrect prompt mapping", err)
	}
	if next, err := replySources(day.Add(6*time.Hour).UTC(), slots); err != nil || len(next) != 0 {
		t.Fatal("prior month leaked into next month", err)
	}
	for _, key := range []string{key + "task", key + "checkin", rehearsalRoot + "checkin/0", rehearsalRoot + "month/2026-12"} {
		bad := maps.Clone(slots)
		delete(bad, key)
		if _, err := replySources(day, bad); !errors.Is(err, ErrGuard) {
			t.Fatal("accepted an incomplete ledger", key)
		}
	}
	slots[key+"task"] = 2
	if _, err := replySources(day, slots); !errors.Is(err, ErrGuard) {
		t.Fatal("duplicate task accepted")
	}
	titles := map[string]bool{}
	for i := 1; i <= 2*len(portraitFollowUps); i++ {
		p := followUp(i)
		if titles[p.title] || p.title == "" || p.description == "" || p.link == "" || p.submission == "" {
			t.Fatal("ambiguous or incomplete prompt", i)
		}
		titles[p.title] = true
	}
}

// All edits, including simulated teacher replies, are contained in a guarded
// transaction. The tests may run on a rehearsal previously used by a customer.
func TestPortraitMaintenance(t *testing.T) {
	dsn := os.Getenv("DEMO_TEST_DSN")
	if dsn == "" {
		t.Skip("isolated portrait database required")
	}
	check := func(e error) {
		t.Helper()
		if e != nil {
			t.Fatal(e)
		}
	}
	db, e := gorm.Open(mysql.Open(dsn), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if e != nil {
		t.Fatal("connect to isolated portrait database")
	}
	pool, e := db.DB()
	check(e)
	defer func() {
		if err := pool.Close(); err != nil {
			t.Errorf("close isolated database: %v", err)
		}
	}()
	tx := db.Begin()
	check(tx.Error)
	defer func() { check(tx.Rollback().Error) }()
	w, e := guard(tx)
	check(e)
	if w.Template != "portrait" {
		t.Skip("portrait only")
	}
	var r Roster
	check(json.Unmarshal([]byte(w.Roster), &r))
	now := time.Now().In(zone)
	day := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, zone)
	actor := fmt.Sprint(r.Operator)
	run := func(action string) *RehearsalStatus {
		t.Helper()
		res, e := runAt(tx, action, actor, w.Revision, now)
		check(e)
		w.Revision = res.Revision
		if res.Rehearsal == nil {
			t.Fatal("missing rehearsal status")
		}
		return res.Rehearsal
	}
	if PortraitHasExtra() {
		// Simulate activation of the reviewed supplement after an existing
		// fourteen-source installation. Remove only the test-transaction copy.
		var extra Item
		check(tx.Table("demo_items").Where("school=? AND slot=?", w.School, portraitRoot+"D13").Take(&extra).Error)
		check(tx.Table("demo_items").Where("school=? AND slot=?", w.School, extra.Slot).Delete(&Item{}).Error)
		check(tx.Delete(&d.GrowthDailyLog{}, extra.RecordID).Error)
		if !run("refresh").GrowthReady {
			t.Fatal("upgrade could not restore D13")
		}
	}
	status := run("prepare")
	if status.Coverage == nil || status.Coverage.Checked != 120 {
		t.Fatal("incomplete parent visibility check")
	}
	for i, c := range status.Coverage.Classes {
		var attended int64
		check(tx.Model(&d.Attendance{}).Where("kindergarten_id=? AND class_id=? AND status=? AND date<?", w.School, r.Groups[i].Class, d.AttendancePresent, day).Count(&attended).Error)
		if c.WithPosts != c.Total && attended > 0 {
			t.Fatal("missing class notes", c)
		}
	}
	var originals []Item
	check(tx.Table("demo_items").Where("school=? AND slot IN ?", w.School, []string{portraitRoot + "D02", portraitRoot + "D06"}).Order("slot").Find(&originals).Error)
	if len(originals) != 2 {
		t.Fatal("missing original illustrated entries")
	}
	// The trailing space is a human change even on a database collation
	// configured to ignore trailing spaces for string comparisons.
	manual := previousCopy["D06"] + " "
	for i, text := range []string{previousCopy["D02"], manual} {
		check(tx.Model(&d.GrowthDailyLog{}).Where("id=? AND kindergarten_id=?", originals[i].RecordID, w.School).UpdateColumn("content", text).Error)
	}
	status = run("prepare")
	if status.CopyPending != 1 || status.CopyPreserved != 1 {
		t.Fatal("routine preparation overwrote a prior observation")
	}
	for i := 0; i < 2; i++ {
		status = run("refresh")
		if status.CopyPending != 0 || status.CopyPreserved != 1 {
			t.Fatal("explicit correction not stable")
		}
		var edited d.GrowthDailyLog
		check(tx.First(&edited, originals[1].RecordID).Error)
		if edited.Content != manual {
			t.Fatal("manual observation changed")
		}
	}
	ctx := context.Background()
	g := r.Groups[0]
	teacher := svc.NewTeacherPortalService(tx, nil, nil, nil, nil, nil, config.FaceConfig{})
	tc, e := teacher.ResolveContext(ctx, g.Teacher, w.School)
	check(e)
	families := svc.NewParentPortalService(tx, repo.NewParentRepo(tx), repo.NewUserRoleRepo(tx), repo.NewStudentRepo(tx), repo.NewClassRepo(tx), nil, nil, nil)
	mine, e := families.ResolveTaskContext(ctx, r.LeaveParent, w.School, g.Students[1])
	check(e)
	peer, e := families.ResolveTaskContext(ctx, r.Parent, w.School, g.Students[0])
	check(e)
	readSlots := func() map[string]uint64 {
		m, e := rehearsalSlots(tx, w.School)
		check(e)
		return m
	}
	respond := func(task, id uint64) uint64 {
		t.Helper()
		row, e := teacher.RespondTask(ctx, tc, task, id, d.TaskRitualSticker, "star", "明天请小满来演示怎样让纸筒停在车站。", 0)
		check(e)
		if row["notified_count"] != 0 {
			t.Fatal("unexpected delivery")
		}
		return row["id"].(uint64)
	}
	// Consume any outstanding sample, without assuming an untouched install.
	sources, e := replySources(day, readSlots())
	check(e)
	for id, src := range sources {
		var n int64
		check(tx.Model(&d.TaskCheckIn{}).Where("id=? AND task_id=? AND student_id=? AND user_id=? AND response_id=0 AND withdrawn_at IS NULL", id, src.taskID, g.Students[1], r.LeaveParent).Count(&n).Error)
		if n == 1 {
			respond(src.taskID, id)
		}
	}
	if run("prepare").ReplyReady {
		t.Fatal("routine preparation re-opened a consumed reply")
	}
	run("start")
	if _, e := runAt(tx, "reply", actor, w.Revision, now); !errors.Is(e, ErrBusy) {
		t.Fatal("restored under presentation lock", e)
	}
	run("end")
	status = run("reply")
	if !status.ReplyReady || status.ReplyTitle != followUp(len(sources)).title {
		t.Fatal("missing continuation")
	}
	prefix := fmt.Sprintf("%s%d/", replyRoot(day), len(sources))
	slots := readSlots()
	taskID, id := slots[prefix+"task"], slots[prefix+"checkin"]
	if taskID == 0 || id == 0 {
		t.Fatal("incomplete continuation ledger")
	}
	h, e := families.CheckinHistory(ctx, mine, taskID, 1, 10)
	check(e)
	if rows := h["list"].([]map[string]any); len(rows) != 1 || rows[0]["id"] != id || rows[0]["public_visible"] != false {
		t.Fatal("missing private submission")
	}
	if _, e = families.CheckinHistory(ctx, peer, taskID, 1, 10); !errors.Is(e, svc.ErrParentNotFound) {
		t.Fatal("another family reached a private task", e)
	}
	check(tx.Model(&d.ParentTask{}).Where("id=?", taskID).UpdateColumn("title", "老师编辑的标题").Error)
	if status = run("reply"); !status.ReplyReady || status.ReplyTitle != "" || !maps.Equal(readSlots(), slots) {
		t.Fatal("duplicate continuation or leaked title")
	}
	first := respond(taskID, id)
	if run("check").ReplyReady {
		t.Fatal("finalized submission reported pending")
	}
	if !run("reply").ReplyReady {
		t.Fatal("second recovery failed")
	}
	var old d.TaskCheckIn
	check(tx.First(&old, id).Error)
	if old.ResponseID != first {
		t.Fatal("recovery overwrote a historical reply")
	}
	// The latest approval governs visibility even when an earlier approval exists.
	check(tx.Create(&d.ContentAudit{KindergartenID: w.School, TargetType: d.AuditTargetGrowth, TargetID: originals[0].RecordID, SubmitterID: r.Authors[1], Status: d.AuditStatusRejected}).Error)
	if run("check").GrowthReady {
		t.Fatal("superseded approval still counted")
	}
	if _, e := runAt(tx, "refresh", actor, w.Revision, now); !errors.Is(e, ErrGuard) {
		t.Fatal("correction bypassed a rejected observation", e)
	}
}
