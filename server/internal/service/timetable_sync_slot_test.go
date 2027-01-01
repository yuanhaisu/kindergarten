package service

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
)

func TestCalendar_TimetableTeacherMovesIntoSlotDuringSourceRecheck(t *testing.T) {
	checkTeacherMovingIntoSlot(t, false)
}

func TestCalendar_TimetableTeacherMovesAfterSlotCheck(t *testing.T) {
	checkTeacherMovingIntoSlot(t, true)
}

func checkTeacherMovingIntoSlot(t *testing.T, beforeInsert bool) {
	t.Helper()
	f := newCalFixture(t)
	svc := newTimetableSvc(f)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	today := teacherPortalDay(time.Now())
	to := today.AddDate(0, 0, 1)
	from := to.AddDate(0, 0, 7)
	wd := isoWeekday(to)
	for _, period := range []int{1, 2} {
		require.NoError(t, f.db.Create(&domain.TimetableTemplate{
			KindergartenID: testCalKG, Grade: "小班", Weekday: wd, Period: period, Title: "Weekly class",
		}).Error)
	}
	event := domain.CalendarEvent{
		KindergartenID: testCalKG, ClassID: testCalClassA, EventDate: from, Title: "Weekly class",
		EventType: domain.EventTypeActivity, Source: domain.CalendarSourceTimetable, SourceSlot: timetableSlotKey(wd, 1),
		Scope: domain.CalendarScopeClass, Status: domain.CalendarStatusPublished,
	}
	require.NoError(t, f.db.Create(&event).Error)

	// Moving the lesson can race either the source recheck or the insert
	// itself. In the latter case the unoccupied slot has already been read.
	moved := false
	move := func() {
		moved = true
		require.NoError(t, f.svcT.UpdateCalendarEvent(context.Background(), f.tcA, event.ID, TeacherCalendarInput{
			Title: "Teacher move", EventType: "activity", Status: domain.CalendarStatusPublished,
			EventDate: to.Format("2006-01-02"),
		}))
	}
	const hook = "test:timetable_move_during_sync"
	if beforeInsert {
		require.NoError(t, f.db.Callback().Create().Before("gorm:create").Register(hook, func(tx *gorm.DB) {
			row, ok := tx.Statement.Dest.(*domain.CalendarEvent)
			if !moved && tx.Statement.Context == ctx && ok && row.SourceSlot == event.SourceSlot && row.EventDate.Equal(to) {
				move()
			}
		}))
		t.Cleanup(func() { require.NoError(t, f.db.Callback().Create().Remove(hook)) })
	} else {
		require.NoError(t, f.db.Callback().Query().After("gorm:query").Register(hook, func(tx *gorm.DB) {
			_, inside := tx.Statement.ConnPool.(gorm.TxCommitter)
			if !moved && inside && tx.Statement.Context == ctx && tx.Statement.Table == "timetable_overrides" {
				move()
			}
		}))
		t.Cleanup(func() { require.NoError(t, f.db.Callback().Query().Remove(hook)) })
	}

	_, err := svc.syncClass(ctx, testCalKG, testCalClassA, "小班", today)
	require.True(t, moved)
	require.NoError(t, err)
	var rows []domain.CalendarEvent
	require.NoError(t, f.db.Where("class_id = ? AND event_date = ? AND source = ?",
		testCalClassA, to, domain.CalendarSourceTimetable).Order("source_slot").Find(&rows).Error)
	require.Len(t, rows, 2)
	require.Equal(t, event.ID, rows[0].ID)
	require.True(t, rows[0].Overridden)
	require.Equal(t, "Teacher move", rows[0].Title)
	require.Equal(t, timetableSlotKey(wd, 2), rows[1].SourceSlot)
	require.Equal(t, "Weekly class", rows[1].Title)
}

func TestCalendar_TimetableTeacherMovesOutBetweenSlotChecks(t *testing.T) {
	f := newCalFixture(t)
	svc := newTimetableSvc(f)
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	today := teacherPortalDay(time.Now())
	from := today.AddDate(0, 0, 1)
	to := from.AddDate(0, 0, 1)
	wd := isoWeekday(from)
	lessons := map[string]uint64{}
	for _, period := range []int{1, 2} {
		require.NoError(t, f.db.Create(&domain.TimetableTemplate{
			KindergartenID: testCalKG, Grade: "小班", Weekday: wd, Period: period, Title: "Weekly class",
		}).Error)
		event := domain.CalendarEvent{
			KindergartenID: testCalKG, ClassID: testCalClassA, EventDate: from, Title: "Teacher edit",
			EventType: domain.EventTypeActivity, Source: domain.CalendarSourceTimetable, SourceSlot: timetableSlotKey(wd, period),
			Scope: domain.CalendarScopeClass, Status: domain.CalendarStatusPublished, Overridden: true,
		}
		require.NoError(t, f.db.Create(&event).Error)
		lessons[event.SourceSlot] = event.ID
	}

	// After the first slot read, move the *other* lesson. Both slots start
	// occupied, so this exercises the same race for either map iteration order.
	var moved string
	const hook = "test:timetable_move_between_slot_checks"
	require.NoError(t, f.db.Callback().Query().After("gorm:query").Register(hook, func(tx *gorm.DB) {
		if moved != "" || tx.Statement.Context != ctx || tx.Statement.Table != "calendar_events" || len(tx.Statement.Vars) < 3 {
			return
		}
		_, inside := tx.Statement.ConnPool.(gorm.TxCommitter)
		first, ok := tx.Statement.Vars[2].(string)
		if !inside || !ok || lessons[first] == 0 {
			return
		}
		for slot := range lessons {
			if slot != first {
				moved = slot
			}
		}
		require.NoError(t, f.svcT.UpdateCalendarEvent(ctx, f.tcA, lessons[moved], TeacherCalendarInput{
			Title: "Teacher move", EventType: "activity", Status: domain.CalendarStatusPublished,
			EventDate: to.Format("2006-01-02"),
		}))
	}))
	t.Cleanup(func() { require.NoError(t, f.db.Callback().Query().Remove(hook)) })

	_, err := svc.syncClass(ctx, testCalKG, testCalClassA, "小班", today)
	require.NoError(t, err)
	require.NotEmpty(t, moved)
	var kept domain.CalendarEvent
	require.NoError(t, f.db.Where("id = ? AND event_date = ?", lessons[moved], to).Take(&kept).Error)
	require.True(t, kept.Overridden)
	require.Equal(t, "Teacher move", kept.Title)
	var rows []domain.CalendarEvent
	require.NoError(t, f.db.Where("class_id = ? AND event_date = ? AND source = ?",
		testCalClassA, from, domain.CalendarSourceTimetable).Find(&rows).Error)
	require.Len(t, rows, 2)
	for _, row := range rows {
		if row.SourceSlot == moved {
			require.False(t, row.Overridden)
			require.Equal(t, "Weekly class", row.Title)
		} else {
			require.Equal(t, lessons[row.SourceSlot], row.ID)
			require.True(t, row.Overridden)
			require.Equal(t, "Teacher edit", row.Title)
		}
	}
}
