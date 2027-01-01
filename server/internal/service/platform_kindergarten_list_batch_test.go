package service

import (
	"database/sql/driver"
	"fmt"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

func TestPlatformService_ListKindergartensBatchMatchingSingle(t *testing.T) {
	ctx := t.Context()
	db := openPlatformTestDB(t).Begin().WithContext(ctx)
	require.NoError(t, db.Error)
	t.Cleanup(func() { require.NoError(t, db.Rollback().Error) })
	svc := newPlatformTestService(t, db)
	const keyword = "Fixture platform list"
	garden := func(name string) domain.Kindergarten {
		t.Helper()
		kg := domain.Kindergarten{Name: name}
		require.NoError(t, db.Create(&kg).Error)
		return kg
	}
	a, b := garden(keyword+" A"), garden(keyword+" B")
	foreign, deleted := garden("Fixture unrelated garden"), garden(keyword+" Deleted")
	require.NoError(t, db.Delete(&deleted).Error)

	for _, kgID := range []uint64{a.ID, foreign.ID} {
		class := domain.Class{KindergartenID: kgID, Name: "Fixture group"}
		require.NoError(t, db.Create(&class).Error)
		require.NoError(t, db.Exec(`
			INSERT INTO students (kindergarten_id, class_id, name, status, deleted_at) VALUES
				(?, ?, 'Fixture enrolled one', 1, NULL), (?, ?, 'Fixture enrolled two', 1, NULL),
				(?, ?, 'Fixture departed', 2, NULL), (?, ?, 'Fixture soft-deleted', 1, NOW())
		`, kgID, class.ID, kgID, class.ID, kgID, class.ID, kgID, class.ID).Error)
	}

	now := time.Now().UTC().Truncate(time.Second)
	order := func(kgID uint64, label, status string, confirmed *time.Time) *domain.Order {
		t.Helper()
		row := &domain.Order{
			KindergartenID: kgID, OrderNo: fmt.Sprintf("fixture-%d-%s", kgID, label), PlanID: 1,
			PlanSnapshot: fmt.Sprintf(`{"plan_name":%q,"tier_max_students":1}`, label), InvoiceInfo: "{}",
			StartsAt: now.Add(-24 * time.Hour), ExpiresAt: now.Add(48 * time.Hour), Status: status, ConfirmedAt: confirmed,
		}
		require.NoError(t, db.Create(row).Error)
		return row
	}
	order(a.ID, "lower-id", domain.OrderStatusPaid, &now)
	order(a.ID, "winner", domain.OrderStatusPaid, &now)
	order(a.ID, "cancelled", domain.OrderStatusCancelled, &now)
	order(a.ID, "unconfirmed", domain.OrderStatusUnpaid, nil)
	require.NoError(t, db.Delete(order(a.ID, "soft-deleted", domain.OrderStatusPaid, &now)).Error)
	order(foreign.ID, "elsewhere", domain.OrderStatusPaid, &now)

	expiry := now.Add(24 * time.Hour)
	for _, module := range []string{"fixture-a", "fixture-b"} {
		require.NoError(t, db.Create(&domain.Entitlement{
			KindergartenID: a.ID, ModuleCode: module, StartsAt: now.Add(-time.Hour), ExpiresAt: expiry,
		}).Error)
	}
	rows, total, err := svc.ListKindergartens(ctx, 1, 20, keyword, "")
	require.NoError(t, err)
	require.EqualValues(t, 2, total)
	require.Len(t, rows, 2)
	require.Equal(t, b.ID, rows[0].ID)
	require.Zero(t, rows[0].StudentCount)
	require.Empty(t, rows[0].ActivePlanName)
	require.Nil(t, rows[0].SoonestExpireAt)
	require.False(t, rows[0].OverLimit)

	require.Equal(t, a.ID, rows[1].ID)
	require.EqualValues(t, 2, rows[1].StudentCount)
	require.Equal(t, "winner", rows[1].ActivePlanName)
	require.Equal(t, 1, rows[1].TierMaxStudents)
	require.True(t, rows[1].OverLimit)
	require.NotNil(t, rows[1].SoonestExpireAt)
	require.True(t, rows[1].SoonestExpireAt.Equal(expiry))

	single, singleTotal, err := svc.ListKindergartens(ctx, 2, 1, keyword, "")
	require.NoError(t, err)
	require.Equal(t, total, singleTotal)
	require.Equal(t, rows[1:], single)
}

func TestPlatformService_ListKindergartensBatchReadFailure(t *testing.T) {
	connection, mock, err := sqlmock.New()
	require.NoError(t, err)
	t.Cleanup(func() { _ = connection.Close() })
	dialector := mysql.New(mysql.Config{Conn: connection, SkipInitializeWithVersion: true})
	db, err := gorm.Open(dialector, &gorm.Config{DisableAutomaticPing: true, Logger: logger.Discard})
	require.NoError(t, err)
	mock.ExpectBegin()
	tx := db.Begin()
	require.NoError(t, tx.Error)
	svc := &PlatformService{db: tx, kgRepo: repository.NewKindergartenRepo(tx), entRepo: repository.NewEntitlementRepo(tx), orderRepo: repository.NewOrderRepo(tx)}

	mock.ExpectQuery("SELECT count.*FROM .kindergartens.").WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(2))
	mock.ExpectQuery("SELECT .*FROM .kindergartens.").WillReturnRows(
		sqlmock.NewRows([]string{"id", "name", "status", "app_channel"}).
			AddRow(8, "Fixture first", "active", "shared").AddRow(7, "Fixture second", "active", "shared"))
	mock.ExpectQuery("SELECT .*FROM .entitlements.").WillReturnRows(sqlmock.NewRows([]string{"id"}))
	mock.ExpectQuery("SELECT kindergarten_id, COUNT.*FROM .students.").WillReturnError(driver.ErrBadConn)
	mock.ExpectQuery("SELECT .*plan_snapshot.*FROM .orders.*MAX").WillReturnError(driver.ErrBadConn)

	mock.ExpectQuery("SELECT count.*FROM .students.").WithArgs(8, 1).
		WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(2))
	mock.ExpectQuery("SELECT .*FROM .orders.").WithArgs(8, domain.OrderStatusCancelled, 1).
		WillReturnRows(sqlmock.NewRows([]string{"id", "kindergarten_id", "plan_snapshot"}).
			AddRow(11, 8, `{"plan_name":"recovered","tier_max_students":1}`))
	mock.ExpectQuery("SELECT count.*FROM .students.").WithArgs(7, 1).WillReturnError(driver.ErrBadConn)
	mock.ExpectQuery("SELECT .*FROM .orders.").WithArgs(7, domain.OrderStatusCancelled, 1).WillReturnError(driver.ErrBadConn)
	mock.ExpectRollback()

	rows, total, err := svc.ListKindergartens(t.Context(), 1, 20, "", "")
	require.NoError(t, err)
	require.EqualValues(t, 2, total)
	require.Len(t, rows, 2)
	require.EqualValues(t, 2, rows[0].StudentCount)
	require.Equal(t, "recovered", rows[0].ActivePlanName)
	require.True(t, rows[0].OverLimit)
	require.Zero(t, rows[1].StudentCount)
	require.Empty(t, rows[1].ActivePlanName)
	require.NoError(t, tx.Rollback().Error)
	require.NoError(t, mock.ExpectationsWereMet())
}
