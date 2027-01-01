package service

import (
	"context"
	"errors"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

func TestCommission_EnrichOrderNumbers(t *testing.T) {
	const batchQuery = "SELECT .id.,.order_no. FROM .orders. WHERE id IN \\(\\?,\\?,\\?\\) AND .orders.\\..deleted_at. IS NULL"
	const singleQuery = "SELECT \\* FROM .orders. WHERE .*"
	for _, tt := range []struct {
		name         string
		orderIDs     []uint64
		expectOrders func(sqlmock.Sqlmock)
		want         []string
	}{
		{
			name:     "batch deduplicates IDs and keeps ledger order",
			orderIDs: []uint64{13, 7, 13, 11},
			expectOrders: func(mock sqlmock.Sqlmock) {
				mock.ExpectQuery(batchQuery).WithArgs(13, 7, 11).
					WillReturnRows(sqlmock.NewRows([]string{"id", "order_no"}).AddRow(11, "O-11").AddRow(13, "O-13"))
			},
			want: []string{"O-13", "", "O-13", "O-11"},
		},
		{
			name:     "one unique order uses the original read",
			orderIDs: []uint64{13, 13},
			expectOrders: func(mock sqlmock.Sqlmock) {
				mock.ExpectQuery(singleQuery).WithArgs(13, 1).
					WillReturnRows(sqlmock.NewRows([]string{"id", "order_no"}).AddRow(13, "O-13"))
			},
			want: []string{"O-13", "O-13"},
		},
		{
			name:     "batch failure keeps independently readable order numbers",
			orderIDs: []uint64{13, 7, 13, 11},
			expectOrders: func(mock sqlmock.Sqlmock) {
				mock.ExpectQuery(batchQuery).WithArgs(13, 7, 11).WillReturnError(errors.New("batch unavailable"))
				mock.ExpectQuery(singleQuery).WithArgs(13, 1).
					WillReturnRows(sqlmock.NewRows([]string{"id", "order_no"}).AddRow(13, "O-13"))
				mock.ExpectQuery(singleQuery).WithArgs(7, 1).WillReturnError(errors.New("order unavailable"))
				mock.ExpectQuery(singleQuery).WithArgs(11, 1).
					WillReturnRows(sqlmock.NewRows([]string{"id", "order_no"}))
			},
			want: []string{"O-13", "", "O-13", ""},
		},
	} {
		t.Run(tt.name, func(t *testing.T) {
			conn, mock, err := sqlmock.New()
			require.NoError(t, err)
			defer func() { _ = conn.Close() }()
			db, err := gorm.Open(mysql.New(mysql.Config{Conn: conn, SkipInitializeWithVersion: true}),
				&gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
			require.NoError(t, err)

			tt.expectOrders(mock)
			mock.ExpectQuery("SELECT .* FROM .distributors.").WithArgs(1).
				WillReturnRows(sqlmock.NewRows([]string{"id", "name"}).AddRow(1, "Distributor"))
			mock.ExpectQuery("SELECT .* FROM .kindergartens.").WithArgs(2).
				WillReturnRows(sqlmock.NewRows([]string{"id", "name"}).AddRow(2, "Kindergarten"))

			rows := make([]domain.CommissionLedger, 0, len(tt.orderIDs))
			for i, orderID := range tt.orderIDs {
				rows = append(rows, domain.CommissionLedger{
					BaseModel: domain.BaseModel{ID: uint64(i + 1)}, OrderID: orderID, DistributorID: 1, KindergartenID: 2,
					AmountCents: 90, ReversedAmountCents: 20,
				})
			}
			svc := NewDistributorService(repository.NewDistributorRepo(db), nil, repository.NewOrderRepo(db),
				repository.NewKindergartenRepo(db), nil)
			got, err := svc.enrichCommissions(context.Background(), rows)
			require.NoError(t, err)
			require.Len(t, got, len(rows))
			for i, row := range got {
				require.Equal(t, rows[i].ID, row.ID)
				require.Equal(t, tt.want[i], row.OrderNo)
				require.Equal(t, "Distributor", row.DistributorName)
				require.Equal(t, "Kindergarten", row.KindergartenName)
				require.EqualValues(t, 70, row.NetAmountCents)
			}
			require.NoError(t, mock.ExpectationsWereMet())
		})
	}
}
