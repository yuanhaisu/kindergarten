package service

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
)

func TestCalendar_TimetableSyncPreservesSupersedingClassOverrides(t *testing.T) {
	f := newCalFixture(t)
	older, newer := newTimetableSvc(f), newTimetableSvc(f)
	ctx := context.Background()
	olderCtx, cancel := context.WithCancel(ctx)
	defer cancel()

	date := teacherPortalDay(time.Now()).AddDate(0, 0, 1)
	weekday := isoWeekday(date)
	firstSlot, secondSlot := timetableSlotKey(weekday, 1), timetableSlotKey(weekday, 2)
	titles := func() map[string]string {
		t.Helper()
		var events []domain.CalendarEvent
		require.NoError(t, f.db.WithContext(ctx).
			Where("kindergarten_id = ? AND class_id = ? AND event_date = ? AND source = ?",
				testCalKG, testCalClassA, date, domain.CalendarSourceTimetable).
			Find(&events).Error)
		bySlot := make(map[string]string, len(events))
		for _, event := range events {
			bySlot[event.SourceSlot] = event.Title
		}
		return bySlot
	}

	_, err := newer.UpdateSetting(ctx, testCalKG, true)
	require.NoError(t, err)
	_, err = newer.SaveClassOverrides(ctx, testCalKG, testCalClassA, []TimetableOverrideInput{
		{Weekday: weekday, Period: 1, Action: "add", Title: "Initial first lesson"},
		{Weekday: weekday, Period: 2, Action: "add", Title: "Initial second lesson"},
	})
	require.NoError(t, err)
	require.Equal(t, map[string]string{firstSlot: "Initial first lesson", secondSlot: "Initial second lesson"}, titles())

	want := map[string]string{firstSlot: "Latest first lesson", secondSlot: "Restored second lesson"}
	const hook = "test:timetable_newer_overrides_after_daily_read"
	interleaved := false
	require.NoError(t, f.db.Callback().Query().After("gorm:query").Register(hook, func(tx *gorm.DB) {
		if interleaved || tx.Statement.Context != olderCtx || tx.Statement.Table != "calendar_events" ||
			!strings.HasPrefix(tx.Statement.SQL.String(), "SELECT *") || len(tx.Statement.Vars) < 2 {
			return
		}
		classID, classOK := tx.Statement.Vars[0].(uint64)
		readDate, dateOK := tx.Statement.Vars[1].(time.Time)
		if !classOK || classID != testCalClassA || !dateOK || !readDate.Equal(date) {
			return
		}

		// Commit and materialize the newer overrides while the older sync still
		// holds its original daily read and has made none of that day's writes.
		interleaved = true
		require.NoError(t, tx.Error)
		require.EqualValues(t, 2, tx.RowsAffected)
		_, saveErr := newer.SaveClassOverrides(ctx, testCalKG, testCalClassA, []TimetableOverrideInput{
			{Weekday: weekday, Period: 1, Action: "replace", Title: "Latest first lesson"},
			{Weekday: weekday, Period: 2, Action: "add", Title: "Restored second lesson"},
			{Weekday: weekday, Period: 3, Action: "remove"},
		})
		require.NoError(t, saveErr)
		require.Equal(t, want, titles(), "the newer save materialized its overrides before the older sync resumed")
	}))
	t.Cleanup(func() { require.NoError(t, f.db.Callback().Query().Remove(hook)) })

	_, err = older.SaveClassOverrides(olderCtx, testCalKG, testCalClassA, []TimetableOverrideInput{
		{Weekday: weekday, Period: 1, Action: "replace", Title: "Superseded first lesson"},
		{Weekday: weekday, Period: 2, Action: "remove"},
		{Weekday: weekday, Period: 3, Action: "add", Title: "Superseded third lesson"},
	})
	require.NoError(t, err)
	require.True(t, interleaved, "the newer save ran after the older sync's daily read")
	require.Equal(t, want, titles(), "the older sync must not update, delete, or insert slots from its superseded plan")
}
