package service

import (
	"context"
	"fmt"
	"github.com/xuri/excelize/v2"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/testutil/testdb"
	"kindergarten-server/pkg/pagination"
)

type contactFixture struct {
	db             *gorm.DB
	ctx            context.Context
	teachers       *TeacherService
	parents        *ParentService
	students       *StudentService
	support        *IdentitySupportService
	repo           *repository.DedicatedContactRepo
	kgA, kgB       domain.Kindergarten
	classA, classB domain.Class
	actor          SupportActor
}

func contactServices(db *gorm.DB) *contactFixture {
	kg := repository.NewKindergartenRepo(db)
	roles := repository.NewUserRoleRepo(db)
	users := repository.NewUserRepo(db)
	students := repository.NewStudentRepo(db)
	classes := repository.NewClassRepo(db)
	logs := repository.NewOperationLogRepo(db)
	return &contactFixture{
		db: db, ctx: context.Background(),
		teachers: NewTeacherService(db, repository.NewTeacherRepo(db), classes, users, roles, kg, logs, repository.NewTeacherInvitationRepo(db), nil, nil),
		parents:  NewParentService(db, repository.NewParentRepo(db), students, users, roles, kg, logs),
		students: NewStudentService(db, students, classes, users, roles, kg, logs),
		support:  NewIdentitySupportService(db, users, repository.NewUserIdentityRepo(db), roles, kg, logs, repository.NewPlatformLogRepo(db)),
		repo:     repository.NewDedicatedContactRepo(db),
	}
}

func setupContacts(t *testing.T) *contactFixture {
	t.Helper()
	db := testdb.Open(t).Begin()
	require.NoError(t, db.Error)
	t.Cleanup(func() { require.NoError(t, db.Rollback().Error) })
	f := contactServices(db)
	f.kgA = domain.Kindergarten{Name: "contact-a", AppChannel: domain.AppChannelDedicated}
	f.kgB = domain.Kindergarten{Name: "contact-b", AppChannel: domain.AppChannelDedicated}
	require.NoError(t, db.Create(&f.kgA).Error)
	require.NoError(t, db.Create(&f.kgB).Error)
	f.classA = domain.Class{Name: "Class A", KindergartenID: f.kgA.ID}
	f.classB = domain.Class{Name: "Class B", KindergartenID: f.kgB.ID}
	require.NoError(t, db.Create(&f.classA).Error)
	require.NoError(t, db.Create(&f.classB).Error)
	admin := domain.User{Nickname: "operator"}
	require.NoError(t, db.Create(&admin).Error)
	require.NoError(t, db.Create(&domain.UserRole{UserID: admin.ID, Role: "admin", KindergartenID: &f.kgA.ID}).Error)
	f.actor = SupportActor{Kind: SupportActorAdmin, AdminUserID: admin.ID, KindergartenID: f.kgA.ID}
	return f
}

func teacherForm(classID uint64, phone string) CreateTeacherReq {
	return CreateTeacherReq{RealName: "Sample teacher", Nickname: "Teacher", Phone: phone, JoinDate: "2026-01-01", ClassAssignments: []classAssignmentItem{{ClassID: classID, Title: "head"}}}
}

func TestDedicatedContactTeacherRoster(t *testing.T) {
	f := setupContacts(t)
	const phone = "13000000039"
	shared := domain.User{Phone: phone, Nickname: "shared"}
	require.NoError(t, f.db.Create(&shared).Error)
	a, err := f.teachers.CreateTeacher(f.ctx, f.kgA.ID, f.actor.AdminUserID, teacherForm(f.classA.ID, " +86 130-0000-0039 "), "", "")
	require.NoError(t, err)
	b, err := f.teachers.CreateTeacher(f.ctx, f.kgB.ID, f.actor.AdminUserID, teacherForm(f.classB.ID, phone), "", "")
	require.NoError(t, err)
	require.NotEqual(t, shared.ID, a.ID)
	require.NotEqual(t, a.ID, b.ID)
	require.NotEqual(t, shared.ID, b.ID)
	require.NotEmpty(t, a.InviteCode)
	_, err = f.teachers.CreateTeacher(f.ctx, f.kgA.ID, f.actor.AdminUserID, teacherForm(f.classA.ID, phone), "", "")
	require.EqualError(t, err, "DUPLICATE_TEACHER_PHONE")
	u, err := repository.NewUserRepo(f.db).FindByID(f.ctx, a.ID)
	require.NoError(t, err)
	require.Empty(t, u.Phone)
	require.Empty(t, u.PasswordHash)
	c, err := f.repo.FindByPhone(f.ctx, f.kgA.ID, "teacher", phone, false)
	require.NoError(t, err)
	require.NotNil(t, c)
	require.True(t, c.Confirmed)
	require.Equal(t, a.ID, c.UserID)
	detail, err := f.teachers.GetTeacher(f.ctx, f.kgA.ID, a.ID)
	require.NoError(t, err)
	require.Equal(t, phone, detail.Phone)
	list, total, _, _, err := f.teachers.ListTeachers(f.ctx, f.kgA.ID, pagination.Query{Keyword: phone}, nil, nil, true)
	require.NoError(t, err)
	require.EqualValues(t, 1, total)
	require.Equal(t, a.ID, list[0].ID)
	require.Equal(t, "130****0039", list[0].Phone)
}

func studentForm(classID uint64, name, phone string) CreateStudentReq {
	return CreateStudentReq{ClassID: classID, Name: name, Birthday: "2022-02-02", EnrollDate: "2026-09-01",
		Parents: []createParentItem{{Name: "Guardian", Phone: phone, Relation: string(domain.RelationFather), IsPrimary: true}}}
}

func importSheet(t *testing.T, rows ...[]string) []byte {
	t.Helper()
	book := excelize.NewFile()
	t.Cleanup(func() { _ = book.Close() })
	for i, row := range rows {
		require.NoError(t, book.SetSheetRow("Sheet1", fmt.Sprintf("A%d", i+1), &row))
	}
	buf, err := book.WriteToBuffer()
	require.NoError(t, err)
	return buf.Bytes()
}

// A blank spreadsheet date means unknown. A supplied but invalid value
// must fail just that row before creating a student, parent or grant.
func TestStudentImportBirthday(t *testing.T) {
	for _, channel := range []string{domain.AppChannelDedicated, domain.AppChannelShared} {
		t.Run(channel, func(t *testing.T) {
			f := setupContacts(t)
			kg := f.kgA.ID
			require.NoError(t, f.db.Model(&f.kgA).Update("app_channel", channel).Error)
			book := excelize.NewFile()
			t.Cleanup(func() { _ = book.Close() })
			date := time.Date(2020, time.February, 29, 0, 0, 0, 0, time.UTC)
			for i, row := range [][]any{
				{"姓名", "班级", "家长手机", "性别", "生日"},
				{"unknown", "Class A", "13000000421"},
				{"whitespace", "Class A", "13000000422", "", "  "},
				{"valid", "Class A", "13000000423", "", "2021-07-03"},
				{"invalid", "Class A", "13000000424", "", "2021-02-29"},
				{"number", "Class A", "13000000425", "", 123},
				{"typed", "Class A", "13000000426", "", date},
				{"future", "Class A", "13000000427", "", "2999-01-01"},
			} {
				require.NoError(t, book.SetSheetRow("Sheet1", fmt.Sprintf("A%d", i+1), &row))
			}
			out, err := book.WriteToBuffer()
			require.NoError(t, err)
			result, err := f.students.ImportStudentsExcel(f.ctx, kg, f.actor.AdminUserID, out.Bytes(), "", "")
			require.NoError(t, err)
			require.Equal(t, 7, result.Total)
			require.Equal(t, 4, result.SuccessCount)
			require.Equal(t, 3, result.FailCount)
			require.Len(t, result.FailDetails, 3)
			for i, row := range []int{5, 6, 8} {
				require.Equal(t, row, result.FailDetails[i].Row)
				require.Equal(t, "生日格式错误", result.FailDetails[i].Reason)
			}
			var rows []domain.Student
			require.NoError(t, f.db.Where("kindergarten_id=?", kg).Find(&rows).Error)
			require.Len(t, rows, 4)
			want := map[string]string{"unknown": "", "whitespace": "", "valid": "2021-07-03", "typed": "2020-02-29"}
			for _, st := range rows {
				require.Contains(t, want, st.Name)
				info, err := f.students.GetStudent(f.ctx, kg, st.ID)
				require.NoError(t, err)
				require.Equal(t, want[st.Name], info.Birthday)
				if info.Birthday == "" {
					var n int64
					require.NoError(t, f.db.Model(&domain.Student{}).Where("id=? AND birthday IS NULL", st.ID).Count(&n).Error)
					require.EqualValues(t, 1, n)
					require.Empty(t, info.Age)
				}
				delete(want, st.Name)
			}
			require.Empty(t, want)
			for _, model := range []any{&domain.User{}, &domain.DedicatedContact{}} {
				var n int64
				require.NoError(t, f.db.Model(model).Where("phone IN ?", []string{"13000000424", "13000000425", "13000000427"}).Count(&n).Error)
				require.Zero(t, n)
			}
		})
	}
}

func TestDedicatedContactParentsAndChildren(t *testing.T) {
	f := setupContacts(t)
	const phone = "13000000041"
	create := func(kg uint64, form CreateStudentReq) (*createStudentResp, error) {
		return f.students.CreateStudent(f.ctx, kg, f.actor.AdminUserID, form, "", "")
	}
	teacher, err := f.teachers.CreateTeacher(f.ctx, f.kgA.ID, f.actor.AdminUserID, teacherForm(f.classA.ID, phone), "", "")
	require.NoError(t, err)
	a, err := create(f.kgA.ID, studentForm(f.classA.ID, "child A", "+86 130 0000 0041"))
	require.NoError(t, err)
	student, err := f.students.GetStudent(f.ctx, f.kgA.ID, a.ID)
	require.NoError(t, err)
	require.Len(t, student.Parents, 1)
	uid := student.Parents[0].UserID
	require.NotEqual(t, teacher.ID, uid)
	require.Equal(t, phone, student.Parents[0].Phone)
	parent, err := f.parents.GetParent(f.ctx, f.kgA.ID, uid)
	require.NoError(t, err)
	require.Equal(t, phone, parent.Phone)
	require.True(t, parent.Contact.Confirmed)
	_, err = create(f.kgA.ID, studentForm(f.classA.ID, "ambiguous", phone))
	require.Error(t, err, "duplicate number alone cannot grant access to a second child")
	b, err := create(f.kgB.ID, studentForm(f.classB.ID, "child B", phone))
	require.NoError(t, err)
	other, err := f.students.GetStudent(f.ctx, f.kgB.ID, b.ID)
	require.NoError(t, err)
	require.NotEqual(t, uid, other.Parents[0].UserID)
	sheet := importSheet(t, []string{"姓名", "班级", "家长手机", "性别", "生日", "家长ID"},
		[]string{"new", "Class A", "130-0000-0042"},
		[]string{"no id", "Class A", phone},
		[]string{"wrong id", "Class A", phone, "", "", fmt.Sprint(other.Parents[0].UserID)},
		[]string{"sibling", "Class A", phone, "", "", fmt.Sprint(uid)})
	result, err := f.students.ImportStudentsExcel(f.ctx, f.kgA.ID, f.actor.AdminUserID, sheet, "", "")
	require.NoError(t, err)
	require.Equal(t, 2, result.SuccessCount)
	require.Equal(t, 2, result.FailCount)
	list, total, _, _, err := f.parents.ListParents(f.ctx, f.kgA.ID, pagination.Query{Keyword: phone}, nil, true)
	require.NoError(t, err)
	require.EqualValues(t, 1, total)
	require.Equal(t, uid, list[0].ID)
	require.Equal(t, "130****0041", list[0].Phone)
	require.Len(t, list[0].Children, 2)
	require.True(t, list[0].Contact.Confirmed)
	p, err := f.parents.CreateParent(f.ctx, f.kgA.ID, f.actor.AdminUserID, CreateParentReq{
		Nickname: "manual", RealName: "manual", Phone: "+86 130-0000-0043",
		StudentBindings: []studentBindingItem{{StudentID: a.ID, Relation: string(domain.RelationMother)}},
	}, "", "")
	require.NoError(t, err)
	detail, err := f.parents.GetParent(f.ctx, f.kgA.ID, p.ID)
	require.NoError(t, err)
	require.Equal(t, "13000000043", detail.Phone)
	require.True(t, detail.Contact.Confirmed)
	user, err := repository.NewUserRepo(f.db).FindByID(f.ctx, p.ID)
	require.NoError(t, err)
	require.Empty(t, user.Phone)
}

func (f *contactFixture) endpoint(t *testing.T, kg uint64, role string, uid uint64) domain.UserIdentity {
	t.Helper()
	app := domain.Client{AppID: fmt.Sprintf("sample-%d-%s", kg, role), Role: role, ScopeKind: domain.ClientScopeKindergarten, ScopeID: kg}
	require.NoError(t, f.db.Create(&app).Error)
	require.NoError(t, f.db.Exec("INSERT INTO miniapp_pairs (kindergarten_id,revision,created_at,updated_at) VALUES (?,1,NOW(),NOW()) ON DUPLICATE KEY UPDATE revision=revision", kg).Error)
	require.NoError(t, f.db.Exec("INSERT INTO miniapp_endpoints(client_id,kindergarten_id,role,name) VALUES (?,?,?,'Test')", app.ID, kg, role).Error)
	id := domain.UserIdentity{UserID: uid, AppID: app.AppID, OpenID: "test-open-id"}
	require.NoError(t, f.db.Create(&id).Error)
	return id
}

func TestDedicatedContactAdminScope(t *testing.T) {
	f := setupContacts(t)
	const phone = "13000000049"
	u := domain.User{Nickname: "multi", Phone: "13000000047"}
	require.NoError(t, f.db.Create(&u).Error)
	for _, kg := range []uint64{f.kgA.ID, f.kgB.ID} {
		require.NoError(t, f.db.Create(&domain.UserRole{UserID: u.ID, KindergartenID: &kg, Role: "parent"}).Error)
		require.NoError(t, f.db.Create(&domain.ParentProfile{UserID: u.ID, KindergartenID: kg, Status: 1}).Error)
		require.NoError(t, f.repo.Store(f.ctx, &domain.DedicatedContact{UserID: u.ID, KindergartenID: kg, Role: "parent", Phone: phone, Active: true, Confirmed: true}))
	}
	a := f.endpoint(t, f.kgA.ID, "parent", u.ID)
	b := f.endpoint(t, f.kgB.ID, "parent", u.ID)
	wrongRole := f.endpoint(t, f.kgA.ID, "teacher", u.ID)
	view, err := f.support.ViewUser(f.ctx, f.actor, u.ID)
	require.NoError(t, err)
	require.Equal(t, phone, view.Phone)
	require.Len(t, view.Memberships, 1)
	require.Len(t, view.Identities, 1)
	require.Equal(t, a.ID, view.Identities[0].ID)
	for _, target := range []uint64{b.ID, wrongRole.ID} {
		_, err = f.support.UnbindIdentity(f.ctx, f.actor, u.ID, target)
		require.ErrorIs(t, err, ErrSupportIdentityNotFound)
	}
	_, err = f.support.CorrectPhone(f.ctx, f.actor, u.ID, "13000000048")
	require.ErrorIs(t, err, ErrSupportIdentityRemains)
	result, err := f.support.UnbindIdentity(f.ctx, f.actor, u.ID, a.ID)
	require.NoError(t, err)
	require.Empty(t, result.Identities)
	old, err := f.repo.FindByUser(f.ctx, f.kgA.ID, "parent", u.ID, false)
	require.NoError(t, err)
	require.False(t, old.Confirmed)
	require.EqualValues(t, 2, old.AuthVersion)
	changed, err := f.support.CorrectPhone(f.ctx, f.actor, u.ID, "+86 130 0000 0048")
	require.NoError(t, err)
	require.Equal(t, "13000000048", changed.Phone)
	user, err := repository.NewUserRepo(f.db).FindByID(f.ctx, u.ID)
	require.NoError(t, err)
	require.Equal(t, u.Phone, user.Phone)
	other, err := f.repo.FindByUser(f.ctx, f.kgB.ID, "parent", u.ID, false)
	require.NoError(t, err)
	require.True(t, other.Confirmed)
	require.EqualValues(t, 1, other.AuthVersion)
	require.Equal(t, phone, other.Phone)
	visible, err := f.support.ViewUser(f.ctx, SupportActor{Kind: SupportActorPlatform, PlatformOperator: "operator"}, u.ID)
	require.NoError(t, err)
	require.Len(t, visible.Identities, 2)
	_, err = f.support.CorrectPhone(f.ctx, SupportActor{Kind: SupportActorPlatform, PlatformOperator: "operator"}, u.ID, "13000000044")
	require.Error(t, err)
}

func reviewContact(phone string, version uint64) ConfirmDedicatedContactReq {
	return ConfirmDedicatedContactReq{Phone: phone, AuthVersion: &version, Reason: "in_person"}
}

func TestDedicatedContactReviewAfterRecycle(t *testing.T) {
	f := setupContacts(t)
	const phone = "13000000055"
	first, err := f.students.CreateStudent(f.ctx, f.kgA.ID, f.actor.AdminUserID, studentForm(f.classA.ID, "first", phone), "", "")
	require.NoError(t, err)
	row, err := f.repo.FindByPhone(f.ctx, f.kgA.ID, "parent", phone, false)
	require.NoError(t, err)
	uid := row.UserID
	var relation domain.StudentParent
	require.NoError(t, f.db.Where("user_id=? AND student_id=?", uid, first.ID).First(&relation).Error)
	require.NoError(t, f.db.Create(&domain.ClassShareDecision{KindergartenID: f.kgA.ID, UserID: uid, StudentID: first.ID, BindingID: relation.ID, Policy: sharePolicy, Allowed: true}).Error)
	a := f.endpoint(t, f.kgA.ID, "parent", uid)
	_, err = f.support.UnbindIdentity(f.ctx, f.actor, uid, a.ID)
	require.NoError(t, err)
	var revoked domain.ClassShareDecision
	require.NoError(t, f.db.Where("binding_id=?", relation.ID).Last(&revoked).Error)
	require.False(t, revoked.Allowed)
	_, err = f.support.CorrectPhone(f.ctx, f.actor, uid, "13000000056")
	require.NoError(t, err)
	second, err := f.students.CreateStudent(f.ctx, f.kgA.ID, f.actor.AdminUserID, studentForm(f.classA.ID, "second", phone), "", "")
	require.NoError(t, err)
	c, err := f.repo.FindByPhone(f.ctx, f.kgA.ID, "parent", phone, false)
	require.NoError(t, err)
	require.NotNil(t, c)
	require.NotEqual(t, uid, c.UserID)
	require.False(t, c.Confirmed)
	confirm := func(req ConfirmDedicatedContactReq) error {
		return f.support.ConfirmDedicatedContact(f.ctx, f.actor, "parent", c.UserID, req)
	}
	require.ErrorIs(t, confirm(reviewContact(phone, 0)), ErrDedicatedContactChanged)
	require.ErrorIs(t, confirm(reviewContact("13000000056", c.AuthVersion)), ErrDedicatedContactChanged)
	req := reviewContact(phone, c.AuthVersion)
	req.Reason = "unreviewed"
	require.ErrorIs(t, confirm(req), ErrDedicatedContactInvalid)
	req = reviewContact(phone, c.AuthVersion)
	require.NoError(t, confirm(req))
	require.ErrorIs(t, confirm(req), ErrDedicatedContactChanged, "stale review cannot be replayed")
	detail, err := f.parents.GetParent(f.ctx, f.kgA.ID, c.UserID)
	require.NoError(t, err)
	require.True(t, detail.Contact.Confirmed)
	require.Equal(t, c.AuthVersion+1, detail.Contact.AuthVersion)
	require.Len(t, detail.Children, 1)
	require.Equal(t, second.ID, detail.Children[0].StudentID)
	var audit domain.OperationLog
	require.NoError(t, f.db.Where("kindergarten_id=? AND target_id=? AND action='confirm_contact'", f.kgA.ID, c.UserID).First(&audit).Error)
	require.Contains(t, audit.Detail, "in_person")
	require.NotContains(t, audit.Detail, phone)
}

func TestDedicatedContactTeacherTurnover(t *testing.T) {
	f := setupContacts(t)
	phone := "13000000061"
	kg, admin := f.kgA.ID, f.actor.AdminUserID
	actor := f.actor
	actor.Role = "teacher"
	record, err := f.teachers.CreateTeacher(f.ctx, kg, admin, teacherForm(f.classA.ID, phone), "", "")
	require.NoError(t, err)
	uid := record.ID
	f.endpoint(t, kg, "teacher", uid)
	support, err := f.support.ViewUser(f.ctx, actor, uid)
	require.NoError(t, err)
	require.Len(t, support.Identities, 1)
	_, err = f.teachers.UpdateTeacher(f.ctx, kg, admin, uid, UpdateTeacherReq{OriginalPhone: &phone, Phone: "13000000062", Nickname: "must-rollback"}, "", "")
	require.ErrorIs(t, err, ErrSupportIdentityRemains)
	status := func(st int8) error {
		_, err := f.teachers.UpdateTeacherStatus(f.ctx, kg, admin, uid, UpdateTeacherStatusReq{Status: st}, "", "")
		return err
	}
	require.NoError(t, status(2))
	disabled, err := f.repo.FindByUser(f.ctx, kg, "teacher", uid, false)
	require.NoError(t, err)
	require.Nil(t, disabled)
	inv, err := f.teachers.GetTeacherInvitation(f.ctx, kg, uid)
	require.NoError(t, err)
	require.Nil(t, inv)
	_, err = f.teachers.RegenerateTeacherInvitation(f.ctx, kg, admin, uid)
	require.ErrorIs(t, err, ErrDedicatedContactReview)
	require.NoError(t, status(1))
	restored, err := f.teachers.GetTeacher(f.ctx, kg, uid)
	require.NoError(t, err)
	require.Equal(t, "Teacher", restored.Nickname)
	require.Equal(t, phone, restored.Phone)
	require.False(t, restored.Contact.Confirmed)
	require.EqualValues(t, 3, restored.Contact.AuthVersion)
	require.ErrorIs(t, f.support.ConfirmDedicatedContact(f.ctx, actor, "teacher", uid, reviewContact(phone, 3)), ErrSupportIdentityRemains)
	_, err = f.support.UnbindIdentity(f.ctx, actor, uid, support.Identities[0].ID)
	require.NoError(t, err)
	_, err = f.teachers.UpdateTeacher(f.ctx, kg, admin, uid, UpdateTeacherReq{OriginalPhone: &phone, Phone: "+86 130-0000-0062"}, "", "")
	require.NoError(t, err)
	changed, err := f.teachers.GetTeacher(f.ctx, kg, uid)
	require.NoError(t, err)
	require.Equal(t, "13000000062", changed.Phone)
	require.False(t, changed.Contact.Confirmed)
	require.EqualValues(t, 5, changed.Contact.AuthVersion)
	_, err = f.teachers.GenerateInviteQRCode(f.ctx, kg, uid)
	require.ErrorIs(t, err, ErrDedicatedContactReview)
	require.NoError(t, f.support.ConfirmDedicatedContact(f.ctx, actor, "teacher", uid, reviewContact(changed.Phone, changed.Contact.AuthVersion)))
	inv, err = f.teachers.RegenerateTeacherInvitation(f.ctx, kg, admin, uid)
	require.NoError(t, err)
	require.NotEqual(t, record.InviteCode, inv.Token)
	require.NoError(t, f.teachers.DeleteTeacher(f.ctx, kg, admin, uid, "", ""))
	after, err := f.repo.Member(f.ctx, kg, "teacher", uid, false)
	require.NoError(t, err)
	require.False(t, after.Active)
	require.Greater(t, after.AuthVersion, changed.Contact.AuthVersion)
	gone, err := repository.NewTeacherInvitationRepo(f.db).FindByToken(f.ctx, inv.Token)
	require.NoError(t, err)
	require.Nil(t, gone)
	replacement, err := f.teachers.CreateTeacher(f.ctx, kg, admin, teacherForm(f.classA.ID, phone), "", "")
	require.NoError(t, err)
	require.NotEqual(t, uid, replacement.ID)
	require.Empty(t, replacement.InviteCode)
	require.Empty(t, replacement.ExpiresAt)
}

func TestDedicatedContactParentStatusAndRoster(t *testing.T) {
	f := setupContacts(t)
	kg, admin := f.kgA.ID, f.actor.AdminUserID
	const phone = "13000000068"
	one, err := f.students.CreateStudent(f.ctx, kg, admin, studentForm(f.classA.ID, "child one", phone), "", "")
	require.NoError(t, err)
	parent, err := f.repo.FindByPhone(f.ctx, kg, "parent", phone, false)
	require.NoError(t, err)
	uid := parent.UserID
	sibling := studentForm(f.classA.ID, "child two", phone)
	sibling.Parents[0].ParentUserID = uid
	two, err := f.students.CreateStudent(f.ctx, kg, admin, sibling, "", "")
	require.NoError(t, err)
	require.NoError(t, f.db.Create(&domain.UserRole{UserID: uid, KindergartenID: &f.kgB.ID, Role: "parent"}).Error)
	require.NoError(t, f.db.Create(&domain.ParentProfile{UserID: uid, KindergartenID: f.kgB.ID, Status: 1}).Error)
	require.NoError(t, f.repo.Store(f.ctx, &domain.DedicatedContact{KindergartenID: f.kgB.ID, Role: "parent", UserID: uid, Phone: phone, Active: true, Confirmed: true}))
	var link domain.StudentParent
	require.NoError(t, f.db.Where("student_id=? AND user_id=?", one.ID, uid).First(&link).Error)
	before, err := f.parents.GetParent(f.ctx, kg, uid)
	require.NoError(t, err)
	require.Len(t, before.Children, 2)
	req := UpdateParentReq{Nickname: rosterTestLabel("cannot change another garden"), StudentBindings: []studentBindingItem{{StudentID: one.ID, Relation: string(domain.RelationFather), IsPrimary: true}}}
	_, err = f.parents.UpdateParent(f.ctx, kg, admin, uid, req, "", "")
	require.ErrorIs(t, err, ErrDedicatedContactReview)
	req.Nickname = &before.Nickname
	_, err = f.parents.UpdateParent(f.ctx, kg, admin, uid, req, "", "")
	require.ErrorIs(t, err, ErrDedicatedContactChanged)
	req.AuthVersion = &before.Contact.AuthVersion
	require.NoError(t, f.db.Model(&domain.UserRole{}).Where("kindergarten_id=? AND user_id=? AND role='admin'", kg, admin).Update("admin_role", "super_admin").Error)
	_, err = f.parents.UpdateParent(f.ctx, kg, admin, uid, req, "", "")
	require.NoError(t, err)
	saved, err := f.parents.GetParent(f.ctx, kg, uid)
	require.NoError(t, err)
	require.Len(t, saved.Children, 1)
	require.NotEqual(t, two.ID, saved.Children[0].StudentID)
	require.Greater(t, saved.Contact.AuthVersion, before.Contact.AuthVersion)
	require.NoError(t, f.db.First(&domain.StudentParent{}, link.ID).Error, "unchanged child binding must be preserved")
	set := func(st int8) error {
		_, err := f.parents.UpdateParentStatus(f.ctx, kg, admin, uid, UpdateParentStatusReq{Status: st}, "", "")
		return err
	}
	require.NoError(t, set(2))
	disabled, err := f.repo.FindByUser(f.ctx, kg, "parent", uid, false)
	require.NoError(t, err)
	require.Nil(t, disabled)
	require.NoError(t, set(2))
	require.NoError(t, set(1))
	restored, err := f.parents.GetParent(f.ctx, kg, uid)
	require.NoError(t, err)
	require.False(t, restored.Contact.Confirmed)
	require.Equal(t, saved.Contact.AuthVersion+2, restored.Contact.AuthVersion)
	other, err := f.parents.GetParent(f.ctx, f.kgB.ID, uid)
	require.NoError(t, err)
	require.True(t, other.Contact.Confirmed)
	require.EqualValues(t, 1, other.Contact.AuthVersion)
	require.Equal(t, "Guardian", before.Nickname)
	require.Empty(t, other.RealName)
	require.Empty(t, other.Nickname, "a missing local archive name must not inherit the other garden's nickname")
	var account domain.User
	require.NoError(t, f.db.First(&account, uid).Error)
	require.Equal(t, "Guardian", account.Nickname)
}

func TestDedicatedContactAssignmentRevisions(t *testing.T) {
	f := setupContacts(t)
	kg, admin := f.kgA.ID, f.actor.AdminUserID
	a, err := f.teachers.CreateTeacher(f.ctx, kg, admin, teacherForm(f.classA.ID, "13000000072"), "", "")
	require.NoError(t, err)
	b, err := f.teachers.CreateTeacher(f.ctx, kg, admin, teacherForm(f.classA.ID, "13000000073"), "", "")
	require.NoError(t, err)
	version := func(id uint64) uint64 {
		c, e := f.repo.FindByUser(f.ctx, kg, "teacher", id, false)
		require.NoError(t, e)
		require.NotNil(t, c)
		return c.AuthVersion
	}
	_, err = f.teachers.UpdateTeacher(f.ctx, kg, admin, a.ID, UpdateTeacherReq{
		ClassAssignments: []classAssignmentItem{{ClassID: f.classA.ID, Title: "head"}},
		Nickname:         "new nickname",
	}, "", "")
	require.NoError(t, err)
	require.EqualValues(t, 1, version(a.ID))
	classRepo := repository.NewClassRepo(f.db)
	head := domain.ClassTeacher{UserID: a.ID, Title: domain.TeacherTitleHead, Status: 1}
	other := domain.ClassTeacher{UserID: b.ID, Title: domain.TeacherTitleHead, Status: 1}
	require.NoError(t, classRepo.ReplaceClassTeachers(f.ctx, kg, f.classA.ID, []domain.ClassTeacher{other, head}))
	require.EqualValues(t, 1, version(a.ID))
	require.EqualValues(t, 1, version(b.ID))
	require.NoError(t, classRepo.ReplaceClassTeachers(f.ctx, kg, f.classA.ID, []domain.ClassTeacher{head}))
	require.EqualValues(t, 1, version(a.ID))
	require.EqualValues(t, 2, version(b.ID))
	require.NoError(t, classRepo.ReplaceClassTeachers(f.ctx, kg, f.classA.ID, []domain.ClassTeacher{head, other}))
	require.EqualValues(t, 3, version(b.ID))
	require.EqualError(t, classRepo.ReplaceClassTeachers(f.ctx, kg, f.classB.ID, []domain.ClassTeacher{head}), "NOT_FOUND")
	require.EqualError(t, classRepo.ReplaceClassTeachers(f.ctx, f.kgB.ID, f.classB.ID, []domain.ClassTeacher{head}), "TEACHER_NOT_IN_KINDERGARTEN")
	require.EqualValues(t, 1, version(a.ID))
	inv, err := f.teachers.GetTeacherInvitation(f.ctx, kg, b.ID)
	require.NoError(t, err)
	require.Nil(t, inv)
	_, err = f.teachers.UpdateTeacher(f.ctx, kg, admin, a.ID, UpdateTeacherReq{
		ClassAssignments: []classAssignmentItem{{ClassID: f.classA.ID, Title: "assistant"}},
	}, "", "")
	require.NoError(t, err)
	require.EqualValues(t, 2, version(a.ID))
	require.EqualValues(t, 3, version(b.ID))
}

func TestDedicatedContactStudentChanges(t *testing.T) {
	f := setupContacts(t)
	kg, admin := f.kgA.ID, f.actor.AdminUserID
	phone := "13000000075"
	form := studentForm(f.classA.ID, "first", phone)
	first, err := f.students.CreateStudent(f.ctx, kg, admin, form, "", "")
	require.NoError(t, err)
	get := func() *domain.DedicatedContact {
		c, err := f.repo.FindByPhone(f.ctx, kg, "parent", phone, false)
		require.NoError(t, err)
		require.NotNil(t, c)
		return c
	}
	note := UpdateStudentReq{Name: "first changed", Address: "updated", ClassID: f.classA.ID}
	_, err = f.students.UpdateStudent(f.ctx, kg, admin, first.ID, note, "", "")
	require.NoError(t, err)
	require.EqualValues(t, 1, get().AuthVersion)
	set := func(status int8) error {
		_, err := f.students.UpdateStudentStatus(f.ctx, kg, admin, first.ID, UpdateStudentStatusReq{Status: status}, "", "")
		return err
	}
	require.NoError(t, set(2))
	require.EqualValues(t, 2, get().AuthVersion)
	require.NoError(t, set(2))
	require.EqualValues(t, 2, get().AuthVersion)
	require.NoError(t, set(1))
	require.EqualValues(t, 3, get().AuthVersion)
	form.Name = "second"
	form.Parents[0].ParentUserID = get().UserID
	second, err := f.students.CreateStudent(f.ctx, kg, admin, form, "", "")
	require.NoError(t, err)
	before := get().AuthVersion
	other := domain.Class{KindergartenID: kg, Name: "new class"}
	require.NoError(t, f.db.Create(&other).Error)
	repo := repository.NewClassRepo(f.db)
	_, err = repo.UpdateStudentsClass(f.ctx, kg, f.classA.ID, f.classB.ID, []uint64{first.ID})
	require.Error(t, err)
	n, err := repo.UpdateStudentsClass(f.ctx, kg, f.classA.ID, other.ID, []uint64{first.ID, second.ID, first.ID})
	require.NoError(t, err)
	require.EqualValues(t, 2, n)
	require.Equal(t, before+1, get().AuthVersion)
	_, err = f.students.UpdateStudent(f.ctx, kg, admin, first.ID, note, "", "")
	require.NoError(t, err)
	require.Equal(t, before+2, get().AuthVersion)
	require.NoError(t, f.students.DeleteStudent(f.ctx, kg, admin, first.ID, "", ""))
	require.Equal(t, before+3, get().AuthVersion)
	remaining, err := f.parents.GetParent(f.ctx, kg, get().UserID)
	require.NoError(t, err)
	require.Len(t, remaining.Children, 1)
	require.Equal(t, second.ID, remaining.Children[0].StudentID)
}

func TestSharedRosterRechecksPhoneAfterSnapshot(t *testing.T) {
	for _, via := range []string{"teacher", "parent", "student", "sheet"} {
		t.Run(via, func(t *testing.T) {
			external := testdb.Open(t)
			const old = "13000000189"
			u := domain.User{Phone: old, Nickname: "old account"}
			require.NoError(t, external.Create(&u).Error)
			t.Cleanup(func() { require.NoError(t, external.Unscoped().Delete(&u).Error) })
			f := setupContacts(t)
			kg, admin := f.kgA.ID, f.actor.AdminUserID
			require.NoError(t, f.db.Model(&f.kgA).Update("app_channel", domain.AppChannelShared).Error)
			// Hold the same repeatable-read snapshot a multi-step import may already have.
			var snapshot domain.User
			require.NoError(t, f.db.First(&snapshot, u.ID).Error)
			require.NoError(t, external.Model(&domain.User{}).Where("id=?", u.ID).Update("phone", "13000000190").Error)
			require.NoError(t, f.db.First(&snapshot, u.ID).Error)
			require.Equal(t, old, snapshot.Phone)
			switch via {
			case "teacher":
				_, err := f.teachers.CreateTeacher(f.ctx, kg, admin, teacherForm(f.classA.ID, old), "", "")
				require.Error(t, err)
			case "parent":
				c := domain.Student{ClassID: f.classA.ID, KindergartenID: kg, Name: "Child", Birthday: time.Date(2022, 2, 2, 0, 0, 0, 0, time.UTC), EnrollDate: time.Date(2026, 9, 1, 0, 0, 0, 0, time.UTC)}
				require.NoError(t, f.db.Create(&c).Error)
				_, err := f.parents.CreateParent(f.ctx, kg, admin, CreateParentReq{Nickname: "guardian", RealName: "guardian", Phone: old,
					StudentBindings: []studentBindingItem{{StudentID: c.ID, Relation: string(domain.RelationMother)}}}, "", "")
				require.Error(t, err)
			case "student":
				_, err := f.students.CreateStudent(f.ctx, kg, admin, studentForm(f.classA.ID, "manual", old), "", "")
				require.Error(t, err)
			case "sheet":
				sheet := importSheet(t, []string{"姓名", "班级", "家长手机", "性别", "生日"}, []string{"imported", "Class A", old})
				result, err := f.students.ImportStudentsExcel(f.ctx, kg, admin, sheet, "", "")
				require.NoError(t, err)
				require.Zero(t, result.SuccessCount)
				require.Equal(t, 1, result.FailCount)
			}
			for _, model := range []any{&domain.UserRole{}, &domain.StudentParent{}, &domain.TeacherInvitation{}} {
				var rows int64
				require.NoError(t, f.db.Unscoped().Model(model).Where("user_id=?", u.ID).Count(&rows).Error)
				require.Zero(t, rows)
			}
		})
	}
}

func TestDedicatedTeacherPhoneEditRequiresCurrentRosterPhone(t *testing.T) {
	f := setupContacts(t)
	kg, admin := f.kgA.ID, f.actor.AdminUserID
	before, after := "13000000191", "13000000192"
	teacher, err := f.teachers.CreateTeacher(f.ctx, kg, admin, teacherForm(f.classA.ID, before), "", "")
	require.NoError(t, err)
	save := func(original *string, next string) error {
		_, err := f.teachers.UpdateTeacher(f.ctx, kg, admin, teacher.ID, UpdateTeacherReq{OriginalPhone: original, Phone: next}, "", "")
		return err
	}
	require.NoError(t, save(nil, before))
	require.ErrorIs(t, save(nil, after), ErrTeacherPhoneStale)
	require.NoError(t, save(&before, after))
	require.ErrorIs(t, save(&before, "13000000193"), ErrTeacherPhoneStale)
	require.ErrorIs(t, save(&before, after), ErrTeacherPhoneStale)
	current, err := f.teachers.GetTeacher(f.ctx, kg, teacher.ID)
	require.NoError(t, err)
	require.Equal(t, after, current.Phone)
	require.False(t, current.Contact.Confirmed)
	require.EqualValues(t, 2, current.Contact.AuthVersion)
	var u domain.User
	require.NoError(t, f.db.First(&u, teacher.ID).Error)
	require.Empty(t, u.Phone)
}

func TestSharedRosterSupportRestrictsOtherScopes(t *testing.T) {
	for _, mode := range []string{"other_role", "other_garden", "platform"} {
		t.Run(mode, func(t *testing.T) {
			f := setupContacts(t)
			require.NoError(t, f.db.Model(&f.kgA).Update("app_channel", domain.AppChannelShared).Error)
			kg := f.kgA.ID
			u := domain.User{Nickname: "same garden", Phone: "13000000193"}
			require.NoError(t, f.db.Create(&u).Error)
			for _, role := range []string{"parent", "teacher"} {
				require.NoError(t, f.db.Create(&domain.UserRole{UserID: u.ID, Role: role, KindergartenID: &kg}).Error)
			}
			require.NoError(t, f.db.Create(&domain.ParentProfile{KindergartenID: kg, UserID: u.ID, Status: 1, RealName: "guardian"}).Error)
			other := domain.UserRole{UserID: u.ID, Role: "admin", KindergartenID: &kg}
			if mode == "other_garden" {
				other.KindergartenID = &f.kgB.ID
				other.Role = domain.ClientRoleTeacher
			}
			if mode == "platform" {
				other.KindergartenID = nil
			}
			require.NoError(t, f.db.Create(&other).Error)
			actor := f.actor
			actor.Role = domain.ClientRoleParent
			actor.ManagesBothRoles = true
			_, err := f.support.CorrectPhone(f.ctx, actor, u.ID, "13000000194")
			require.ErrorIs(t, err, ErrDedicatedContactReview)
			var after domain.User
			require.NoError(t, f.db.First(&after, u.ID).Error)
			require.Equal(t, u.Phone, after.Phone)
		})
	}
}
