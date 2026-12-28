package demo

import (
	"errors"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
	d "kindergarten-server/internal/domain"
)

func TestPortraitTimetableActivities(t *testing.T) {
	grades, slots, titles := map[string]bool{}, map[string]bool{}, map[string]bool{}
	for _, w := range portraitWeeks {
		require.False(t, grades[w.grade] || slots[w.slot])
		grades[w.grade], slots[w.slot] = true, true
		entries := w.entries()
		require.Len(t, entries, 10)
		for i, e := range entries {
			require.Equal(t, i/2+1, e.Weekday)
			require.Equal(t, i%2+1, e.Period)
			require.NotEmpty(t, e.Title)
			require.NotEmpty(t, e.Location)
			require.False(t, titles[e.Title])
			titles[e.Title] = true
			start, err := time.Parse("15:04", e.StartTime)
			require.NoError(t, err)
			end, err := time.Parse("15:04", e.EndTime)
			require.NoError(t, err)
			require.True(t, start.Before(end))
			if e.Period == 1 {
				require.True(t, "09:00" <= e.StartTime && e.EndTime <= "11:00")
			} else {
				require.True(t, "15:00" <= e.StartTime && e.EndTime <= "15:50")
			}
		}
	}
	require.Equal(t, map[string]bool{"小班": true, "中班": true, "大班": true}, grades)
	require.True(t, titles["纸筒会停在哪儿"] && titles["给玩具找个家"])
}

func timetableFixture(t *testing.T) (*gorm.DB, sqlmock.Sqlmock, Roster, RunLog) {
	t.Helper()
	db, mock, err := sqlmock.New()
	require.NoError(t, err)
	t.Cleanup(func() {
		mock.ExpectClose()
		require.NoError(t, db.Close())
		require.NoError(t, mock.ExpectationsWereMet())
	})
	g, err := gorm.Open(mysql.New(mysql.Config{Conn: db, SkipInitializeWithVersion: true}), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	require.NoError(t, err)
	r := Roster{Portrait: true}
	for i := uint64(1); i <= 6; i++ {
		r.Groups = append(r.Groups, Group{Class: i})
	}
	return g, mock, r, RunLog{School: 73, Action: "prepare", ID: 9}
}

func expectTimetableSetting(mock sqlmock.Sqlmock, enabled bool) {
	rows := sqlmock.NewRows([]string{"extra_config"})
	if enabled {
		rows.AddRow(`{"calendar":{"timetable_enabled":true}}`)
	}
	mock.ExpectQuery("SELECT .* FROM .kindergarten_app_settings. .*FOR UPDATE").
		WithArgs(73, 1).WillReturnRows(rows)
}

func expectTimetableClasses(mock sqlmock.Sqlmock) {
	mock.ExpectQuery("SELECT .* FROM .classes. .*kindergarten_id=.*FOR UPDATE").
		WithArgs(73, 1, 2, 3, 4, 5, 6).WillReturnRows(sqlmock.NewRows([]string{"id", "grade"}).
		AddRow(1, "中班").AddRow(2, "小班").AddRow(3, "大班").
		AddRow(4, "中班").AddRow(5, "小班").AddRow(6, "大班"))
}

func TestPortraitTimetablePreservesManualWork(t *testing.T) {
	db, mock, r, run := timetableFixture(t)
	slots := map[string]uint64{"timetable/v1/senior": 25}
	seed := func(tx *gorm.DB) error {
		return seedPortraitTimetables(tx, r, run, slots, func(string, uint64) error { return errors.New("unexpected write") })
	}
	require.ErrorIs(t, seed(db), ErrGuard)
	run.Action = "refresh"
	require.NoError(t, seed(db))
	run.Action = "prepare"
	r.Portrait = false
	require.NoError(t, seed(db))
	r.Portrait = true
	mock.ExpectBegin()
	expectTimetableSetting(mock, true)
	mock.ExpectCommit()
	require.NoError(t, db.Transaction(seed))

	mock.ExpectBegin()
	expectTimetableSetting(mock, false)
	expectTimetableClasses(mock)
	// No deleted_at filter: an intentionally cleared template or a past
	// override is also a reason to leave that grade entirely alone.
	const templates = "SELECT .id. FROM .timetable_templates. WHERE kindergarten_id=.+ AND grade=.+ LIMIT . FOR UPDATE"
	mock.ExpectQuery(templates).WithArgs(73, "小班", 1).WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(11))
	mock.ExpectQuery(templates).WithArgs(73, "中班", 1).WillReturnRows(sqlmock.NewRows([]string{"id"}))
	mock.ExpectQuery("SELECT .id. FROM .timetable_overrides. .*FOR UPDATE").
		WithArgs(73, 1, 4, 1).WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(12))
	mock.ExpectCommit()
	require.NoError(t, db.Transaction(seed))
}

func TestPortraitTimetableRegistrationIsAtomic(t *testing.T) {
	for _, fail := range []bool{false, true} {
		t.Run(map[bool]string{false: "commit", true: "rollback"}[fail], func(t *testing.T) {
			db, mock, r, run := timetableFixture(t)
			mock.ExpectBegin()
			expectTimetableSetting(mock, false)
			expectTimetableClasses(mock)
			mock.ExpectQuery("SELECT .id. FROM .timetable_templates. .*FOR UPDATE").
				WithArgs(73, "小班", 1).WillReturnRows(sqlmock.NewRows([]string{"id"}))
			mock.ExpectQuery("SELECT .id. FROM .timetable_overrides. .*FOR UPDATE").
				WithArgs(73, 2, 5, 1).WillReturnRows(sqlmock.NewRows([]string{"id"}))
			// The formal template writer uses a nested transaction. No settings,
			// event, notification or override write is expected.
			mock.ExpectExec("SAVEPOINT .*").WillReturnResult(sqlmock.NewResult(0, 0))
			mock.ExpectExec("UPDATE .timetable_templates. SET .*deleted_at.*").WillReturnResult(sqlmock.NewResult(0, 0))
			for i := int64(1); i <= 10; i++ {
				mock.ExpectExec("INSERT INTO .timetable_templates.").WillReturnResult(sqlmock.NewResult(i, 1))
			}
			expectTimetableSetting(mock, false)
			mock.ExpectQuery("SELECT .* FROM .timetable_templates. .*ORDER BY weekday").WithArgs(73, "小班").
				WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(1))
			mock.ExpectQuery("SELECT .id. FROM .timetable_templates. .*ORDER BY").WithArgs(73, "小班", 1).
				WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(1))
			fault := errors.New("demo item write failed")
			register := mock.ExpectExec("INSERT INTO .demo_items.").WithArgs(73, 9, 1, "timetable/v1/junior")
			if fail {
				register.WillReturnError(fault)
				mock.ExpectRollback()
			} else {
				register.WillReturnResult(sqlmock.NewResult(1, 1))
				mock.ExpectCommit()
			}
			err := db.Transaction(func(tx *gorm.DB) error {
				slots := map[string]uint64{"timetable/v1/middle": 19, "timetable/v1/senior": 25}
				return seedPortraitTimetables(tx, r, run, slots, func(slot string, id uint64) error {
					return tx.Table("demo_items").Create(&Item{School: run.School, RunID: run.ID, Slot: slot, RecordID: id}).Error
				})
			})
			if fail {
				require.ErrorIs(t, err, fault)
			} else {
				require.NoError(t, err)
			}
		})
	}
}

func TestPortraitTimetableDatabase(t *testing.T) {
	tx, w, r := portraitTestDB(t)
	k := w.School
	slots := map[string]uint64{}
	var items []Item
	require.NoError(t, tx.Table("demo_items").Where("school=? AND slot LIKE 'timetable/v1/%'", k).Find(&items).Error)
	for _, item := range items {
		slots[item.Slot] = item.RecordID
	}
	countCalendar := func() int64 {
		var n int64
		require.NoError(t, tx.Model(&d.CalendarEvent{}).Where("kindergarten_id=?", k).Count(&n).Error)
		return n
	}
	before := countCalendar()
	run := func() {
		require.NoError(t, seedPortraitTimetables(tx, r, RunLog{School: k, Action: "prepare"}, slots, func(key string, id uint64) error {
			slots[key] = id
			return nil
		}))
	}
	run()
	require.Len(t, slots, 3)
	for _, week := range portraitWeeks {
		var n int64
		require.NoError(t, tx.Model(&d.TimetableTemplate{}).Where("kindergarten_id=? AND grade=?", k, week.grade).Count(&n).Error)
		require.Equal(t, int64(10), n)
		require.NotZero(t, slots[week.slot])
	}
	id := slots[portraitWeeks[0].slot]
	require.NoError(t, tx.Model(&d.TimetableTemplate{}).Where("kindergarten_id=? AND id=?", k, id).Update("title", "手工保留").Error)
	run()
	var saved d.TimetableTemplate
	require.NoError(t, tx.First(&saved, id).Error)
	require.Equal(t, "手工保留", saved.Title)
	require.Equal(t, before, countCalendar())
}
