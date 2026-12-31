package service

import (
	"context"
	"errors"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/testutil/testdb"
)

func TestDictListTypesMySQL(t *testing.T) {
	db := testdb.Open(t).Begin()
	require.NoError(t, db.Error)
	t.Cleanup(func() { require.NoError(t, db.Rollback().Error) })
	ctx := context.Background()
	svc := NewDictService(db, repository.NewDictRepo(db))

	gardens := []domain.Kindergarten{
		{Name: "Dictionary list", AppChannel: domain.AppChannelShared},
		{Name: "Other garden", AppChannel: domain.AppChannelShared},
		{Name: "Empty garden", AppChannel: domain.AppChannelShared},
	}
	require.NoError(t, db.Create(&gardens).Error)
	types := []domain.SysDictType{
		{KindergartenID: gardens[0].ID, TypeKey: "has_items", TypeName: "Has items", SortOrder: 5},
		{KindergartenID: gardens[0].ID, TypeKey: "zero", TypeName: "Zero", SortOrder: 5},
		{KindergartenID: gardens[0].ID, TypeKey: "deleted_items", TypeName: "Deleted items", SortOrder: 1},
		{KindergartenID: gardens[0].ID, TypeKey: "removed", TypeName: "Removed"},
		{KindergartenID: gardens[1].ID, TypeKey: "has_items", TypeName: "Other garden items"},
	}
	require.NoError(t, db.Create(&types).Error)
	items := []domain.SysDictItem{
		{TypeID: types[0].ID, ItemKey: "enabled", ItemLabel: "Enabled", Extra: "{}"},
		{TypeID: types[0].ID, ItemKey: "disabled", ItemLabel: "Disabled", Extra: "{}"},
		{TypeID: types[0].ID, ItemKey: "removed", ItemLabel: "Removed", Extra: "{}"},
		{TypeID: types[2].ID, ItemKey: "removed", ItemLabel: "Removed", Extra: "{}"},
		{TypeID: types[3].ID, ItemKey: "other_type", ItemLabel: "Other type", Extra: "{}"},
		{TypeID: types[4].ID, ItemKey: "other_garden", ItemLabel: "Other garden", Extra: "{}"},
	}
	require.NoError(t, db.Create(&items).Error)
	require.NoError(t, db.Model(&items[1]).Update("is_enabled", false).Error)
	require.NoError(t, db.Model(&types[1]).Update("description", nil).Error)
	removedItems := items[2:4]
	require.NoError(t, db.Delete(&removedItems).Error)
	require.NoError(t, db.Delete(&types[3]).Error)

	resp, err := svc.ListTypes(ctx, gardens[0].ID)
	require.NoError(t, err)
	require.Len(t, resp.List, 3)
	require.Equal(t, types[2].ID, resp.List[0].ID)
	require.Zero(t, resp.List[0].ItemCount)
	require.Equal(t, types[0].ID, resp.List[1].ID)
	require.EqualValues(t, 2, resp.List[1].ItemCount)
	require.Equal(t, types[1].ID, resp.List[2].ID)
	require.Zero(t, resp.List[2].ItemCount)
	require.Empty(t, resp.List[2].Description)

	resp, err = svc.ListTypes(ctx, gardens[1].ID)
	require.NoError(t, err)
	require.Len(t, resp.List, 1)
	require.Equal(t, types[4].ID, resp.List[0].ID)
	require.EqualValues(t, 1, resp.List[0].ItemCount)

	resp, err = svc.ListTypes(ctx, gardens[2].ID)
	require.NoError(t, err)
	require.Equal(t, []DictTypeDetail{}, resp.List)
}

func TestDictListTypesCountFallback(t *testing.T) {
	conn, mock, err := sqlmock.New()
	require.NoError(t, err)
	t.Cleanup(func() {
		mock.ExpectClose()
		require.NoError(t, conn.Close())
	})
	db, err := gorm.Open(mysql.New(mysql.Config{Conn: conn, SkipInitializeWithVersion: true}), &gorm.Config{})
	require.NoError(t, err)
	svc := NewDictService(db, repository.NewDictRepo(db))
	countErr := errors.New("count unavailable")

	mock.ExpectQuery("SELECT .*sys_dict_types.*").
		WithArgs(4).WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(9).AddRow(6))
	mock.ExpectQuery("SELECT type_id, COUNT\\(\\*\\) AS item_count .*sys_dict_items.*GROUP BY").
		WithArgs(9, 6).WillReturnError(countErr)
	mock.ExpectQuery("SELECT count\\(\\*\\) .*sys_dict_items.*").
		WithArgs(9).WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(3))
	mock.ExpectQuery("SELECT count\\(\\*\\) .*sys_dict_items.*").
		WithArgs(6).WillReturnError(countErr)

	got, err := svc.ListTypes(context.Background(), 4)
	require.NoError(t, err)
	require.Len(t, got.List, 2)
	require.Equal(t, uint64(9), got.List[0].ID)
	require.EqualValues(t, 3, got.List[0].ItemCount)
	require.Equal(t, uint64(6), got.List[1].ID)
	require.Zero(t, got.List[1].ItemCount)
	require.NoError(t, mock.ExpectationsWereMet())
}
