package demo

import (
	"context"
	"errors"
	"testing"
	"time"

	"gorm.io/gorm"

	"kindergarten-server/internal/config"
	d "kindergarten-server/internal/domain"
	repo "kindergarten-server/internal/repository"
	svc "kindergarten-server/internal/service"
)

func TestRehearsalMonth(t *testing.T) {
	day := time.Date(2026, 12, 25, 0, 0, 0, 0, zone)
	first := map[string]uint64{"rehab/v1/task/0": 22, "rehab/v1/month/2026-12": 22}
	if rehearsalPrefix(day, first) != "rehab/v1/" || rehearsalPrefix(day.AddDate(0, 1, 0), first) != "rehab/v1/2027-01/" {
		t.Fatal("incorrect month key")
	}
	for _, n := range []time.Time{day, day.Add(time.Hour * 13), day.AddDate(0, 0, 7), day.AddDate(0, 0, 7).Add(time.Minute)} {
		publish, submit, reply := rehearsalTimes(n)
		if publish.Year() != n.Year() || publish.Month() != n.Month() || submit.Before(publish) || reply.Before(submit) || reply.After(n) {
			t.Fatalf("invalid timeline at %s", n)
		}
	}
}

// Use a fresh fixture inside the enclosing rollback-only demo test transaction.
// A previous presentation may have consumed, edited or withdrawn its samples.
func checkRehearsalTasks(t *testing.T, tx *gorm.DB, r Roster, k uint64) {
	t.Helper()
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	check(tx.SavePoint("test_rehearsal_tasks").Error)
	defer func() {
		if err := tx.RollbackTo("test_rehearsal_tasks").Error; err != nil {
			t.Error(err)
		}
	}()
	now := time.Now().In(zone)
	day := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, zone)
	slots := map[string]uint64{}
	save := func(key string, id uint64) error {
		if id == 0 || slots[key] != 0 {
			return ErrGuard
		}
		slots[key] = id
		return nil
	}
	run := RunLog{School: k, CreatedAt: now, Action: "prepare"}
	check(seedRehearsalTasks(tx, r, run, day, slots, save))
	taskID, checkID := slots["rehab/v1/task/0"], slots["rehab/v1/checkin/0"]
	otherID := slots["rehab/v1/task/1"]
	if taskID == 0 || checkID == 0 || otherID == 0 || slots["rehab/v1/response/1"] == 0 {
		t.Fatal("incomplete task ledger")
	}

	ctx := context.Background()
	admin := svc.NewTaskService(repo.NewTaskRepo(tx), nil, nil, tx)
	stats := func() map[string]any { m, err := admin.GetTaskStats(ctx, k, "", ""); check(err); return m }
	row := func(m map[string]any, key, idKey string, id uint64) map[string]any {
		t.Helper()
		for _, v := range m[key].([]map[string]any) {
			if v[idKey] == id {
				return v
			}
		}
		t.Fatalf("missing %s dimension %d", idKey, id)
		return nil
	}
	before := stats()
	focus := row(before, "by_activity", "task_id", taskID)
	control := row(before, "by_activity", "task_id", otherID)
	if focus["pending_count"] != int64(1) || focus["total_checkins"] != int64(1) || control["total_checkins"] != int64(1) || control["response_rate"] != "100%" || control["pending_count"] != int64(0) {
		t.Fatal("expected one pending and one answered submission")
	}

	parents := svc.NewParentPortalService(tx, repo.NewParentRepo(tx), repo.NewUserRoleRepo(tx), repo.NewStudentRepo(tx), repo.NewClassRepo(tx), nil, nil, nil)
	owner, err := parents.ResolveTaskContext(ctx, r.LeaveParent, k, r.Groups[0].Students[1])
	check(err)
	peer, err := parents.ResolveTaskContext(ctx, r.Parent, k, r.Groups[0].Students[0])
	check(err)
	if _, err := parents.ResolveTaskContext(ctx, r.Parent, k, r.Groups[0].Students[1]); !errors.Is(err, svc.ErrParentForbidden) {
		t.Fatalf("invalid student selection returned %v", err)
	}
	history := func(pc *svc.ParentPortalContext) []map[string]any {
		h, err := parents.CheckinHistory(ctx, pc, taskID, 1, 10)
		check(err)
		return h["list"].([]map[string]any)
	}
	if _, err := parents.CheckinHistory(ctx, owner, otherID, 1, 10); !errors.Is(err, svc.ErrParentNotFound) {
		t.Fatalf("cross-class task returned %v", err)
	}
	mine := history(owner)
	if len(mine) != 1 || mine[0]["id"] != checkID || mine[0]["public_visible"] != false || len(history(peer)) != 0 {
		t.Fatal("private submission scope incorrect")
	}

	// Nil message repository disables delivery; only the test transaction is touched.
	teachers := svc.NewTeacherPortalService(tx, nil, nil, nil, nil, nil, config.FaceConfig{})
	tc, err := teachers.ResolveContext(ctx, r.Groups[0].Teacher, k)
	check(err)
	response, err := teachers.RespondTask(ctx, tc, taskID, checkID, d.TaskRitualSticker, "star", "明天一起比较地垫和毛巾吧。", 0)
	check(err)
	if response["notified_count"] != 0 {
		t.Fatal("unexpected delivery")
	}
	check(seedRehearsalTasks(tx, r, run, day, slots, save))
	mine = history(owner)
	if len(mine) != 1 || mine[0]["response_id"] != response["id"] || len(history(peer)) != 0 {
		t.Fatal("reply not preserved for submitting family")
	}
	after := stats()
	for i, g := range r.Groups[:2] {
		a, b := row(before, "by_class", "class_id", g.Class), row(after, "by_class", "class_id", g.Class)
		if a["pending_count"].(int64)-b["pending_count"].(int64) != int64(1-i) || a["total_checkins"] != b["total_checkins"] || a["participation_rate"] != b["participation_rate"] {
			t.Fatal("unexpected change in class metrics")
		}
	}
	if row(after, "by_activity", "task_id", taskID)["response_rate"] != "100%" {
		t.Fatal("response did not reach task statistics")
	}
}
