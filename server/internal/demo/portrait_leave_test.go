package demo

import (
	"encoding/json"
	"os"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
	d "kindergarten-server/internal/domain"
	repo "kindergarten-server/internal/repository"
	svc "kindergarten-server/internal/service"
)

func TestPortraitLeaveCalendar(t *testing.T) {
	g := Group{Students: []uint64{11, 12, 13, 14, 15, 16}}
	r := Roster{Groups: []Group{g}}
	friday := time.Date(2026, 12, 18, 0, 0, 0, 0, zone)
	off := map[string]bool{"2026-12-21": true}
	var records []d.LeaveRequest
	roles := map[int]bool{}
	first := 1
	last := friday.AddDate(0, 3, 0)
	for n := 0; n < 9; n++ {
		i, date := findLeaveDay(r, friday, last, first, off, records)
		require.GreaterOrEqual(t, i, 0)
		if n == 0 {
			require.Equal(t, 1, i)
			require.Equal(t, "2026-12-22", date.Format(time.DateOnly))
		}
		require.True(t, schoolDay(date, off))
		for _, l := range records {
			require.False(t, l.StartDate.Equal(date))
			if l.StudentID == g.Students[i] {
				require.False(t, date.Before(l.StartDate.AddDate(0, 0, 7)))
			}
		}
		roles[i] = true
		first = (i + 1) % len(leaveReasons)
		records = append(records, d.LeaveRequest{StudentID: g.Students[i], StartDate: date, EndDate: date})
	}
	require.Len(t, roles, 6)
	for n := 0; n < 6; n++ {
		first := (n + 1) % 6
		i, _ := findLeaveDay(r, friday.AddDate(0, 0, 7*n), last, first, off, nil)
		require.Equal(t, first, i)
	}
	unavailable, _ := findLeaveDay(r, friday, friday, 1, off, nil)
	require.Equal(t, -1, unavailable)
	full := []d.LeaveRequest{{StudentID: 12, StartDate: friday, EndDate: friday.AddDate(0, 0, 30)}}
	i, _ := findLeaveDay(r, friday, last, 1, off, full)
	require.Equal(t, -1, i)
}

func portraitTestDB(t *testing.T) (*gorm.DB, Workspace, Roster) {
	t.Helper()
	dsn := os.Getenv("DEMO_TEST_DSN")
	if dsn == "" {
		t.Skip("isolated demo database required")
	}
	db, e := gorm.Open(mysql.Open(dsn), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if e != nil {
		t.Fatal("connect isolated demo database")
	}
	pool, e := db.DB()
	require.NoError(t, e)
	t.Cleanup(func() { require.NoError(t, pool.Close()) })
	tx := db.Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { require.NoError(t, tx.Rollback().Error) })
	w, e := guard(tx)
	require.NoError(t, e)
	if w.Template != "portrait" {
		t.Skip("portrait sample required")
	}
	var r Roster
	require.NoError(t, json.Unmarshal([]byte(w.Roster), &r))
	if r.PortraitMembers == nil {
		t.Skip("dedicated portrait sample required")
	}
	return tx, w, r
}

func TestPortraitLeaveRecovery(t *testing.T) {
	tx, w, r := portraitTestDB(t)
	day := time.Now().In(zone)
	day = time.Date(day.Year(), day.Month(), day.Day(), 0, 0, 0, 0, zone)
	k := w.School
	ids := tx.Table("demo_items").Select("record_id").Where("school=? AND slot LIKE 'leave/%'", k)
	require.NoError(t, tx.Model(&d.LeaveRequest{}).Where("kindergarten_id=? AND status=? AND id IN (?)", k, d.LeaveStatusPending, ids).Update("status", d.LeaveStatusRejected).Error)
	slots := map[string]uint64{}
	save := func(key string, id uint64) error {
		slots[key] = id
		return tx.Table("demo_items").Create(&Item{School: k, RunID: 99, Slot: key, RecordID: id}).Error
	}
	restore := func(action string, asOf time.Time) {
		t.Helper()
		require.NoError(t, seedPortraitLeave(tx, r, RunLog{ID: 99, School: k, Action: action}, asOf, nil, slots, save))
	}
	restore("leave", day)
	status, rows, e := portraitRequests(tx, r, k, day, false)
	require.NoError(t, e)
	require.Len(t, rows, 1)
	require.NotEmpty(t, status.Child)
	first := rows[0]
	require.True(t, unchangedRequest(first, leaveRole(r, first), slots))
	late := first.EndDate.AddDate(0, 0, 1)
	restore("prepare", late)
	status, rows, e = portraitRequests(tx, r, k, late, false)
	require.NoError(t, e)
	require.Len(t, rows, 1)
	require.Equal(t, 1, status.Expired)
	require.Empty(t, status.Child)
	restore("leave", late)
	restore("leave", late)
	var old d.LeaveRequest
	require.NoError(t, tx.First(&old, first.ID).Error)
	require.Equal(t, d.LeaveStatusCanceled, old.Status)
	status, rows, e = portraitRequests(tx, r, k, late, false)
	require.NoError(t, e)
	require.Len(t, rows, 1)
	require.NotEmpty(t, status.Child)
	current := rows[0]
	p := svc.NewParentPortalService(tx, repo.NewParentRepo(tx), repo.NewUserRoleRepo(tx), repo.NewStudentRepo(tx), repo.NewClassRepo(tx), nil, nil, nil)
	pc, e := p.ResolveStudentProfileContext(tx.Statement.Context, current.ApplicantID, k, &current.StudentID)
	require.NoError(t, e)
	require.NoError(t, p.UpdateLeave(tx.Statement.Context, pc, current.ID, svc.ParentLeaveInput{Reason: "工作人员改稿", EndDate: current.StartDate.AddDate(0, 0, 1).Format(time.DateOnly), Days: 2}))
	status, rows, e = portraitRequests(tx, r, k, late, false)
	require.NoError(t, e)
	require.Equal(t, 1, status.Preserved)
	require.Empty(t, rows)
	require.Empty(t, status.Child)
	restore("leave", current.EndDate.AddDate(0, 0, 2))
	var edited d.LeaveRequest
	require.NoError(t, tx.First(&edited, current.ID).Error)
	require.Equal(t, "工作人员改稿", edited.Reason)
	require.Equal(t, d.LeaveStatusPending, edited.Status)
	status, rows, e = portraitRequests(tx, r, k, current.EndDate.AddDate(0, 0, 2), false)
	require.NoError(t, e)
	require.Len(t, rows, 1)
	require.Equal(t, 1, status.Preserved)
	require.Equal(t, 1, status.Expired)
	require.NotEmpty(t, status.Child)
}
