package repository

import (
	"context"
	"os"
	"path/filepath"
	"regexp"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"

	"kindergarten-server/internal/config"
	"kindergarten-server/internal/domain"
	"kindergarten-server/pkg/pagination"
)

func openOperationLogTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	cfgPath := filepath.Join("..", "..", "configs", "app.ini")
	if _, err := os.Stat(cfgPath); err != nil {
		t.Skipf("跳过：找不到 %s（本地无 DB 配置）", cfgPath)
	}
	cfg, err := config.Load(cfgPath)
	require.NoError(t, err, "load config")
	if cfg.MySQL.DSN == "" {
		t.Skip("跳过：MySQL DSN 为空")
	}
	db, err := gorm.Open(mysql.Open(cfg.MySQL.DSN), &gorm.Config{
		Logger: gormlogger.Default.LogMode(gormlogger.Silent),
	})
	require.NoError(t, err, "open db")
	require.NoError(t, db.AutoMigrate(&domain.OperationLog{}), "auto migrate operation_logs")
	return db
}

func TestOperationLogRepo_CreateRedactsFreeTextPII(t *testing.T) {
	db := openOperationLogTestDB(t)
	repo := NewOperationLogRepo(db)
	row := &domain.OperationLog{
		KindergartenID: 1,
		UserID:         1,
		Module:         "test",
		Action:         "create",
		Detail:         `{"phone":"13800138000","id_card":"110101199001011234"}`,
	}
	require.NoError(t, repo.Create(context.Background(), row))
	t.Cleanup(func() {
		if err := db.Exec("DELETE FROM operation_logs WHERE id = ?", row.ID).Error; err != nil {
			t.Logf("cleanup operation_logs: %v", err)
		}
	})

	var got domain.OperationLog
	require.NoError(t, db.First(&got, row.ID).Error)
	require.NotContains(t, got.Detail, "13800138000")
	require.Contains(t, got.Detail, "138****8000")
	require.NotContains(t, got.Detail, "110101199001011234")
	require.Contains(t, got.Detail, "110101********1234")
}

func TestOperationLogRepo_CountHintIsScopedToCount(t *testing.T) {
	conn, mock, err := sqlmock.New()
	require.NoError(t, err)
	t.Cleanup(func() {
		mock.ExpectClose()
		require.NoError(t, conn.Close())
	})
	db, err := gorm.Open(mysql.New(mysql.Config{Conn: conn, SkipInitializeWithVersion: true}), &gorm.Config{})
	require.NoError(t, err)

	from := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	to := from.AddDate(0, 0, 2)
	modules := []string{"settings", "kindergarten"}
	countSQL := "SELECT /*+ NO_INDEX_MERGE(operation_logs idx_operation_logs_deleted_at) */ count(*) FROM `operation_logs`" +
		" WHERE kindergarten_id = ? AND module IN (?,?) AND user_id = ? AND created_at >= ? AND created_at < ? AND `operation_logs`.`deleted_at` IS NULL"
	mock.ExpectQuery("^"+regexp.QuoteMeta(countSQL)+"$").
		WithArgs(7, modules[0], modules[1], 9, from, to).
		WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(31))
	pageSQL := `^SELECT ol\.\*, .* AS operator_nickname FROM operation_logs AS ol LEFT JOIN users u ON u.id = ol.user_id` +
		` WHERE ol.kindergarten_id = \? AND ol.module IN \(\?,\?\) AND ol.user_id = \? AND ol.created_at >= \? AND ol.created_at < \?` +
		` ORDER BY ol.created_at DESC LIMIT \? OFFSET \?$`
	mock.ExpectQuery(pageSQL).
		WithArgs(7, modules[0], modules[1], 9, from, to, 20, 20).
		WillReturnRows(sqlmock.NewRows([]string{"id", "operator_nickname"}).AddRow(17, "Synthetic actor"))

	rows, total, err := NewOperationLogRepo(db).ListForKindergarten(context.Background(), 7,
		pagination.Query{Page: 2, PageSize: 20}, modules, 9, &from, &to)
	require.NoError(t, err)
	require.EqualValues(t, 31, total)
	require.Len(t, rows, 1)
	require.EqualValues(t, 17, rows[0].ID)
	require.Equal(t, "Synthetic actor", rows[0].OperatorNickname)
	require.NoError(t, mock.ExpectationsWereMet())
}
