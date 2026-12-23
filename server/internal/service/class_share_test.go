package service

import (
	"context"
	"github.com/stretchr/testify/require"
	"kindergarten-server/internal/domain"
	"testing"
	"time"
)

func TestClassShareChoice(t *testing.T) {
	f := newPCALFixture(t)
	ctx := context.Background()
	sid := testPCALStudentE
	status := func(pc *ParentPortalContext) classShareState {
		data, err := f.svc.GetSettings(ctx, pc)
		require.NoError(t, err)
		for _, s := range data["class_share"].([]classShareState) {
			if s.StudentID == sid {
				return s
			}
		}
		t.Fatal("missing child")
		return classShareState{}
	}
	choice := func(pc *ParentPortalContext, yes bool, rev string) error {
		return f.svc.UpdateSettings(ctx, pc, map[string]any{"class_share": map[string]any{"student_id": float64(sid), "allowed": yes, "revision": rev}})
	}
	start := status(f.pcE1)
	require.False(t, start.Allowed)
	require.Error(t, choice(f.pcA, true, start.Revision))
	require.NoError(t, choice(f.pcE1, true, start.Revision))
	require.False(t, status(f.pcE1).Effective)
	require.NoError(t, choice(f.pcE2, true, status(f.pcE2).Revision))
	require.True(t, status(f.pcE1).Effective)
	// Replicated historical defaults and old photographs are not authorization.
	detail, err := f.svc.GetClassAlbum(ctx, f.pcA, testPCALAlbumMain, ParentAlbumScopeAll)
	require.NoError(t, err)
	require.NotContains(t, pcalDetailPhotoIDs(t, detail), pcalMainPhoto(7))
	time.Sleep(5 * time.Millisecond)
	require.NoError(t, f.db.Model(&domain.AlbumPhoto{}).Where("id = ?", pcalMainPhoto(7)).Updates(map[string]any{"subjects_confirmed": true, "first_published_at": time.Now()}).Error)
	visible := func() []uint64 {
		d, e := f.svc.GetClassAlbum(ctx, f.pcA, testPCALAlbumMain, ParentAlbumScopeAll)
		require.NoError(t, e)
		return pcalDetailPhotoIDs(t, d)
	}
	require.Contains(t, visible(), pcalMainPhoto(7))
	require.NoError(t, choice(f.pcE1, false, status(f.pcE1).Revision))
	require.False(t, status(f.pcE2).Effective)
	require.NotContains(t, visible(), pcalMainPhoto(7))
	require.Error(t, choice(f.pcE1, true, start.Revision))

	time.Sleep(5 * time.Millisecond)
	require.NoError(t, choice(f.pcE1, true, status(f.pcE1).Revision))
	require.True(t, status(f.pcE2).Effective)
	require.NotContains(t, visible(), pcalMainPhoto(7), "renewal must not unlock earlier photos")
}

func TestClassShareGroupBoundaries(t *testing.T) {
	now := time.Now()
	child := &domain.Student{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: 1}}, ClassID: 9, Status: 1}
	group := domain.AlbumPhoto{BaseModel: domain.BaseModel{ID: 7}, SubjectsConfirmed: true, FirstPublishedAt: &now}
	links := map[uint64][]uint64{7: {1, 2}}
	yes := sharePermission{all: true, classID: 9, since: now.Add(-time.Hour)}
	g := map[uint64]sharePermission{1: yes, 2: yes}
	visible := func() []domain.AlbumPhoto {
		return visibleClassPhotos([]domain.AlbumPhoto{group}, links, g, child, 9, ParentAlbumScopeMine)
	}
	require.Len(t, visible(), 1)
	for _, no := range []sharePermission{{}, {all: false, classID: 9}, {all: true, classID: 10}, {all: true, classID: 9, since: now}} {
		g[2] = no
		require.Empty(t, visible())
	}
	g[2] = yes
	group.SubjectsConfirmed = false
	require.Empty(t, visible())
	links[7] = []uint64{1}
	require.Empty(t, visible())
	group.SubjectsConfirmed = true
	group.FirstPublishedAt = nil
	require.Len(t, visible(), 1)
	links[7] = nil
	require.Empty(t, visible())
}
