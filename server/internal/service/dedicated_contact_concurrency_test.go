package service

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/testutil/testdb"
)

func TestDedicatedContactHistoricalScope(t *testing.T) {
	f := setupContacts(t)
	kg, admin := f.kgA.ID, f.actor.AdminUserID
	raw := "+86 130-0000-0082"
	u := domain.User{Nickname: "legacy", Phone: raw}
	require.NoError(t, f.db.Create(&u).Error)
	require.NoError(t, f.db.Create(&domain.UserRole{UserID: u.ID, KindergartenID: &kg, Role: "teacher"}).Error)
	require.NoError(t, f.db.Create(&domain.TeacherProfile{UserID: u.ID, KindergartenID: kg, Status: 1, JoinDate: time.Now()}).Error)
	require.NoError(t, f.db.Create(&domain.ClassTeacher{UserID: u.ID, ClassID: f.classA.ID, Status: 1, Title: domain.TeacherTitleHead}).Error)
	detail, err := f.teachers.GetTeacher(f.ctx, kg, u.ID)
	require.NoError(t, err)
	require.Empty(t, detail.Phone)
	require.False(t, detail.Contact.Confirmed)
	require.Zero(t, detail.Contact.AuthVersion)
	_, err = f.teachers.CreateTeacher(f.ctx, kg, admin, teacherForm(f.classA.ID, "13000000082"), "", "")
	require.ErrorIs(t, err, ErrDedicatedContactReview, "normalized historical member cannot be duplicated")
	platform := SupportActor{Kind: SupportActorPlatform, PlatformOperator: "support"}
	_, err = f.support.CorrectPhone(f.ctx, platform, u.ID, "13000000083")
	require.ErrorIs(t, err, ErrDedicatedContactReview, "platform corrections must not convert a dedicated member into a global phone account")
	request := reviewContact(raw, 0)
	require.ErrorIs(t, f.support.ConfirmDedicatedContact(f.ctx, f.actor, "teacher", u.ID, request), ErrSupportUserNotFound)
	actor := f.actor
	actor.Role = "teacher"
	mixed := domain.UserRole{UserID: u.ID, KindergartenID: &f.kgB.ID, Role: "parent"}
	require.NoError(t, f.db.Create(&mixed).Error)
	require.ErrorIs(t, f.support.ConfirmDedicatedContact(f.ctx, actor, "teacher", u.ID, request), ErrDedicatedContactReview)
	require.NoError(t, f.db.Delete(&mixed).Error)
	broken := *f.support
	broken.oplogs = nil
	require.Error(t, broken.ConfirmDedicatedContact(f.ctx, actor, "teacher", u.ID, request))
	absent, err := f.repo.Member(f.ctx, kg, "teacher", u.ID, false)
	require.NoError(t, err)
	require.Nil(t, absent, "a failed audit must undo contact and history creation")
	seen, err := f.repo.PhoneSeen(f.ctx, kg, "teacher", raw)
	require.NoError(t, err)
	require.False(t, seen)
	require.NoError(t, f.support.ConfirmDedicatedContact(f.ctx, actor, "teacher", u.ID, request))
	identity := f.endpoint(t, kg, "teacher", u.ID)
	require.NoError(t, f.db.Model(&identity).Update("app_id", strings.ToUpper(identity.AppID)).Error)
	view, err := f.support.ViewUser(f.ctx, actor, u.ID)
	require.NoError(t, err)
	require.Empty(t, view.Identities)
	_, err = f.support.UnbindIdentity(f.ctx, actor, u.ID, identity.ID)
	require.ErrorIs(t, err, ErrSupportIdentityNotFound)
	_, err = f.teachers.UpdateTeacher(f.ctx, kg, admin, u.ID, UpdateTeacherReq{OriginalPhone: &raw, Phone: "13000000083"}, "", "")
	require.ErrorIs(t, err, ErrSupportIdentityRemains)
}

func committedContactClass(t *testing.T) (*gorm.DB, domain.Kindergarten, domain.Class) {
	t.Helper()
	db := testdb.Open(t)
	kg := domain.Kindergarten{Name: "contact-concurrent", AppChannel: domain.AppChannelDedicated}
	require.NoError(t, db.Create(&kg).Error)
	cl := domain.Class{Name: "concurrent", KindergartenID: kg.ID}
	var ids []uint64
	t.Cleanup(func() {
		// Each enrolled user belongs exclusively to this synthetic kindergarten.
		require.NoError(t, db.Unscoped().Model(&domain.UserRole{}).Where("kindergarten_id=?", kg.ID).Pluck("user_id", &ids).Error)
		if len(ids) > 0 {
			require.NoError(t, db.Unscoped().Where("user_id IN ?", ids).Delete(&domain.StudentParent{}).Error)
		}
		for _, model := range []any{&domain.ClassShareDecision{}, &domain.Student{}, &domain.ParentProfile{}, &domain.TeacherInvitation{}, &domain.TeacherProfile{}, &domain.UserRole{}, &domain.DedicatedContact{}, &domain.OperationLog{}} {
			require.NoError(t, db.Unscoped().Where("kindergarten_id=?", kg.ID).Delete(model).Error)
		}
		require.NoError(t, db.Exec("DELETE FROM dedicated_contact_history WHERE kindergarten_id=?", kg.ID).Error)
		require.NoError(t, db.Exec("DELETE FROM dedicated_member_revisions WHERE kindergarten_id=?", kg.ID).Error)
		require.NoError(t, db.Unscoped().Where("class_id=?", cl.ID).Delete(&domain.ClassTeacher{}).Error)
		if len(ids) > 0 {
			require.NoError(t, db.Unscoped().Where("id IN ?", ids).Delete(&domain.User{}).Error)
		}
		if cl.ID != 0 {
			require.NoError(t, db.Unscoped().Delete(&cl).Error)
		}
		require.NoError(t, db.Unscoped().Delete(&kg).Error)
	})
	require.NoError(t, db.Create(&cl).Error)
	return db, kg, cl
}

func TestDedicatedContactConcurrentEnrollment(t *testing.T) {
	db, kg, cl := committedContactClass(t)
	ctx := context.Background()
	const phone = "13000000084"
	start := make(chan struct{})
	results := make(chan error, 2)
	for _, p := range []string{phone, "+86 130 0000 0084"} {
		go func() {
			svc := contactServices(db.Session(&gorm.Session{NewDB: true}))
			<-start
			_, err := svc.teachers.CreateTeacher(ctx, kg.ID, 42, teacherForm(cl.ID, p), "", "")
			results <- err
		}()
	}
	close(start)
	first, second := <-results, <-results
	if first != nil {
		first, second = second, first
	}
	require.NoError(t, first)
	require.EqualError(t, second, "DUPLICATE_TEACHER_PHONE")
	repo := repository.NewDedicatedContactRepo(db)
	c, err := repo.FindByPhone(ctx, kg.ID, "teacher", phone, false)
	require.NoError(t, err)
	require.NotNil(t, c)
	ids := []uint64{c.UserID}
	require.NoError(t, db.Model(&domain.TeacherProfile{}).Where("kindergarten_id=?", kg.ID).Pluck("user_id", &ids).Error)
	require.Len(t, ids, 1)
	for range 2 {
		go func() {
			results <- db.Transaction(func(tx *gorm.DB) error {
				return repository.NewDedicatedContactRepo(tx).Touch(ctx, kg.ID, "teacher", c.UserID)
			})
		}()
	}
	first, second = <-results, <-results
	require.NoError(t, first)
	require.NoError(t, second)
	reread, err := repository.NewDedicatedContactRepo(db.Session(&gorm.Session{NewDB: true})).FindByUser(ctx, kg.ID, "teacher", c.UserID, false)
	require.NoError(t, err)
	require.Equal(t, c.AuthVersion+2, reread.AuthVersion)
}

func TestDedicatedContactCurrentRosterAfterSnapshot(t *testing.T) {
	for _, scenario := range []string{"assignment", "phone"} {
		t.Run(scenario, func(t *testing.T) {
			db, kg, cl := committedContactClass(t)
			current := contactServices(db)
			const phone = "13000000204"
			// Hold a stale read before a second request changes the assignment
			// or registers and releases the phone. The writes must use current rows.
			stale := db.Begin()
			require.NoError(t, stale.Error)
			t.Cleanup(func() { require.NoError(t, stale.Rollback().Error) })
			other := contactServices(stale)
			if scenario == "phone" {
				require.NoError(t, stale.First(&domain.Class{}, cl.ID).Error)
			}
			teacher, err := current.teachers.CreateTeacher(current.ctx, kg.ID, 42, teacherForm(cl.ID, phone), "", "")
			require.NoError(t, err)
			if scenario == "assignment" {
				var previous domain.ClassTeacher
				require.NoError(t, stale.Where("user_id=?", teacher.ID).First(&previous).Error)
				require.Equal(t, domain.TeacherTitleHead, previous.Title)
				_, err = current.teachers.UpdateTeacher(current.ctx, kg.ID, 42, teacher.ID,
					UpdateTeacherReq{ClassAssignments: []classAssignmentItem{{ClassID: cl.ID, Title: "assistant"}}}, "", "")
				require.NoError(t, err)
				_, err = current.teachers.UpdateTeacherStatus(current.ctx, kg.ID, 42, teacher.ID, UpdateTeacherStatusReq{Status: 2}, "", "")
				require.NoError(t, err)
				_, err = other.teachers.UpdateTeacher(other.ctx, kg.ID, 42, teacher.ID,
					UpdateTeacherReq{ClassAssignments: []classAssignmentItem{{ClassID: cl.ID, Title: "head"}}}, "", "")
				require.ErrorIs(t, err, ErrDedicatedContactReview)
				return
			}
			original := phone
			_, err = current.teachers.UpdateTeacher(current.ctx, kg.ID, 42, teacher.ID, UpdateTeacherReq{OriginalPhone: &original, Phone: "13000000205"}, "", "")
			require.NoError(t, err)
			replacement, err := other.teachers.CreateTeacher(other.ctx, kg.ID, 42, teacherForm(cl.ID, phone), "", "")
			require.NoError(t, err)
			require.True(t, replacement.InviteCode == "", "an old snapshot cannot erase prior use of a number")
			c, err := other.repo.Member(other.ctx, kg.ID, "teacher", replacement.ID, true)
			require.NoError(t, err)
			require.False(t, c.Confirmed)
		})
	}
}

func TestDedicatedContactSharedLoginCompatibility(t *testing.T) {
	f := setupContacts(t)
	require.NoError(t, f.db.Model(&f.kgA).Update("app_channel", domain.AppChannelShared).Error)
	const phone = "13000000085"
	teacher, err := f.teachers.CreateTeacher(f.ctx, f.kgA.ID, f.actor.AdminUserID, teacherForm(f.classA.ID, phone), "", "")
	require.NoError(t, err)
	child, err := f.students.CreateStudent(f.ctx, f.kgA.ID, f.actor.AdminUserID, studentForm(f.classA.ID, "shared child", phone), "", "")
	require.NoError(t, err)
	detail, err := f.students.GetStudent(f.ctx, f.kgA.ID, child.ID)
	require.NoError(t, err)
	require.Len(t, detail.Parents, 1)
	require.Equal(t, teacher.ID, detail.Parents[0].UserID)
	require.Equal(t, phone, detail.Parents[0].Phone)
	legacy, err := f.teachers.GetTeacher(f.ctx, f.kgA.ID, teacher.ID)
	require.NoError(t, err)
	require.Equal(t, phone, legacy.Phone)
	require.Nil(t, legacy.Contact)
	current, err := f.repo.FindByUser(f.ctx, f.kgA.ID, "teacher", teacher.ID, false)
	require.NoError(t, err)
	require.Nil(t, current)
	_, err = f.support.CorrectPhone(f.ctx, f.actor, teacher.ID, "13000000086")
	require.ErrorIs(t, err, ErrDedicatedContactReview, "parent admin cannot change the shared teacher login")
	untouched, err := repository.NewUserRepo(f.db).FindByPhone(f.ctx, phone)
	require.NoError(t, err)
	require.Equal(t, teacher.ID, untouched.ID)
}

func TestDedicatedContactUnbindRollback(t *testing.T) {
	f := setupContacts(t)
	const phone = "13000000087"
	_, err := f.students.CreateStudent(f.ctx, f.kgA.ID, f.actor.AdminUserID, studentForm(f.classA.ID, "rollback child", phone), "", "")
	require.NoError(t, err)
	c, err := f.repo.FindByPhone(f.ctx, f.kgA.ID, "parent", phone, false)
	require.NoError(t, err)
	require.NotNil(t, c)
	id := f.endpoint(t, f.kgA.ID, "parent", c.UserID)
	broken := *f.support
	broken.oplogs = nil
	_, err = broken.UnbindIdentity(f.ctx, f.actor, c.UserID, id.ID)
	require.Error(t, err)
	view, err := f.support.ViewUser(f.ctx, f.actor, c.UserID)
	require.NoError(t, err)
	require.Len(t, view.Identities, 1)
	current, err := f.repo.FindByUser(f.ctx, f.kgA.ID, "parent", c.UserID, false)
	require.NoError(t, err)
	require.Equal(t, c, current)
	var decisions int64
	require.NoError(t, f.db.Model(&domain.ClassShareDecision{}).Where("kindergarten_id=? AND user_id=?", f.kgA.ID, c.UserID).Count(&decisions).Error)
	require.Zero(t, decisions)
}

func TestDedicatedContactClassDirectory(t *testing.T) {
	f := setupContacts(t)
	kg := f.kgA.ID
	const phone = "13000000089"
	teacher, err := f.teachers.CreateTeacher(f.ctx, kg, f.actor.AdminUserID, teacherForm(f.classA.ID, phone), "", "")
	require.NoError(t, err)
	require.NoError(t, f.db.Model(&domain.User{}).Where("id=?", teacher.ID).Update("phone", "13000000090").Error)
	classes := NewClassService(repository.NewClassRepo(f.db), repository.NewUserRoleRepo(f.db), repository.NewOperationLogRepo(f.db))
	detail, err := classes.GetClassDetail(f.ctx, kg, f.classA.ID)
	require.NoError(t, err)
	require.Len(t, detail.Teachers, 1)
	require.Equal(t, "130****0089", detail.Teachers[0].Phone)
	_, err = classes.GetClassDetail(f.ctx, kg, f.classB.ID)
	require.Error(t, err)
}
