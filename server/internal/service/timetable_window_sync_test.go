package service

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
)

func TestCalendar_TimetableWindowRechecksChangedDates(t *testing.T) {
	f := newCalFixture(t)
	svc := newTimetableSvc(f)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	today := teacherPortalDay(time.Now())
	weekday := isoWeekday(today)
	for _, period := range []int{1, 2} {
		require.NoError(t, f.db.Create(&domain.TimetableTemplate{
			KindergartenID: testCalKG, Grade: "小班", Weekday: weekday, Period: period, Title: "Weekly class",
		}).Error)
	}
	initial, err := svc.syncClass(ctx, testCalKG, testCalClassA, "小班", today)
	require.NoError(t, err)
	require.Equal(t, 8, initial.Created)

	findSlot := func(date time.Time, period int) domain.CalendarEvent {
		t.Helper()
		var row domain.CalendarEvent
		require.NoError(t, f.db.Where("class_id = ? AND event_date = ? AND source_slot = ?",
			testCalClassA, date, timetableSlotKey(weekday, period)).First(&row).Error)
		return row
	}
	moved := findSlot(today, 1)
	cancelled := findSlot(today, 2)
	changed := findSlot(today.AddDate(0, 0, 7), 1)
	late := findSlot(today.AddDate(0, 0, 14), 1)
	movedDate := today.AddDate(0, 0, 1)
	teacherEdit := func(id uint64, title string, date time.Time) {
		t.Helper()
		require.NoError(t, f.svcT.UpdateCalendarEvent(context.Background(), f.tcA, id, TeacherCalendarInput{
			Title: title, EventType: "activity", Status: domain.CalendarStatusPublished, EventDate: date.Format("2006-01-02"),
		}))
	}
	teacherEdit(moved.ID, "Moved by teacher", movedDate)
	require.NoError(t, f.svcT.DeleteCalendarEvent(context.Background(), f.tcA, cancelled.ID))
	for _, row := range []domain.CalendarEvent{changed, late} {
		require.NoError(t, f.db.Model(&row).Update("title", "Old template title").Error)
	}
	obsolete := domain.CalendarEvent{
		KindergartenID: testCalKG, ClassID: testCalClassA, EventDate: movedDate, Title: "Removed slot",
		EventType: domain.EventTypeActivity, Source: domain.CalendarSourceTimetable, SourceSlot: timetableSlotKey(isoWeekday(movedDate), 99),
	}
	require.NoError(t, f.db.Create(&obsolete).Error)

	var windowReads, dailyReads int
	var failWindow, editedAfterWindow bool
	const hook = "test:timetable_window_rechecks_changed_dates"
	require.NoError(t, f.db.Callback().Query().After("gorm:query").Register(hook, func(tx *gorm.DB) {
		if tx.Statement.Context != ctx || tx.Statement.Table != "calendar_events" {
			return
		}
		sql := tx.Statement.SQL.String()
		if strings.Contains(sql, "timetable_dates") {
			windowReads++
			if failWindow {
				_ = tx.AddError(errors.New("timetable window query failed"))
			} else if !editedAfterWindow {
				editedAfterWindow = true
				teacherEdit(late.ID, "Edited after window read", today.AddDate(0, 0, 14))
			}
		} else if strings.HasPrefix(sql, "SELECT *") {
			dailyReads++
		}
	}))
	t.Cleanup(func() { require.NoError(t, f.db.Callback().Query().Remove(hook)) })

	stats, err := svc.syncClass(ctx, testCalKG, testCalClassA, "小班", today)
	require.NoError(t, err)
	require.Equal(t, TimetableSyncStats{Created: 1, Updated: 1, Deleted: 1, Skipped: 4}, stats)
	require.Equal(t, 2, windowReads)
	require.Equal(t, 4, dailyReads)
	require.True(t, editedAfterWindow)
	require.Equal(t, "Weekly class", findSlot(today.AddDate(0, 0, 7), 1).Title)
	require.Equal(t, "Edited after window read", findSlot(today.AddDate(0, 0, 14), 1).Title)
	var movedAfter, cancelledAfter domain.CalendarEvent
	require.NoError(t, f.db.First(&movedAfter, moved.ID).Error)
	require.Equal(t, "Moved by teacher", movedAfter.Title)
	require.Equal(t, movedDate.Format("2006-01-02"), movedAfter.EventDate.Format("2006-01-02"))
	require.NoError(t, f.db.Unscoped().First(&cancelledAfter, cancelled.ID).Error)
	require.True(t, cancelledAfter.DeletedAt.Valid)
	require.True(t, cancelledAfter.Overridden)

	failWindow = true
	windowReads, dailyReads = 0, 0
	stats, err = svc.syncClass(ctx, testCalKG, testCalClassA, "小班", today)
	require.NoError(t, err)
	require.Equal(t, TimetableSyncStats{Skipped: 4}, stats)
	require.Equal(t, 1, windowReads)
	require.Equal(t, timetableWindowDays, dailyReads)
}

func TestCalendar_TimetableWindowMatchesDailyReadsAcrossTimezones(t *testing.T) {
	f := newCalFixture(t)
	ctx := context.Background()
	svc := newTimetableSvc(f)
	first := teacherPortalDay(time.Now())
	offset := time.FixedZone("utc-minus-seven", -7*60*60)
	dates := []time.Time{
		first, first.In(offset), time.Date(first.Year(), first.Month(), first.Day(), 0, 0, 0, 0, offset),
		first.AddDate(0, 0, 1), first.AddDate(0, 0, 2),
	}
	for _, date := range []time.Time{dates[0], dates[3]} {
		row := domain.CalendarEvent{KindergartenID: testCalKG, ClassID: testCalClassA, EventDate: date,
			Title: "Timezone comparison", EventType: domain.EventTypeActivity, Source: domain.CalendarSourceTimetable,
			SourceSlot: timetableSlotKey(isoWeekday(date), 1)}
		require.NoError(t, f.db.Create(&row).Error)
	}

	window, err := svc.listLiveTimetableWindow(ctx, testCalClassA, dates)
	require.NoError(t, err)
	for day, date := range dates {
		var daily []domain.CalendarEvent
		require.NoError(t, f.db.Where("class_id = ? AND event_date = ? AND source = ?",
			testCalClassA, date, domain.CalendarSourceTimetable).Find(&daily).Error)
		require.Len(t, window[day], len(daily), date)
		for i, row := range daily {
			require.Equal(t, row.SourceSlot, window[day][i].SourceSlot)
		}
	}
}

func TestCalendar_TimetableWindowRechecksMoveFromStableDate(t *testing.T) {
	for _, tc := range []struct {
		name           string
		failRecheck    bool
		wantDailyReads int
	}{
		{name: "window recheck", wantDailyReads: 3},
		{name: "daily fallback", failRecheck: true, wantDailyReads: timetableWindowDays},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newCalFixture(t)
			svc := newTimetableSvc(f)
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			today := teacherPortalDay(time.Now())
			from := today.AddDate(0, 0, 7)
			to := from.AddDate(0, 0, 1)
			changed := today.AddDate(0, 0, 14)
			weekday := isoWeekday(from)
			slot := timetableSlotKey(weekday, 1)
			require.NoError(t, f.db.Create(&domain.TimetableTemplate{
				KindergartenID: testCalKG, Grade: "小班", Weekday: weekday, Period: 1, Title: "Weekly class",
			}).Error)
			initial, err := svc.syncClass(ctx, testCalKG, testCalClassA, "小班", today)
			require.NoError(t, err)
			require.Equal(t, 4, initial.Created)
			findSlot := func(date time.Time) domain.CalendarEvent {
				t.Helper()
				var event domain.CalendarEvent
				require.NoError(t, f.db.Where("class_id = ? AND event_date = ? AND source_slot = ?",
					testCalClassA, date, slot).First(&event).Error)
				return event
			}
			moved := findSlot(from)
			stale := findSlot(changed)
			require.NoError(t, f.db.Model(&stale).Update("title", "Old template").Error)

			var windowReads, dailyReads int
			const hook = "test:timetable_move_after_initial_window"
			require.NoError(t, f.db.Callback().Query().After("gorm:query").Register(hook, func(tx *gorm.DB) {
				if tx.Statement.Context != ctx || tx.Statement.Table != "calendar_events" {
					return
				}
				sql := tx.Statement.SQL.String()
				if strings.Contains(sql, "timetable_dates") {
					windowReads++
					if windowReads == 1 {
						require.NoError(t, f.svcT.UpdateCalendarEvent(context.Background(), f.tcA, moved.ID, TeacherCalendarInput{
							Title: "Moved by teacher", EventType: "activity", Status: domain.CalendarStatusPublished,
							EventDate: to.Format("2006-01-02"),
						}))
					} else if tc.failRecheck {
						_ = tx.AddError(errors.New("timetable recheck failed"))
					}
				} else if strings.HasPrefix(sql, "SELECT *") {
					dailyReads++
				}
			}))
			t.Cleanup(func() { require.NoError(t, f.db.Callback().Query().Remove(hook)) })

			stats, err := svc.syncClass(ctx, testCalKG, testCalClassA, "小班", today)
			require.NoError(t, err)
			require.Equal(t, TimetableSyncStats{Created: 1, Updated: 1, Skipped: 1}, stats)
			require.Equal(t, 2, windowReads)
			require.Equal(t, tc.wantDailyReads, dailyReads)
			replacement := findSlot(from)
			require.NotEqual(t, moved.ID, replacement.ID)
			require.Equal(t, "Weekly class", replacement.Title)
			require.Equal(t, "Weekly class", findSlot(changed).Title)
			var movedAfter domain.CalendarEvent
			require.NoError(t, f.db.First(&movedAfter, moved.ID).Error)
			require.True(t, movedAfter.Overridden)
			require.Equal(t, "Moved by teacher", movedAfter.Title)
			require.Equal(t, to.Format("2006-01-02"), movedAfter.EventDate.Format("2006-01-02"))
		})
	}
}
