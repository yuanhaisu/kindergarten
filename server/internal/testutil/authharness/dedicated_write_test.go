package authharness_test

import (
	"context"
	"testing"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/config"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

type writeActor struct {
	*dmpGarden
	ctx     context.Context
	uid     uint64
	contact *domain.DedicatedContact
}

func newWriteActor(t *testing.T, role string) *writeActor {
	t.Helper()
	h := authharness.New(t)
	g := newDMPLab(t, h).open()
	oid := uniqueOpenID("member")
	u := seedMember(t, h, g.app(role), oid, memberRole{role, g.kg})
	contact := g.member(u.ID, role, "13800000121")
	login := g.login(role, oid)
	claims, err := auth.ParseAccess(h.Secret, login.Token)
	require.NoError(t, err)
	ctx, err := h.Auth.DedicatedRequest(context.Background(), claims)
	require.NoError(t, err)
	return &writeActor{g, ctx, u.ID, contact}
}

func TestDedicatedWriteChecksCurrentAuthority(t *testing.T) {
	for _, cause := range []string{"membership", "suspend", "credential", "identity", "role", "relationship", "teacher", "garden"} {
		t.Run(cause, func(t *testing.T) {
			role := "parent"
			if cause == "teacher" {
				role = "teacher"
			}
			a := newWriteActor(t, role)
			db := a.h.DB
			update := func(tx *gorm.DB, v string) error {
				return tx.WithContext(a.ctx).Model(&domain.User{}).Where("id=?", a.uid).Update("nickname", v).Error
			}
			require.NoError(t, update(db, "allowed"))
			// An older consistent read in the business transaction must not make a
			// later revocation invisible to the final authorization check.
			tx := db.WithContext(a.ctx).Begin()
			require.NoError(t, tx.Error)
			defer tx.Rollback()
			var user domain.User
			require.NoError(t, tx.First(&user, a.uid).Error)
			switch cause {
			case "membership":
				require.NoError(t, db.Model(a.contact).Update("auth_version", 2).Error)
			case "suspend":
				a.act("suspend", role, "")
				a.act("resume", role, "")
			case "credential":
				delete(a.keys, a.app(role))
			case "identity":
				require.NoError(t, db.Model(&domain.UserIdentity{}).Where("user_id=? AND app_id=?", a.uid, a.app(role)).Update("open_id", uniqueOpenID("rebind")).Error)
			case "role":
				require.NoError(t, db.Where("user_id=? AND role=?", a.uid, role).Delete(&domain.UserRole{}).Error)
			case "relationship":
				require.NoError(t, db.Where("user_id=?", a.uid).Delete(&domain.StudentParent{}).Error)
			case "teacher":
				require.NoError(t, db.Model(&domain.TeacherProfile{}).Where("user_id=?", a.uid).Update("status", 2).Error)
			case "garden":
				require.NoError(t, db.Model(a.kg).Update("status", domain.KindergartenStatusSuspended).Error)
			}
			require.Error(t, update(tx, "blocked"))
			require.NoError(t, tx.Rollback().Error)
			require.Error(t, update(db, "blocked"))
			assertRowCount(t, a.h, &domain.User{}, 1, "id=? AND nickname='allowed'", a.uid)
		})
	}
}

func TestDedicatedWriteGuardsRawAndBatch(t *testing.T) {
	a := newWriteActor(t, "teacher")
	h := a.h
	t.Cleanup(func() { h.HardDelete(t, &domain.TeacherMessageRead{}, "user_id=?", a.uid) })
	repo := repository.NewTeacherMessageReadRepo(h.DB)
	first := repository.TeacherMessageKey{Type: "notice", ReferenceID: a.uid}
	next := repository.TeacherMessageKey{Type: "notice", ReferenceID: a.uid + 1}
	ok, err := repo.MarkRead(a.ctx, a.uid, first)
	require.NoError(t, err)
	require.True(t, ok)
	a.act("suspend", "teacher", "")
	_, err = repo.MarkAllRead(a.ctx, a.uid, []repository.TeacherMessageKey{first, next})
	require.Error(t, err)
	require.Error(t, h.DB.WithContext(a.ctx).Where("user_id=?", a.uid).Delete(&domain.TeacherMessageRead{}).Error)
	require.Error(t, h.DB.WithContext(a.ctx).Create(&domain.TeacherMessageRead{UserID: a.uid, MessageType: "notice", ReferenceID: a.uid + 2}).Error)
	assertRowCount(t, h, &domain.TeacherMessageRead{}, 1, "user_id=?", a.uid)
}

func TestDedicatedWriteClassReassignment(t *testing.T) {
	a := newWriteActor(t, "teacher")
	h := a.h
	class := domain.Class{KindergartenID: a.kg.ID, Name: "class"}
	require.NoError(t, h.DB.Create(&class).Error)
	t.Cleanup(func() { h.HardDelete(t, &class, "id=?", class.ID) })
	ct := domain.ClassTeacher{ClassID: class.ID, UserID: a.uid, Title: "head"}
	require.NoError(t, h.DB.Create(&ct).Error)
	t.Cleanup(func() { h.HardDelete(t, &ct, "id=?", ct.ID) })
	p := service.NewTeacherPortalService(h.DB, nil, nil, nil, nil, nil, config.FaceConfig{})
	tc, err := p.ResolveContext(a.ctx, a.uid, a.kg.ID)
	require.NoError(t, err)
	require.Equal(t, class.ID, tc.ClassID)
	require.NoError(t, h.DB.WithContext(a.ctx).Model(&domain.User{}).Where("id=?", a.uid).Update("nickname", "active").Error)
	require.NoError(t, h.DB.Model(&ct).Update("status", 0).Error)
	require.Error(t, h.DB.WithContext(a.ctx).Model(&domain.User{}).Where("id=?", a.uid).Update("nickname", "blocked").Error)
	assertRowCount(t, h, &domain.User{}, 1, "id=? AND nickname='active'", a.uid)
}

func TestDedicatedWriteSelectedChildAndLeave(t *testing.T) {
	a := newWriteActor(t, "parent")
	h := a.h
	db := h.DB
	var first domain.Student
	require.NoError(t, db.Where("kindergarten_id=?", a.kg.ID).First(&first).Error)
	second := seedSupportChild(t, h, a.kg, a.uid, "sibling")
	t.Cleanup(func() { h.HardDelete(t, &domain.LeaveRequest{}, "kindergarten_id=?", a.kg.ID) })
	p := service.NewParentPortalService(db, repository.NewParentRepo(db), repository.NewUserRoleRepo(db), repository.NewStudentRepo(db), repository.NewClassRepo(db), repository.NewPickupRepo(db), repository.NewCalendarRepo(db), repository.NewNoticeRepo(db))
	pc, err := p.ResolveContext(a.ctx, a.uid, a.kg.ID, &first.ID)
	require.NoError(t, err)
	require.Len(t, pc.Students, 2)
	payload := service.ParentLeaveInput{StudentID: first.ID, Reason: "synthetic", StartDate: "2027-03-22", EndDate: "2027-03-23"}
	own, err := p.CreateLeave(a.ctx, pc, payload)
	require.NoError(t, err)
	_, err = p.GetLeave(a.ctx, pc, own["id"].(uint64))
	require.NoError(t, err)
	payload.StudentID = second.ID
	_, err = p.CreateLeave(a.ctx, pc, payload)
	require.ErrorIs(t, err, service.ErrParentForbidden)
	var example domain.LeaveRequest
	require.NoError(t, db.First(&example, own["id"]).Error)
	example.ID = 0
	example.StudentID = second.ID
	example.ClassID = second.ClassID
	require.NoError(t, db.Create(&example).Error)
	_, err = p.GetLeave(a.ctx, pc, example.ID)
	require.ErrorIs(t, err, service.ErrParentNotFound)
	require.ErrorIs(t, p.UpdateLeave(a.ctx, pc, example.ID, payload), service.ErrParentNotFound)
	require.ErrorIs(t, p.CancelLeave(a.ctx, pc, example.ID), service.ErrParentNotFound)
	list, err := p.ListLeaves(a.ctx, pc, "", 1, 20)
	require.NoError(t, err)
	require.EqualValues(t, 1, list["total"])
	require.EqualValues(t, 1, list["stats"].(map[string]int64)["all"])
	require.NoError(t, db.Where("student_id=? AND user_id=?", first.ID, a.uid).Delete(&domain.StudentParent{}).Error)
	payload.StudentID = first.ID
	_, err = p.CreateLeave(a.ctx, pc, payload)
	require.Error(t, err, "the sibling link must not authorize a second application for the removed child")
	_, err = p.GetLeave(a.ctx, pc, own["id"].(uint64))
	require.ErrorIs(t, err, service.ErrParentNotFound)
}

func TestDedicatedWriteLateDenialReturnsUnauthorized(t *testing.T) {
	h := authharness.New(t)
	g := newDMPLab(t, h).open()
	oid := uniqueOpenID("late")
	u := seedMember(t, h, g.app("parent"), oid, memberRole{"parent", g.kg})
	contact := g.member(u.ID, "parent", "13800000031")
	session := g.login("parent", oid)
	const hook = "dmp_test:late_revoke"
	fired := false
	require.NoError(t, h.DB.Callback().Query().Before("gorm:query").Register(hook, func(q *gorm.DB) {
		_, locked := q.Statement.Clauses["FOR"]
		_, garden := q.Statement.Dest.(*domain.Kindergarten)
		if fired || !locked || !garden {
			return
		}
		fired = true
		require.NoError(t, h.DB.Model(contact).Update("auth_version", 2).Error)
	}))
	defer func() { require.NoError(t, h.DB.Callback().Query().Remove(hook)) }()
	r := h.Do(t, "PUT", "/api/v1/common/user/profile", session.Token, []byte(`{"nickname":"late-write"}`))
	require.True(t, fired)
	assertRowCount(t, h, &domain.User{}, 0, "id=? AND nickname='late-write'", u.ID)
	assertNoDedicatedProfile(t, h.DB, u.ID)
	require.Equal(t, 401, r.Status, string(r.Body))
	require.Contains(t, string(r.Body), `"code":40100`)
	require.Contains(t, string(r.Body), `"data":null`)
}

func assertNoDedicatedProfile(t *testing.T, db *gorm.DB, uid uint64) {
	t.Helper()
	var rows int64
	require.NoError(t, db.Table("dedicated_user_profiles").Where("user_id=?", uid).Count(&rows).Error)
	require.Zero(t, rows)
}

func TestDedicatedWriteLosingCredentialsDuringProfileReturnsUnavailable(t *testing.T) {
	h := authharness.New(t)
	g := newDMPLab(t, h).open()
	oid := uniqueOpenID("lateprofile")
	u := seedMember(t, h, g.app("parent"), oid, memberRole{"parent", g.kg})
	g.member(u.ID, "parent", "13800000032")
	session := g.login("parent", oid)
	const hook = "dmp_test:profile_credential_removed"
	fired := false
	require.NoError(t, h.DB.Callback().Create().Before("kindergarten:dedicated_write").Register(hook, func(q *gorm.DB) {
		if !fired && q.Statement.Table == "dedicated_user_profiles" {
			fired = true
			delete(g.keys, g.app("parent"))
		}
	}))
	defer func() { require.NoError(t, h.DB.Callback().Create().Remove(hook)) }()
	r := h.Do(t, "PUT", "/api/v1/common/user/profile", session.Token, []byte(`{"nickname":"stale-profile"}`))
	require.True(t, fired)
	assertRowCount(t, h, &domain.User{}, 0, "id=? AND nickname='stale-profile'", u.ID)
	assertNoDedicatedProfile(t, h.DB, u.ID)
	require.Equal(t, 503, r.Status, string(r.Body))
	require.Contains(t, string(r.Body), `"code":50300`)
	require.Contains(t, string(r.Body), `"data":null`)
}
