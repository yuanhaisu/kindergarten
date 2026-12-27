package demo

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
	"image/png"
	d "kindergarten-server/internal/domain"
	"os"
	"slices"
	"testing"
	"time"
)

func TestRejectMissingDatabase(t *testing.T) {
	if _, err := Run(nil, "check", "1", 0); !errors.Is(err, ErrGuard) {
		t.Fatal(err)
	}
}
func TestLocalArt(t *testing.T) {
	for _, id := range []int{1, 21, 150, 400, 401, 402} {
		if _, err := png.Decode(bytes.NewReader(Art(id))); err != nil {
			t.Fatal(err)
		}
	}
}
func TestPresentation(t *testing.T) {
	dsn := os.Getenv("DEMO_TEST_DSN")
	if dsn == "" {
		t.Skip("dedicated demo database required")
	}
	db, err := gorm.Open(mysql.Open(dsn), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatal("connect demo")
	}
	pool, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := pool.Close(); err != nil {
			t.Errorf("close demo database: %v", err)
		}
	}()
	tx := db.Begin()
	defer tx.Rollback()
	now := time.Now().In(zone)
	check := func(e error) {
		t.Helper()
		if e != nil {
			t.Fatal(e)
		}
	}
	w, err := guard(tx)
	check(err)
	var roster Roster
	check(json.Unmarshal([]byte(w.Roster), &roster))
	actor := fmt.Sprint(roster.Operator)
	if _, err = Run(tx, "prepare", "other", w.Revision); !errors.Is(err, ErrGuard) {
		t.Fatal("unauthorized")
	}
	current, err := Run(tx, "check", actor, 0)
	check(err)
	run := func(action string) {
		t.Helper()
		res, e := runAt(tx, action, actor, current.Revision, now)
		check(e)
		current = res
	}
	run("prepare")
	if len(current.Checks) != 0 {
		t.Fatal(current.Checks)
	}
	var before, after int64
	count := func(dest *int64) { check(tx.Table("demo_items").Count(dest).Error) }
	count(&before)
	run("prepare")
	count(&after)
	if before != after {
		t.Fatal("repeated prep")
	}
	if _, err = Run(tx, "start", actor, current.Revision-1); !errors.Is(err, ErrConflict) {
		t.Fatal("accepted stale revision")
	}
	run("start")
	if _, err = Run(tx, "notice", actor, current.Revision); !errors.Is(err, ErrBusy) {
		t.Fatal("maintenance allowed")
	}
	run("end")
	g := roster.Groups[0]
	if roster.Portrait {
		check(tx.SavePoint("two_gardens").Error)
	}
	other := d.Kindergarten{Name: "隔离验证园", PublicCode: "isolationtest"}
	check(tx.Create(&other).Error)
	otherClass := d.Class{KindergartenID: other.ID, Name: "中一班"}
	check(tx.Create(&otherClass).Error)
	otherChild := d.Student{KindergartenID: other.ID, ClassID: otherClass.ID, Name: "其他园幼儿", StudentNo: "SUN-0001", Birthday: now.AddDate(-4, 0, 0), EnrollDate: now}
	check(tx.Create(&otherChild).Error)
	if roster.Portrait {
		if _, e := runAt(tx, "prepare", actor, current.Revision, now); !errors.Is(e, ErrGuard) {
			t.Fatal("second garden should stop maintenance", e)
		}
		var foreign int64
		check(tx.Model(&d.Attendance{}).Where("student_id=?", otherChild.ID).Count(&foreign).Error)
		if foreign != 0 {
			t.Fatal("foreign child was modified")
		}
		check(tx.RollbackTo("two_gardens").Error)
	}
	manual := d.Notice{KindergartenID: w.School, ClassID: g.Class, CreatorID: g.Teacher, Title: "人工编辑", Category: d.NoticeCategoryOther, Content: "保留", Status: d.NoticeStatusPending}
	check(tx.Create(&manual).Error)
	run("notice")
	check(tx.Model(&d.Notice{}).Where("kindergarten_id=? AND id IN (?)", w.School, tx.Table("demo_items").Select("record_id").Where("school=? AND slot LIKE ?", w.School, "notice/%")).Update("status", d.NoticeStatusPublished).Error)
	run("check")
	if current.Notice {
		t.Fatal("manual notice counted as generated")
	}
	run("notice")
	if !current.Notice {
		t.Fatal("missing restored notice")
	}
	var saved d.Notice
	check(tx.First(&saved, manual.ID).Error)
	if saved.Status != d.NoticeStatusPending || saved.Content != "保留" {
		t.Fatal("manual notice changed")
	}
	var nextYear time.Time
	if roster.Portrait {
		var year d.AcademicYear
		check(tx.Where("id=? AND kindergarten_id=?", roster.Year, w.School).Take(&year).Error)
		last, err := time.ParseInLocation(time.DateOnly, year.SemesterSpringEnd, zone)
		check(err)
		nextYear = last.AddDate(0, 0, 1)
	}
	for i := 0; i < 30; i++ {
		if roster.Portrait && !now.AddDate(0, 0, 1).Before(nextYear) {
			break
		}
		now = now.AddDate(0, 0, 1)
		run("prepare")
		if len(current.Checks) > 0 {
			t.Fatal(current.Date, current.Checks)
		}
		if roster.PortraitMembers != nil && now.Day() >= 9 && (current.MonthlyClasses == nil || *current.MonthlyClasses != 6) {
			t.Fatal("current month has incomplete class observations", current.Date)
		}
	}
	if !roster.Portrait {
		check(tx.First(&d.Student{}, otherChild.ID).Error)
	}
	var n int64
	check(tx.Model(&d.Attendance{}).Where("student_id=?", otherChild.ID).Count(&n).Error)
	if n != 0 {
		t.Fatal("cross-school attendance")
	}
	if roster.Portrait {
		count(&before)
		yearReport, e := runAt(tx, "check", actor, current.Revision, nextYear)
		check(e)
		if !slices.Contains(yearReport.Checks, yearGuidance) {
			t.Fatal("no maintenance guidance for the next year")
		}
		if _, e = runAt(tx, "prepare", actor, current.Revision, nextYear); !errors.Is(e, ErrConflict) {
			t.Fatal("out-of-year maintenance was not blocked")
		}
		count(&after)
		unchanged, e := guard(tx)
		check(e)
		if before != after || unchanged.Revision != current.Revision || unchanged.Roster != w.Roster {
			t.Fatal("cross-year prepare affected data or identity")
		}
	}
	// A failed write must not consume a revision or publish an audit entry.
	count(&before)
	if _, err = runAt(tx, "unknown", actor, current.Revision, now); !errors.Is(err, ErrGuard) {
		t.Fatal("unknown action accepted")
	}
	old := current.Revision
	run("check")
	count(&after)
	if current.Revision != old || after != before || current.History[0].Action == "unknown" {
		t.Fatal("partial write")
	}
	check(tx.Table("demo_workspace").Where("id=1").Update("marker", "wrong").Error)
	if _, err = Run(tx, "prepare", actor, current.Revision); !errors.Is(err, ErrGuard) {
		t.Fatal("wrong database accepted")
	}
}
