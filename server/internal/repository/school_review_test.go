package repository

import (
	"context"
	"errors"
	"github.com/DATA-DOG/go-sqlmock"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"kindergarten-server/internal/domain"
	"regexp"
	"testing"
	"time"
)

func TestApprovedLeaveOverlay(t *testing.T) {
	day := time.Date(2026, 12, 15, 0, 0, 0, 0, time.FixedZone("CST", 8*3600))
	next := day.AddDate(0, 0, 1)
	punch := day.Add(8 * time.Hour)
	rows := []AttendanceRecordJoinRow{
		{StudentID: 1, Date: day, Status: domain.AttendancePresent, CheckInTime: &punch},
		{StudentID: 2, Date: day, Status: domain.AttendanceAbsent},
		{StudentID: 3, Date: day, Status: domain.AttendanceLate},
		{StudentID: 4, Date: day, Status: domain.AttendancePresent},
	}
	leave := AttendanceRecordJoinRow{StudentID: 1, StartDate: day.AddDate(0, 0, -1), EndDate: next}
	got := overlayLeaves(rows, []AttendanceRecordJoinRow{leave, leave, {StudentID: 2, StartDate: day, EndDate: day}, {StudentID: 3, StartDate: day, EndDate: day}}, day, next.AddDate(0, 0, 1))
	if len(got) != 5 || !got[0].Conflict || got[0].CheckInTime != &punch || got[1].Conflict || !got[2].Conflict || got[3].Status != domain.AttendancePresent || !got[4].Date.Equal(next) || got[4].Conflict {
		t.Fatalf("wrong daily records: %+v", got)
	}
	for _, i := range []int{0, 1, 2, 4} {
		if got[i].Status != domain.AttendanceLeave {
			t.Fatal(i)
		}
	}
}

func TestApprovedNoticeClock(t *testing.T) {
	now := time.Now()
	future, past := now.Add(time.Hour), now.Add(-time.Hour)
	for _, at := range []*time.Time{nil, &now, &past, &future} {
		st, published := approvedNoticeState(at, now)
		if at == &future {
			if st != domain.NoticeStatusScheduled || published != nil {
				t.Fatal("early publication")
			}
		} else if st != domain.NoticeStatusPublished || published == nil || !published.Equal(now) {
			t.Fatal("not published after approval")
		}
	}
}

const gardenReviewLock = "SELECT `id`,`app_channel` FROM `kindergartens` WHERE `kindergartens`.`id` = ? ORDER BY `kindergartens`.`id` LIMIT ? FOR UPDATE"

func TestReviewRequiresDedicatedGuard(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		mock.ExpectClose()
		if err := db.Close(); err != nil {
			t.Errorf("close mock database: %v", err)
		}
	})
	g, err := gorm.Open(mysql.New(mysql.Config{Conn: db, SkipInitializeWithVersion: true}), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(gardenReviewLock)).
		WithArgs(7, 1).WillReturnRows(sqlmock.NewRows([]string{"id", "app_channel"}).AddRow(7, domain.AppChannelDedicated))
	// No query or write for the notice is allowed before authorisation.
	mock.ExpectRollback()
	now := time.Now()
	err = NewAuditRepo(g).DecideNotice(context.Background(), &domain.ContentAudit{
		KindergartenID: 7, TargetID: 9, Status: domain.AuditStatusApproved, ReviewedAt: &now,
	})
	if !errors.Is(err, ErrNoticeAuthorityChanged) {
		t.Fatalf("unexpected result without dedicated guard: %v", err)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatal(err)
	}
}

func TestReviewDecisionTransaction(t *testing.T) {
	for _, tc := range []struct {
		name     string
		decision domain.AuditStatus
		rows     int64
		want     int64
	}{
		{"approve", 1, 1, 2}, {"reject", 2, 1, 0}, {"already handled", 1, 0, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				mock.ExpectClose()
				if err := db.Close(); err != nil {
					t.Errorf("close mock database: %v", err)
				}
			})
			g, err := gorm.Open(mysql.New(mysql.Config{Conn: db, SkipInitializeWithVersion: true}), &gorm.Config{})
			if err != nil {
				t.Fatal(err)
			}
			now := time.Now()
			mock.ExpectBegin()
			// The garden must be locked first so its channel cannot change
			// between choosing the review rules and updating the notice.
			mock.ExpectQuery(regexp.QuoteMeta(gardenReviewLock)).
				WithArgs(7, 1).WillReturnRows(sqlmock.NewRows([]string{"id", "app_channel"}).AddRow(7, domain.AppChannelShared))
			mock.ExpectQuery("SELECT .*notices.*kindergarten_id = .*AND id = .*AND status = .*FOR UPDATE").WithArgs(7, 9, 4, 1).WillReturnRows(sqlmock.NewRows([]string{"id", "kindergarten_id", "status"}).AddRow(9, 7, 4))
			mock.ExpectExec("UPDATE .*content_audits.*WHERE .*target_type = .*target_id = .*status = ").WillReturnResult(sqlmock.NewResult(0, tc.rows))
			if tc.rows == 0 {
				mock.ExpectRollback()
			} else {
				update := mock.ExpectExec("UPDATE .*notices.*SET .*status.*WHERE ")
				if tc.decision == domain.AuditStatusApproved {
					update.WithArgs(now, tc.want, sqlmock.AnyArg(), 9)
				} else {
					update.WithArgs(nil, nil, tc.want, sqlmock.AnyArg(), 9)
				}
				update.WillReturnResult(sqlmock.NewResult(0, 1))
				mock.ExpectCommit()
			}
			err = NewAuditRepo(g).DecideNotice(context.Background(), &domain.ContentAudit{KindergartenID: 7, TargetID: 9, Status: tc.decision, ReviewedAt: &now})
			if (err != nil) != (tc.rows == 0) {
				t.Fatal(err)
			}
			if err := mock.ExpectationsWereMet(); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestPrincipalDecisionOneDayOnly(t *testing.T) {
	day := time.Date(2026, 12, 15, 0, 0, 0, 0, time.UTC)
	next := day.AddDate(0, 0, 1)
	leave := AttendanceRecordJoinRow{StudentID: 1, StartDate: day, EndDate: next}
	for _, decision := range []string{"present", "leave"} {
		rows := []AttendanceRecordJoinRow{{StudentID: 1, Date: day, Decision: decision, Status: domain.AttendancePresent}, {StudentID: 1, Date: next, Status: domain.AttendancePresent}}
		got := overlayLeaves(rows, []AttendanceRecordJoinRow{leave, leave}, day, next.AddDate(0, 0, 1))
		if got[0].Conflict || (got[0].Status == domain.AttendancePresent) != (decision == "present") || !got[1].Conflict || got[1].Status != domain.AttendanceLeave {
			t.Fatal(got)
		}
	}
}

func TestResolutionLocksAndAppends(t *testing.T) {
	for _, scenario := range []string{"ok", "missing leave", "duplicate", "wrong school"} {
		t.Run(scenario, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				mock.ExpectClose()
				if err := db.Close(); err != nil {
					t.Errorf("close mock database: %v", err)
				}
			})
			g, err := gorm.Open(mysql.New(mysql.Config{Conn: db, SkipInitializeWithVersion: true}), &gorm.Config{})
			if err != nil {
				t.Fatal(err)
			}
			day := time.Date(2026, 12, 15, 0, 0, 0, 0, time.UTC)
			next := day.AddDate(0, 0, 1)
			mock.ExpectBegin()
			punches := sqlmock.NewRows([]string{"id", "status"})
			if scenario != "wrong school" {
				punches.AddRow(10, 1)
			}
			mock.ExpectQuery("SELECT .*attendances.*kindergarten_id=.*student_id=.*id=.*date>=.*date<.*FOR UPDATE").WithArgs(2, 4, 10, day, next, 1).WillReturnRows(punches)
			if scenario != "wrong school" {
				leaves := sqlmock.NewRows([]string{"id"})
				if scenario != "missing leave" {
					leaves.AddRow(12)
				}
				mock.ExpectQuery("SELECT .*leave_requests.*FOR UPDATE").WithArgs(2, 4, 1, next, day, 1).WillReturnRows(leaves)
				if scenario != "missing leave" {
					prior := sqlmock.NewRows([]string{"id"})
					if scenario == "duplicate" {
						prior.AddRow(5)
					}
					mock.ExpectQuery("SELECT .*attendance_resolutions.*FOR UPDATE").WithArgs(2, 4, day, 1).WillReturnRows(prior)
				}
			}
			if scenario == "ok" {
				mock.ExpectExec("INSERT INTO .attendance_resolutions").WithArgs(2, 4, 10, 12, 6, day, sqlmock.AnyArg(), "present", "核对签到").WillReturnResult(sqlmock.NewResult(7, 1))
				mock.ExpectCommit()
			} else {
				mock.ExpectRollback()
			}
			err = NewAttendanceRepo(g).ResolveConflict(context.Background(), AttendanceResolution{KindergartenID: 2, StudentID: 4, AttendanceID: 10, ReviewerID: 6, Day: day, Decision: "present", Reason: "核对签到"})
			if scenario == "ok" && err != nil || scenario != "ok" && err != ErrAttendanceConflictChanged {
				t.Fatal(err)
			}
			if err := mock.ExpectationsWereMet(); err != nil {
				t.Fatal(err)
			}
		})
	}
}
