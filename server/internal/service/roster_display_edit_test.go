package service

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin/binding"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
)

func rosterTestLabel(name string) *string { return &name }

// Exercise the same JSON validation as the admin endpoint. Missing and
// null names stay invalid. An explicit empty echo has contextual meaning.
func TestAdminRosterDisplayHistoricalEdits(t *testing.T) {
	f := setupContacts(t)
	ctx, db, kg, admin := f.ctx, f.db, f.kgA.ID, f.actor.AdminUserID
	require.NoError(t, db.Model(&domain.UserRole{}).Where("kindergarten_id=? AND user_id=? AND role='admin'", kg, admin).Update("admin_role", "super_admin").Error)
	const phone = "13000000457"
	teacher, err := f.teachers.CreateTeacher(ctx, kg, admin, teacherForm(f.classA.ID, phone), "", "")
	require.NoError(t, err)
	child, err := f.students.CreateStudent(ctx, kg, admin, studentForm(f.classA.ID, "child", phone), "", "")
	require.NoError(t, err)
	parent, err := f.repo.FindByPhone(ctx, kg, "parent", phone, false)
	require.NoError(t, err)
	require.NotNil(t, parent)
	user := parent.UserID
	parse := func(value any, include bool) (UpdateParentReq, error) {
		body := map[string]any{"student_bindings": []studentBindingItem{{StudentID: child.ID, Relation: string(domain.RelationFather), IsPrimary: true}}}
		if include {
			body["nickname"] = value
		}
		data, err := json.Marshal(body)
		require.NoError(t, err)
		var req UpdateParentReq
		err = binding.JSON.Bind(httptest.NewRequest("PUT", "/", strings.NewReader(string(data))), &req)
		return req, err
	}
	_, err = parse(nil, false)
	require.Error(t, err)
	_, err = parse(nil, true)
	require.Error(t, err)
	var revision *uint64
	edit := func(label string) error {
		req, err := parse(label, true)
		if err != nil {
			return err
		}
		req.AuthVersion = revision
		_, err = f.parents.UpdateParent(ctx, kg, admin, user, req, "", "")
		return err
	}
	save := func(label string, gender int) error {
		_, err := f.teachers.UpdateTeacher(ctx, kg, admin, teacher.ID, UpdateTeacherReq{Nickname: label, Gender: gender, Education: "本园"}, "", "")
		return err
	}
	require.NoError(t, edit("本园家长"))
	require.NoError(t, save("本园教师", 1))
	read := func(t *testing.T, id uint64) domain.User {
		t.Helper()
		var account domain.User
		require.NoError(t, db.First(&account, id).Error)
		return account
	}
	require.Equal(t, "本园家长", read(t, user).Nickname)
	require.Equal(t, "本园教师", read(t, teacher.ID).Nickname)
	t.Run("dedicated-no-clearing", func(t *testing.T) {
		require.Error(t, edit(""))
		require.Equal(t, "本园家长", read(t, user).Nickname)
	})
	for _, role := range []domain.UserRole{
		{UserID: teacher.ID, KindergartenID: &f.kgB.ID, Role: "teacher"},
		{UserID: user, KindergartenID: &f.kgB.ID, Role: "parent"},
	} {
		require.NoError(t, db.Create(&role).Error)
		require.NoError(t, db.Delete(&role).Error)
	}
	require.NoError(t, save("Sample teacher", 0))
	require.NoError(t, edit("Guardian"))
	t.Run("teacher-history", func(t *testing.T) {
		require.ErrorIs(t, save("不能修改", 0), ErrDedicatedContactReview)
		require.Equal(t, "本园教师", read(t, teacher.ID).Nickname)
	})
	t.Run("teacher-gender", func(t *testing.T) {
		require.ErrorIs(t, save("Sample teacher", 2), ErrDedicatedContactReview)
		require.EqualValues(t, 1, read(t, teacher.ID).Gender)
	})
	t.Run("parent-history", func(t *testing.T) {
		require.ErrorIs(t, edit("不能修改"), ErrDedicatedContactReview)
		require.Equal(t, "本园家长", read(t, user).Nickname)
	})
	t.Run("empty-echo", func(t *testing.T) {
		require.NoError(t, db.Model(&domain.ParentProfile{}).Where("user_id=? AND kindergarten_id=?", user, kg).Update("real_name", "").Error)
		require.NoError(t, db.Create(&domain.UserRole{UserID: user, KindergartenID: &f.kgB.ID, Role: "parent"}).Error)
		require.NoError(t, db.Model(&domain.StudentParent{}).Where("user_id=? AND student_id=?", user, child.ID).Update("relation", domain.RelationMother).Error)
		before, err := f.parents.GetParent(ctx, kg, user)
		require.NoError(t, err)
		require.Empty(t, before.Nickname)
		require.ErrorIs(t, edit(""), ErrDedicatedContactChanged)
		revision = &before.Contact.AuthVersion
		require.NoError(t, edit(""))
		revision = nil
		var link domain.StudentParent
		require.NoError(t, db.Where("user_id=? AND student_id=?", user, child.ID).First(&link).Error)
		require.Equal(t, domain.RelationFather, link.Relation)
		require.Equal(t, "本园家长", read(t, user).Nickname)
		require.ErrorIs(t, edit("本园家长"), ErrDedicatedContactReview)
	})
	t.Run("shared-required", func(t *testing.T) {
		require.NoError(t, db.Model(&f.kgA).Update("app_channel", domain.AppChannelShared).Error)
		require.Error(t, edit(""))
	})
}
