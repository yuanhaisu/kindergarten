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
