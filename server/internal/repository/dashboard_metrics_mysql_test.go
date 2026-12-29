package repository

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/testutil/testdb"
)

// Use the migrated schema: monthly metrics share the actual guardian query
// with notices, including repeated references to account roles.
func TestDashboardMetricsMySQL(t *testing.T) {
	tx := testdb.Open(t).Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { require.NoError(t, tx.Rollback().Error) })
	create := func(rows ...any) {
		t.Helper()
		for _, row := range rows {
			require.NoError(t, tx.Create(row).Error)
		}
	}
	start := time.Date(2026, 12, 1, 0, 0, 0, 0, time.FixedZone("CST", 8*3600))
	end := start.AddDate(0, 1, 0)
	shared := domain.Kindergarten{Name: "metrics-shared", AppChannel: domain.AppChannelShared}
	private := domain.Kindergarten{Name: "metrics-dedicated", AppChannel: domain.AppChannelDedicated}
	blank := domain.Kindergarten{Name: "metrics-empty", AppChannel: domain.AppChannelDedicated}
	create(&shared, &private, &blank)
	class := func(kg uint64, name string) uint64 {
		t.Helper()
		c := domain.Class{KindergartenID: kg, Name: name, Status: 1}
		create(&c)
		return c.ID
	}
	one, two := class(shared.ID, "one"), class(shared.ID, "two")
	active, inactive, deleted := class(private.ID, "active"), class(private.ID, "inactive"), class(private.ID, "deleted")
	require.NoError(t, tx.Model(&domain.Class{}).Where("id = ?", inactive).Update("status", 0).Error)
	require.NoError(t, tx.Delete(&domain.Class{}, deleted).Error)

	child := func(kg, cls, user uint64, status int8) uint64 {
		t.Helper()
		s := domain.Student{KindergartenID: kg, ClassID: cls, Name: "child", Status: status,
			Birthday: start.AddDate(-4, 0, 0), EnrollDate: start.AddDate(-1, 0, 0)}
		create(&s)
		create(&domain.StudentParent{StudentID: s.ID, UserID: user, Relation: domain.RelationMother})
		return s.ID
	}
	guardian := func(index int) uint64 {
		t.Helper()
		u := domain.User{Nickname: "guardian"}
		create(&u)
		create(&domain.UserRole{UserID: u.ID, Role: "parent", KindergartenID: &private.ID},
			&domain.ParentProfile{UserID: u.ID, KindergartenID: private.ID, Status: 1},
			&domain.DedicatedContact{UserID: u.ID, KindergartenID: private.ID, Role: "parent",
				Phone: fmt.Sprintf("130000000%02d", index), AuthVersion: 1, Active: true, Confirmed: true})
		return u.ID
	}
	var sibling, former domain.User
	create(&sibling, &former)
	a := child(shared.ID, one, sibling.ID, 1)
	child(shared.ID, two, sibling.ID, 1)
	child(shared.ID, two, former.ID, 3)
	current, left := guardian(1), guardian(2)
	b := child(private.ID, active, current, 1)
	child(private.ID, active, left, 3)
	child(private.ID, two, guardian(3), 1) // class belongs to the other garden
	child(private.ID, inactive, guardian(4), 1)
	child(private.ID, deleted, guardian(5), 1)

	// Keep DATE inputs independent of the DSN zone. Notices use real instants.
	leave := func(kg, cls, student, parent uint64, day, kind string, status domain.LeaveStatus) uint64 {
		t.Helper()
		require.NoError(t, tx.Exec(`INSERT INTO leave_requests
			(kindergarten_id,class_id,student_id,applicant_id,start_date,end_date,days,leave_type,status,reason)
			VALUES (?,?,?,?,?,?,1,?,?,'metrics')`, kg, cls, student, parent, day, day, kind, status).Error)
		var id uint64
		require.NoError(t, tx.Raw("SELECT LAST_INSERT_ID()").Scan(&id).Error)
		return id
	}
	leave(shared.ID, one, a, sibling.ID, "2026-12-01", domain.LeaveTypeSick, domain.LeaveStatusApproved)
	leave(shared.ID, one, a, sibling.ID, "2026-12-31", domain.LeaveTypeSick, domain.LeaveStatusApproved)
	leave(private.ID, active, b, current, "2026-12-01", domain.LeaveTypeSick, domain.LeaveStatusApproved)
	leave(shared.ID, one, a, sibling.ID, "2026-12-01", domain.LeaveTypePersonal, domain.LeaveStatusPending)
	leave(shared.ID, one, a, sibling.ID, "2027-01-01", domain.LeaveTypeOther, domain.LeaveStatusApproved)
	removed := leave(shared.ID, one, a, sibling.ID, "2026-12-05", domain.LeaveTypePersonal, domain.LeaveStatusApproved)
	require.NoError(t, tx.Delete(&domain.LeaveRequest{}, removed).Error)

	notice := func(kg uint64, at time.Time, status domain.NoticeStatus, targets ...uint64) uint64 {
		t.Helper()
		n := domain.Notice{KindergartenID: kg, ClassID: targets[0], CreatorID: sibling.ID, PublishedAt: &at,
			Title: "metrics", Content: "metrics", Category: domain.NoticeCategoryOther, Status: status}
		create(&n)
		for _, cls := range targets {
			create(&domain.NoticeTarget{NoticeID: n.ID, ClassID: cls, KindergartenID: kg})
		}
		return n.ID
	}
	first := notice(shared.ID, start, domain.NoticeStatusPublished, one)
	second := notice(shared.ID, start.AddDate(0, 0, 1), domain.NoticeStatusPublished, one, two)
	notice(shared.ID, start.AddDate(0, 0, 1), domain.NoticeStatusDraft, one)
	own := notice(private.ID, start.AddDate(0, 0, 2), domain.NoticeStatusPublished, active, two, inactive, deleted)
	notice(shared.ID, end, domain.NoticeStatusPublished, one)
	create(&domain.NoticeTarget{NoticeID: first, KindergartenID: private.ID, ClassID: active})
	read := func(n, u uint64) uint64 {
		t.Helper()
		log := domain.NoticeReadLog{NoticeID: n, UserID: u, ReadAt: start.AddDate(0, 0, 3)}
		create(&log)
		return log.ID
	}
	read(first, sibling.ID)
	read(first, current)
	require.NoError(t, tx.Delete(&domain.NoticeReadLog{}, read(second, former.ID)).Error)
	read(own, current)
	read(own, left)

	repo := NewDashboardRepo(tx)
	ctx := context.Background()
	leaves, err := repo.ApprovedLeaveTypes(ctx, shared.ID, start, end)
	require.NoError(t, err)
	require.Equal(t, []LeaveTypeCount{{LeaveType: "sick", Total: 2}}, leaves)
	utc := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	sameDates, err := repo.ApprovedLeaveTypes(ctx, shared.ID, utc, utc.AddDate(0, 1, 0))
	require.NoError(t, err)
	require.Equal(t, leaves, sameDates)
	// Shared still counts the former student's parent. Dedicated excludes
	// the departed child and classes in another garden, inactive or deleted.
	totals, err := repo.PublishedNoticeReads(ctx, shared.ID, start, end)
	require.NoError(t, err)
	require.Equal(t, NoticeReadTotals{ReadTotal: 1, TargetTotal: 3}, totals)
	dedicated, err := repo.PublishedNoticeReads(ctx, private.ID, start, end)
	require.NoError(t, err)
	require.Equal(t, NoticeReadTotals{ReadTotal: 1, TargetTotal: 1}, dedicated)
	empty, err := repo.PublishedNoticeReads(ctx, blank.ID, start, end)
	require.NoError(t, err)
	require.Equal(t, NoticeReadTotals{}, empty)
	require.NoError(t, tx.Model(&domain.DedicatedContact{}).Where("kindergarten_id = ? AND user_id = ?", private.ID, current).Update("confirmed", false).Error)
	revoked, err := repo.PublishedNoticeReads(ctx, private.ID, start, end)
	require.NoError(t, err)
	require.Equal(t, NoticeReadTotals{}, revoked, "a revoked guardian no longer contributes a target or read")
}
