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

func TestCalendar_TimetableSyncPreservesConcurrentTeacherWrite(t *testing.T) {
	for _, name := range []string{"teacher-edit", "teacher-cancellation"} {
		t.Run(name, func(t *testing.T) {
			f := newCalFixture(t)
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			svc := newTimetableSvc(f)
			today := teacherPortalDay(time.Now())
			weekday := isoWeekday(today)
			require.NoError(t, f.db.Create(&domain.KindergartenAppSetting{
				KindergartenID: testCalKG, ExtraConfig: `{"calendar":{"timetable_enabled":true}}`,
			}).Error)
			row := domain.CalendarEvent{
				KindergartenID: testCalKG, ClassID: testCalClassA, EventDate: today, Title: "Old class",
				EventType: domain.EventTypeActivity, Source: domain.CalendarSourceTimetable, SourceSlot: timetableSlotKey(weekday, 1),
			}
			require.NoError(t, f.db.Create(&row).Error)
			template := domain.TimetableTemplate{
				KindergartenID: testCalKG, Grade: "小班", Weekday: weekday, Period: 1, Title: "New template title",
			}
			if name == "teacher-edit" {
				require.NoError(t, f.db.Create(&template).Error)
			}
			const hook = "test:timetable_teacher_write_after_daily_read"
			interleaved := false
			require.NoError(t, f.db.Callback().Query().After("gorm:query").Register(hook, func(tx *gorm.DB) {
				if tx.Statement.Context != ctx || tx.Statement.Table != "calendar_events" ||
					!strings.HasPrefix(tx.Statement.SQL.String(), "SELECT *") || tx.RowsAffected != 1 || interleaved {
					return
				}
				interleaved = true
				if name == "teacher-edit" {
					require.NoError(t, f.svcT.UpdateCalendarEvent(context.Background(), f.tcA, row.ID, TeacherCalendarInput{
						Title: "Teacher title", EventType: "activity", Status: domain.CalendarStatusPublished,
					}))
				} else {
					require.NoError(t, f.svcT.DeleteCalendarEvent(context.Background(), f.tcA, row.ID))
				}
			}))
			t.Cleanup(func() { require.NoError(t, f.db.Callback().Query().Remove(hook)) })

			stats, err := svc.syncClass(ctx, testCalKG, testCalClassA, "小班", today)
			require.NoError(t, err)
			require.True(t, interleaved)
			require.Zero(t, stats.Updated)
			require.Zero(t, stats.Deleted)
			require.Equal(t, 1, stats.Skipped)
			var after domain.CalendarEvent
			require.NoError(t, f.db.Unscoped().First(&after, row.ID).Error)
			require.True(t, after.Overridden)
			if name == "teacher-edit" {
				require.Equal(t, 3, stats.Created, "other three weeks may be filled")
				require.False(t, after.DeletedAt.Valid)
				require.Equal(t, "Teacher title", after.Title)
				parent, err := f.svcP.ListClassCalendar(context.Background(), f.pcA, "", "")
				require.NoError(t, err)
				visible := findCalEvent(calList(t, parent), row.ID)
				require.NotNil(t, visible)
				require.Equal(t, "Teacher title", visible["title"])
			} else {
				require.Zero(t, stats.Created)
				require.True(t, after.DeletedAt.Valid)
				require.NoError(t, f.db.Create(&template).Error)
				resynced, err := svc.syncClass(context.Background(), testCalKG, testCalClassA, "小班", today)
				require.NoError(t, err)
				require.Equal(t, 3, resynced.Created, "other three weeks may be filled")
				require.Equal(t, 1, resynced.Skipped)
				parent, err := f.svcP.ListClassCalendar(context.Background(), f.pcA, "", "")
				require.NoError(t, err)
				require.Nil(t, findCalEvent(calList(t, parent), row.ID))
			}
		})
	}
}
