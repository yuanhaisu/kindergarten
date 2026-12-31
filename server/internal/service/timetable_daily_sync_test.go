package service

import (
	"context"
	"errors"
	"testing"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

func TestCalendar_TimetableDailySync(t *testing.T) {
	db := openCalTestDB(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	const enabled = `{"calendar":{"timetable_enabled":true}}`
	const disabled = `{"calendar":{"timetable_enabled":false}}`
	schools := []struct {
		name          string
		config        string
		deleteSchool  bool
		deleteSetting bool
		wantEvents    int64
		id            uint64
	}{
		{name: "first", config: enabled, wantEvents: 4},
		{name: "disabled during run", config: enabled},
		{name: "switch read fails", config: enabled},
		{name: "sync fails", config: enabled},
		{name: "deleted kindergarten", config: enabled, deleteSchool: true},
		{name: "deleted setting", config: enabled, deleteSetting: true},
		{name: "missing setting"},
		{name: "malformed switch", config: `{"calendar":{"timetable_enabled":"true"}}`},
		{name: "disabled", config: disabled},
		{name: "last", config: enabled, wantEvents: 4},
		{name: "fallback only", config: disabled},
		{name: "deleted during run", config: enabled},
	}
	for i := range schools {
		school := &schools[i]
		kg := domain.Kindergarten{Name: school.name}
		require.NoError(t, db.Create(&kg).Error)
		school.id = kg.ID
		t.Cleanup(func() {
			for _, model := range []any{&domain.CalendarEvent{}, &domain.TimetableTemplate{}, &domain.KindergartenAppSetting{}, &domain.Class{}} {
				require.NoError(t, db.Unscoped().Where("kindergarten_id = ?", kg.ID).Delete(model).Error)
			}
			require.NoError(t, db.Unscoped().Delete(&kg).Error)
		})
		require.NoError(t, db.Create(&domain.Class{KindergartenID: kg.ID, Name: "Daily class", Grade: "daily"}).Error)
		require.NoError(t, db.Create(&domain.TimetableTemplate{
			KindergartenID: kg.ID, Grade: "daily", Weekday: 1, Period: 1, Title: "Daily lesson",
		}).Error)
		if school.config != "" {
			row := domain.KindergartenAppSetting{KindergartenID: kg.ID, ExtraConfig: school.config}
			require.NoError(t, db.Create(&row).Error)
			if school.deleteSetting {
				require.NoError(t, db.Delete(&row).Error)
			}
		}
		if school.deleteSchool {
			require.NoError(t, db.Delete(&kg).Error)
		}
	}

	firstID, closingID := schools[0].id, schools[1].id
	switchFailureID, syncFailureID := schools[2].id, schools[3].id
	lastID, fallbackID, deletingID := schools[9].id, schools[10].id, schools[11].id

	var rechecked []uint64
	const queryHook = "test:timetable_daily_recheck"
	injected := errors.New("daily timetable test query failure")
	require.NoError(t, db.Callback().Query().After("gorm:query").Register(queryHook, func(tx *gorm.DB) {
		if tx.Statement.Context != ctx || len(tx.Statement.Vars) == 0 {
			return
		}
		id, _ := tx.Statement.Vars[0].(uint64)
		switch tx.Statement.Table {
		case "kindergarten_app_settings":
			rechecked = append(rechecked, id)
			if id == switchFailureID {
				_ = tx.AddError(injected)
			}
		case "classes":
			switch id {
			case firstID:
				require.NoError(t, db.Model(&domain.KindergartenAppSetting{}).
					Where("kindergarten_id = ?", closingID).Update("extra_config", disabled).Error)
				require.NoError(t, db.Delete(&domain.Kindergarten{}, deletingID).Error)
			case syncFailureID:
				_ = tx.AddError(injected)
			}
		}
	}))
	t.Cleanup(func() { require.NoError(t, db.Callback().Query().Remove(queryHook)) })

	svc := NewTimetableService(db, repository.NewCalendarRepo(db), repository.NewTimetableRepo(db),
		repository.NewKindergartenAppSettingRepo(db))
	svc.RunDailySyncOnce(ctx)
	require.Equal(t, []uint64{firstID, closingID, switchFailureID, syncFailureID, lastID, deletingID}, rechecked)
	for _, school := range schools {
		var count int64
		require.NoError(t, db.Model(&domain.CalendarEvent{}).
			Where("kindergarten_id = ? AND source = ?", school.id, domain.CalendarSourceTimetable).Count(&count).Error)
		require.Equal(t, school.wantEvents, count, school.name)
	}

	fallbackCtx, cancelFallback := context.WithCancel(context.Background())
	defer cancelFallback()
	const rowHook = "test:timetable_daily_bulk_failure"
	require.NoError(t, db.Callback().Row().Before("gorm:row").Register(rowHook, func(tx *gorm.DB) {
		if tx.Statement.Context == fallbackCtx {
			_ = tx.AddError(injected)
		}
	}))
	t.Cleanup(func() { require.NoError(t, db.Callback().Row().Remove(rowHook)) })

	require.NoError(t, db.Model(&domain.KindergartenAppSetting{}).
		Where("kindergarten_id = ?", fallbackID).Update("extra_config", enabled).Error)
	svc.RunDailySyncOnce(fallbackCtx)
	var count int64
	require.NoError(t, db.Model(&domain.CalendarEvent{}).
		Where("kindergarten_id = ? AND source = ?", fallbackID, domain.CalendarSourceTimetable).Count(&count).Error)
	require.EqualValues(t, 4, count)
}
