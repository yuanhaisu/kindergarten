//go:build demo

package service

import (
	"context"
	"os"
	"testing"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/demo/portraitcast"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/testutil/testdb"
)

func TestParentPhotoMixedAttachments(t *testing.T) {
	if os.Getenv("KDG_TEST_MYSQL_DSN") == "" {
		t.Skip("explicit isolated service fixture required")
	}
	db, svc := setupAlbumFixtureInDB(t, testdb.Open(t))
	ctx := context.Background()
	sid := testAlbumStudentA
	pc, err := svc.ResolveContext(ctx, testAlbumParent, testAlbumKG, &sid)
	require.NoError(t, err)
	update := func(id uint64, file, thumb string) {
		t.Helper()
		require.NoError(t, db.Model(&domain.GrowthMedia{}).Where("id = ?", id).Updates(map[string]any{
			"file_url": file, "thumb_url": thumb,
		}).Error)
	}
	for _, origin := range []string{portraitcast.Origin, portraitcast.LegacyOrigin} {
		solo := origin + portraitcast.Path + "D04.jpg"
		group := origin + portraitcast.Path + "D02.jpg"
		update(testAlbumMediaA1, solo, solo)
		update(testAlbumMediaA2, group, group)
		// A reviewed solo cannot broaden the caller’s query scope.
		query := func(school uint64) []uint64 {
			t.Helper()
			var ids []uint64
			require.NoError(t, db.Model(&domain.GrowthMedia{}).Scopes(parentGrowthPhotoScope(pc)).
				Where("kindergarten_id=? AND log_id=?", school, testAlbumLogA).Pluck("id", &ids).Error)
			return ids
		}
		require.Equal(t, []uint64{testAlbumMediaA1}, query(testAlbumKG))
		require.Empty(t, query(testAlbumKG+1))
		update(testAlbumMediaA1, solo, group)
		update(testAlbumMediaA2, group, solo)
		require.Empty(t, query(testAlbumKG))
		update(testAlbumMediaA1, solo, solo)
		// An allowed source must still pass the manual confirmation rule.
		require.NoError(t, rebuildMediaStudents(ctx, db, testAlbumMediaA1, []uint64{}))
		row, e := svc.GrowthFeedDetail(ctx, pc, testAlbumLogA)
		require.NoError(t, e)
		require.Empty(t, row["media"])
	}
}
