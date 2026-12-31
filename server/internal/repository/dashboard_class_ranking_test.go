package repository

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/testutil/testdb"
)

func TestDashboardClassRankingMySQL(t *testing.T) {
	db := testdb.Open(t).Begin()
	require.NoError(t, db.Error)
	t.Cleanup(func() { require.NoError(t, db.Rollback().Error) })
	exec := func(query string, args ...any) {
		t.Helper()
		require.NoError(t, db.Exec(query, args...).Error)
	}
	const garden, otherGarden = 188681, 188682
	const active, empty, deleted, otherClass = 1886811, 1886812, 1886813, 1886821
	const late, leave, inactive, deletedStudent, otherWithSameClass, otherStudent = 18868101, 18868102, 18868103, 18868104, 18868201, 18868202
	const applicant = 188681001
	exec("INSERT INTO users (id,nickname) VALUES (?,'Applicant')", applicant)
	exec("INSERT INTO kindergartens (id,name) VALUES (?,'Garden'),(?,'Other garden')", garden, otherGarden)
	exec(`INSERT INTO classes (id,kindergarten_id,name,deleted_at) VALUES
		(?,?,'Active',NULL),(?,?,'Empty',NULL),(?,?,'Deleted',NOW(3)),(?,?,'Other',NULL)`,
		active, garden, empty, garden, deleted, garden, otherClass, otherGarden)
	exec(`INSERT INTO students (id,kindergarten_id,class_id,name,status,deleted_at) VALUES
		(?,?,?,'Late',1,NULL),(?,?,?,'Leave',1,NULL),(?,?,?,'Inactive',0,NULL),
		(?,?,?,'Deleted',1,NOW(3)),(?,?,?,'Other garden with same class ID',1,NULL),(?,?,?,'Other',1,NULL)`,
		late, garden, active, leave, garden, active, inactive, garden, active,
		deletedStudent, garden, active, otherWithSameClass, otherGarden, active, otherStudent, otherGarden, otherClass)
	exec(`INSERT INTO attendances (kindergarten_id,class_id,student_id,date,status) VALUES
		(?,?,?,'2026-12-21',?),(?,?,?,'2026-12-21',?),(?,?,?,'2026-12-21',?),
		(?,?,?,'2026-12-21',?),(?,?,?,'2026-12-21',?)`,
		garden, active, late, domain.AttendanceLate, garden, active, leave, domain.AttendancePresent,
		garden, active, inactive, domain.AttendancePresent, garden, active, deletedStudent, domain.AttendancePresent,
		otherGarden, otherClass, otherStudent, domain.AttendancePresent)
	exec(`INSERT INTO leave_requests (kindergarten_id,class_id,student_id,applicant_id,reason,start_date,end_date,status)
		VALUES (?,?,?,?,'Approved leave','2026-12-21','2026-12-21',?)`,
		garden, active, leave, applicant, domain.LeaveStatusApproved)

	repo := NewDashboardRepo(db)
	day := time.Date(2026, time.December, 21, 0, 0, 0, 0, time.Local)
	rows, err := repo.ClassRankingToday(context.Background(), garden, day, day.AddDate(0, 0, 1))
	require.NoError(t, err)
	require.ElementsMatch(t, []ClassRankingRow{
		{ClassID: active, ClassName: "Active", Present: 1, Total: 2},
		{ClassID: empty, ClassName: "Empty"},
	}, rows)

	rows, err = repo.ClassRankingToday(context.Background(), otherGarden, day, day.AddDate(0, 0, 1))
	require.NoError(t, err)
	require.Equal(t, []ClassRankingRow{{ClassID: otherClass, ClassName: "Other", Present: 1, Total: 1}}, rows)
}

func TestDashboardClassRankingCountFailure(t *testing.T) {
	conn, mock, err := sqlmock.New()
	require.NoError(t, err)
	t.Cleanup(func() {
		mock.ExpectClose()
		require.NoError(t, conn.Close())
	})
	db, err := gorm.Open(mysql.New(mysql.Config{Conn: conn, SkipInitializeWithVersion: true}), &gorm.Config{})
	require.NoError(t, err)
	countErr := errors.New("student count unavailable")
	mock.ExpectQuery("SELECT .*classes.*").WithArgs(7).
		WillReturnRows(sqlmock.NewRows([]string{"id", "name"}).AddRow(11, "First").AddRow(12, "Second"))
	mock.ExpectQuery("SELECT .*attendances.*").WillReturnRows(sqlmock.NewRows([]string{"student_id"}))
	mock.ExpectQuery("SELECT .*leave_requests.*").WillReturnRows(sqlmock.NewRows([]string{"student_id"}))
	mock.ExpectQuery(`SELECT class_id, COUNT\(\*\) AS cnt .*GROUP BY`).
		WithArgs(7, 1, 11, 12).WillReturnError(countErr)

	day := time.Date(2026, time.December, 21, 0, 0, 0, 0, time.UTC)
	rows, err := NewDashboardRepo(db).ClassRankingToday(context.Background(), 7, day, day.AddDate(0, 0, 1))
	require.ErrorIs(t, err, countErr)
	require.Nil(t, rows)
	require.NoError(t, mock.ExpectationsWereMet())
}
