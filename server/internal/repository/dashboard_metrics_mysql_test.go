package repository

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
)

// Temporary tables shadow production names only on this dedicated test connection.
func TestDashboardMetricsMySQL(t *testing.T) {
	dsn := os.Getenv("DASHBOARD_TEST_MYSQL_DSN")
	if dsn == "" {
		t.Skip("DASHBOARD_TEST_MYSQL_DSN not configured")
	}
	db, err := gorm.Open(mysql.Open(dsn), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	err = db.Connection(func(tx *gorm.DB) error {
		for _, q := range []string{
			"CREATE TEMPORARY TABLE leave_requests (kindergarten_id INT,status INT,start_date DATE,leave_type VARCHAR(16),deleted_at DATETIME)",
			"INSERT INTO leave_requests VALUES (7,1,'2026-12-01','sick',NULL),(7,1,'2026-12-31','sick',NULL),(8,1,'2026-12-01','sick',NULL),(7,0,'2026-12-01','personal',NULL),(7,1,'2027-01-01','other',NULL),(7,1,'2026-12-05','personal',NOW())",
			"CREATE TEMPORARY TABLE notices(id INT, kindergarten_id INT,status INT,published_at DATETIME, deleted_at DATETIME)",
			"CREATE TEMPORARY TABLE notice_targets(notice_id INT, kindergarten_id INT,class_id INT,deleted_at DATETIME)",
			"INSERT INTO notice_targets VALUES(1,7,1,NULL),(2,7,1,NULL),(2,7,2,NULL),(3,7,1,NULL),(4,8,1,NULL),(5,7,1,NULL),(1,8,1,NULL),(4,8,2,NULL),(4,8,3,NULL),(4,8,4,NULL)",
			"CREATE TEMPORARY TABLE kindergartens(id INT,app_channel VARCHAR(16),deleted_at DATETIME)",
			"INSERT INTO kindergartens VALUES(7,'shared',NULL),(8,'dedicated',NULL)",
			"CREATE TEMPORARY TABLE classes(id INT,kindergarten_id INT,status INT,deleted_at DATETIME)",
			"INSERT INTO classes VALUES(1,7,1,NULL),(2,7,1,NULL),(1,8,1,NULL),(3,8,0,NULL),(4,8,1,NOW())",
			"CREATE TEMPORARY TABLE students(id INT,kindergarten_id INT,class_id INT,status INT,deleted_at DATETIME)",
			"INSERT INTO students VALUES(1,7,1,1,NULL),(2,7,2,1,NULL),(3,7,2,3,NULL),(4,8,1,1,NULL),(5,8,1,3,NULL),(6,8,2,1,NULL),(7,8,3,1,NULL),(8,8,4,1,NULL)",
			"CREATE TEMPORARY TABLE student_parents(student_id INT,user_id INT,deleted_at DATETIME)",
			"INSERT INTO student_parents VALUES(1,10,NULL),(2,10,NULL),(3,11,NULL),(4,12,NULL),(5,13,NULL),(6,14,NULL),(7,15,NULL),(8,16,NULL)",
			"CREATE TEMPORARY TABLE notice_read_logs(notice_id INT,user_id INT,deleted_at DATETIME)",
			"INSERT INTO notice_read_logs VALUES(1,10,NULL),(1,12,NULL),(2,11,NOW()),(4,12,NULL),(4,13,NULL)",
		} {
			if err := tx.Exec(q).Error; err != nil {
				return err
			}
		}
		repo := NewDashboardRepo(tx)
		start := time.Date(2026, 12, 1, 0, 0, 0, 0, time.FixedZone("CST", 8*3600))
		end := start.AddDate(0, 1, 0)
		// 通知与应用一样以时间点写入，覆盖月初零点和下月零点。请假保持 DATE 字面量。
		if err := tx.Exec("INSERT INTO notices VALUES(1,7,2,?,NULL),(2,7,2,?,NULL),(3,7,0,?,NULL),(4,8,2,?,NULL),(5,7,2,?,NULL)",
			start, start.AddDate(0, 0, 1), start.AddDate(0, 0, 1), start.AddDate(0, 0, 2), end).Error; err != nil {
			return err
		}
		ctx := context.Background()
		leaves, err := repo.ApprovedLeaveTypes(ctx, 7, start, end)
		require.NoError(t, err)
		require.Equal(t, []LeaveTypeCount{{LeaveType: "sick", Total: 2}}, leaves)
		utc := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
		sameDates, err := repo.ApprovedLeaveTypes(ctx, 7, utc, utc.AddDate(0, 1, 0))
		require.NoError(t, err)
		require.Equal(t, leaves, sameDates)
		// Shared garden 7 still counts user 11. Dedicated garden 8 excludes
		// the departed child and classes in another garden, inactive or deleted.
		totals, err := repo.PublishedNoticeReads(ctx, 7, start, end)
		require.NoError(t, err)
		require.Equal(t, NoticeReadTotals{ReadTotal: 1, TargetTotal: 3}, totals)
		dedicated, err := repo.PublishedNoticeReads(ctx, 8, start, end)
		require.NoError(t, err)
		require.Equal(t, NoticeReadTotals{ReadTotal: 1, TargetTotal: 1}, dedicated)
		empty, err := repo.PublishedNoticeReads(ctx, 9, start, end)
		require.NoError(t, err)
		require.Equal(t, NoticeReadTotals{}, empty)
		return nil
	})
	require.NoError(t, err)
}
