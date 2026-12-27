package service_test

import (
	"context"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
)

func TestIdentityMergeRejectsOpaqueAliasBeforeWrites(t *testing.T) {
	f := newMergeFixture(t)
	ctx := context.Background()
	svc := service.NewIdentityMergeService(f.DB)
	ids := repository.NewUserIdentityRepo(f.DB)
	identityID := f.identity(t).ID

	for _, pair := range [][2]string{
		{strings.ToUpper(f.AppID), f.OpenID},
		{f.AppID, strings.ToUpper(f.OpenID)},
	} {
		res, err := svc.Merge(ctx, service.IdentityMergeRequest{
			SourceUserID: f.Pending.ID, IdentityID: identityID,
			AppID: pair[0], OpenID: pair[1], TargetUserID: f.Target.ID,
		})
		require.ErrorIs(t, err, service.ErrIdentityMergeIdentityNotFound)
		require.Nil(t, res)
		original, err := ids.FindByAppAndOpenID(ctx, f.AppID, f.OpenID)
		require.NoError(t, err)
		require.NotNil(t, original)
		require.Equal(t, f.Pending.ID, original.UserID)
	}
	res, err := svc.Merge(ctx, service.IdentityMergeRequest{
		SourceUserID: f.Pending.ID, IdentityID: identityID,
		AppID: f.AppID, OpenID: f.OpenID, TargetUserID: f.Target.ID,
	})
	require.NoError(t, err)
	require.False(t, res.AlreadyMerged)
}
