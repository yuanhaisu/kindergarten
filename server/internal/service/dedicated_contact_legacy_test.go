package service

import (
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

func TestDedicatedContactDepartedTeacherAssignments(t *testing.T) {
	for _, change := range []string{"class", "title"} {
		t.Run(change, func(t *testing.T) {
			f := setupContacts(t)
			kg, admin := f.kgA.ID, f.actor.AdminUserID
			other := domain.Class{KindergartenID: kg, Name: "other"}
			require.NoError(t, f.db.Create(&other).Error)
			created, err := f.teachers.CreateTeacher(f.ctx, kg, admin, teacherForm(f.classA.ID, "13000000201"), "", "")
			require.NoError(t, err)
			uid := created.ID
			_, err = f.teachers.UpdateTeacherStatus(f.ctx, kg, admin, uid, UpdateTeacherStatusReq{Status: 2}, "", "")
			require.NoError(t, err)
			classes := NewClassService(repository.NewClassRepo(f.db), repository.NewUserRoleRepo(f.db), repository.NewOperationLogRepo(f.db))
			readClass := func(id uint64) *classDetailResp {
				t.Helper()
				c, err := classes.GetClassDetail(f.ctx, kg, id)
				require.NoError(t, err)
				return c
			}
			left, right := readClass(f.classA.ID), readClass(other.ID)
			original, err := f.teachers.GetTeacher(f.ctx, kg, uid)
			require.NoError(t, err)
			require.EqualValues(t, 2, original.Status)
			before, err := f.repo.Member(f.ctx, kg, "teacher", uid, false)
			require.NoError(t, err)
			require.False(t, before.Active)
			req := UpdateTeacherReq{Nickname: "must rollback", Education: "must rollback", ClassAssignments: []classAssignmentItem{{ClassID: f.classA.ID, Title: "assistant"}}}
			if change == "class" {
				req.ClassAssignments[0] = classAssignmentItem{ClassID: other.ID, Title: "head"}
			}
			_, err = f.teachers.UpdateTeacher(f.ctx, kg, admin, uid, req, "", "")
			require.ErrorIs(t, err, ErrDedicatedContactReview)
			require.Equal(t, left, readClass(f.classA.ID))
			require.Equal(t, right, readClass(other.ID))
			after, err := f.teachers.GetTeacher(f.ctx, kg, uid)
			require.NoError(t, err)
			require.Equal(t, original, after)
			current, err := f.repo.Member(f.ctx, kg, "teacher", uid, false)
			require.NoError(t, err)
			require.Equal(t, before, current)
			var count int64
			require.NoError(t, f.db.Model(&domain.TeacherInvitation{}).Where("kindergarten_id=? AND user_id=? AND status=?", kg, uid, domain.TeacherInvitationPending).Count(&count).Error)
			require.Zero(t, count)
			require.NoError(t, f.db.Model(&domain.OperationLog{}).Where("kindergarten_id=? AND module='teachers' AND action='update' AND target_id=?", kg, uid).Count(&count).Error)
			require.Zero(t, count)
			// A legacy form can echo a retained, unchanged assignment.
			echo := UpdateTeacherReq{Education: "allowed", ClassAssignments: []classAssignmentItem{{ClassID: f.classA.ID, Title: "head"}}}
			_, err = f.teachers.UpdateTeacher(f.ctx, kg, admin, uid, echo, "", "")
			require.NoError(t, err)
			require.Equal(t, left, readClass(f.classA.ID))
			saved, err := f.teachers.GetTeacher(f.ctx, kg, uid)
			require.NoError(t, err)
			require.Equal(t, echo.Education, saved.Education)
			require.Equal(t, original.Contact, saved.Contact)
		})
	}
}

func seedLegacyContact(t *testing.T, f *contactFixture, role, raw string) uint64 {
	t.Helper()
	kg := f.kgA.ID
	user := domain.User{Phone: raw, Nickname: "legacy"}
	require.NoError(t, f.db.Create(&user).Error)
	require.NoError(t, f.db.Create(&domain.UserRole{UserID: user.ID, KindergartenID: &kg, Role: role}).Error)
	if role == domain.ClientRoleTeacher {
		require.NoError(t, f.db.Create(&domain.TeacherProfile{UserID: user.ID, KindergartenID: kg, Status: 1, JoinDate: time.Now()}).Error)
		require.NoError(t, f.db.Create(&domain.ClassTeacher{UserID: user.ID, ClassID: f.classA.ID, Status: 1, Title: domain.TeacherTitleHead}).Error)
	} else {
		require.NoError(t, f.db.Create(&domain.ParentProfile{UserID: user.ID, KindergartenID: kg, Status: 1}).Error)
		student := domain.Student{KindergartenID: kg, ClassID: f.classA.ID, Name: "child", Status: 1, Birthday: time.Date(2022, 2, 2, 0, 0, 0, 0, time.UTC), EnrollDate: time.Now()}
		require.NoError(t, f.db.Create(&student).Error)
		require.NoError(t, f.db.Create(&domain.StudentParent{StudentID: student.ID, UserID: user.ID, Relation: domain.RelationMother}).Error)
	}
	return user.ID
}

func TestDedicatedContactLegacyRelease(t *testing.T) {
	for _, tc := range []struct{ role, action string }{
		{"teacher", "delete"}, {"teacher", "leave_delete"}, {"teacher", "review"}, {"parent", "review"}, {"parent", "disable_review"},
	} {
		t.Run(tc.role+"_"+tc.action, func(t *testing.T) {
			f := setupContacts(t)
			kg, admin := f.kgA.ID, f.actor.AdminUserID
			const raw, previous, next = "+86 130-0000-0202", "13000000202", "13000000203"
			uid := seedLegacyContact(t, f, tc.role, raw)
			actor := f.actor
			actor.Role = tc.role
			// The ordinary edit paths cannot use the global number to establish
			// a first dedicated contact. Only explicit review can do that.
			if tc.role == "teacher" {
				original := previous
				_, err := f.teachers.UpdateTeacher(f.ctx, kg, admin, uid, UpdateTeacherReq{OriginalPhone: &original, Phone: next}, "", "")
				require.ErrorIs(t, err, ErrDedicatedContactReview)
			} else {
				_, err := f.support.CorrectPhone(f.ctx, actor, uid, next)
				require.ErrorIs(t, err, ErrDedicatedContactReview)
			}
			seen := func(kgID uint64, role string) bool {
				t.Helper()
				found, err := f.repo.PhoneSeen(f.ctx, kgID, role, previous)
				require.NoError(t, err)
				return found
			}
			require.False(t, seen(kg, tc.role))
			recorded := func() *domain.DedicatedContact {
				t.Helper()
				row, err := f.repo.Member(f.ctx, kg, tc.role, uid, false)
				require.NoError(t, err)
				return row
			}
			release := func() error {
				if tc.action == "delete" || tc.action == "leave_delete" {
					return f.teachers.DeleteTeacher(f.ctx, kg, admin, uid, "", "")
				}
				var version uint64
				if tc.action == "disable_review" {
					version = 2 // disable and restoration each invalidate the first review
				}
				return f.support.ConfirmDedicatedContact(f.ctx, actor, tc.role, uid, reviewContact(next, version))
			}
			if tc.action == "leave_delete" || tc.action == "disable_review" {
				_, err := updateRosterStatus(f.ctx, f.db, actor, uid, 2, "")
				require.NoError(t, err)
				require.True(t, seen(kg, tc.role))
				require.Nil(t, recorded(), "disabling a legacy member must not create a contact")
				_, err = contactHistory(f.db, kg, tc.role, previous, 0)
				require.ErrorIs(t, err, ErrDedicatedContactReview, "an unreviewed role is still ambiguous")
				if tc.role == "parent" {
					_, err = updateRosterStatus(f.ctx, f.db, actor, uid, 1, "")
					require.NoError(t, err)
				}
			} else {
				failure := errors.New("audit unavailable")
				const hook = "test:legacy_release_audit"
				reject := true
				require.NoError(t, f.db.Callback().Create().Before("gorm:create").Register(hook, func(tx *gorm.DB) {
					if reject && tx.Statement.Table == "operation_logs" {
						_ = tx.AddError(failure)
					}
				}))
				t.Cleanup(func() { require.NoError(t, f.db.Callback().Create().Remove(hook)) })
				require.ErrorIs(t, release(), failure)
				reject = false
				require.False(t, seen(kg, tc.role))
				require.Nil(t, recorded())
				require.NoError(t, f.db.Where("kindergarten_id=? AND role=? AND user_id=?", kg, tc.role, uid).First(&domain.UserRole{}).Error)
			}
			require.NoError(t, release())
			require.True(t, seen(kg, tc.role))
			require.False(t, seen(f.kgB.ID, tc.role))
			otherRole := "teacher"
			if tc.role == "teacher" {
				otherRole = "parent"
			}
			require.False(t, seen(kg, otherRole))
			var user domain.User
			require.NoError(t, f.db.First(&user, uid).Error)
			require.Equal(t, raw, user.Phone)
			if tc.action == "delete" || tc.action == "leave_delete" {
				require.Nil(t, recorded())
			} else {
				current := recorded()
				require.Equal(t, next, current.Phone)
				require.True(t, current.Confirmed)
			}
			if tc.role == "teacher" {
				replacement, err := f.teachers.CreateTeacher(f.ctx, kg, admin, teacherForm(f.classA.ID, previous), "", "")
				require.NoError(t, err)
				require.Empty(t, replacement.InviteCode)
				require.Empty(t, replacement.ExpiresAt)
			} else {
				_, err := f.students.CreateStudent(f.ctx, kg, admin, studentForm(f.classA.ID, "replacement", previous), "", "")
				require.NoError(t, err)
			}
			reused, err := f.repo.FindByPhone(f.ctx, kg, tc.role, previous, false)
			require.NoError(t, err)
			require.NotNil(t, reused)
			require.NotEqual(t, uid, reused.UserID)
			require.False(t, reused.Confirmed)
			if tc.role == "teacher" {
				_, err = f.teachers.RegenerateTeacherInvitation(f.ctx, kg, admin, reused.UserID)
				require.ErrorIs(t, err, ErrDedicatedContactReview)
			}
		})
	}
}

func TestDedicatedContactLegacyHistoryBoundaries(t *testing.T) {
	for _, mode := range []string{"shared", "invalid", "already_registered"} {
		t.Run(mode, func(t *testing.T) {
			f := setupContacts(t)
			kg := f.kgA.ID
			phone := "13000000206"
			if mode == "invalid" {
				phone = "unknown"
			}
			if mode == "shared" {
				require.NoError(t, f.db.Model(&f.kgA).Update("app_channel", domain.AppChannelShared).Error)
			}
			uid := seedLegacyContact(t, f, "teacher", phone)
			if mode == "already_registered" {
				// The global login is unrelated once a dedicated contact exists.
				require.NoError(t, f.repo.Store(f.ctx, &domain.DedicatedContact{
					KindergartenID: kg, Role: "teacher", UserID: uid, Phone: "13000000207", Active: true, Confirmed: true,
				}))
			}
			require.NoError(t, f.teachers.DeleteTeacher(f.ctx, kg, f.actor.AdminUserID, uid, "", ""))
			var records int64
			require.NoError(t, f.db.Table("dedicated_contact_history").Where("kindergarten_id=? AND role='teacher'", kg).Count(&records).Error)
			if mode == "already_registered" {
				require.EqualValues(t, 1, records)
				seen, err := f.repo.PhoneSeen(f.ctx, kg, "teacher", phone)
				require.NoError(t, err)
				require.False(t, seen)
			} else {
				require.Zero(t, records)
			}
		})
	}
}

func TestSharedRosterCorrectionAudit(t *testing.T) {
	for _, tc := range []struct{ name, prior string }{{"separators", "+86 130-0000-0208"}, {"unrecognized", "short"}} {
		t.Run(tc.name, func(t *testing.T) {
			prior := tc.prior
			f := setupContacts(t)
			require.NoError(t, f.db.Model(&f.kgA).Update("app_channel", domain.AppChannelShared).Error)
			uid := seedLegacyContact(t, f, "parent", prior)
			actor := SupportActor{Kind: SupportActorPlatform, PlatformOperator: "sample"}
			const next = "13000000209"
			broken := *f.support
			broken.platformLogs = nil
			_, err := broken.CorrectPhone(f.ctx, actor, uid, next)
			require.Error(t, err)
			var user domain.User
			require.NoError(t, f.db.First(&user, uid).Error)
			require.Equal(t, prior, user.Phone)
			_, err = f.support.CorrectPhone(f.ctx, actor, uid, next)
			require.NoError(t, err)
			var audit domain.PlatformOperationLog
			require.NoError(t, f.db.Where("module='support' AND action='correct_phone' AND target_id=?", uid).First(&audit).Error)
			require.NotContains(t, audit.Detail, prior)
			require.NotContains(t, audit.Detail, next)
			require.Contains(t, audit.Detail, "130****0209")
			if prior != "short" {
				require.Contains(t, audit.Detail, "130****0208")
			}
		})
	}
}
