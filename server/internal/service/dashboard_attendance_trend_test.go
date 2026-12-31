package service

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/testutil/testdb"
)

func TestDashboardAttendanceTrend_BatchesMatchDailyAttendance(t *testing.T) {
	tx := testdb.Open(t).Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { require.NoError(t, tx.Rollback().Error) })
	exec := func(query string, args ...any) {
		t.Helper()
		require.NoError(t, tx.Exec(query, args...).Error)
	}
	const garden, otherGarden = 188512, 188513
	const class, otherClass = 1885121, 1885131
	const present, synthetic, absent, inactive, other = 18851201, 18851202, 18851203, 18851204, 18851301
	const reviewer = 188512001
	exec("INSERT INTO users (id,nickname,phone) VALUES (?,'Reviewer','13718851200')", reviewer)
	exec("INSERT INTO kindergartens (id,name,app_channel) VALUES (?,'Attendance trend','dedicated'),(?,'Neighbor','shared')", garden, otherGarden)
	exec("INSERT INTO classes (id,kindergarten_id,name) VALUES (?,?,'Class'),(?,?,'Neighbor class')", class, garden, otherClass, otherGarden)
	exec(`INSERT INTO students (id,kindergarten_id,class_id,name,status,avatar) VALUES
		(?,?,?,'Present',1,'synthetic'),(?,?,?,'Leave only',1,'synthetic'),
		(?,?,?,'Automatic absence',1,'synthetic'),(?,?,?,'Inactive',0,'synthetic'),
		(?,?,?,'Neighbor student',1,'synthetic')`,
		present, garden, class, synthetic, garden, class, absent, garden, class,
		inactive, garden, class, other, otherGarden, otherClass)

	const attendance = 188512500
	exec(`INSERT INTO attendances (id,kindergarten_id,class_id,student_id,date,status,recorder_id) VALUES
		(?,?,?,?,'2026-12-31',?,?),(?,?,?,?,'2027-01-01',?,NULL),
		(?,?,?,?,'2026-12-31',?,NULL),(?,?,?,?,'2026-12-31',?,NULL),
		(?,?,?,?,'2026-12-31',?,NULL)`,
		attendance, garden, class, present, domain.AttendanceLate, reviewer,
		attendance+1, garden, class, present, domain.AttendancePresent,
		attendance+2, garden, class, absent, domain.AttendanceAbsent,
		attendance+3, garden, class, inactive, domain.AttendancePresent,
		attendance+4, otherGarden, otherClass, other, domain.AttendancePresent)

	const approved = 188512600
	exec(`INSERT INTO leave_requests (id,kindergarten_id,class_id,student_id,applicant_id,reason,start_date,end_date,status) VALUES
		(?,?,?,?,?,'Cross year','2026-12-30 12:00:00','2027-01-01 00:00:00',?),
		(?,?,?,?,?,'Overlapping','2026-12-31 00:00:00','2027-01-01 00:00:00',?),
		(?,?,?,?,?,'No attendance','2026-12-31 00:00:00','2027-01-02 00:00:00',?),
		(?,?,?,?,?,'Pending','2026-12-31 00:00:00','2027-01-02 00:00:00',?),
		(?,?,?,?,?,'Ends at beginning','2026-12-30 00:00:00','2026-12-31 00:00:00',?),
		(?,?,?,?,?,'Crosses batches','2027-01-03 12:00:00','2027-01-05 00:00:00',?),
		(?,?,?,?,?,'Starts at end','2027-01-07 00:00:00','2027-01-08 00:00:00',?)`,
		approved, garden, class, present, reviewer, domain.LeaveStatusApproved,
		approved+1, garden, class, present, reviewer, domain.LeaveStatusApproved,
		approved+2, garden, class, synthetic, reviewer, domain.LeaveStatusApproved,
		approved+3, garden, class, absent, reviewer, domain.LeaveStatusPending,
		approved+4, garden, class, synthetic, reviewer, domain.LeaveStatusApproved,
		approved+5, garden, class, synthetic, reviewer, domain.LeaveStatusApproved,
		approved+6, garden, class, synthetic, reviewer, domain.LeaveStatusApproved)
	exec(`INSERT INTO attendance_resolutions (kindergarten_id,student_id,attendance_id,leave_id,day,decision,reason,reviewer_id,created_at)
		VALUES (?,?,?,?,'2026-12-31','present','Keep late arrival',?,NOW(3)),
		       (?,?,?,?,'2027-01-01','PRESENT','Legacy spelling',?,NOW(3))`,
		garden, present, attendance, approved, reviewer,
		garden, present, attendance+1, approved, reviewer)

	ctx := context.Background()
	reviewDay := time.Date(2026, time.December, 31, 0, 0, 0, 0, shanghaiLoc())
	reviewed, err := repository.NewAttendanceRepo(tx).DailyRecords(ctx, garden, nil, nil, reviewDay)
	require.NoError(t, err)
	require.EqualValues(t, reviewer, reviewed[present].ReviewerID)
	require.Empty(t, reviewed[present].ReviewerName, "the dedicated garden must not expose an unscoped account name")
	repo := repository.NewDashboardRepo(tx)
	svc := NewDashboardService(repo, repository.NewKindergartenRepo(tx))
	to := time.Date(2027, time.January, 7, 0, 0, 0, 0, shanghaiLoc())
	for _, span := range []int{7, 30} {
		from := to.AddDate(0, 0, -span)
		got, err := svc.attendanceTrendDays(ctx, garden, from, to)
		require.NoError(t, err)
		require.Len(t, got, span)
		for i, day := 0, from; day.Before(to); i, day = i+1, day.AddDate(0, 0, 1) {
			p, l, a, err := repo.AttendanceDayAgg(ctx, garden, day, day.AddDate(0, 0, 1))
			require.NoError(t, err)
			require.Equal(t, AttendanceTrendPoint{Date: day.Format(time.DateOnly), Present: p, Leave: l, Absent: a, Rate: pct1(p, p+l+a)}, got[i])
		}
		points := got[len(got)-7:]
		require.Equal(t, AttendanceTrendPoint{Date: "2026-12-31", Present: 1, Leave: 1, Absent: 1, Rate: pct1(1, 3)}, points[0])
		require.Equal(t, AttendanceTrendPoint{Date: "2027-01-01", Leave: 2, Rate: pct1(0, 2)}, points[1])
		require.Equal(t, AttendanceTrendPoint{Date: "2027-01-02", Leave: 1, Rate: pct1(0, 1)}, points[2])
		require.Equal(t, AttendanceTrendPoint{Date: "2027-01-05", Leave: 1, Rate: pct1(0, 1)}, points[5])
		require.Equal(t, AttendanceTrendPoint{Date: "2027-01-06", Rate: pct1(0, 0)}, points[6])
	}
}
