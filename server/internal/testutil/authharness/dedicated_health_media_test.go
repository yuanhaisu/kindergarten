package authharness_test

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
)

func (lab *businessLab) changeHealthField(t *testing.T, model any, id uint64, field string, before, after any) {
	t.Helper()
	set := func(value any) {
		r := lab.h.DB.Model(model).Where("id=?", id).Update(field, value)
		require.NoError(t, r.Error)
		require.EqualValues(t, 1, r.RowsAffected)
	}
	set(after)
	t.Cleanup(func() { set(before) })
}

func TestDedicatedHealthMediaPhoto(t *testing.T) {
	lab := newBusinessLab(t)
	g, other := lab.bindPair(uniqueOpenID("health-photo"))
	h := lab.h
	db := h.DB
	svc := service.NewStudentService(db, repository.NewStudentRepo(db), repository.NewClassRepo(db),
		repository.NewUserRepo(db), repository.NewUserRoleRepo(db), repository.NewKindergartenRepo(db), repository.NewOperationLogRepo(db))
	t.Cleanup(func() {
		h.HardDelete(t, &domain.OperationLog{}, "kindergarten_id=? AND module='students' AND target_type='student' AND target_id=?", g.kg.ID, g.child.ID)
	})
	path, key := g.pendingHealthPhoto(t)
	otherPath, otherKey := other.pendingHealthPhoto(t)
	var baseline service.HealthCheckDetail
	start := time.Now()
	expectBusiness(t, h.Get(t, path, g.teacher.Token), 200, &baseline)
	requireHealthPhoto(t, baseline, key, domain.HealthCheckPending, start)

	checkStale := func(t *testing.T, status int, change func()) {
		t.Helper()
		lab.beforeMedia = func() {
			lab.beforeMedia = nil
			change()
		}
		t.Cleanup(func() { lab.beforeMedia = nil })
		var stale service.HealthCheckDetail
		expectBusiness(t, h.Get(t, path, g.teacher.Token), status, &stale)
		require.Nil(t, lab.beforeMedia, "the roster must change between reading and signing")
		if status == 200 {
			require.Len(t, stale.Media, 1)
			require.True(t, stale.Media[0].FileURL == "" && stale.Media[0].ThumbURL == "", "stale health photo must have neither signed URLs nor raw keys")
		}
		expectBusiness(t, h.Get(t, path, g.teacher.Token), 404, nil)
		var unaffected service.HealthCheckDetail
		start := time.Now()
		expectBusiness(t, h.Get(t, otherPath, other.teacher.Token), 200, &unaffected)
		requireHealthPhoto(t, unaffected, otherKey, domain.HealthCheckPending, start)
	}
	for _, tc := range []struct {
		name   string
		status int8
	}{{"graduated", 2}, {"withdrawn", 3}} {
		t.Run(tc.name, func(t *testing.T) {
			set := func(status int8) {
				t.Helper()
				_, err := svc.UpdateStudentStatus(context.Background(), g.kg.ID, 1, g.child.ID, service.UpdateStudentStatusReq{Status: status}, "", "")
				require.NoError(t, err)
			}
			checkStale(t, 200, func() {
				set(tc.status)
				t.Cleanup(func() { set(1) })
			})
		})
	}
	t.Run("inactive-class", func(t *testing.T) {
		checkStale(t, 200, func() { lab.changeHealthField(t, &domain.Class{}, g.child.ClassID, "status", 1, 0) })
	})
	peer := seedSupportChild(t, h, g.kg, g.parentID, "another-assigned-class")
	link := &domain.ClassTeacher{ClassID: peer.ClassID, UserID: g.teacherID, Title: domain.TeacherTitleHead, Status: 1}
	require.NoError(t, db.Create(link).Error)
	t.Cleanup(func() { h.HardDelete(t, link, "id=?", link.ID) })
	t.Run("transferred", func(t *testing.T) {
		move := func(class uint64) {
			t.Helper()
			_, err := svc.UpdateStudent(context.Background(), g.kg.ID, 1, g.child.ID, service.UpdateStudentReq{Name: g.child.Name, ClassID: class}, "", "")
			require.NoError(t, err)
		}
		checkStale(t, 200, func() {
			move(peer.ClassID)
			t.Cleanup(func() { move(g.child.ClassID) })
		})
	})
	t.Run("lost-assignment", func(t *testing.T) {
		var original domain.ClassTeacher
		require.NoError(t, db.Where("class_id=? AND user_id=?", g.child.ClassID, g.teacherID).Take(&original).Error)
		checkStale(t, 403, func() { lab.changeHealthField(t, &domain.ClassTeacher{}, original.ID, "status", 1, 2) })
	})
}

func (f *privateMediaFixture) setHealthAvatar(t *testing.T, child *domain.Student) *service.UploadResult {
	t.Helper()
	claims, err := auth.ParseAccess(f.h.Secret, f.parentLogin.Token)
	require.NoError(t, err)
	ctx, err := f.h.Auth.DedicatedRequest(context.Background(), claims)
	require.NoError(t, err)
	pc, err := f.parent.ResolveStudentProfileContext(ctx, f.pc.UserID, f.garden.kg.ID, &child.ID)
	require.NoError(t, err)
	avatar := f.upload(t, "parent", "avatar")
	_, err = f.parent.UpdateStudentProfile(ctx, pc, map[string]any{"avatar": avatar.FileURL})
	require.NoError(t, err)
	return avatar
}

func TestDedicatedHealthMediaQueue(t *testing.T) {
	lab := newBusinessLab(t)
	f := privateMediaInGarden(t, lab.open())
	h, kg := f.h, f.garden.kg
	_, err := h.Auth.RecordConsent(f.teacherCtx, f.tc.UserID, service.CurrentPrivacyPolicyVersion, "teacher", "", "")
	require.NoError(t, err)
	t.Cleanup(func() {
		require.NoError(t, h.DB.Exec("DELETE FROM miniapp_consents WHERE actor_id=? AND kindergarten_id=?", f.tc.UserID, kg.ID).Error)
	})
	first := f.pc.CurrentStudent
	second := seedSupportChild(t, h, kg, f.pc.UserID, "other-class")
	assigned := &domain.ClassTeacher{ClassID: second.ClassID, UserID: f.tc.UserID, Title: domain.TeacherTitleHead, Status: 1}
	require.NoError(t, h.DB.Create(assigned).Error)
	t.Cleanup(func() { h.HardDelete(t, assigned, "id=?", assigned.ID) })
	a, b := f.setHealthAvatar(t, first), f.setHealthAvatar(t, second)
	day := time.Date(2026, 12, 1, 12, 0, 0, 0, time.Local)
	drop := func(child *domain.Student) uint64 {
		rec := &domain.PickupRecord{KindergartenID: kg.ID, ClassID: child.ClassID, StudentID: child.ID,
			Date: day, Type: domain.PickupTypeDropOff, Method: domain.PickupMethodManual, OperatorID: f.tc.UserID, RecordedAt: day}
		require.NoError(t, h.DB.Create(rec).Error)
		t.Cleanup(func() { h.HardDelete(t, rec, "id=?", rec.ID) })
		return rec.ID
	}
	firstDrop, secondDrop := drop(first), drop(second)
	// One row has no check yet. The other check ID is a different child's ID.
	check := &domain.MorningHealthCheck{KindergartenID: kg.ID, ClassID: second.ClassID, StudentID: second.ID, PickupRecordID: secondDrop, Date: day.Format("2006-01-02")}
	check.ID = first.ID
	require.NoError(t, h.DB.Create(check).Error)
	t.Cleanup(func() { h.HardDelete(t, check, "id=?", check.ID) })
	const path = "/api/v1/doctor/health/queue?date=2026-12-01"
	queue := func(t *testing.T, filter string) map[uint64]service.HealthCheckQueueItem {
		t.Helper()
		var got service.HealthCheckQueueResult
		expectBusiness(t, h.Get(t, path+filter, f.teacherLogin.Token), 200, &got)
		rows := make(map[uint64]service.HealthCheckQueueItem)
		for _, row := range got.List {
			rows[row.StudentID] = row
		}
		require.Len(t, rows, len(got.List))
		return rows
	}
	t.Run("two-classes", func(t *testing.T) {
		start := time.Now()
		rows := queue(t, "")
		require.Len(t, rows, 2)
		require.Zero(t, rows[first.ID].ID)
		require.Equal(t, firstDrop, rows[first.ID].PickupRecordID)
		require.Equal(t, first.ID, rows[second.ID].ID)
		require.Equal(t, secondDrop, rows[second.ID].PickupRecordID)
		growthPhotoExpiry(t, rows[first.ID].Avatar, a.FileURL, "", start, time.Now())
		growthPhotoExpiry(t, rows[second.ID].Avatar, b.FileURL, "", start, time.Now())
	})
	t.Run("class-filter", func(t *testing.T) {
		start := time.Now()
		rows := queue(t, fmt.Sprintf("&class_id=%d", second.ClassID))
		require.Len(t, rows, 1)
		growthPhotoExpiry(t, rows[second.ID].Avatar, b.FileURL, "", start, time.Now())
	})

	// Mutations after queue selection must redact only the affected row.
	redacted := func(t *testing.T, change func()) {
		t.Helper()
		if change != nil {
			lab.beforeMedia = func() { lab.beforeMedia = nil; change() }
			t.Cleanup(func() { lab.beforeMedia = nil })
		}
		start := time.Now()
		rows := queue(t, "")
		require.Nil(t, lab.beforeMedia)
		require.Len(t, rows, 2)
		require.Equal(t, secondDrop, rows[second.ID].PickupRecordID)
		require.True(t, rows[second.ID].Avatar == "", "unavailable avatar must not expose a URL or a key")
		growthPhotoExpiry(t, rows[first.ID].Avatar, a.FileURL, "", start, time.Now())
	}
	for _, tc := range []struct {
		name     string
		model    any
		id       uint64
		field    string
		old, new any
	}{
		{"graduated", &domain.Student{}, second.ID, "status", 1, 2},
		{"transfer-to-another-assigned-class", &domain.Student{}, second.ID, "class_id", second.ClassID, first.ClassID},
		{"avatar-replaced", &domain.Student{}, second.ID, "avatar", b.FileURL, a.FileURL},
		{"inactive-class", &domain.Class{}, second.ClassID, "status", 1, 0},
		{"lost-assignment", &domain.ClassTeacher{}, assigned.ID, "status", 1, 2},
		{"dropoff-changed", &domain.PickupRecord{}, secondDrop, "student_id", second.ID, first.ID},
	} {
		t.Run(tc.name, func(t *testing.T) {
			redacted(t, func() { lab.changeHealthField(t, tc.model, tc.id, tc.field, tc.old, tc.new) })
		})
	}
	t.Run("missing-upload-source", func(t *testing.T) {
		var file domain.File
		require.NoError(t, h.DB.First(&file, b.ID).Error)
		redacted(t, func() {
			lab.changeHealthField(t, &domain.File{}, b.ID, "source_identity_id", file.SourceIdentityID, nil)
		})
	})
	other := privateMediaInGarden(t, lab.open())
	t.Run("other-garden", func(t *testing.T) {
		foreign := other.setHealthAvatar(t, other.pc.CurrentStudent)
		lab.changeHealthField(t, &domain.Student{}, second.ID, "avatar", b.FileURL, foreign.FileURL)
		redacted(t, nil)
	})
	t.Run("other-business", func(t *testing.T) {
		attachment := f.upload(t, "parent", "leave")
		lab.changeHealthField(t, &domain.Student{}, second.ID, "avatar", b.FileURL, attachment.FileURL)
		redacted(t, nil)
	})
	t.Run("teacher-profile-is-not-child-avatar", func(t *testing.T) {
		own := f.upload(t, "teacher", "avatar")
		_, err := h.Auth.UpdateAvatar(f.teacherCtx, f.tc.UserID, own.FileURL)
		require.NoError(t, err)
		t.Cleanup(func() {
			require.NoError(t, h.DB.Exec("DELETE FROM dedicated_user_profiles WHERE user_id=? AND kindergarten_id=?", f.tc.UserID, kg.ID).Error)
		})
		lab.changeHealthField(t, &domain.Student{}, second.ID, "avatar", b.FileURL, own.FileURL)
		redacted(t, nil)
	})
}
