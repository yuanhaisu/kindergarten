package service

import (
	"database/sql/driver"
	"errors"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/pkg/pagination"
)

func TestAdminRosterDisplayBatchScope(t *testing.T) {
	f := setupContacts(t)
	ctx, db, kg, admin := f.ctx, f.db, f.kgA.ID, f.actor.AdminUserID
	const phone = "13000000821"
	teacher, err := f.teachers.CreateTeacher(ctx, kg, admin, teacherForm(f.classA.ID, phone), "", "")
	require.NoError(t, err)
	child, err := f.students.CreateStudent(ctx, kg, admin, studentForm(f.classA.ID, "Batch child", phone), "", "")
	require.NoError(t, err)
	parent, err := f.repo.FindByPhone(ctx, kg, domain.ClientRoleParent, phone, false)
	require.NoError(t, err)
	require.NotNil(t, parent)

	foreign := f.kgB.ID
	require.NoError(t, db.Create(&domain.TeacherProfile{
		KindergartenID: foreign, UserID: teacher.ID, Status: 2, JoinDate: time.Date(2024, 1, 1, 0, 0, 0, 0, time.UTC),
	}).Error)
	require.NoError(t, db.Create(&domain.ParentProfile{KindergartenID: foreign, UserID: parent.UserID, Status: 2}).Error)
	deleted := domain.User{Nickname: "Soft deleted roster user"}
	require.NoError(t, db.Create(&deleted).Error)
	for _, role := range []string{domain.ClientRoleParent, domain.ClientRoleTeacher} {
		require.NoError(t, db.Create(&domain.UserRole{KindergartenID: &kg, UserID: deleted.ID, Role: role}).Error)
	}
	require.NoError(t, db.Create(&domain.ParentProfile{KindergartenID: kg, UserID: deleted.ID, Status: 1}).Error)
	require.NoError(t, db.Create(&domain.TeacherProfile{KindergartenID: kg, UserID: deleted.ID, Status: 1, JoinDate: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)}).Error)
	require.NoError(t, db.Delete(&deleted).Error)

	require.NoError(t, readRosterSnapshot(ctx, db, func(s rosterReader) error {
		users := s.listUsers(ctx, []uint64{parent.UserID, deleted.ID})
		require.Contains(t, users, parent.UserID)
		require.NotContains(t, users, deleted.ID)
		return nil
	}))

	localTeacher, err := repository.NewTeacherRepo(db).FindProfile(ctx, kg, teacher.ID)
	require.NoError(t, err)
	require.NotNil(t, localTeacher)
	for _, manage := range []bool{true, false} {
		teachers, teacherTotal, _, _, err := f.teachers.ListTeachers(ctx, kg, pagination.Query{}, nil, nil, manage)
		require.NoError(t, err)
		require.EqualValues(t, 1, teacherTotal)
		require.Len(t, teachers, 1)
		require.Equal(t, teacher.ID, teachers[0].ID)
		require.EqualValues(t, 1, teachers[0].Status)
		require.Equal(t, localTeacher.JoinDate.Format("2006-01-02"), teachers[0].JoinDate)
		require.Equal(t, "130****0821", teachers[0].Phone)
		require.Len(t, teachers[0].Classes, 1)
		require.Equal(t, f.classA.ID, teachers[0].Classes[0].ClassID)

		parents, parentTotal, _, _, err := f.parents.ListParents(ctx, kg, pagination.Query{}, nil, manage)
		require.NoError(t, err)
		require.EqualValues(t, 1, parentTotal)
		require.Len(t, parents, 1)
		require.Equal(t, parent.UserID, parents[0].ID)
		require.EqualValues(t, 1, parents[0].Status)
		require.Equal(t, "130****0821", parents[0].Phone)
		require.Len(t, parents[0].Children, 1)
		require.Equal(t, child.ID, parents[0].Children[0].StudentID)
		if manage {
			require.NotNil(t, teachers[0].Contact)
			require.True(t, teachers[0].Contact.Confirmed)
			require.NotNil(t, parents[0].Contact)
			require.True(t, parents[0].Contact.Confirmed)
		} else {
			require.Nil(t, teachers[0].Contact)
			require.Nil(t, parents[0].Contact)
		}
	}
}

func TestAdminRosterDisplayBatchReadFailure(t *testing.T) {
	connection, mock, err := sqlmock.New()
	require.NoError(t, err)
	t.Cleanup(func() { _ = connection.Close() })
	dialector := mysql.New(mysql.Config{Conn: connection, SkipInitializeWithVersion: true})
	db, err := gorm.Open(dialector, &gorm.Config{DisableAutomaticPing: true, Logger: logger.Discard})
	require.NoError(t, err)

	ids := []uint64{21, 22, 23}
	readErr := errors.New("profile query failed")
	mock.ExpectBegin()
	mock.ExpectQuery("FROM `teacher_profiles`.*ORDER BY id ASC").
		WithArgs(7, 21, 22, 23).WillReturnError(readErr)
	mock.ExpectRollback()
	err = readRosterSnapshot(t.Context(), db, func(s rosterReader) error {
		_, err := s.listProfiles(t.Context(), 7, domain.ClientRoleTeacher, ids)
		return err
	})
	require.ErrorIs(t, err, readErr)

	mock.ExpectBegin()
	mock.ExpectQuery("FROM `users` WHERE id IN").
		WithArgs(21, 22, 23).WillReturnError(driver.ErrBadConn)
	mock.ExpectQuery("FROM `users` WHERE `users`[.]`id` =").
		WithArgs(21, 1).WillReturnRows(sqlmock.NewRows([]string{"id", "phone"}).AddRow(21, "13000000721"))
	mock.ExpectQuery("FROM `users` WHERE `users`[.]`id` =").
		WithArgs(22, 1).WillReturnRows(sqlmock.NewRows([]string{"id", "phone"}))
	mock.ExpectQuery("FROM `users` WHERE `users`[.]`id` =").
		WithArgs(23, 1).WillReturnError(driver.ErrBadConn)
	mock.ExpectCommit()
	err = readRosterSnapshot(t.Context(), db, func(s rosterReader) error {
		users := s.listUsers(t.Context(), ids)
		require.Len(t, users, 1)
		require.Equal(t, "13000000721", users[21].Phone)
		return nil
	})
	require.NoError(t, err)
	require.NoError(t, mock.ExpectationsWereMet())
}
