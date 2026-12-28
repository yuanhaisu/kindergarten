package demo

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	repo "kindergarten-server/internal/repository"
	svc "kindergarten-server/internal/service"
	"os"
	"strings"
	"testing"
	"time"

	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
	d "kindergarten-server/internal/domain"
)

func TestTaoyuanPresentation(t *testing.T) {
	dsn := os.Getenv("DEMO_TEST_DSN")
	if dsn == "" {
		t.Skip("dedicated demo database required")
	}
	db, err := gorm.Open(mysql.Open(dsn), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatal("connect demo")
	}
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	pool, err := db.DB()
	check(err)
	defer func() {
		if err := pool.Close(); err != nil {
			t.Errorf("close demo database: %v", err)
		}
	}()
	tx := db.Begin()
	check(tx.Error)
	defer func() {
		if err := tx.Rollback().Error; err != nil {
			t.Errorf("rollback demo test: %v", err)
		}
	}()
	w, err := guard(tx)
	check(err)
	if w.Template != "taoyuan" {
		t.Skip("requires taoyuan workspace")
	}
	var r Roster
	check(json.Unmarshal([]byte(w.Roster), &r))
	if len(r.Groups) == 0 || len(r.Groups[0].Students) < 2 || r.LeaveParent == 0 || r.LeaveParent == r.Parent {
		t.Fatal("missing distinct story and leave families")
	}
	g := r.Groups[0]
	var family d.StudentParent
	check(tx.Where("student_id=? AND user_id=?", g.Students[1], r.LeaveParent).Take(&family).Error)

	now := time.Now().In(zone)
	run := func(action string) Report {
		t.Helper()
		report, err := runAt(tx, action, fmt.Sprint(r.Operator), w.Revision, now)
		check(err)
		w.Revision = report.Revision
		return report
	}
	// A previous rehearsal may already have consumed today's pending example.
	if !run("prepare").Leave && !run("leave").Leave {
		t.Fatal("could not restore pending leave")
	}
	type snapshot struct {
		Items    [7]Item
		Content  [7]string
		Dates    [7]time.Time
		LeaveID  uint64
		LogCount int64
	}
	read := func() snapshot {
		t.Helper()
		var s snapshot
		var items []Item
		check(tx.Table("demo_items").Where("school=? AND slot LIKE ?", w.School, "story/v1/%").Order("slot").Find(&items).Error)
		if len(items) != len(s.Items) {
			t.Fatalf("got %d story slots, want 7", len(items))
		}
		for i, item := range items {
			if item.Slot != fmt.Sprintf("story/v1/%02d", i+1) || item.RecordID == 0 {
				t.Fatalf("invalid story slot %q", item.Slot)
			}
			var log d.GrowthDailyLog
			check(tx.First(&log, item.RecordID).Error)
			if log.KindergartenID != w.School || log.ClassID != g.Class || log.CreatorID != g.Teacher ||
				log.TargetType != 2 || strings.TrimSpace(log.Content) == "" {
				t.Fatalf("%s missing private class observation", item.Slot)
			}
			if i > 0 && !log.Date.After(s.Dates[i-1]) {
				t.Fatalf("%s is not on a later day", item.Slot)
			}
			var targets []d.GrowthLogStudent
			check(tx.Where("log_id=?", log.ID).Find(&targets).Error)
			if len(targets) != 1 || targets[0].StudentID != g.Students[0] {
				t.Fatalf("%s should be linked only to Xiaoman", item.Slot)
			}
			s.Items[i], s.Content[i], s.Dates[i] = item, log.Content, log.Date
		}
		check(tx.Model(&d.GrowthDailyLog{}).Where("kindergarten_id=?", w.School).Count(&s.LogCount).Error)
		ids := tx.Table("demo_items").Select("record_id").Where("school=? AND slot LIKE ?", w.School, "leave/%")
		var leaves []d.LeaveRequest
		check(tx.Where("id IN (?) AND kindergarten_id=? AND status=? AND start_date>=?", ids, w.School, d.LeaveStatusPending, now.Format(time.DateOnly)).Find(&leaves).Error)
		if len(leaves) != 1 {
			t.Fatalf("got %d active generated leave requests, want 1", len(leaves))
		}
		leave := leaves[0]
		if leave.ClassID != g.Class || leave.StudentID != g.Students[1] || leave.ApplicantID != r.LeaveParent ||
			leave.Days != 1 || !leave.StartDate.Equal(leave.EndDate) {
			t.Fatal("expected one full day for Xiaoyu, requested by Xiaoyu's parent")
		}
		s.LeaveID = leave.ID
		return s
	}
	before := read()
	checkRehearsalGrowth(t, tx, r, w.School)
	checkRehearsalTasks(t, tx, r, w.School)
	checkRehearsalMedia(t, tx, r, w.School)
	ctx := context.Background()
	portal := svc.NewParentPortalService(tx, repo.NewParentRepo(tx), repo.NewUserRoleRepo(tx), repo.NewStudentRepo(tx), repo.NewClassRepo(tx), nil, nil, nil)
	mainFamily, err := portal.ResolveContext(ctx, r.Parent, w.School, &g.Students[0])
	check(err)
	otherFamily, err := portal.ResolveContext(ctx, r.LeaveParent, w.School, &g.Students[1])
	check(err)
	for i, item := range before.Items {
		detail, err := portal.GrowthFeedDetail(ctx, mainFamily, item.RecordID)
		check(err)
		if detail["content"] != before.Content[i] {
			t.Fatal("story content unavailable")
		}
		if _, err := portal.GrowthFeedDetail(ctx, otherFamily, item.RecordID); !errors.Is(err, svc.ErrParentForbidden) {
			t.Fatalf("unexpected cross-family result %v", err)
		}
	}
	if !run("prepare").Leave || read() != before {
		t.Fatal("repeated prepare changed stories or pending leave")
	}
	// A changed audience blocks presentation without rewriting the manual change.
	check(tx.Create(&d.GrowthLogStudent{LogID: before.Items[0].RecordID, StudentID: g.Students[1]}).Error)
	if len(run("check").Checks) == 0 {
		t.Fatal("extra audience not reported")
	}
	if _, err := runAt(tx, "start", fmt.Sprint(r.Operator), w.Revision, now); !errors.Is(err, ErrConflict) {
		t.Fatalf("unexpected start result %v", err)
	}
}
