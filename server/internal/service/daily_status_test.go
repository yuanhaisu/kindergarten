package service

import (
	"github.com/stretchr/testify/require"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"testing"
	"time"
)

func TestDailyStatusAcrossPortals(t *testing.T) {
	f := newPickupFixture(t, "00:00", testPickupClass)
	db := f.svc.db
	today := teacherPortalDay(time.Now())
	var st domain.Student
	require.NoError(t, db.First(&st, f.studentID).Error)
	p := NewParentPortalService(db, nil, nil, nil, nil, repository.NewPickupRepo(db), nil, repository.NewNoticeRepo(db))
	pc := &ParentPortalContext{KindergartenID: testPickupKG, CurrentStudent: &st, Students: []domain.Student{st}}
	leave := domain.LeaveRequest{KindergartenID: testPickupKG, ClassID: f.classID, StudentID: f.studentID, ApplicantID: testPickupOperatorID, StartDate: today, EndDate: today.AddDate(0, 0, 1), Status: domain.LeaveStatusApproved, Reason: "test"}
	require.NoError(t, db.Create(&leave).Error)
	t.Cleanup(func() {
		for _, table := range []string{"attendance_resolutions", "attendances", "leave_requests"} {
			require.NoError(t, db.Exec("DELETE FROM "+table+" WHERE student_id=?", f.studentID).Error)
		}
	})
	repo := repository.NewAttendanceRepo(db)
	check := func(state string, onLeave, conflict bool) {
		t.Helper()
		teacher := f.pickupItem(t, "")
		parent, err := p.TodayPickupStatus(ctx(), pc)
		require.NoError(t, err)
		require.Equal(t, state, parent["state"])
		home, err := p.HomeOverview(ctx(), pc)
		require.NoError(t, err)
		summary := home["today_summary"].(map[string]any)
		require.Equal(t, onLeave, summary["attendance_status"] == "leave")
		require.Equal(t, conflict, summary["attendance_conflict"])
		classHome, err := f.svc.HomeOverview(ctx(), f.tc)
		require.NoError(t, err)
		totals := classHome["attendance"].(map[string]any)
		require.Equal(t, onLeave, totals["leave"] == int64(1))
		require.Equal(t, !onLeave, totals["present"] == int64(1))
		for _, entry := range []map[string]any{teacher, parent} {
			require.Equal(t, onLeave, entry["on_leave"])
			require.Equal(t, conflict, entry["attendance_conflict"])
		}
		rows, err := repo.EffectiveRecords(ctx(), testPickupKG, nil, today, today.AddDate(0, 0, 1))
		require.NoError(t, err)
		require.Len(t, rows, 1)
		require.Equal(t, conflict, rows[0].Conflict)
		require.Equal(t, onLeave, rows[0].Status == domain.AttendanceLeave)
	}
	check("not_arrived", true, false)
	_, err := f.svc.CreatePickupRecord(ctx(), f.tc, TeacherPickupInput{StudentID: f.studentID, Type: 1}, domain.PickupMethodManual)
	require.NoError(t, err)
	check("in_park", true, false)
	var count int64
	require.NoError(t, db.Model(&domain.Attendance{}).Where("student_id=?", st.ID).Count(&count).Error)
	require.Zero(t, count)
	now := time.Now()
	a := domain.Attendance{KindergartenID: testPickupKG, ClassID: f.classID, StudentID: f.studentID, Date: today, Status: domain.AttendancePresent, CheckInTime: &now}
	require.NoError(t, db.Create(&a).Error)
	check("in_park", true, true)
	require.NoError(t, repo.ResolveConflict(ctx(), repository.AttendanceResolution{KindergartenID: testPickupKG, StudentID: st.ID, AttendanceID: a.ID, Day: today, Decision: "present", Reason: "test", ReviewerID: testPickupOperatorID}))
	check("in_park", false, false)
	next, err := repo.DailyRecords(ctx(), testPickupKG, nil, &st.ID, today.AddDate(0, 0, 1))
	require.NoError(t, err)
	require.Equal(t, domain.AttendanceLeave, next[st.ID].Status)
	other, err := repo.DailyRecords(ctx(), testPickupKG+1, nil, &st.ID, today)
	require.NoError(t, err)
	require.Empty(t, other)
}
func TestTeacherMessageTime(t *testing.T) {
	created := time.Now()
	published := created.Add(time.Hour)
	n := domain.TeacherMessageItem{Type: domain.TeacherMsgTypeNotice, CreatedAt: created, Extra: map[string]any{"published_at": published}}
	require.Equal(t, published, teacherMessageTime(n))
	require.Equal(t, created, n.CreatedAt)
	n.Extra = nil
	require.Equal(t, created, teacherMessageTime(n))
}

func TestDailyStatusPublishedOrder(t *testing.T) {
	f := newPickupFixture(t, "00:00", testPickupClass)
	db := f.svc.db
	base := time.Now().Add(-time.Hour).Truncate(time.Second)
	for i, delay := range []int{43, 31} {
		pub := base.Add(time.Duration(delay) * time.Minute)
		n := domain.Notice{ClassID: f.classID, KindergartenID: testPickupKG, CreatorID: f.tc.UserID, Category: domain.NoticeCategoryActivity, Title: "test", Status: domain.NoticeStatusPublished, PublishedAt: &pub}
		n.CreatedAt = base.Add(time.Duration(10+i) * time.Minute)
		require.NoError(t, db.Create(&n).Error)
		t.Cleanup(func() { require.NoError(t, db.Unscoped().Delete(&n).Error) })
	}
	items, err := f.svc.collectTeacherMessages(ctx(), f.tc)
	require.NoError(t, err)
	require.Len(t, items, 2)
	require.True(t, items[0].CreatedAt.Before(items[1].CreatedAt))
	require.True(t, teacherMessageTime(items[0]).After(teacherMessageTime(items[1])))
}
