package service

import (
	"context"
	"database/sql"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

func TestCalendar_TimetableConcurrentFirstSlots(t *testing.T) {
	f := newCalFixture(t)
	ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
	defer cancel()
	date := teacherPortalDay(time.Now()).AddDate(0, 0, 1)
	wd := isoWeekday(date)

	// Isolate the insert phase. A source query's access plan must not decide
	// whether the two writers meet at the empty calendar index gap.
	const hook = "test:timetable_first_slot_barrier"
	ready := make(chan struct{}, 2)
	proceed := make(chan struct{})
	require.NoError(t, f.db.Callback().Create().Before("gorm:create").Register(hook, func(tx *gorm.DB) {
		if tx.Statement.Table != "calendar_events" || tx.Statement.Context != ctx {
			return
		}
		select {
		case ready <- struct{}{}:
		case <-ctx.Done():
			return
		}
		select {
		case <-proceed:
		case <-ctx.Done():
		}
	}))
	t.Cleanup(func() { require.NoError(t, f.db.Callback().Create().Remove(hook)) })
	done := make(chan error, 2)
	for _, cl := range []struct {
		id    uint64
		grade string
	}{{testCalClassA, "小班"}, {testCalClassB, "大班"}} {
		go func(id uint64, grade string) {
			want := map[string]timetableDesired{timetableSlotKey(wd, 1): {Title: grade}}
			done <- f.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
				return applyTimetableDay(ctx, repository.NewCalendarRepo(tx), testCalKG, id, date, nil, want, &TimetableSyncStats{})
			}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead})
		}(cl.id, cl.grade)
	}
	for range 2 {
		select {
		case <-ready:
		case <-ctx.Done():
			t.Errorf("inserts did not overlap: %v", ctx.Err())
		}
	}
	close(proceed)
	e1, e2 := <-done, <-done
	require.NoError(t, e1)
	require.NoError(t, e2)
	var rows []domain.CalendarEvent
	require.NoError(t, f.db.Where("kindergarten_id = ? AND event_date = ?", testCalKG, date).Find(&rows).Error)
	require.Len(t, rows, 2)
	require.ElementsMatch(t, []uint64{testCalClassA, testCalClassB}, []uint64{rows[0].ClassID, rows[1].ClassID})
}

func TestCalendar_TimetableClassDeactivatedDuringSync(t *testing.T) {
	f := newCalFixture(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	date := teacherPortalDay(time.Now()).AddDate(0, 0, 1)
	wd := isoWeekday(date)
	require.NoError(t, f.db.Create(&domain.TimetableTemplate{KindergartenID: testCalKG, Grade: "小班", Weekday: wd, Period: 1, Title: "Active lesson"}).Error)
	const hook = "test:timetable_deactivated_after_list"
	var disabled uint64
	require.NoError(t, f.db.Callback().Query().After("gorm:query").Register(hook, func(tx *gorm.DB) {
		if tx.Statement.Table != "calendar_events" || tx.Statement.Context != ctx || disabled != 0 || len(tx.Statement.Vars) == 0 {
			return
		}
		id, ok := tx.Statement.Vars[0].(uint64)
		if !ok || (id != testCalClassA && id != testCalClassB) {
			return
		}
		disabled = id
		require.NoError(t, f.db.Model(&domain.Class{}).Where("id=?", id).Update("status", 0).Error)
	}))
	t.Cleanup(func() { require.NoError(t, f.db.Callback().Query().Remove(hook)) })
	_, err := newTimetableSvc(f).SyncKindergarten(ctx, testCalKG)
	require.NotZero(t, disabled)
	require.NoError(t, err)
	var rows []domain.CalendarEvent
	require.NoError(t, f.db.Where("kindergarten_id = ? AND event_date = ?", testCalKG, date).Find(&rows).Error)
	require.Len(t, rows, 1)
	require.NotEqual(t, disabled, rows[0].ClassID)
}
