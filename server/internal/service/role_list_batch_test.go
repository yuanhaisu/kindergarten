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

	"kindergarten-server/internal/repository"
)

func TestListRolesBatchesDetails(t *testing.T) {
	svc, mock := newRoleListMock(t)
	expectRoleListRows(mock, []roleListMockRow{
		{11, "普通角色"},
		{12, "超级管理员"},
		{13, "未分配权限"},
		{14, "通配角色"},
	})

	mock.ExpectQuery(roleListCountSQL).WithArgs(8, 11, 12, 13, 14).
		WillReturnRows(sqlmock.NewRows([]string{"admin_role_id", "admin_count"}).AddRow(11, 2))
	mock.ExpectQuery(roleListPermissionSQL).WithArgs(11, 12, 13, 14).
		WillReturnRows(sqlmock.NewRows([]string{"role_id", "code"}).
			AddRow(14, "calendar:view").AddRow(11, "dashboard:view").
			AddRow(14, "*").AddRow(11, "calendar:view"))

	result, err := svc.ListRoles(context.Background(), 8)
	require.NoError(t, err)
	require.Len(t, result.List, 4)
	require.EqualValues(t, 11, result.List[0].ID)
	require.EqualValues(t, 2, result.List[0].AdminCount)
	require.Equal(t, []string{"calendar:view", "dashboard:view"}, result.List[0].Permissions)
	require.EqualValues(t, 12, result.List[1].ID)
	require.Equal(t, []string{"*"}, result.List[1].Permissions)
	require.EqualValues(t, 13, result.List[2].ID)
	require.Zero(t, result.List[2].AdminCount)
	require.Equal(t, []string{}, result.List[2].Permissions)
	require.EqualValues(t, 14, result.List[3].ID)
	require.Equal(t, []string{"*"}, result.List[3].Permissions)
}

func TestListRolesPropagatesDetailQueryErrors(t *testing.T) {
	failure := errors.New("role list read failed")
	for _, failedQuery := range []string{"admin count", "permission codes"} {
		t.Run(failedQuery, func(t *testing.T) {
			svc, mock := newRoleListMock(t)
			expectRoleListRows(mock, []roleListMockRow{{11, "普通角色"}, {12, "超级管理员"}})
			count := mock.ExpectQuery(roleListCountSQL).WithArgs(8, 11, 12)
			if failedQuery == "admin count" {
				count.WillReturnError(failure)
			} else {
				count.WillReturnRows(sqlmock.NewRows([]string{"admin_role_id", "admin_count"}).AddRow(11, 2))
				mock.ExpectQuery(roleListPermissionSQL).WithArgs(11, 12).WillReturnError(failure)
			}

			result, err := svc.ListRoles(context.Background(), 8)
			require.ErrorIs(t, err, failure)
			require.Nil(t, result)
		})
	}
}

const (
	roleListCountSQL      = "SELECT admin_role_id, COUNT\\(\\*\\) AS admin_count FROM .user_admin_roles. WHERE .*kindergarten_id = .*admin_role_id IN .*deleted_at.*IS NULL GROUP BY"
	roleListPermissionSQL = "SELECT arp.role_id, ap.code FROM admin_role_permissions AS arp INNER JOIN admin_permissions AS ap ON ap.id = arp.permission_id AND ap.deleted_at IS NULL WHERE arp.role_id IN .* AND arp.deleted_at IS NULL"
)

func newRoleListMock(t *testing.T) (*RoleService, sqlmock.Sqlmock) {
	t.Helper()
	conn, mock, err := sqlmock.New()
	require.NoError(t, err)
	t.Cleanup(func() {
		require.NoError(t, mock.ExpectationsWereMet())
		mock.ExpectClose()
		require.NoError(t, conn.Close())
	})
	db, err := gorm.Open(mysql.New(mysql.Config{Conn: conn, SkipInitializeWithVersion: true}), &gorm.Config{
		Logger: logger.Default.LogMode(logger.Silent),
	})
	require.NoError(t, err)
	return NewRoleService(db, repository.NewAdminRepo(db), nil), mock
}

type roleListMockRow struct {
	id   uint64
	name string
}

func expectRoleListRows(mock sqlmock.Sqlmock, data []roleListMockRow) {
	mock.ExpectQuery("SELECT .*admin_permissions").WithArgs("dashboard:view").
		WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(1))
	mock.ExpectQuery("SELECT .*admin_roles.*ORDER BY.*LIMIT").WithArgs(8, 1).
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(11))
	rows := sqlmock.NewRows([]string{"id", "name"})
	for _, row := range data {
		rows.AddRow(row.id, row.name)
	}
	mock.ExpectQuery("SELECT .*admin_roles.*ORDER BY").WithArgs(8).WillReturnRows(rows)
}
