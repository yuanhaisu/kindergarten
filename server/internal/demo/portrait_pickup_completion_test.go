package demo

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"testing"
	"time"

	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	d "kindergarten-server/internal/domain"
)

func TestPortraitPickupProof(t *testing.T) {
	day := time.Date(2026, 12, 31, 0, 0, 0, 0, zone)
	at, due := day.Add(8*time.Hour), departureTime(day, 0)
	arrival := d.Attendance{StudentID: 3, CheckInTime: &at, Status: d.AttendancePresent}
	drop := d.PickupRecord{StudentID: 3, Type: d.PickupTypeDropOff, RecordedAt: at}
	check := d.MorningHealthCheck{StudentID: 3, PickupRecordID: 9, Date: day.Format(time.DateOnly)}
	arrival.ID, drop.ID, check.ID = 7, 9, 13
	p := pendingPickup{Run: 4, Guardian: 8, Grant: 10, Dedicated: true, Due: due}
	key, err := p.proof(arrival, drop, check)
	if err != nil || len(key) > 100 || key == "" {
		t.Fatal("invalid departure evidence", err)
	}
	check.Date = day.Format(time.RFC3339)
	if got, e := p.proof(arrival, drop, check); e != nil || got != key {
		t.Fatal("date suffix changed proof", e)
	}
	for _, edit := range []func(*pendingPickup, *d.Attendance, *d.PickupRecord, *d.MorningHealthCheck){
		func(x *pendingPickup, _ *d.Attendance, _ *d.PickupRecord, _ *d.MorningHealthCheck) { x.Run++ },
		func(x *pendingPickup, _ *d.Attendance, _ *d.PickupRecord, _ *d.MorningHealthCheck) { x.Guardian++ },
		func(x *pendingPickup, _ *d.Attendance, _ *d.PickupRecord, _ *d.MorningHealthCheck) { x.Grant++ },
		func(x *pendingPickup, _ *d.Attendance, _ *d.PickupRecord, _ *d.MorningHealthCheck) {
			x.Dedicated = false
		},
		func(x *pendingPickup, _ *d.Attendance, _ *d.PickupRecord, _ *d.MorningHealthCheck) {
			x.Due = x.Due.Add(time.Minute)
		},
		func(_ *pendingPickup, x *d.Attendance, _ *d.PickupRecord, _ *d.MorningHealthCheck) { x.ID++ },
		func(_ *pendingPickup, x *d.Attendance, _ *d.PickupRecord, _ *d.MorningHealthCheck) {
			x.Remark = "人工编辑"
		},
		func(_ *pendingPickup, _ *d.Attendance, x *d.PickupRecord, _ *d.MorningHealthCheck) {
			x.IsAbnormal = true
		},
		func(_ *pendingPickup, _ *d.Attendance, x *d.PickupRecord, _ *d.MorningHealthCheck) {
			x.DeletedAt.Valid = true
		},
		func(_ *pendingPickup, _ *d.Attendance, _ *d.PickupRecord, x *d.MorningHealthCheck) {
			x.PickupRecordID++
		},
		func(_ *pendingPickup, _ *d.Attendance, _ *d.PickupRecord, x *d.MorningHealthCheck) {
			x.OverallStatus = d.HealthOverallReject
		},
	} {
		x, a, b, c := p, arrival, drop, check
		edit(&x, &a, &b, &c)
		if got, e := x.proof(a, b, c); e == nil && got == key {
			t.Fatal("accepted modified evidence")
		}
	}
	old := map[string]uint64{"day/2026-12-31": 4}
	after := RunLog{ID: 5, CreatedAt: due.Add(time.Hour)}
	for _, test := range []struct {
		portrait bool
		original uint64
		run      RunLog
	}{
		{true, 0, after}, {true, 7, after}, {false, 4, after}, {true, 4, RunLog{ID: 5, CreatedAt: due.Add(-time.Second)}},
	} {
		old["departure/open/2026-12-31"] = test.original
		if err := finishPortraitPickups(nil, Roster{Portrait: test.portrait}, test.run, day, old, nil); err != nil {
			t.Fatal(err)
		}
	}
}

// Run only on the isolated demo database. All synthetic morning and afternoon
// actions, including the manual changes, are rolled back together.
func TestPortraitDeferredPickups(t *testing.T) {
	dsn := os.Getenv("DEMO_TEST_DSN")
	if dsn == "" {
		t.Skip("isolated portrait database required")
	}
	db, err := gorm.Open(mysql.Open(dsn), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatal("connect isolated database")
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
			t.Errorf("close isolated database: %v", err)
		}
	}()
	tx := db.Begin()
	check(tx.Error)
	defer func() { check(tx.Rollback().Error) }()
	w, err := guard(tx)
	check(err)
	if w.Template != "portrait" {
		t.Skip("portrait only")
	}
	var r Roster
	check(json.Unmarshal([]byte(w.Roster), &r))
	g := r.Groups[0]
	now := time.Now().In(zone)
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, zone)
	off, err := holidays(tx, w.School, today)
	check(err)
	var day time.Time
	for i := 1; i <= 20; i++ {
		candidate := today.AddDate(0, 0, i)
		if !schoolDay(candidate, off) {
			continue
		}
		var n int64
		check(tx.Table("demo_items").Where("school=? AND slot=?", w.School, "day/"+candidate.Format(time.DateOnly)).Count(&n).Error)
		if n == 0 {
			check(tx.Model(&d.LeaveRequest{}).Where("kindergarten_id=? AND student_id IN ? AND status IN (0,1) AND start_date<=? AND end_date>=?", w.School, g.Students[:10], candidate, candidate).Count(&n).Error)
		}
		if n == 0 {
			day = candidate
			break
		}
	}
	if day.IsZero() {
		t.Fatal("no open unprepared teaching day")
	}
	run := func(at time.Time) {
		t.Helper()
		out, e := runAt(tx, "prepare", fmt.Sprint(r.Operator), w.Revision, at)
		check(e)
		w.Revision = out.Revision
	}
	after := func(index int, want int) {
		t.Helper()
		var got []d.PickupRecord
		check(tx.Where("kindergarten_id=? AND student_id=? AND date=? AND type=?", w.School, g.Students[index], day, d.PickupTypePickUp).Find(&got).Error)
		if len(got) != want {
			t.Fatalf("student index %d has %d pickups, want %d", index, len(got), want)
		}
		if want == 1 && (got[0].PickupPersonID == nil || !got[0].RecordedAt.Equal(departureTime(day, index))) {
			t.Fatal("missing grant or wrong handoff time", index)
		}
	}
	run(day.Add(9 * time.Hour))
	run(day.Add(12 * time.Hour))
	after(0, 0)
	// Use students other than the rehearsal leave applicant at index 1.
	for i, m := range []any{&d.Attendance{}, &d.PickupRecord{}, &d.MorningHealthCheck{}} {
		result := tx.Model(m).Where("kindergarten_id=? AND student_id=? AND date=?", w.School, g.Students[i+2], day).Update("remark", "老师手工修改")
		check(result.Error)
		if result.RowsAffected != 1 {
			t.Fatal("missing seeded arrival", i+2)
		}
	}
	families, err := loadPickupFamilies(tx, w.School)
	check(err)
	grant := func(index int) *d.PickupAuthorization {
		t.Helper()
		a := families[g.Students[index]].uniquePickup(departureTime(day, index))
		if a == nil {
			t.Fatal("missing primary", index)
		}
		return a
	}
	check(tx.Create(&d.PickupDailyDesignation{KindergartenID: w.School, StudentID: g.Students[5], Date: day, AuthorizationID: grant(5).ID}).Error)
	revoked := grant(6)
	replaced := *revoked
	check(tx.Model(revoked).UpdateColumn("status", 0).Error)
	if _, e := runAt(tx, "prepare", fmt.Sprint(r.Operator), w.Revision, departureTime(day, 0)); !errors.Is(e, ErrConflict) {
		t.Fatal("a revoked family must block preparation until the roster is complete")
	}
	after(0, 0)
	// A different valid authorization restores eligibility for future
	// handoffs but must not be retroactively attached to this drop-off.
	replaced.ID = 0
	check(tx.Create(&replaced).Error)
	check(tx.Create(&d.LeaveRequest{KindergartenID: w.School, StudentID: g.Students[7], ClassID: g.Class, ApplicantID: grant(7).CreatorID, StartDate: day, EndDate: day, Days: 1, Reason: "手工请假", LeaveType: d.LeaveTypePersonal}).Error)
	manual := d.PickupRecord{KindergartenID: w.School, ClassID: g.Class, StudentID: g.Students[8], Type: d.PickupTypePickUp, Method: d.PickupMethodManual, Date: day, RecordedAt: day.Add(12 * time.Hour), OperatorID: g.Teacher, IsAuthorizedOverride: true, OverrideName: "手工接走"}
	check(tx.Create(&manual).Error)
	run(departureTime(day, 0))
	after(0, 1)
	after(9, 0)
	run(day.AddDate(0, 0, 1).Add(9 * time.Hour))
	run(day.AddDate(0, 0, 1).Add(10 * time.Hour))
	after(0, 1)
	after(9, 1)
	for i := 2; i <= 7; i++ {
		after(i, 0)
	}
	var records []d.PickupRecord
	check(tx.Where("student_id=? AND date=? AND type=?", manual.StudentID, day, d.PickupTypePickUp).Find(&records).Error)
	if len(records) != 1 || records[0].ID != manual.ID || !records[0].IsAuthorizedOverride {
		t.Fatal("manual handoff changed")
	}
}
