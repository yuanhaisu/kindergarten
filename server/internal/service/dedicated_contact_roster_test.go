package service

import (
	"testing"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

func TestDedicatedContactPortalRoster(t *testing.T) {
	f := setupContacts(t)
	kg := f.kgA.ID
	admin := f.actor.AdminUserID
	teacher, err := f.teachers.CreateTeacher(f.ctx, kg, admin, teacherForm(f.classA.ID, "13000000120"), "", "")
	require.NoError(t, err)
	child, err := f.students.CreateStudent(f.ctx, kg, admin, studentForm(f.classA.ID, "contact child", "13000000121"), "", "")
	require.NoError(t, err)
	p, err := f.repo.FindByPhone(f.ctx, kg, "parent", "13000000121", false)
	require.NoError(t, err)
	require.NotNil(t, p)
	// The same legacy id can have a different global number and a number
	// registered in another garden. Neither may reach this class.
	for uid, phone := range map[uint64]string{teacher.ID: "13000000122", p.UserID: "13000000123"} {
		require.NoError(t, f.db.Model(&domain.User{}).Where("id=?", uid).Update("phone", phone).Error)
	}
	require.NoError(t, f.repo.Store(f.ctx, &domain.DedicatedContact{KindergartenID: f.kgB.ID, Role: "parent", UserID: p.UserID, Phone: "13000000124", Active: true, Confirmed: true}))
	var student domain.Student
	require.NoError(t, f.db.First(&student, child.ID).Error)
	pc := &ParentPortalContext{UserID: p.UserID, KindergartenID: kg, Class: &f.classA, CurrentStudent: &student}
	pp := &ParentPortalService{db: f.db, students: repository.NewStudentRepo(f.db)}
	tp := &TeacherPortalService{db: f.db}
	readTeacherPhone := func() string {
		t.Helper()
		info, err := pp.ClassInfo(f.ctx, pc)
		require.NoError(t, err)
		rows := info["teachers"].([]map[string]any)
		require.Len(t, rows, 1)
		return rows[0]["phone"].(string)
	}
	readParentPhone := func() string {
		t.Helper()
		info, err := pp.GetStudentProfile(f.ctx, pc)
		require.NoError(t, err)
		require.Equal(t, "ok", info["contacts_status"])
		rows := info["parents"].([]map[string]any)
		require.Len(t, rows, 1)
		return rows[0]["phone"].(string)
	}
	roster := func() map[string]any {
		t.Helper()
		rows, err := tp.classStudentParents(f.ctx, kg, student.ID)
		require.NoError(t, err)
		require.Len(t, rows, 1)
		return rows[0]
	}
	require.Equal(t, "130****0120", readTeacherPhone())
	require.Equal(t, "130****0121", readParentPhone())
	require.Equal(t, "130****0121", roster()["phone"])
	setting := domain.ParentSetting{KindergartenID: kg, UserID: p.UserID}
	require.NoError(t, f.db.Create(&setting).Error)
	require.NoError(t, f.db.Model(&setting).Update("show_phone_to_teacher", false).Error)
	require.NotContains(t, roster(), "phone")
	require.Equal(t, "130****0121", readParentPhone())
	require.NoError(t, f.db.Model(&setting).Update("show_phone_to_teacher", true).Error)

	// A pending review does not authorize any disclosure. Deleted local
	// profiles are also ineligible even if the registry is stale.
	p.Confirmed = false
	require.NoError(t, f.repo.Store(f.ctx, p))
	require.Empty(t, readParentPhone())
	require.NotContains(t, roster(), "phone")
	require.NoError(t, f.db.Where("user_id=? AND kindergarten_id=?", teacher.ID, kg).Delete(&domain.TeacherProfile{}).Error)
	require.Empty(t, readTeacherPhone())
	p.Confirmed = true
	require.NoError(t, f.repo.Store(f.ctx, p))
	require.NoError(t, f.db.Where("user_id=? AND kindergarten_id=? AND role='parent'", p.UserID, kg).Delete(&domain.UserRole{}).Error)
	require.Empty(t, readParentPhone())
	require.NotContains(t, roster(), "phone")
	require.NoError(t, f.db.Where("kindergarten_id=?", kg).Delete(&domain.DedicatedContact{}).Error)
	require.Empty(t, readTeacherPhone())
	require.Empty(t, readParentPhone())
	require.NotContains(t, roster(), "phone")

	foreign := *pc
	foreign.KindergartenID = f.kgB.ID
	_, err = pp.ClassInfo(f.ctx, &foreign)
	require.ErrorIs(t, err, ErrParentInvalidParams)
	_, err = pp.GetStudentProfile(f.ctx, &foreign)
	require.ErrorIs(t, err, ErrParentInvalidParams)
	rows, err := tp.classStudentParents(f.ctx, f.kgB.ID, student.ID)
	require.NoError(t, err)
	require.Empty(t, rows)
}

func TestDedicatedPortalChannelMatch(t *testing.T) {
	f := setupContacts(t)
	m := miniSession{app: LiveMiniapp{KindergartenID: f.kgA.ID}}
	ctx := m.context(f.ctx)
	roster, err := loadPortalRoster(ctx, f.db, f.kgA.ID, domain.ClientRoleParent, nil)
	require.NoError(t, err)
	require.NotNil(t, roster)
	_, err = loadPortalRoster(ctx, f.db, f.kgB.ID, domain.ClientRoleParent, nil)
	require.ErrorIs(t, err, ErrTokenRevoked)

	// An in-flight dedicated request must not read shared contact fields.
	require.NoError(t, f.db.Model(&f.kgA).Update("app_channel", domain.AppChannelShared).Error)
	_, err = loadPortalRoster(ctx, f.db, f.kgA.ID, domain.ClientRoleParent, nil)
	require.ErrorIs(t, err, ErrTokenRevoked)
	roster, err = loadPortalRoster(f.ctx, f.db, f.kgA.ID, domain.ClientRoleParent, nil)
	require.NoError(t, err)
	require.Nil(t, roster)
}
