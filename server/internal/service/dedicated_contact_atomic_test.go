package service

import (
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/testutil/testdb"
)

func TestDedicatedContactClassChanges(t *testing.T) {
	for _, operation := range []string{"update", "delete"} {
		t.Run(operation, func(t *testing.T) {
			f := setupContacts(t)
			kg, admin, classID := f.kgA.ID, f.actor.AdminUserID, f.classA.ID
			classes := NewClassService(repository.NewClassRepo(f.db), repository.NewUserRoleRepo(f.db), repository.NewOperationLogRepo(f.db))
			active, err := f.teachers.CreateTeacher(f.ctx, kg, admin, teacherForm(classID, "13000000195"), "", "")
			require.NoError(t, err)
			original, err := classes.GetClassDetail(f.ctx, kg, classID)
			require.NoError(t, err)
			require.Len(t, original.Teachers, 1)
			before, err := f.repo.FindByUser(f.ctx, kg, "teacher", active.ID, false)
			require.NoError(t, err)
			require.NotNil(t, before)
			invite, err := f.teachers.GetTeacherInvitation(f.ctx, kg, active.ID)
			require.NoError(t, err)
			require.NotNil(t, invite)
			change := UpdateClassReq{Name: "renamed", Grade: "中班", Capacity: 26}
			if operation == "update" {
				other := domain.Class{KindergartenID: kg, Name: "other"}
				require.NoError(t, f.db.Create(&other).Error)
				departed, err := f.teachers.CreateTeacher(f.ctx, kg, admin, teacherForm(other.ID, "13000000196"), "", "")
				require.NoError(t, err)
				_, err = f.teachers.UpdateTeacherStatus(f.ctx, kg, admin, departed.ID, UpdateTeacherStatusReq{Status: 2}, "", "")
				require.NoError(t, err)
				change.TeacherIDs = []classTeacherAssign{{UserID: departed.ID, Title: "head"}}
				_, err = classes.UpdateClass(f.ctx, kg, admin, classID, change, "", "")
				require.EqualError(t, err, "TEACHER_NOT_IN_KINDERGARTEN")
			} else {
				failure := errors.New("class delete failed")
				const callback = "test:reject_class_delete"
				fail := true
				require.NoError(t, f.db.Callback().Delete().Before("gorm:delete").Register(callback, func(tx *gorm.DB) {
					if fail && tx.Statement.Table == "classes" {
						_ = tx.AddError(failure)
					}
				}))
				t.Cleanup(func() { require.NoError(t, f.db.Callback().Delete().Remove(callback)) })
				require.ErrorIs(t, classes.DeleteClass(f.ctx, kg, admin, classID, "", ""), failure)
				fail = false
			}
			current, err := classes.GetClassDetail(f.ctx, kg, classID)
			require.NoError(t, err)
			require.Equal(t, original, current)
			after, err := f.repo.FindByUser(f.ctx, kg, "teacher", active.ID, false)
			require.NoError(t, err)
			require.Equal(t, before, after)
			stillPending, err := f.teachers.GetTeacherInvitation(f.ctx, kg, active.ID)
			require.NoError(t, err)
			require.Equal(t, invite, stillPending)

			if operation == "update" {
				change.TeacherIDs = []classTeacherAssign{{UserID: active.ID, Title: "assistant"}}
				_, err = classes.UpdateClass(f.ctx, kg, admin, classID, change, "", "")
				require.NoError(t, err)
				saved, err := classes.GetClassDetail(f.ctx, kg, classID)
				require.NoError(t, err)
				require.Equal(t, change.Name, saved.Name)
				require.Equal(t, change.Capacity, saved.Capacity)
				require.Len(t, saved.Teachers, 1)
				require.Equal(t, "assistant", saved.Teachers[0].Title)
			} else {
				require.NoError(t, classes.DeleteClass(f.ctx, kg, admin, classID, "", ""))
				_, err = classes.GetClassDetail(f.ctx, kg, classID)
				require.EqualError(t, err, "NOT_FOUND")
			}
			after, err = f.repo.FindByUser(f.ctx, kg, "teacher", active.ID, false)
			require.NoError(t, err)
			require.Equal(t, before.AuthVersion+1, after.AuthVersion)
			pending, err := repository.NewTeacherInvitationRepo(f.db).FindPendingByUserID(f.ctx, active.ID, kg)
			require.NoError(t, err)
			require.Nil(t, pending)
		})
	}
}

func TestDedicatedContactClassGuard(t *testing.T) {
	f := setupContacts(t)
	kg, admin := f.kgA.ID, f.actor.AdminUserID
	classes := NewClassService(repository.NewClassRepo(f.db), repository.NewUserRoleRepo(f.db), repository.NewOperationLogRepo(f.db))
	_, err := f.students.CreateStudent(f.ctx, kg, admin, studentForm(f.classA.ID, "child", "13000000198"), "", "")
	require.NoError(t, err)
	require.EqualError(t, classes.DeleteClass(f.ctx, kg, admin, f.classA.ID, "", ""), "CLASS_NOT_EMPTY")
	require.EqualError(t, classes.DeleteClass(f.ctx, kg, admin, f.classB.ID, "", ""), "NOT_FOUND")
	current, err := classes.GetClassDetail(f.ctx, kg, f.classA.ID)
	require.NoError(t, err)
	require.EqualValues(t, 1, current.StudentCount)
}

func TestDedicatedContactDeletedClass(t *testing.T) {
	db := testdb.Open(t)
	kg := domain.Kindergarten{Name: "class-snapshot", AppChannel: domain.AppChannelDedicated}
	require.NoError(t, db.Create(&kg).Error)
	t.Cleanup(func() { require.NoError(t, db.Unscoped().Delete(&kg).Error) })
	cl := domain.Class{Name: "old", KindergartenID: kg.ID}
	require.NoError(t, db.Create(&cl).Error)
	t.Cleanup(func() { require.NoError(t, db.Unscoped().Delete(&cl).Error) })
	tx := db.Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { require.NoError(t, tx.Rollback().Error) })
	f := contactServices(tx)
	// A preflight read still sees the class after a concurrent deletion.
	var snapshot domain.Class
	require.NoError(t, tx.First(&snapshot, cl.ID).Error)
	require.NoError(t, db.Delete(&cl).Error)
	require.NoError(t, tx.First(&snapshot, cl.ID).Error)
	classes := NewClassService(repository.NewClassRepo(tx), repository.NewUserRoleRepo(tx), repository.NewOperationLogRepo(tx))
	_, err := classes.UpdateClass(f.ctx, kg.ID, 42, cl.ID, UpdateClassReq{Name: "stale", Grade: "中班", Capacity: 22}, "", "")
	require.EqualError(t, err, "NOT_FOUND")
	_, err = f.teachers.CreateTeacher(f.ctx, kg.ID, 42, teacherForm(cl.ID, "13000000199"), "", "")
	require.EqualError(t, err, "CLASS_NOT_FOUND")
	live := domain.Class{KindergartenID: kg.ID, Name: "active"}
	require.NoError(t, tx.Create(&live).Error)
	teacher, err := f.teachers.CreateTeacher(f.ctx, kg.ID, 42, teacherForm(live.ID, "13000000199"), "", "")
	require.NoError(t, err)
	_, err = f.teachers.UpdateTeacher(f.ctx, kg.ID, 42, teacher.ID, UpdateTeacherReq{
		ClassAssignments: []classAssignmentItem{{ClassID: cl.ID, Title: "assistant"}},
	}, "", "")
	require.EqualError(t, err, "CLASS_NOT_FOUND")
	_, err = f.students.CreateStudent(f.ctx, kg.ID, 42, studentForm(cl.ID, "child", "13000000198"), "", "")
	require.EqualError(t, err, "CLASS_NOT_FOUND")
}

func TestSharedRosterUnbindTeacherInvitations(t *testing.T) {
	for _, kind := range []SupportActorKind{SupportActorAdmin, SupportActorPlatform} {
		t.Run(string(kind), func(t *testing.T) {
			f := setupContacts(t)
			kg, admin := f.kgA.ID, f.actor.AdminUserID
			require.NoError(t, f.db.Model(&f.kgA).Update("app_channel", domain.AppChannelShared).Error)
			teacher, err := f.teachers.CreateTeacher(f.ctx, kg, admin, teacherForm(f.classA.ID, "13000000197"), "", "")
			require.NoError(t, err)
			uid := teacher.ID
			bind := func(role string) domain.UserIdentity {
				t.Helper()
				app := domain.Client{AppID: "sample-shared-" + role, Role: role, ScopeKind: domain.ClientScopeShared}
				require.NoError(t, f.db.Create(&app).Error)
				id := domain.UserIdentity{UserID: uid, AppID: app.AppID, OpenID: "sample-open-id"}
				require.NoError(t, f.db.Create(&id).Error)
				return id
			}
			id := bind(domain.ClientRoleTeacher)
			_, err = f.teachers.RegenerateTeacherInvitation(f.ctx, kg, admin, uid)
			require.NoError(t, err)
			used := domain.TeacherInvitation{UserID: uid, KindergartenID: kg, Token: "sample-used", Status: domain.TeacherInvitationUsed, ExpiresAt: time.Now().Add(time.Hour)}
			other := domain.TeacherInvitation{UserID: uid, KindergartenID: f.kgB.ID, Token: "sample-dedicated", Status: domain.TeacherInvitationPending, ExpiresAt: time.Now().Add(time.Hour)}
			require.NoError(t, f.db.Create(&used).Error)
			require.NoError(t, f.db.Create(&other).Error)
			shared := domain.Kindergarten{Name: "other-shared", AppChannel: domain.AppChannelShared}
			require.NoError(t, f.db.Create(&shared).Error)
			second := domain.TeacherInvitation{UserID: uid, KindergartenID: shared.ID, Token: "sample-shared", Status: domain.TeacherInvitationPending, ExpiresAt: time.Now().Add(time.Hour)}
			require.NoError(t, f.db.Create(&second).Error)
			actor := f.actor
			actor.Role = domain.ClientRoleTeacher
			if kind == SupportActorPlatform {
				require.NoError(t, f.db.Create(&domain.UserRole{UserID: uid, KindergartenID: &shared.ID, Role: domain.ClientRoleTeacher}).Error)
				_, err = f.support.UnbindIdentity(f.ctx, actor, uid, id.ID)
				require.ErrorIs(t, err, ErrDedicatedContactReview, "shared identity with another membership needs platform support")
				actor = SupportActor{Kind: kind, PlatformOperator: "sample-operator"}
				parentID := bind(domain.ClientRoleParent)
				_, err = f.support.UnbindIdentity(f.ctx, actor, uid, parentID.ID)
				require.NoError(t, err)
			}
			pending := func() *domain.TeacherInvitation {
				t.Helper()
				inv, err := repository.NewTeacherInvitationRepo(f.db).FindPendingByUserID(f.ctx, uid, kg)
				require.NoError(t, err)
				return inv
			}
			require.NotNil(t, pending())
			broken := *f.support
			broken.oplogs, broken.platformLogs = nil, nil
			_, err = broken.UnbindIdentity(f.ctx, actor, uid, id.ID)
			require.Error(t, err)
			require.NotNil(t, pending())
			require.NoError(t, f.db.First(&domain.UserIdentity{}, id.ID).Error)
			_, err = f.support.UnbindIdentity(f.ctx, actor, uid, id.ID)
			require.NoError(t, err)
			require.True(t, pending() == nil)
			require.ErrorIs(t, f.db.First(&domain.UserIdentity{}, id.ID).Error, gorm.ErrRecordNotFound)
			require.NoError(t, f.db.Where("status=?", domain.TeacherInvitationUsed).First(&domain.TeacherInvitation{}, used.ID).Error)
			require.NoError(t, f.db.Where("status=?", domain.TeacherInvitationPending).First(&domain.TeacherInvitation{}, other.ID).Error)
			err = f.db.First(&domain.TeacherInvitation{}, second.ID).Error
			if kind == SupportActorPlatform {
				require.ErrorIs(t, err, gorm.ErrRecordNotFound)
				require.NoError(t, f.db.Where("user_id=? AND kindergarten_id=? AND role='teacher'", uid, shared.ID).First(&domain.UserRole{}).Error)
			} else {
				require.NoError(t, err)
			}
		})
	}
}

func TestDedicatedContactClassRelease(t *testing.T) {
	now := time.Now().UTC().Truncate(time.Second)
	for _, tc := range []struct {
		name    string
		channel string
		status  int
		changed any
	}{
		{"shared-graduate", domain.AppChannelShared, 2, now},
		{"shared-pending", domain.AppChannelShared, 0, nil},
		{"left", domain.AppChannelDedicated, 3, now},
		{"unknown-graduation", domain.AppChannelDedicated, 2, nil},
		{"future-graduation", domain.AppChannelDedicated, 2, now.Add(time.Hour)},
		{"expired", domain.AppChannelDedicated, 2, now.Add(-domain.ClassAlbumRetentionWindow - time.Second)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := setupContacts(t)
			kg, class := f.kgA.ID, f.classA.ID
			db := f.db.Session(&gorm.Session{NowFunc: func() time.Time { return now }})
			require.NoError(t, db.Model(&f.kgA).Update("app_channel", tc.channel).Error)
			st := domain.Student{KindergartenID: kg, ClassID: class, Name: "child", Birthday: now.AddDate(-4, 0, 0), EnrollDate: now}
			require.NoError(t, db.Create(&st).Error)
			require.NoError(t, db.Model(&st).Updates(map[string]any{"status": tc.status, "status_changed_at": tc.changed}).Error)
			require.NoError(t, repository.NewClassRepo(db).DeleteClassWithTeachers(f.ctx, kg, class))
		})
	}
}
