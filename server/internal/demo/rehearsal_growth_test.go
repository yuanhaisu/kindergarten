package demo

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
	d "kindergarten-server/internal/domain"
	repo "kindergarten-server/internal/repository"
	svc "kindergarten-server/internal/service"
)

func TestRehearsalGrowthContent(t *testing.T) {
	plan, err := rehearsalGrowthPlan(rehearsalGrowthJSON)
	if err != nil {
		t.Fatal(err)
	}
	for c, lessons := range plan {
		for w, lesson := range lessons {
			if strings.Contains(lesson.Class, "小宇") || strings.Contains(lesson.Class, "知夏") {
				t.Fatalf("individual in class text [%d][%d]", c, w)
			}
			for i, name := range []string{"小宇", "知夏"} {
				if !strings.Contains(lesson.Observations[i], name) || strings.Contains(lesson.Observations[1-i], name) {
					t.Fatalf("wrong recipient for %s", rehearsalLogSlot(c, w, i+1))
				}
			}
		}
	}
	if !strings.Contains(plan[0][0].Observations[0], "垫") || !strings.Contains(plan[0][0].Observations[1], "手掌") {
		t.Fatal("opening artwork and observations do not match")
	}
	plan[0][0].Observations[1] = plan[0][0].Observations[0]
	raw, err := json.Marshal(plan)
	if err != nil {
		t.Fatal(err)
	}
	for _, bad := range [][]byte{raw, []byte("[]"), []byte("[[]]"), []byte("broken")} {
		if _, err := rehearsalGrowthPlan(bad); err == nil {
			t.Fatal("invalid lesson plan accepted")
		}
	}
}

func TestRehearsalWeeks(t *testing.T) {
	day := time.Date(2027, 1, 6, 0, 0, 0, 0, zone)
	var dates []time.Time
	for i := -40; i <= 2; i++ {
		// Include duplicates, weekends, current week and dates preceding the window.
		dt := day.AddDate(0, 0, i)
		dates = append(dates, dt.UTC(), dt)
	}
	off := map[string]bool{"2026-12-28": true}
	for i := 21; i <= 25; i++ {
		off[time.Date(2026, 12, i, 0, 0, 0, 0, zone).Format(time.DateOnly)] = true
	}
	result, err := rehearsalWeeks(day, dates, off)
	if err != nil {
		t.Fatal(err)
	}
	for i, want := range []string{"2026-12-08", "2026-12-14", "2026-12-29"} {
		if result[i].Format(time.DateOnly) != want {
			t.Errorf("week %d = %v, want %s", i, result[i], want)
		}
	}
	if _, err := rehearsalWeeks(day, dates[len(dates)-20:], nil); err == nil {
		t.Fatal("invented missing weeks")
	}
}

func TestRehearsalGrowthLedger(t *testing.T) {
	slots := map[string]uint64{}
	for c := 0; c < 2; c++ {
		for w := 0; w < 3; w++ {
			for i := 0; i < 3; i++ {
				slots[rehearsalLogSlot(c, w, i)] = uint64(len(slots) + 1)
			}
		}
	}
	if len(slots) != 18 {
		t.Fatal("duplicate rehearsal slot")
	}
	// A complete ledger is never rewritten. An incomplete ledger may not trigger
	// blind replacement or use the current date as a new anchor.
	if err := seedRehearsalGrowth(nil, Roster{}, RunLog{}, time.Time{}, nil, slots, nil); err != nil {
		t.Fatal(err)
	}
	delete(slots, "rehab/v1/log/0/0/1")
	if err := seedRehearsalGrowth(nil, Roster{}, RunLog{}, time.Time{}, nil, slots, nil); err == nil {
		t.Fatal("partial ledger accepted")
	}
}

func checkRehearsalGrowth(t *testing.T, tx *gorm.DB, r Roster, k uint64) {
	t.Helper()
	ctx := tx.Statement.Context
	p := svc.NewParentPortalService(tx, repo.NewParentRepo(tx), repo.NewUserRoleRepo(tx), repo.NewStudentRepo(tx), repo.NewClassRepo(tx), nil, nil, nil)
	slots, err := rehearsalSlots(tx, k)
	if err != nil {
		t.Fatal(err)
	}
	ready, err := rehearsalGrowthReady(tx, r, k)
	if err != nil || !ready {
		t.Fatalf("rehearsal growth not ready: %v", err)
	}
	for c, g := range r.Groups[:2] {
		for child := 1; child <= 2; child++ {
			var primary d.StudentParent
			if err := tx.Where("student_id=? AND is_primary=1", g.Students[child]).First(&primary).Error; err != nil {
				t.Fatal(err)
			}
			pc, err := p.ResolveContext(ctx, primary.UserID, k, &g.Students[child])
			if err != nil {
				t.Fatal(err)
			}
			var prev time.Time
			for w := 0; w < 3; w++ {
				var classLog d.GrowthDailyLog
				if err := tx.First(&classLog, slots[rehearsalLogSlot(c, w, 0)]).Error; err != nil {
					t.Fatal(err)
				}
				if _, err := p.GrowthFeedDetail(ctx, pc, classLog.ID); err != nil {
					t.Fatal(err)
				}
				monday := classLog.Date.AddDate(0, 0, -(int(classLog.Date.Weekday())+6)%7)
				if !monday.After(prev) {
					t.Fatal("expected three different weeks in order")
				}
				prev = monday
				own, err := p.GrowthFeedDetail(ctx, pc, slots[rehearsalLogSlot(c, w, child)])
				if err != nil || own["date"] != classLog.Date.Format(time.DateOnly) {
					t.Fatalf("missing matching private observation: %v", err)
				}
				if _, err := p.GrowthFeedDetail(ctx, pc, slots[rehearsalLogSlot(c, w, 3-child)]); !errors.Is(err, svc.ErrParentForbidden) {
					t.Fatalf("unexpected other-family access: %v", err)
				}
			}
		}
	}
}
