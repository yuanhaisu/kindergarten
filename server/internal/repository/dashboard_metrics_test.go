package repository

import (
	"context"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
)

func TestDashboardMetricScope(t *testing.T) {
	db, mock, err := sqlmock.New()
	require.NoError(t, err)
	t.Cleanup(func() {
		mock.ExpectClose()
		require.NoError(t, db.Close())
	})
	g, err := gorm.Open(mysql.New(mysql.Config{Conn: db, SkipInitializeWithVersion: true}), &gorm.Config{})
	require.NoError(t, err)
	repo := NewDashboardRepo(g)
	ctx := context.Background()
	from := time.Date(2026, 12, 1, 0, 0, 0, 0, time.FixedZone("CST", 8*3600))
	to := from.AddDate(0, 1, 0)
	mock.ExpectQuery("SELECT .*COUNT.*FROM .*leave_requests.*kindergarten_id = .*status = .*start_date >= .*start_date < .*deleted_at.*GROUP BY .*leave_type").
		WithArgs(7, 1, "2026-12-01", "2027-01-01").WillReturnRows(sqlmock.NewRows([]string{"leave_type", "total"}).AddRow("sick", 2).AddRow("custom", 1))
	rows, err := repo.ApprovedLeaveTypes(ctx, 7, from, to)
	require.NoError(t, err)
	require.Len(t, rows, 2)
	require.EqualValues(t, 2, rows[0].Total)
	mock.ExpectQuery("SELECT .*SUM.*COUNT\\(DISTINCT sp.user_id\\).*COUNT\\(DISTINCT rl.user_id\\).*FROM notices n .*t.kindergarten_id = n.kindergarten_id.*WHERE n.kindergarten_id = .*n.status = .*n.deleted_at IS NULL.*n.published_at >= .*n.published_at < ").
		WithArgs(7, 2, from, to).WillReturnRows(sqlmock.NewRows([]string{"read_total", "target_total"}).AddRow(1, 3))
	totals, err := repo.PublishedNoticeReads(ctx, 7, from, to)
	require.NoError(t, err)
	require.EqualValues(t, 1, totals.ReadTotal)
	require.EqualValues(t, 3, totals.TargetTotal)
	require.NoError(t, mock.ExpectationsWereMet())
}
