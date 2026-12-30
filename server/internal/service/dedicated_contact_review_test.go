package service

import (
	"context"
	"database/sql"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/pkg/pagination"
)

const reviewPhone = "13000000267"

func readReview(t *testing.T, ctx context.Context, f *contactFixture, role string, uid uint64, list bool) (string, ContactState, string) {
	t.Helper()
	if role == "parent" {
		if list {
			rows, _, _, _, err := f.parents.ListParents(ctx, f.kgA.ID, pagination.Query{}, nil, true)
			require.NoError(t, err)
			require.Len(t, rows, 1)
			require.Len(t, rows[0].Children, 1)
			return rows[0].Phone, *rows[0].Contact, rows[0].Children[0].StudentName
		}
		row, err := f.parents.GetParent(ctx, f.kgA.ID, uid)
		require.NoError(t, err)
		require.Len(t, row.Children, 1)
		return row.Phone, *row.Contact, row.Children[0].StudentName
	}
	if list {
		rows, _, _, _, err := f.teachers.ListTeachers(ctx, f.kgA.ID, pagination.Query{}, nil, nil, true)
		require.NoError(t, err)
		require.Len(t, rows, 1)
		require.Len(t, rows[0].Classes, 1)
		return rows[0].Phone, *rows[0].Contact, rows[0].Classes[0].Title
	}
	row, err := f.teachers.GetTeacher(ctx, f.kgA.ID, uid)
	require.NoError(t, err)
	require.Len(t, row.Classes, 1)
	return row.Phone, *row.Contact, row.Classes[0].Title
}

func changeReviewLink(t *testing.T, f *contactFixture, role string, uid uint64, shown string) {
	t.Helper()
	kg, admin := f.kgA.ID, f.actor.AdminUserID
	if role == "teacher" {
		_, err := f.teachers.UpdateTeacher(f.ctx, kg, admin, uid, UpdateTeacherReq{
			ClassAssignments: []classAssignmentItem{{ClassID: f.classA.ID, Title: "assistant"}},
		}, "", "")
		require.NoError(t, err)
		return
	}
	child := domain.Student{KindergartenID: kg, ClassID: f.classA.ID, Name: "other", Status: 1, Birthday: time.Now(), EnrollDate: time.Now(), StudentNo: "another"}
	require.NoError(t, f.db.Create(&child).Error)
	// Both the dedicated contact and its legacy counterpart must accept
	// a change of binding with the exact value returned by GET.
	row, err := f.parents.GetParent(f.ctx, kg, uid)
	require.NoError(t, err)
	require.Equal(t, shown, row.Nickname)
	editor := domain.User{Nickname: "review operator"}
	require.NoError(t, f.db.Create(&editor).Error)
	admin = editor.ID
	roleRow := domain.UserRole{UserID: admin, Role: "admin", KindergartenID: &kg}
	require.NoError(t, f.db.Create(&roleRow).Error)
	req := UpdateParentReq{
		Nickname: rosterTestLabel("legacy"), StudentBindings: []studentBindingItem{{StudentID: child.ID, Relation: "mother"}},
	}
	if shown == "" {
		_, err = f.parents.UpdateParent(f.ctx, kg, admin, uid, req, "", "")
		require.ErrorIs(t, err, ErrDedicatedContactReview)
	}
	req.Nickname = &row.Nickname
	_, err = f.parents.UpdateParent(f.ctx, kg, admin, uid, req, "", "")
	require.ErrorIs(t, err, ErrDedicatedContactChanged)
	require.NotNil(t, row.Contact)
	req.AuthVersion = &row.Contact.AuthVersion
	req.StudentBindings[0].ClassID = f.classA.ID
	_, err = f.parents.UpdateParent(f.ctx, kg, admin, uid, req, "", "")
	require.ErrorIs(t, err, ErrParentBindingForbidden)
	require.NoError(t, f.db.Model(&roleRow).Update("admin_role", "super_admin").Error)
	for _, classID := range []uint64{0, f.classA.ID + 1} {
		req.StudentBindings[0].ClassID = classID
		_, err = f.parents.UpdateParent(f.ctx, kg, admin, uid, req, "", "")
		require.ErrorIs(t, err, ErrDedicatedContactChanged)
	}
	req.StudentBindings[0].ClassID = f.classA.ID
	_, err = f.parents.UpdateParent(f.ctx, kg, admin, uid, req, "", "")
	require.NoError(t, err)
	var account domain.User
	require.NoError(t, f.db.First(&account, uid).Error)
	require.Equal(t, "legacy", account.Nickname)
	var link domain.StudentParent
	require.NoError(t, f.db.Where("user_id=? AND student_id=?", uid, child.ID).First(&link).Error)
	require.Equal(t, domain.RelationMother, link.Relation)
}

func requireStaleReview(t *testing.T, f *contactFixture, uid, version uint64) {
	t.Helper()
	err := f.support.ConfirmDedicatedContact(f.ctx, f.actor, f.actor.Role, uid, reviewContact(reviewPhone, version))
	require.ErrorIs(t, err, ErrDedicatedContactChanged)
	var count int64
	require.NoError(t, f.db.Model(&domain.OperationLog{}).Where("kindergarten_id=? AND target_id=? AND action='confirm_contact'", f.kgA.ID, uid).Count(&count).Error)
	require.Zero(t, count)
}

func TestDedicatedContactLegacyCurrentRead(t *testing.T) {
	for _, scenario := range []string{"revision", "phone"} {
		t.Run(scenario, func(t *testing.T) {
			db, kg, cl := committedContactClass(t)
			f := contactServices(db)
			f.kgA, f.classA, f.actor = kg, cl, rosterActor(kg.ID, 42, "teacher", "", "")
			uid := seedLegacyContact(t, f, "teacher", "")
			stale := db.Begin(&sql.TxOptions{Isolation: sql.LevelRepeatableRead})
			require.NoError(t, stale.Error)
			t.Cleanup(func() { require.NoError(t, stale.Rollback().Error) })
			reader := contactServices(stale)
			reader.kgA, reader.actor = kg, f.actor
			_, previous, _ := readReview(t, reader.ctx, reader, "teacher", uid, false)
			if scenario == "revision" {
				changeReviewLink(t, f, "teacher", uid, "")
				requireStaleReview(t, reader, uid, previous.AuthVersion)
			} else {
				// An unconverted member with the same normalized number entered
				// this roster after the older snapshot was established.
				seedLegacyContact(t, f, "teacher", "+86 130-0000-0267")
				require.ErrorIs(t, reader.support.ConfirmDedicatedContact(reader.ctx, f.actor, "teacher", uid, reviewContact(reviewPhone, previous.AuthVersion)), ErrDedicatedContactReview)
			}
			contact, err := reader.repo.Member(reader.ctx, kg.ID, "teacher", uid, true)
			require.NoError(t, err)
			require.Nil(t, contact)
		})
	}
}

func TestDedicatedContactPortalLinks(t *testing.T) {
	for _, scenario := range []string{"legacy", "pending", "shared"} {
		t.Run(scenario, func(t *testing.T) {
			f := setupContacts(t)
			f.actor.Role = "parent"
			kg := f.kgA.ID
			if scenario == "shared" {
				require.NoError(t, f.db.Model(&f.kgA).Update("app_channel", domain.AppChannelShared).Error)
			}
			uid := seedLegacyContact(t, f, "parent", "")
			portal := &ParentPortalService{db: f.db, classes: repository.NewClassRepo(f.db)}
			pc := &ParentPortalContext{UserID: uid, KindergartenID: kg}
			child := domain.Student{KindergartenID: kg, ClassID: f.classA.ID, Name: "second", StudentNo: "second", Birthday: time.Now(), EnrollDate: time.Now()}
			require.NoError(t, f.db.Create(&child).Error)
			var version uint64
			if scenario == "pending" {
				require.NoError(t, f.repo.Store(f.ctx, &domain.DedicatedContact{KindergartenID: kg, Role: "parent", UserID: uid, Phone: reviewPhone, Active: true}))
				version = 1
			}
			if scenario == "shared" {
				_, err := portal.BindStudent(f.ctx, pc, child.StudentNo)
				require.NoError(t, err)
				require.NoError(t, portal.UnbindStudent(f.ctx, pc, child.ID))
				_, err = portal.BindStudent(f.ctx, pc, child.StudentNo)
				require.NoError(t, err)
				n, err := f.repo.LockReviewVersion(f.ctx, kg, "parent", uid)
				require.NoError(t, err)
				require.Zero(t, n)
				return
			}
			// Neither a guessed number nor a stale shared session is proof
			// that the actor can change dedicated guardianship.
			for _, number := range []string{child.StudentNo, "missing"} {
				_, err := portal.BindStudent(f.ctx, pc, number)
				require.ErrorIs(t, err, ErrParentForbidden)
			}
			var original domain.StudentParent
			require.NoError(t, f.db.Where("user_id=?", uid).First(&original).Error)
			require.ErrorIs(t, portal.UnbindStudent(f.ctx, pc, original.StudentID), ErrParentNotFound)
			_, current, link := readReview(t, f.ctx, f, "parent", uid, false)
			require.Equal(t, "child", link)
			require.Equal(t, ContactState{AuthVersion: version}, current)
		})
	}
}

func TestDedicatedContactReviewSnapshot(t *testing.T) {
	for _, role := range []string{"teacher", "parent"} {
		for _, surface := range []string{"detail", "list"} {
			t.Run(role+"_"+surface, func(t *testing.T) {
				db, kg, cl := committedContactClass(t)
				f := contactServices(db)
				f.kgA, f.classA, f.actor = kg, cl, rosterActor(kg.ID, 42, role, "", "")
				uid := seedLegacyContact(t, f, role, "")
				pending := domain.DedicatedContact{KindergartenID: kg.ID, UserID: uid, Role: role, Phone: reviewPhone, Active: true}
				require.NoError(t, f.repo.Store(f.ctx, &pending))
				list := surface == "list"
				phone, old, link := readReview(t, f.ctx, f, role, uid, list)

				// Interleave a committed write on a second connection between
				// reading the links and the version (opposite order for lists).
				reader, cancel := context.WithTimeout(f.ctx, 10*time.Second)
				defer cancel()
				pause := "class_teachers"
				if role == "parent" {
					pause = "student_parents"
				}
				if list {
					pause = "dedicated_contacts"
				}
				const hook = "test:interleave_roster_change"
				changed := false
				var pools []gorm.ConnPool
				require.NoError(t, db.Callback().Query().After("gorm:after_query").Register(hook, func(tx *gorm.DB) {
					if tx.Statement.Context != reader {
						return
					}
					pools = append(pools, tx.Statement.ConnPool)
					if !changed && tx.Statement.Table == pause {
						changed = true
						changeReviewLink(t, f, role, uid, "legacy")
					}
				}))
				t.Cleanup(func() { require.NoError(t, db.Callback().Query().Remove(hook)) })
				gotPhone, got, gotLink := readReview(t, reader, f, role, uid, list)
				require.True(t, changed)
				require.Equal(t, phone, gotPhone)
				require.Equal(t, link, gotLink)
				require.Equal(t, old, got, "a viewer of the old relationship must not receive the replacement version")
				require.IsType(t, (*sql.Tx)(nil), pools[0])
				for _, pool := range pools {
					require.Same(t, pools[0], pool, "preloads, roles, profile and contact share one snapshot")
				}
				requireStaleReview(t, f, uid, got.AuthVersion)
				_, current, newLink := readReview(t, f.ctx, f, role, uid, false)
				require.NotEqual(t, link, newLink)
				require.Equal(t, ContactState{AuthVersion: old.AuthVersion + 1}, current)
				require.NoError(t, f.support.ConfirmDedicatedContact(f.ctx, f.actor, role, uid, reviewContact(reviewPhone, current.AuthVersion)))
			})
		}
	}
}

func TestDedicatedContactLegacyReviewVersion(t *testing.T) {
	for _, tc := range []struct{ role, change string }{
		{"teacher", "edit"}, {"parent", "edit"}, {"teacher", "return"}, {"parent", "return"},
		{"teacher", "class"}, {"parent", "move"}, {"teacher", "unbind"}, {"parent", "unbind"},
	} {
		t.Run(tc.role+"_"+tc.change, func(t *testing.T) {
			f := setupContacts(t)
			f.actor.Role = tc.role
			kg := f.kgA.ID
			uid := seedLegacyContact(t, f, tc.role, "+86 130-0000-0266")
			phone, before, _ := readReview(t, f.ctx, f, tc.role, uid, false)
			require.Empty(t, phone)
			require.Equal(t, ContactState{}, before)
			want := uint64(1)
			switch tc.change {
			case "edit":
				changeReviewLink(t, f, tc.role, uid, "")
			case "return":
				want = 2
				for _, status := range []int8{2, 1} {
					_, err := updateRosterStatus(f.ctx, f.db, f.actor, uid, status, "")
					require.NoError(t, err)
				}
			case "class":
				require.NoError(t, repository.NewClassRepo(f.db).ReplaceClassTeachers(f.ctx, kg, f.classA.ID, []domain.ClassTeacher{{UserID: uid, Title: "assistant"}}))
			case "move":
				other := domain.Class{KindergartenID: kg, Name: "other"}
				require.NoError(t, f.db.Create(&other).Error)
				var st domain.Student
				require.NoError(t, f.db.Where("kindergarten_id=?", kg).Take(&st).Error)
				_, err := repository.NewClassRepo(f.db).UpdateStudentsClass(f.ctx, kg, f.classA.ID, other.ID, []uint64{st.ID})
				require.NoError(t, err)
			case "unbind":
				id := f.endpoint(t, kg, tc.role, uid)
				_, err := f.support.UnbindIdentity(f.ctx, f.actor, uid, id.ID)
				require.NoError(t, err)
			}
			requireStaleReview(t, f, uid, before.AuthVersion)
			current, err := f.repo.Member(f.ctx, kg, tc.role, uid, false)
			require.NoError(t, err)
			require.Nil(t, current)
			for _, list := range []bool{false, true} {
				number, state, _ := readReview(t, f.ctx, f, tc.role, uid, list)
				require.Empty(t, number)
				require.Equal(t, ContactState{AuthVersion: want}, state)
			}
			request := reviewContact(reviewPhone, want)
			broken := *f.support
			broken.oplogs = nil
			require.Error(t, broken.ConfirmDedicatedContact(f.ctx, f.actor, tc.role, uid, request))
			require.NoError(t, f.support.ConfirmDedicatedContact(f.ctx, f.actor, tc.role, uid, request))
			number, state, _ := readReview(t, f.ctx, f, tc.role, uid, false)
			require.Equal(t, reviewPhone, number)
			require.Equal(t, ContactState{Confirmed: true, AuthVersion: want + 1}, state)
		})
	}
}

// Correcting a pending record must not silently change another child. Use the
// same data for the positive case so that rejected attempts cannot hide a write.
func TestDedicatedParentEditCorrectsOnlyOneLink(t *testing.T) {
	f := setupContacts(t)
	admin, kg := f.actor.AdminUserID, f.kgA.ID
	uid := seedLegacyContact(t, f, "parent", "")
	db, ctx := f.db, f.ctx
	require.NoError(t, db.Model(&domain.UserRole{}).Where("kindergarten_id=? AND user_id=? AND role='admin'", kg, admin).Update("admin_role", "super_admin").Error)
	newChild := func(name string) domain.Student {
		t.Helper()
		child := domain.Student{KindergartenID: kg, ClassID: f.classA.ID, Name: name, Status: 1, Birthday: time.Now(), EnrollDate: time.Now(), StudentNo: name}
		require.NoError(t, db.Create(&child).Error)
		return child
	}
	sibling, corrected := newChild("sibling"), newChild("corrected")
	retained := domain.StudentParent{StudentID: sibling.ID, UserID: uid, Relation: domain.RelationFather, IsPrimary: true}
	require.NoError(t, db.Create(&retained).Error)
	snapshot, err := f.parents.GetParent(ctx, kg, uid)
	require.NoError(t, err)
	require.Len(t, snapshot.Children, 2)
	require.Equal(t, &ContactState{}, snapshot.Contact)
	next := studentBindingItem{StudentID: corrected.ID, ClassID: corrected.ClassID, Relation: "mother"}
	keep := studentBindingItem{StudentID: sibling.ID, Relation: "father", IsPrimary: true}
	update := func(items ...studentBindingItem) error {
		_, err := f.parents.UpdateParent(ctx, kg, admin, uid, UpdateParentReq{
			AuthVersion: &snapshot.Contact.AuthVersion, Nickname: &snapshot.Nickname, StudentBindings: items,
		}, "", "")
		return err
	}
	other := keep
	other.IsPrimary = false
	require.ErrorIs(t, update(next), ErrDedicatedContactChanged)
	require.ErrorIs(t, update(next, other), ErrDedicatedContactChanged)
	other.IsPrimary, other.Relation = true, "other"
	require.ErrorIs(t, update(other, next), ErrDedicatedContactChanged)
	for _, child := range snapshot.Children {
		if child.StudentID != sibling.ID {
			original := studentBindingItem{StudentID: child.StudentID, Relation: "mother"}
			require.ErrorIs(t, update(next, keep, original), ErrDedicatedContactChanged)
		}
	}
	unchanged, err := f.parents.GetParent(ctx, kg, uid)
	require.NoError(t, err)
	require.Equal(t, snapshot, unchanged)
	require.NoError(t, update(next, keep))
	require.NoError(t, db.First(&domain.StudentParent{}, retained.ID).Error)
	after, err := f.parents.GetParent(ctx, kg, uid)
	require.NoError(t, err)
	require.Equal(t, &ContactState{AuthVersion: 1}, after.Contact)
	require.Len(t, after.Children, 2)
	require.ErrorIs(t, update(next, keep), ErrDedicatedContactChanged)
}
