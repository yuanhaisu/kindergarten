package repository_test

import (
	"context"
	"testing"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/testutil/testdb"
)

func TestDedicatedContactScopeAndRevocation(t *testing.T) {
	ctx := context.Background()
	db := testdb.Open(t).Begin()
	require.NoError(t, db.Error)
	t.Cleanup(func() { require.NoError(t, db.Rollback().Error) })
	repo := repository.NewDedicatedContactRepo(db)
	a, b := domain.Kindergarten{Name: "contact-a", AppChannel: domain.AppChannelDedicated}, domain.Kindergarten{Name: "contact-b", AppChannel: domain.AppChannelDedicated}
	u, v := domain.User{Nickname: "member"}, domain.User{Nickname: "second"}
	for _, row := range []any{&a, &b, &u, &v} {
		require.NoError(t, db.Create(row).Error)
	}
	const phone = "13000000036"
	c := domain.DedicatedContact{KindergartenID: a.ID, Role: "parent", UserID: u.ID, Phone: phone, Active: true, Confirmed: true}
	require.NoError(t, repo.Store(ctx, &c))
	require.EqualValues(t, 1, c.AuthVersion)
	found, err := repo.FindByPhone(ctx, a.ID, "parent", " +86 130-0000-0036 ", true)
	require.NoError(t, err)
	require.Equal(t, &c, found)
	for _, other := range []domain.DedicatedContact{
		{KindergartenID: b.ID, Role: "parent", UserID: u.ID, Phone: phone, Active: true, Confirmed: true},
		{KindergartenID: a.ID, Role: "teacher", UserID: v.ID, Phone: phone, Active: true, Confirmed: true},
	} {
		require.NoError(t, repo.Store(ctx, &other))
	}
	require.Error(t, repo.Store(ctx, &domain.DedicatedContact{KindergartenID: a.ID, Role: "parent", UserID: v.ID, Phone: phone, Active: true}))
	require.Error(t, repo.Store(ctx, &domain.DedicatedContact{KindergartenID: a.ID, Role: "parent", UserID: u.ID, Phone: "13000000037", Active: true}))
	require.NoError(t, repo.Touch(ctx, a.ID, "parent", u.ID))
	c.Confirmed = false
	require.Error(t, repo.Store(ctx, &c), "stale writer must never roll back the authorization version")
	row, err := repo.FindByUser(ctx, a.ID, "parent", u.ID, true)
	require.NoError(t, err)
	require.EqualValues(t, 2, row.AuthVersion)
	row.Active, row.Confirmed = false, false
	require.NoError(t, repo.Store(ctx, row))
	require.EqualValues(t, 3, row.AuthVersion)
	require.ErrorIs(t, repo.Touch(ctx, a.ID, "parent", u.ID), gorm.ErrRecordNotFound)
	hidden, err := repo.FindByPhone(ctx, a.ID, "parent", phone, false)
	require.NoError(t, err)
	require.Nil(t, hidden)
	used, err := repo.PhoneSeen(ctx, a.ID, "parent", phone)
	require.NoError(t, err)
	require.True(t, used)
	row.Active = true
	require.NoError(t, repo.Store(ctx, row))
	require.EqualValues(t, 4, row.AuthVersion)
	untouched, err := repo.FindByUser(ctx, b.ID, "parent", u.ID, false)
	require.NoError(t, err)
	require.EqualValues(t, 1, untouched.AuthVersion)
}
