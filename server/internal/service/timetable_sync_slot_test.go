package service

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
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
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	today := teacherPortalDay(time.Now())
	to := today.AddDate(0, 0, 1)
	from := to.AddDate(0, 0, 7)
	wd := isoWeekday(to)
	lessons := make(map[string]uint64)
	for _, period := range []int{1, 2} {
		require.NoError(t, f.db.Create(&domain.TimetableTemplate{
			KindergartenID: testCalKG, Grade: "小班", Weekday: wd, Period: period, Title: "Weekly class",
		}).Error)
		event := domain.CalendarEvent{
			KindergartenID: testCalKG, ClassID: testCalClassA, EventDate: from, Title: "Weekly class",
			EventType: domain.EventTypeActivity, Source: domain.CalendarSourceTimetable, SourceSlot: timetableSlotKey(wd, period),
			Scope: domain.CalendarScopeClass, Status: domain.CalendarStatusPublished,
		}
		require.NoError(t, f.db.Create(&event).Error)
		lessons[event.SourceSlot] = event.ID
	}

	var moved string
	var duplicate bool
	move := func(slot string) {
		moved = slot
		require.NotZero(t, lessons[slot])
		require.NoError(t, f.svcT.UpdateCalendarEvent(ctx, f.tcA, lessons[slot], TeacherCalendarInput{
			Title: "Teacher move", EventType: "activity", Status: domain.CalendarStatusPublished,
			EventDate: to.Format("2006-01-02"),
		}))
	}
	const hook = "test:timetable_move_during_sync"
	if beforeInsert {
		// Choose the first insert, whatever the map order. An earlier insert
		// can hold a next-key lock needed by the independent teacher write,
		// which must finish before this callback can return.
		target := func(tx *gorm.DB) (*domain.CalendarEvent, bool) {
			row, ok := tx.Statement.Dest.(*domain.CalendarEvent)
			return row, ok && tx.Statement.Context == ctx && row.ClassID == testCalClassA &&
				row.Source == domain.CalendarSourceTimetable && row.EventDate.Equal(to)
		}
		require.NoError(t, f.db.Callback().Create().Before("gorm:create").Register(hook, func(tx *gorm.DB) {
			if row, ok := target(tx); ok && moved == "" {
				move(row.SourceSlot)
			}
		}))
		t.Cleanup(func() { require.NoError(t, f.db.Callback().Create().Remove(hook)) })
		const check = "test:timetable_duplicate_slot"
		require.NoError(t, f.db.Callback().Create().After("gorm:create").Register(check, func(tx *gorm.DB) {
			if row, ok := target(tx); ok && row.SourceSlot == moved {
				duplicate = repository.IsDuplicateKeyFor(tx.Error, "uk_calendar_slot")
			}
		}))
		t.Cleanup(func() { require.NoError(t, f.db.Callback().Create().Remove(check)) })
	} else {
		require.NoError(t, f.db.Callback().Query().After("gorm:query").Register(hook, func(tx *gorm.DB) {
			_, inside := tx.Statement.ConnPool.(gorm.TxCommitter)
			if moved == "" && inside && tx.Statement.Context == ctx && tx.Statement.Table == "timetable_overrides" {
				move(timetableSlotKey(wd, 1))
			}
		}))
		t.Cleanup(func() { require.NoError(t, f.db.Callback().Query().Remove(hook)) })
	}

	_, err := svc.syncClass(ctx, testCalKG, testCalClassA, "小班", today)
	require.NoError(t, err)
	require.NotEmpty(t, moved)
	require.Equal(t, beforeInsert, duplicate)
	checkDay := func(date time.Time, destination bool) {
		t.Helper()
		var rows []domain.CalendarEvent
		require.NoError(t, f.db.Where("class_id = ? AND event_date = ? AND source = ?",
			testCalClassA, date, domain.CalendarSourceTimetable).Order("source_slot").Find(&rows).Error)
		require.Len(t, rows, 2)
		for i, row := range rows {
			require.Equal(t, timetableSlotKey(wd, i+1), row.SourceSlot)
			if destination && row.SourceSlot == moved {
				require.Equal(t, lessons[moved], row.ID)
				require.True(t, row.Overridden)
				require.Equal(t, "Teacher move", row.Title)
				continue
			}
			if !destination && row.SourceSlot != moved {
				require.Equal(t, lessons[row.SourceSlot], row.ID)
			} else {
				require.NotEqual(t, lessons[row.SourceSlot], row.ID)
			}
			require.False(t, row.Overridden)
			require.Equal(t, "Weekly class", row.Title)
		}
	}
	checkDay(to, true)
	checkDay(from, false)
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

func TestCalendar_TimetableTeacherMovesOutAfterDailyRead(t *testing.T) {
	for _, title := range []string{"Weekly class", "Old title"} {
		t.Run(title, func(t *testing.T) {
			f := newCalFixture(t)
			ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
			defer cancel()
			today := teacherPortalDay(time.Now())
			from := today.AddDate(0, 0, 1)
			to := from.AddDate(0, 0, 1)
			wd := isoWeekday(from)
			for _, period := range []int{1, 2} {
				require.NoError(t, f.db.Create(&domain.TimetableTemplate{
					KindergartenID: testCalKG, Grade: "小班", Weekday: wd, Period: period, Title: "Weekly class",
				}).Error)
			}
			// The absent second period forces a daily read even if the first
			// period already matches. A changed title also exercises a guarded
			// update which loses the race to the teacher.
			lesson := domain.CalendarEvent{
				KindergartenID: testCalKG, ClassID: testCalClassA, EventDate: from, Title: title,
				EventType: domain.EventTypeActivity, Source: domain.CalendarSourceTimetable, SourceSlot: timetableSlotKey(wd, 1),
				Scope: domain.CalendarScopeClass, Status: domain.CalendarStatusPublished,
			}
			require.NoError(t, f.db.Create(&lesson).Error)
			const hook = "test:timetable_move_after_day_read"
			moved := false
			require.NoError(t, f.db.Callback().Query().After("gorm:query").Register(hook, func(tx *gorm.DB) {
				if moved || tx.Statement.Context != ctx || tx.Statement.Table != "calendar_events" {
					return
				}
				rows, ok := tx.Statement.Dest.(*[]domain.CalendarEvent)
				if !ok || len(*rows) != 1 || (*rows)[0].ID != lesson.ID {
					return
				}
				moved = true
				require.NoError(t, f.svcT.UpdateCalendarEvent(ctx, f.tcA, lesson.ID, TeacherCalendarInput{
					Title: "Teacher move", EventType: "activity", Status: domain.CalendarStatusPublished,
					EventDate: to.Format("2006-01-02"),
				}))
			}))
			t.Cleanup(func() { require.NoError(t, f.db.Callback().Query().Remove(hook)) })

			_, err := newTimetableSvc(f).syncClass(ctx, testCalKG, testCalClassA, "小班", today)
			require.NoError(t, err)
			require.True(t, moved)
			var edited domain.CalendarEvent
			require.NoError(t, f.db.Where("id = ? AND event_date = ?", lesson.ID, to).Take(&edited).Error)
			require.True(t, edited.Overridden)
			require.Equal(t, "Teacher move", edited.Title)
			var rows []domain.CalendarEvent
			require.NoError(t, f.db.Where("class_id = ? AND event_date = ? AND source = ?",
				testCalClassA, from, domain.CalendarSourceTimetable).Order("source_slot").Find(&rows).Error)
			require.Len(t, rows, 2)
			for i, row := range rows {
				require.NotEqual(t, lesson.ID, row.ID)
				require.Equal(t, timetableSlotKey(wd, i+1), row.SourceSlot)
				require.Equal(t, "Weekly class", row.Title)
				require.False(t, row.Overridden)
			}
		})
	}
}
