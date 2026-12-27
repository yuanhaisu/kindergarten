package service

import (
	"context"
	"testing"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/testutil/testdb"
)

func TestGrowthMediaOnlyManualSoloAcrossParentViews(t *testing.T) {
	db, svc := setupAlbumFixtureInDB(t, testdb.Open(t))
	ctx := context.Background()
	a, b := testAlbumStudentA, testAlbumStudentB
	pc, err := svc.ResolveContext(ctx, testAlbumParent, testAlbumKG, &a)
	require.NoError(t, err)
	require.NoError(t, db.Model(&domain.Student{}).Where("id = ?", b).Update("class_id", testAlbumClassA).Error)
	require.NoError(t, db.Create(&domain.GrowthLogStudent{LogID: testAlbumLogAInd, StudentID: b}).Error)
	confirmed, pending, rejected := domain.MediaStudentStatusConfirmed, domain.MediaStudentStatusSuggested, domain.MediaStudentStatusRejected
	for _, tc := range []struct {
		name   string
		id     uint64
		status *int8
		auto   bool
		second *int8
		show   bool
	}{
		{"missing", 0, nil, false, nil, false},
		{"legacy", a, nil, false, nil, false},
		{"other", b, &confirmed, false, nil, false},
		{"group", a, &confirmed, false, &confirmed, false},
		{"uncertain", a, &confirmed, false, &pending, false},
		{"suggestion", a, &pending, true, nil, false},
		{"automatic", a, &confirmed, true, nil, false},
		{"rejected", a, &rejected, false, nil, false},
		{"unknown-source", a, &confirmed, false, nil, false},
		{"solo", a, &confirmed, false, nil, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			for _, mid := range []uint64{testAlbumMediaA1, testAlbumMediaAInd} {
				require.NoError(t, db.Unscoped().Where("media_id = ?", mid).Delete(&domain.GrowthMediaStudent{}).Error)
				if tc.show {
					require.NoError(t, db.Transaction(func(tx *gorm.DB) error { return rebuildMediaStudents(ctx, tx, mid, []uint64{a}) }))
				} else if tc.id != 0 {
					require.NoError(t, db.Create(&domain.GrowthMediaStudent{MediaID: mid, StudentID: tc.id, Status: tc.status, IsAuto: tc.auto, ManualConfirmed: tc.name != "unknown-source"}).Error)
				}
				if tc.second != nil {
					require.NoError(t, db.Create(&domain.GrowthMediaStudent{MediaID: mid, StudentID: b, Status: tc.second}).Error)
				}
			}
			check := func(item map[string]any) {
				require.NotEmpty(t, item["content"])
				media := item["media"].([]feedMediaItem)
				if !tc.show {
					require.Empty(t, media)
					return
				}
				require.Len(t, media, 1)
				require.Equal(t, []uint64{a}, media[0].StudentIDs)
				require.NotEmpty(t, media[0].FileURL)
			}
			for _, id := range []uint64{testAlbumLogA, testAlbumLogAInd} {
				d, e := svc.GrowthFeedDetail(ctx, pc, id)
				require.NoError(t, e)
				check(d)
			}
			feed, e := svc.ListGrowthFeed(ctx, pc, &a, 2026, 3, 1, 20)
			require.NoError(t, e)
			items := feed["list"].([]map[string]any)
			require.Len(t, items, 2)
			for _, item := range items {
				check(item)
			}
			album, e := svc.ListGrowthMedia(ctx, pc, 2026, 3)
			require.NoError(t, e)
			ids := albumMediaIDs(t, albumGroups(t, album))
			if tc.show {
				require.ElementsMatch(t, []uint64{testAlbumMediaA1, testAlbumMediaAInd}, ids)
			} else {
				require.Empty(t, ids)
			}
		})
	}
}

func TestGrowthMediaUnboundDuringRequest(t *testing.T) {
	db, svc := setupAlbumFixtureInDB(t, testdb.Open(t))
	ctx := context.Background()
	a := testAlbumStudentA
	pc, err := svc.ResolveContext(ctx, testAlbumParent, testAlbumKG, &a)
	require.NoError(t, err)
	before, err := svc.GrowthFeedDetail(ctx, pc, testAlbumLogAInd)
	require.NoError(t, err)
	require.Len(t, before["media"], 1)
	require.NoError(t, db.Where("student_id = ? AND user_id = ?", a, testAlbumParent).Delete(&domain.StudentParent{}).Error)
	after, err := svc.GrowthFeedDetail(ctx, pc, testAlbumLogAInd)
	require.ErrorIs(t, err, ErrParentForbidden)
	require.Nil(t, after, "解绑后媒体和正文都不能返回")
}
