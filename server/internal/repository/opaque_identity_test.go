package repository_test

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/testutil/authharness"
)

func TestOpaqueClientLookupRejectsAlias(t *testing.T) {
	db := authharness.NewDB(t)
	ctx := context.Background()
	repo := repository.NewClientRepo(db)
	appID := fmt.Sprintf("wxCase%d", time.Now().UnixNano())
	client := domain.Client{AppID: appID, Role: domain.ClientRoleParent}
	require.NoError(t, repo.Create(ctx, &client))
	t.Cleanup(func() { require.NoError(t, db.Unscoped().Delete(&client).Error) })

	got, err := repo.FindByAppID(ctx, strings.ToLower(appID))
	require.ErrorIs(t, err, repository.ErrOpaqueIdentifierConflict, "不能把数据库折叠的别名当成已登记的应用")
	require.Nil(t, got)
	got, err = repo.FindByAppID(ctx, appID)
	require.NoError(t, err)
	require.NotNil(t, got)
	require.Equal(t, client.ID, got.ID)
}

func TestOpaqueIdentityLookupRejectsAlias(t *testing.T) {
	db := authharness.NewDB(t)
	repo := repository.NewUserIdentityRepo(db)
	ctx := context.Background()
	uid := createTestUser(t, db, "").ID
	appID := fmt.Sprintf("wxMixed%d", time.Now().UnixNano())
	const openID = "openCase"
	id := domain.UserIdentity{UserID: uid, AppID: appID, OpenID: openID}
	require.NoError(t, repo.Create(ctx, &id))
	t.Cleanup(func() { require.NoError(t, repo.Delete(ctx, id.ID)) })

	for _, tc := range []struct{ app, open string }{
		{strings.ToLower(appID), openID}, {appID, strings.ToLower(openID)},
	} {
		row, err := repo.FindByAppAndOpenID(ctx, tc.app, tc.open)
		require.ErrorIs(t, err, repository.ErrOpaqueIdentifierConflict)
		require.Nil(t, row)
		pending, err := repo.FindOrCreatePendingUser(ctx, tc.app, tc.open, "")
		require.ErrorIs(t, err, repository.ErrOpaqueIdentifierConflict)
		require.Nil(t, pending)
	}
	other, err := repo.FindByUserAndApp(ctx, uid, strings.ToLower(appID))
	require.ErrorIs(t, err, repository.ErrOpaqueIdentifierConflict)
	require.Nil(t, other)
	found, err := repo.FindOrCreatePendingUser(ctx, appID, openID, "")
	require.NoError(t, err)
	require.Equal(t, uid, found.ID)
	rows, err := repo.ListByUserID(ctx, uid)
	require.NoError(t, err)
	require.Len(t, rows, 1)
	require.Equal(t, id.ID, rows[0].ID)
}

func TestOpaqueIdentityConcurrentFirstLogin(t *testing.T) {
	db := authharness.NewDB(t)
	repo := repository.NewUserIdentityRepo(db)
	ctx := context.Background()
	appID := fmt.Sprintf("wxFirst%d", time.Now().UnixNano())
	t.Cleanup(func() {
		var users []uint64
		require.NoError(t, db.Model(&domain.UserIdentity{}).Where("app_id = ?", appID).Pluck("user_id", &users).Error)
		require.NoError(t, db.Where("app_id = ?", appID).Delete(&domain.UserIdentity{}).Error)
		if len(users) > 0 {
			require.NoError(t, db.Unscoped().Where("id IN ?", users).Delete(&domain.User{}).Error)
		}
	})

	type outcome struct {
		open string
		user *domain.User
		err  error
	}
	start := make(chan struct{})
	done := make(chan outcome, 2)
	for _, open := range []string{"Current", "current"} {
		go func() {
			<-start
			u, err := repo.FindOrCreatePendingUser(ctx, appID, open, "")
			done <- outcome{open, u, err}
		}()
	}
	close(start)
	winner, other := <-done, <-done
	if winner.err != nil {
		winner, other = other, winner
	}
	require.NoError(t, winner.err)
	require.NotNil(t, winner.user)
	require.ErrorIs(t, other.err, repository.ErrOpaqueIdentifierConflict)
	require.Nil(t, other.user)
	same, err := repo.FindOrCreatePendingUser(ctx, appID, winner.open, "")
	require.NoError(t, err)
	require.Equal(t, winner.user.ID, same.ID)
}
