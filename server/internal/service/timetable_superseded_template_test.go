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

func TestCalendar_TimetableWindowRecheckDoesNotRestoreSupersededTemplate(t *testing.T) {
	f := newCalFixture(t)
	svc := newTimetableSvc(f)
	ctx := context.Background()
	outerCtx, cancel := context.WithCancel(ctx)
	defer cancel()

	// Keep one class in this grade so the test compares the order of days within
	// a single class, independently of the order in which classes are visited.
	require.NoError(t, f.db.Model(&domain.Class{}).
		Where("kindergarten_id = ? AND id = ?", testCalKG, testCalClassB).
		Update("grade", "大班").Error)

	const (
		grade              = "小班"
		earlierSeedTitle   = "Earlier existing lesson"
		laterSeedTitle     = "Later existing lesson"
		laterUpdatedTitle  = "Later updated lesson"
		earlierLatestTitle = "Earlier newly saved lesson"
	)
	earlier := teacherPortalDay(time.Now()).AddDate(0, 0, 1)
	later := earlier.AddDate(0, 0, 1)
	earlierWeekday, laterWeekday := isoWeekday(earlier), isoWeekday(later)

	template := func(earlierTitle, laterTitle string) []TimetableEntryInput {
		return []TimetableEntryInput{
			{Weekday: earlierWeekday, Period: 1, Title: earlierTitle},
			{Weekday: laterWeekday, Period: 1, Title: laterTitle},
		}
	}
	eventTitle := func(date time.Time) string {
		t.Helper()
		var event domain.CalendarEvent
		require.NoError(t, f.db.WithContext(ctx).
			Where("kindergarten_id = ? AND class_id = ? AND event_date = ? AND source = ? AND source_slot = ?",
				testCalKG, testCalClassA, date, domain.CalendarSourceTimetable, timetableSlotKey(isoWeekday(date), 1)).
			First(&event).Error)
		return event.Title
	}

	_, err := svc.UpdateSetting(ctx, testCalKG, true)
	require.NoError(t, err)
	_, err = svc.SaveTemplate(ctx, testCalKG, grade, template(earlierSeedTitle, laterSeedTitle))
	require.NoError(t, err)
	require.Equal(t, earlierSeedTitle, eventTitle(earlier))
	require.Equal(t, laterSeedTitle, eventTitle(later))

	const hook = "test:timetable_newer_template_after_later_daily_read"
	interleaved := false
	require.NoError(t, f.db.Callback().Query().After("gorm:query").Register(hook, func(tx *gorm.DB) {
		if interleaved || tx.Statement.Context != outerCtx || tx.Statement.Table != "calendar_events" ||
			!strings.HasPrefix(tx.Statement.SQL.String(), "SELECT *") || len(tx.Statement.Vars) < 2 {
			return
		}
		classID, classOK := tx.Statement.Vars[0].(uint64)
		date, dateOK := tx.Statement.Vars[1].(time.Time)
		if !classOK || classID != testCalClassA || !dateOK || !date.Equal(later) {
			return
		}

		// The first save changes only the later day. Complete a second real save
		// while the first save's sync is paused after reading that later day.
		interleaved = true
		_, saveErr := svc.SaveTemplate(ctx, testCalKG, grade, template(earlierLatestTitle, laterUpdatedTitle))
		require.NoError(t, saveErr)
		require.Equal(t, earlierLatestTitle, eventTitle(earlier), "the second save materialized the earlier date")
	}))
	t.Cleanup(func() { require.NoError(t, f.db.Callback().Query().Remove(hook)) })

	_, err = svc.SaveTemplate(outerCtx, testCalKG, grade, template(earlierSeedTitle, laterUpdatedTitle))
	require.NoError(t, err)
	require.True(t, interleaved, "the second save ran after the later date's daily read")
	require.Equal(t, laterUpdatedTitle, eventTitle(later))

	var saved domain.TimetableTemplate
	require.NoError(t, f.db.WithContext(ctx).
		Where("kindergarten_id = ? AND grade = ? AND weekday = ? AND period = ?", testCalKG, grade, earlierWeekday, 1).
		First(&saved).Error)
	require.Equal(t, earlierLatestTitle, saved.Title)
	materializedBeforeRetry := eventTitle(earlier)

	_, err = svc.SyncKindergarten(ctx, testCalKG)
	require.NoError(t, err)
	require.Equal(t, earlierLatestTitle, eventTitle(earlier), "manual retry converges to the stored template")
	require.Equal(t, earlierLatestTitle, materializedBeforeRetry, "the older save's sync must not restore an earlier date after the newer save")
}
