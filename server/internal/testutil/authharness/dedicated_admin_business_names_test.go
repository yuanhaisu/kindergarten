package authharness_test

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
	"kindergarten-server/pkg/pagination"
)

func TestDedicatedAdminBusinessNames(t *testing.T) {
	lab := newBusinessLab(t)
	h := lab.h
	g, _ := lab.bindPair(uniqueOpenID("admin-display"))
	kg, class, teacher, parent := g.kg.ID, g.child.ClassID, g.teacherID, g.parentID
	db := h.DB
	ctx := context.Background()
	const shared = "UnrelatedSharedAccount"
	const elsewhere = "https://wx.qlogo.cn/not-local"
	for _, id := range []uint64{teacher, parent} {
		require.NoError(t, db.Model(&domain.User{}).Where("id=?", id).Updates(map[string]any{"nickname": shared, "avatar": elsewhere}).Error)
	}
	require.NoError(t, db.Model(&domain.TeacherProfile{}).Where("kindergarten_id=? AND user_id=?", kg, teacher).Update("real_name", "LocalStaff").Error)
	require.NoError(t, db.Model(&domain.ParentProfile{}).Where("kindergarten_id=? AND user_id=?", kg, parent).Update("real_name", "LocalFamily").Error)
	// At noon both UTC and Asia/Shanghai database sessions store the
	// same DATE. Report boundaries follow the garden's calendar.
	now := time.Date(2026, time.April, 15, 12, 0, 0, 0, time.FixedZone("UTC+8", 8*3600))
	day := now.Add(-12 * time.Hour)
	start, end := day.AddDate(0, 0, -1), day.AddDate(0, 0, 1)
	seed := func(row any) {
		t.Helper()
		require.NoError(t, db.Create(row).Error)
		t.Cleanup(func() { h.HardDelete(t, row, "kindergarten_id=?", kg) })
	}
	notice := &domain.Notice{KindergartenID: kg, ClassID: class, CreatorID: teacher, Category: domain.NoticeCategoryOther, Title: "test", Content: "test", PublishedAt: &now, Status: domain.NoticeStatusPublished}
	seed(notice)
	log := &domain.GrowthDailyLog{KindergartenID: kg, ClassID: class, CreatorID: teacher, Date: now, Content: "test", TargetType: 1, PerformanceTags: "[]"}
	seed(log)
	leave := &domain.LeaveRequest{KindergartenID: kg, ClassID: class, StudentID: g.child.ID, ApplicantID: parent, StartDate: now, EndDate: now, LeaveType: "sick", Reason: "test", EmergencyContact: "{}", Days: 1, Status: domain.LeaveStatusApproved, ReviewerID: &teacher}
	seed(leave)
	task := &domain.ParentTask{KindergartenID: kg, ClassID: class, CreatorID: teacher, Title: "test", StartDate: now, EndDate: end, Frequency: domain.TaskFrequencyOnce, Status: 1}
	seed(task)
	seed(&domain.ContentAudit{KindergartenID: kg, TargetType: domain.AuditTargetNotice, TargetID: notice.ID, SubmitterID: teacher, ReviewerID: &teacher, ReviewedAt: &now, Status: domain.AuditStatusApproved})
	seed(&domain.ContentAudit{KindergartenID: kg, TargetType: domain.AuditTargetGrowth, TargetID: log.ID, SubmitterID: teacher, ReviewerID: &teacher, ReviewedAt: &now, Status: domain.AuditStatusApproved})
	announcement := &domain.Announcement{KindergartenID: kg, CreatorID: teacher, Title: "test", TargetRoles: "[]"}
	seed(announcement)
	seed(&domain.Album{KindergartenID: kg, ClassID: class, CreatorID: teacher, Title: "test", AlbumDate: now, Category: domain.AlbumCategoryDaily, Status: "draft"})
	seed(&domain.PickupRecord{KindergartenID: kg, ClassID: class, StudentID: g.child.ID, OperatorID: teacher, Date: now, Type: domain.PickupTypePickUp, Method: domain.PickupMethodManual, RecordedAt: now, IsAbnormal: true})
	seed(&domain.OperationLog{KindergartenID: kg, UserID: teacher, Module: "mock", Action: "display", Detail: "{}"})
	att := &domain.Attendance{KindergartenID: kg, ClassID: class, StudentID: g.child.ID, Date: now, Status: domain.AttendancePresent, CheckInTime: &now}
	seed(att)
	seed(&repository.AttendanceResolution{KindergartenID: kg, StudentID: g.child.ID, AttendanceID: att.ID, LeaveID: leave.ID, ReviewerID: teacher, Day: now, Decision: "present", Reason: "test", CreatedAt: now})

	local := func(t *testing.T, got string) {
		t.Helper()
		require.NotContains(t, got, shared)
		require.Equal(t, "LocalStaff", got)
	}
	detail := func(t *testing.T, u *domain.User) {
		t.Helper()
		require.NotNil(t, u)
		require.Empty(t, u.Avatar)
		local(t, u.Nickname)
	}

	nr := repository.NewNoticeRepo(db)
	gr := repository.NewGrowthRepo(db)
	ar := repository.NewAnnouncementRepo(db)
	tr := repository.NewTaskRepo(db)
	pr := repository.NewPickupRepo(db)
	for _, tc := range []struct {
		name string
		read func() (map[string]any, error)
	}{
		{"notice-reviewer", func() (map[string]any, error) {
			return service.NewNoticeService(nr, nil).GetNoticeDetail(ctx, kg, notice.ID)
		}},
		{"growth-reviewer", func() (map[string]any, error) {
			return service.NewGrowthService(gr, nil).GetGrowthLogDetail(ctx, kg, log.ID)
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			data, err := tc.read()
			require.NoError(t, err)
			auditor, ok := data["auditor"].(map[string]any)
			require.True(t, ok)
			require.Empty(t, auditor["avatar"])
			require.Equal(t, "LocalStaff", auditor["nickname"])
		})
	}
	t.Run("notice", func(t *testing.T) {
		rows, _, err := nr.ListNotices(ctx, kg, nil, "", nil, "", 0, 10)
		require.NoError(t, err)
		require.Len(t, rows, 1)
		local(t, rows[0].CreatorNick)
	})
	t.Run("notice-detail", func(t *testing.T) {
		r, err := nr.FindNoticeByID(ctx, kg, notice.ID)
		require.NoError(t, err)
		require.NotNil(t, r)
		detail(t, r.Creator)
	})
	t.Run("growth", func(t *testing.T) {
		rows, _, err := gr.ListLogs(ctx, kg, nil, nil, "", 0, 10)
		require.NoError(t, err)
		require.Len(t, rows, 1)
		local(t, rows[0].CreatorNick)
	})
	t.Run("growth-detail", func(t *testing.T) {
		r, err := gr.FindLogByID(ctx, kg, log.ID)
		require.NoError(t, err)
		require.NotNil(t, r)
		detail(t, r.Creator)
	})
	t.Run("statistics", func(t *testing.T) {
		rows, err := gr.StatsByClass(ctx, kg, start, end)
		require.NoError(t, err)
		require.NotEmpty(t, rows)
		local(t, rows[0].Teacher)
	})
	t.Run("export", func(t *testing.T) {
		rows, err := gr.ListLogsForExportDateRange(ctx, kg, nil, start, end)
		require.NoError(t, err)
		require.Len(t, rows, 1)
		local(t, rows[0].Creator)
	})
	t.Run("dashboard", func(t *testing.T) {
		name, err := repository.NewDashboardRepo(db).FirstTeacherNickname(ctx, class)
		require.NoError(t, err)
		local(t, name)
	})
	t.Run("audit", func(t *testing.T) {
		rows, _, err := repository.NewAuditRepo(db).ListAudits(ctx, kg, string(domain.AuditTargetNotice), "", 0, 10)
		require.NoError(t, err)
		require.Len(t, rows, 1)
		local(t, rows[0].SubmitterNick)
	})
	t.Run("leave", func(t *testing.T) {
		rows, _, err := repository.NewLeaveRepo(db).List(ctx, kg, nil, nil, nil, nil, 0, 10)
		require.NoError(t, err)
		require.Len(t, rows, 1)
		require.Equal(t, "LocalFamily", rows[0].ApplicantNick)
		local(t, rows[0].ReviewerNick)
	})
	t.Run("announcement", func(t *testing.T) {
		rows, _, err := ar.ListAnnouncements(ctx, kg, nil, 0, 10)
		require.NoError(t, err)
		require.Len(t, rows, 1)
		detail(t, rows[0].Creator)
	})
	t.Run("announcement-detail", func(t *testing.T) {
		r, err := ar.FindAnnouncementByID(ctx, kg, announcement.ID)
		require.NoError(t, err)
		require.NotNil(t, r)
		detail(t, r.Creator)
	})
	t.Run("task", func(t *testing.T) {
		rows, _, err := tr.ListTasks(ctx, kg, nil, nil, now.Format("2006-01-02"), 0, 10)
		require.NoError(t, err)
		require.Len(t, rows, 1)
		local(t, rows[0].CreatorNick)
	})
	t.Run("task-detail", func(t *testing.T) {
		r, err := tr.FindTaskByID(ctx, kg, task.ID)
		require.NoError(t, err)
		require.NotNil(t, r)
		detail(t, r.Creator)
	})
	t.Run("album", func(t *testing.T) {
		rows, _, err := repository.NewAlbumRepo(db).AdminList(ctx, kg, class, "", "", 0, 10)
		require.NoError(t, err)
		require.Len(t, rows, 1)
		local(t, rows[0].CreatorNickname)
	})
	t.Run("pickup", func(t *testing.T) {
		rows, _, err := pr.ListRecords(ctx, kg, nil, now, nil, 0, 10)
		require.NoError(t, err)
		require.Len(t, rows, 1)
		local(t, rows[0].OperatorNick)
	})
	t.Run("abnormal", func(t *testing.T) {
		rows, _, err := pr.ListAbnormalRecords(ctx, kg, nil, 0, 10)
		require.NoError(t, err)
		require.Len(t, rows, 1)
		local(t, rows[0].OperatorNick)
	})
	t.Run("pickup-child", func(t *testing.T) {
		rows, _, err := pr.ListRecordsByStudentIDs(ctx, kg, []uint64{g.child.ID}, 0, 10)
		require.NoError(t, err)
		require.Len(t, rows, 1)
		local(t, rows[0].OperatorNick)
	})
	t.Run("operation", func(t *testing.T) {
		rows, _, err := repository.NewOperationLogRepo(db).ListForKindergarten(ctx, kg, pagination.Query{Page: 1, PageSize: 10}, nil, teacher, nil, nil)
		require.NoError(t, err)
		require.NotEmpty(t, rows)
		for _, r := range rows {
			local(t, r.OperatorNickname)
		}
	})
	t.Run("attendance", func(t *testing.T) {
		rows, err := repository.NewAttendanceRepo(db).ListForExport(ctx, kg, &class, start, end)
		require.NoError(t, err)
		require.Len(t, rows, 1)
		require.Equal(t, "present", rows[0].Decision)
		local(t, rows[0].ReviewerName)
	})
}
