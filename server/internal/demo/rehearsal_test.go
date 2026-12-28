package demo

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"gorm.io/gorm"
	"kindergarten-server/internal/config"
	d "kindergarten-server/internal/domain"
	repo "kindergarten-server/internal/repository"
	svc "kindergarten-server/internal/service"
)

// Exercise the same edit service as a teacher. No test confirmation may
// survive the savepoint, including on an existing rehearsal with manual edits.
func checkRehearsalMedia(t *testing.T, tx *gorm.DB, r Roster, k uint64) {
	t.Helper()
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	check(tx.SavePoint("test_rehearsal_media").Error)
	defer func() { check(tx.RollbackTo("test_rehearsal_media").Error) }()
	slots, err := rehearsalSlots(tx, k)
	check(err)
	g := r.Groups[0]
	ctx := context.Background()
	teacher := svc.NewTeacherPortalService(tx, nil, nil, nil, nil, nil, config.FaceConfig{})
	tc, err := teacher.ResolveContext(ctx, g.Teacher, k)
	check(err)
	parent := svc.NewParentPortalService(tx, repo.NewParentRepo(tx), repo.NewUserRoleRepo(tx), repo.NewStudentRepo(tx), repo.NewClassRepo(tx), nil, nil, nil)
	peer, err := parent.ResolveContext(ctx, r.Parent, k, &g.Students[0])
	check(err)
	assertVisible := func(want int) {
		t.Helper()
		n, valid, e := visibleRehearsalImages(tx, r, k, slots)
		check(e)
		if !valid || n != want {
			t.Fatalf("expected %d images, got %d valid=%t", want, n, valid)
		}
	}
	edit := func(i int, ids []uint64) error {
		lid, mid := slots[rehearsalLogSlot(0, 0, i)], slots[fmt.Sprintf("rehab/v1/media/%d", i)]
		var log d.GrowthDailyLog
		check(tx.First(&log, lid).Error)
		if _, err := parent.GrowthFeedDetail(ctx, peer, lid); !errors.Is(err, svc.ErrParentForbidden) {
			t.Fatalf("peer detail result %v", err)
		}
		return teacher.UpdateGrowthLog(ctx, tc, lid, svc.TeacherGrowthInput{Content: log.Content, TargetType: 2, StudentIDs: []uint64{g.Students[i]}, Media: []svc.MediaInput{{ID: mid, StudentIDs: ids}}})
	}
	for i := 1; i <= 2; i++ {
		check(edit(i, []uint64{}))
	}
	assertVisible(0)
	if err := edit(1, []uint64{g.Students[2]}); err == nil {
		t.Fatal("wrong child accepted")
	}
	assertVisible(0)
	check(edit(1, []uint64{g.Students[1]}))
	assertVisible(1)
	check(edit(2, []uint64{g.Students[2]}))
	assertVisible(2)
	check(edit(1, []uint64{}))
	assertVisible(1)
	check(tx.Create(&d.GrowthLogStudent{LogID: slots[rehearsalLogSlot(0, 0, 1)], StudentID: g.Students[2]}).Error)
	ready, e := rehearsalGrowthReady(tx, r, k)
	check(e)
	if ready {
		t.Fatal("extra audience not detected")
	}
}
