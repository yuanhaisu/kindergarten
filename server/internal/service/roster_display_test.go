package service

import (
	"testing"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/pkg/pagination"
	"kindergarten-server/pkg/redact"
)

// A legitimate same-role member can have a shared login and a different
// business name in this garden. Neither the account nor any personal alias
// should become the label, search term or audit name on the dedicated side.
func TestAdminRosterDisplayUsesLocalArchive(t *testing.T) {
	f := setupContacts(t)
	ctx, db, kg, admin := f.ctx, f.db, f.kgA.ID, f.actor.AdminUserID
	require.NoError(t, db.Model(&domain.UserRole{}).Where("kindergarten_id=? AND user_id=? AND role='admin'", kg, admin).Update("admin_role", "super_admin").Error)
	shared := domain.Kindergarten{Name: "Shared sample", AppChannel: domain.AppChannelShared}
	require.NoError(t, db.Create(&shared).Error)
	const phone = "13000000452"
	teacher, err := f.teachers.CreateTeacher(ctx, kg, admin, teacherForm(f.classA.ID, phone), "", "")
	require.NoError(t, err)
	child, err := f.students.CreateStudent(ctx, kg, admin, studentForm(f.classA.ID, "Child", phone), "", "")
	require.NoError(t, err)
	parent, err := f.repo.FindByPhone(ctx, kg, "parent", phone, false)
	require.NoError(t, err)
	require.NotNil(t, parent)
	members := []struct {
		role  string
		id    uint64
		local string
	}{{"teacher", teacher.ID, "Sample teacher"}, {"parent", parent.UserID, "Guardian"}}
	const sharedName = "ForeignAccountAlias"
	const avatar = "https://synthetic.qlogo.cn/avatar/test.png"
	for _, m := range members {
		require.NoError(t, db.Create(&domain.UserRole{UserID: m.id, Role: m.role, KindergartenID: &shared.ID}).Error)
		require.NoError(t, db.Model(&domain.User{}).Where("id=?", m.id).Updates(map[string]any{"nickname": sharedName, "gender": 2, "avatar": avatar, "id_card_number": "global-record"}).Error)
		actor := f.actor
		actor.Role = m.role
		support, err := f.support.ViewUser(ctx, actor, m.id)
		require.NoError(t, err)
		require.Equal(t, m.local, support.Nickname)
		require.Equal(t, phone, support.Phone)
		rows, err := repository.LoadRosterDisplays(ctx, db, shared.ID, m.role, []uint64{m.id})
		require.NoError(t, err)
		require.Equal(t, repository.RosterDisplay{Nickname: sharedName, Gender: 2, Avatar: avatar, IDCardNumber: "global-record"}, rows[m.id])
	}
	for _, manage := range []bool{false, true} {
		search := pagination.Query{Keyword: sharedName}
		teachers, total, _, _, err := f.teachers.ListTeachers(ctx, kg, search, nil, nil, manage)
		require.NoError(t, err)
		require.Empty(t, teachers)
		require.Zero(t, total)
		parents, total, _, _, err := f.parents.ListParents(ctx, kg, search, nil, manage)
		require.NoError(t, err)
		require.Empty(t, parents)
		require.Zero(t, total)
		teachers, total, _, _, err = f.teachers.ListTeachers(ctx, kg, pagination.Query{Keyword: "Sample teacher"}, nil, nil, manage)
		require.NoError(t, err)
		require.EqualValues(t, 1, total)
		require.Equal(t, "Sample teacher", teachers[0].Nickname)
		require.Empty(t, teachers[0].Avatar)
		require.Zero(t, teachers[0].Gender)
		parents, total, _, _, err = f.parents.ListParents(ctx, kg, pagination.Query{Keyword: "Guardian"}, nil, manage)
		require.NoError(t, err)
		require.EqualValues(t, 1, total)
		require.Equal(t, "Guardian", parents[0].Nickname)
		require.Empty(t, parents[0].Avatar)
		require.Zero(t, parents[0].Gender)
	}
	td, err := f.teachers.GetTeacher(ctx, kg, teacher.ID)
	require.NoError(t, err)
	require.Equal(t, "Sample teacher", td.Nickname)
	require.Equal(t, "Sample teacher", td.RealName)
	require.Empty(t, td.Avatar)
	require.Empty(t, td.IDCardNumber)
	require.Zero(t, td.Gender)
	pd, err := f.parents.GetParent(ctx, kg, parent.UserID)
	require.NoError(t, err)
	require.Equal(t, "Guardian", pd.Nickname)
	require.Empty(t, pd.Avatar)
	require.Zero(t, pd.Gender)
	student, err := f.students.GetStudent(ctx, kg, child.ID)
	require.NoError(t, err)
	require.Len(t, student.Parents, 1)
	require.Equal(t, "Guardian", student.Parents[0].Name)
	require.Empty(t, student.Parents[0].Avatar)
	require.Empty(t, student.Parents[0].IDCardNumber)
	require.Equal(t, phone, student.Parents[0].Phone)
	classes, err := repository.NewClassRepo(db).ListTeachersByClassIDs(ctx, []uint64{f.classA.ID})
	require.NoError(t, err)
	require.Len(t, classes, 1)
	require.Equal(t, "Sample teacher", classes[0].User.Nickname)
	require.Empty(t, classes[0].User.Avatar)
	require.Equal(t, phone, classes[0].User.Phone)
	// Older editors submit the current label even when only a local relationship changes.
	_, err = f.teachers.UpdateTeacher(ctx, kg, admin, teacher.ID, UpdateTeacherReq{Nickname: td.Nickname, Education: "local"}, "", "")
	require.NoError(t, err)
	_, err = f.teachers.UpdateTeacher(ctx, kg, admin, teacher.ID, UpdateTeacherReq{Nickname: "foreign edit"}, "", "")
	require.ErrorIs(t, err, ErrDedicatedContactReview)
	_, err = f.teachers.UpdateTeacher(ctx, kg, admin, teacher.ID, UpdateTeacherReq{Nickname: sharedName}, "", "")
	require.ErrorIs(t, err, ErrDedicatedContactReview, "a hidden global name must not be accepted as the local echo")
	_, err = f.teachers.UpdateTeacher(ctx, kg, admin, teacher.ID, UpdateTeacherReq{Gender: 2}, "", "")
	require.ErrorIs(t, err, ErrDedicatedContactReview)
	req := UpdateParentReq{Nickname: &pd.Nickname, StudentBindings: []studentBindingItem{{StudentID: child.ID, Relation: string(domain.RelationFather), IsPrimary: true}}}
	_, err = f.parents.UpdateParent(ctx, kg, admin, parent.UserID, req, "", "")
	require.NoError(t, err)
	req.Nickname = rosterTestLabel("foreign edit")
	_, err = f.parents.UpdateParent(ctx, kg, admin, parent.UserID, req, "", "")
	require.ErrorIs(t, err, ErrDedicatedContactReview)
	req.Nickname = rosterTestLabel(sharedName)
	_, err = f.parents.UpdateParent(ctx, kg, admin, parent.UserID, req, "", "")
	require.ErrorIs(t, err, ErrDedicatedContactReview)
	for _, m := range members {
		var account domain.User
		require.NoError(t, db.First(&account, m.id).Error)
		require.Equal(t, sharedName, account.Nickname)
		require.Equal(t, 2, account.Gender)
		var audit domain.OperationLog
		require.NoError(t, db.Where("kindergarten_id=? AND module=? AND target_id=? AND action='update'", kg, m.role+"s", m.id).First(&audit).Error)
		require.NotContains(t, audit.Detail, redact.Name(sharedName))
	}
}

func TestAdminRosterDisplayLocalAndHistoricalRecords(t *testing.T) {
	f := setupContacts(t)
	ctx, db, kg := f.ctx, f.db, f.kgA.ID
	teacher, err := f.teachers.CreateTeacher(ctx, kg, f.actor.AdminUserID, teacherForm(f.classA.ID, "13000000458"), "", "")
	require.NoError(t, err)
	id := teacher.ID
	check := func(role, want string) {
		t.Helper()
		rows, err := repository.LoadRosterDisplays(ctx, db, kg, role, []uint64{id})
		require.NoError(t, err)
		require.Equal(t, want, rows[id].Nickname)
		var row struct{ Nickname string }
		err = db.Table("users u").Select(repository.RosterNicknameSQL("u", "?", role)+" AS nickname", kg).Where("u.id=?", id).Take(&row).Error
		require.NoError(t, err)
		require.Equal(t, want, row.Nickname)
	}
	check("teacher", "Teacher")
	check("", "Teacher")
	identity := f.endpoint(t, kg, "teacher", id)
	contact, err := f.repo.Member(ctx, kg, "teacher", id, false)
	require.NoError(t, err)
	require.NotNil(t, contact)
	check("teacher", "Teacher")
	// A dedicated personal profile is not a roster entry, even in this garden.
	require.NoError(t, db.Create(&dedicatedUserProfile{KindergartenID: kg, UserID: id, SourceRole: "teacher", IdentityID: identity.ID, ContactID: contact.ID, MemberVersion: contact.AuthVersion, Nickname: "personal"}).Error)
	check("teacher", "Teacher")
	require.NoError(t, db.Model(&domain.Kindergarten{}).Where("id=?", kg).Update("app_channel", "SHARED").Error)
	check("teacher", "")
	require.NoError(t, db.Model(&domain.Kindergarten{}).Where("id=?", kg).Update("app_channel", domain.AppChannelDedicated).Error)
	require.NoError(t, db.Model(&domain.UserRole{}).Where("user_id=?", id).Update("role", "TEACHER").Error)
	check("teacher", "")
	check("", "")
	require.NoError(t, db.Model(&domain.UserRole{}).Where("user_id=?", id).Update("role", "teacher").Error)
	check("teacher", "Teacher")
	history := domain.UserRole{UserID: id, KindergartenID: &f.kgB.ID, Role: "teacher"}
	require.NoError(t, db.Create(&history).Error)
	check("teacher", "Sample teacher")
	require.NoError(t, db.Delete(&history).Error)
	check("teacher", "Sample teacher")
	duplicate := domain.UserRole{UserID: id, KindergartenID: &kg, Role: "teacher"}
	require.NoError(t, db.Create(&duplicate).Error)
	check("teacher", "")
	check("", "")
}

func TestAdminRosterDisplayAdministratorSearch(t *testing.T) {
	f := setupContacts(t)
	ctx, db, kg, uid := f.ctx, f.db, f.kgA.ID, f.actor.AdminUserID
	repo := repository.NewAdminRepo(db)
	check := func(name string, want int) {
		t.Helper()
		rows, total, err := repo.ListAdmins(ctx, kg, name, 0, 10)
		require.NoError(t, err)
		require.Len(t, rows, want)
		require.EqualValues(t, want, total)
		if name == "" {
			require.Empty(t, rows[0].Nickname)
			require.Empty(t, rows[0].Avatar)
		}
	}
	check("operator", 1)
	require.NoError(t, db.Create(&domain.UserRole{UserID: uid, KindergartenID: &f.kgB.ID, Role: "parent"}).Error)
	require.NoError(t, db.Model(&domain.User{}).Where("id=?", uid).Updates(map[string]any{"nickname": "foreign-marker", "avatar": "https://synthetic.qlogo.cn/test/avatar.png"}).Error)
	check("foreign-marker", 0)
	check("", 1)
}
