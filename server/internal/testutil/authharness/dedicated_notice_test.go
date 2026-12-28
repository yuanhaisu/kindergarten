package authharness_test

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/config"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

type scheduledClass struct {
	*dmpGarden
	repo              *repository.NoticeRepo
	portal            *service.TeacherPortalService
	tc                *service.TeacherPortalContext
	ctx               context.Context
	parentID, childID uint64
	claims            *auth.AccessClaims
}

func newScheduledClass(t *testing.T) *scheduledClass {
	t.Helper()
	h := authharness.New(t)
	g := newDMPLab(t, h).open()
	oid := uniqueOpenID("notice")
	teacher := seedMember(t, h, g.app("teacher"), oid, memberRole{"teacher", g.kg})
	g.member(teacher.ID, "teacher", "13800000055")
	parent := seedMember(t, h, g.app("parent"), uniqueOpenID("receive"), memberRole{"parent", g.kg})
	g.member(parent.ID, "parent", "13800000056")
	var st domain.Student
	require.NoError(t, h.DB.Where("kindergarten_id=?", g.kg.ID).First(&st).Error)
	rel := domain.ClassTeacher{UserID: teacher.ID, ClassID: st.ClassID, Title: "teacher"}
	require.NoError(t, h.DB.Create(&rel).Error)
	t.Cleanup(func() { h.HardDelete(t, &rel, "id=?", rel.ID) })
	return g.scheduledClass(g.login("teacher", oid), st, parent.ID)
}

func (g *dmpGarden) scheduledClass(login *service.LoginResult, st domain.Student, parentID uint64) *scheduledClass {
	t, h := g.t, g.h
	t.Helper()
	t.Cleanup(func() {
		h.HardDelete(t, &domain.Message{}, "kindergarten_id=? AND type=?", g.kg.ID, domain.MessageTypeNotice)
		h.HardDelete(t, &domain.NoticeReminder{}, "notice_id IN (SELECT id FROM notices WHERE kindergarten_id=?)", g.kg.ID)
		require.NoError(t, h.DB.Exec("DELETE FROM miniapp_notice_dispatches WHERE kindergarten_id=?", g.kg.ID).Error)
		h.HardDelete(t, &domain.ContentAudit{}, "kindergarten_id=?", g.kg.ID)
		h.HardDelete(t, &domain.NoticeTarget{}, "kindergarten_id=?", g.kg.ID)
		h.HardDelete(t, &domain.Notice{}, "kindergarten_id=?", g.kg.ID)
	})
	claims, err := auth.ParseAccess(h.Secret, login.Token)
	require.NoError(t, err)
	ctx, err := h.Auth.DedicatedRequest(context.Background(), claims)
	require.NoError(t, err)
	repo := repository.NewScopedNoticeRepo(h.DB, g.pairs)
	portal := service.NewTeacherPortalService(h.DB, nil, nil, nil, repo, nil, config.FaceConfig{})
	tc, err := portal.ResolveContext(ctx, login.User.ID, g.kg.ID)
	require.NoError(t, err)
	require.Equal(t, st.ClassID, tc.ClassID)
	return &scheduledClass{g, repo, portal, tc, ctx, parentID, st.ID, claims}
}

func (f *scheduledClass) submitNotice() (map[string]any, error) {
	return f.portal.CreateNotice(f.ctx, f.tc, service.TeacherNoticeInput{
		Title: "synthetic", Content: "synthetic", ClassIDs: []uint64{f.tc.ClassID},
		ScheduleEnabled: true, ScheduledAt: time.Now().Add(time.Hour).Format(time.RFC3339),
	})
}
func (f *scheduledClass) submit() uint64 {
	f.t.Helper()
	row, err := f.submitNotice()
	require.NoError(f.t, err)
	return row["id"].(uint64)
}
func (f *scheduledClass) decide(id uint64, now time.Time, status domain.AuditStatus) error {
	return f.repo.DecideNotice(context.Background(), &domain.ContentAudit{KindergartenID: f.kg.ID, TargetID: id, ReviewerID: &f.tc.UserID, Status: status, ReviewedAt: &now})
}
func (f *scheduledClass) create() uint64 {
	f.t.Helper()
	id := f.submit()
	require.NoError(f.t, f.decide(id, time.Now(), domain.AuditStatusApproved))
	return id
}
func TestDedicatedScheduledNoticeRevoked(t *testing.T) {
	for _, reason := range []string{"suspend", "rebind", "teacher", "child", "contact", "target"} {
		t.Run(reason, func(t *testing.T) {
			f := newScheduledClass(t)
			id := f.create()
			db := f.h.DB
			switch reason {
			case "suspend":
				f.act("suspend", "parent", "")
				f.act("resume", "parent", "")
			case "rebind":
				require.NoError(t, db.Model(&domain.UserIdentity{}).Where("user_id=? AND app_id=?", f.parentID, f.app("parent")).Update("open_id", uniqueOpenID("changed")).Error)
			case "teacher":
				require.NoError(t, db.Model(&domain.ClassTeacher{}).Where("user_id=?", f.tc.UserID).Update("status", 0).Error)
			case "child":
				require.NoError(t, db.Where("user_id=? AND student_id=?", f.parentID, f.childID).Delete(&domain.StudentParent{}).Error)
			case "contact":
				require.NoError(t, db.Model(&domain.DedicatedContact{}).Where("user_id=?", f.parentID).Update("auth_version", 2).Error)
			case "target":
				require.NoError(t, db.Where("notice_id=?", id).Delete(&domain.NoticeTarget{}).Error)
			}
			for i := 0; i < 2; i++ {
				ok, err := f.repo.PublishScheduledNotice(context.Background(), id, time.Now().Add(2*time.Hour))
				require.NoError(t, err)
				require.False(t, ok, "a queued item cannot retarget or ignore a revoked grant")
			}
			var n domain.Notice
			require.NoError(t, db.First(&n, id).Error)
			require.Equal(t, domain.NoticeStatusDraft, n.Status)
			require.Nil(t, n.PublishedAt)
			require.Nil(t, n.ScheduledAt)
			var logs int64
			require.NoError(t, db.Table("miniapp_notice_dispatches").Where("notice_id=? AND kindergarten_id=? AND state='cancelled' AND reason<>''", id, f.kg.ID).Count(&logs).Error)
			require.EqualValues(t, 1, logs)
		})
	}
}
func TestDedicatedScheduledNoticeAtMostOnce(t *testing.T) {
	f := newScheduledClass(t)
	id := f.create()
	other := f.open()
	other.act("suspend", "teacher", "")
	type result struct {
		ok  bool
		err error
	}
	results := make(chan result, 4)
	for i := 0; i < 4; i++ {
		go func() {
			ok, err := f.repo.PublishScheduledNotice(context.Background(), id, time.Now().Add(2*time.Hour))
			results <- result{ok, err}
		}()
	}
	published := 0
	for i := 0; i < 4; i++ {
		r := <-results
		require.NoError(t, r.err)
		if r.ok {
			published++
		}
	}
	require.Equal(t, 1, published)
	var logs int64
	require.NoError(t, f.h.DB.Table("miniapp_notice_dispatches").Where("notice_id=? AND kindergarten_id=? AND state='published'", id, f.kg.ID).Count(&logs).Error)
	require.EqualValues(t, 1, logs)
}

func TestDedicatedScheduledNoticeLateDecisionAndRejection(t *testing.T) {
	f := newScheduledClass(t)
	id := f.submit()
	f.act("suspend", "teacher", "")
	f.act("resume", "teacher", "")
	for i := 0; i < 2; i++ {
		err := f.decide(id, time.Now().Add(2*time.Hour), domain.AuditStatusApproved)
		require.ErrorIs(t, err, repository.ErrNoticeAuthorityChanged)
	}
	assertRowCount(t, f.h, &domain.Notice{}, 1, "id=? AND status=? AND published_at IS NULL", id, domain.NoticeStatusPending)
	assertRowCount(t, f.h, &domain.ContentAudit{}, 1, "target_id=? AND kindergarten_id=? AND status=?", id, f.kg.ID, domain.AuditStatusPending)
	require.NoError(t, f.decide(id, time.Now(), domain.AuditStatusRejected))
	assertRowCount(t, f.h, &domain.Notice{}, 1, "id=? AND status=?", id, domain.NoticeStatusDraft)
	var count int64
	require.NoError(t, f.h.DB.Table("miniapp_notice_dispatches").Where("notice_id=? AND state='cancelled'", id).Count(&count).Error)
	require.EqualValues(t, 1, count)
}

func TestDedicatedScheduledNoticeTransientAndUnsigned(t *testing.T) {
	f := newScheduledClass(t)
	id := f.create()
	ctx := context.Background()
	due := time.Now().Add(2 * time.Hour)
	key := f.keys[f.app("parent")]
	delete(f.keys, f.app("parent"))
	ok, err := f.repo.PublishScheduledNotice(ctx, id, due)
	require.Error(t, err)
	require.False(t, ok)
	f.keys[f.app("parent")] = key
	ok, err = repository.NewNoticeRepo(f.h.DB).PublishScheduledNotice(ctx, id, due)
	require.Error(t, err)
	require.False(t, ok)
	assertRowCount(t, f.h, &domain.Notice{}, 1, "id=? AND status=?", id, domain.NoticeStatusScheduled)
	ok, err = f.repo.PublishScheduledNotice(ctx, id, due)
	require.NoError(t, err)
	require.True(t, ok)
	old := f.create()
	require.NoError(t, f.h.DB.Exec("DELETE FROM miniapp_notice_dispatches WHERE notice_id=? AND kindergarten_id=?", old, f.kg.ID).Error)
	ok, err = f.repo.PublishScheduledNotice(ctx, old, due)
	require.NoError(t, err)
	require.False(t, ok)
	assertRowCount(t, f.h, &domain.Notice{}, 1, "id=? AND status=?", old, domain.NoticeStatusDraft)
}

func TestDedicatedScheduledNoticeReminder(t *testing.T) {
	f := newScheduledClass(t)
	id := f.create()
	ok, err := f.repo.PublishScheduledNotice(context.Background(), id, time.Now().Add(2*time.Hour))
	require.NoError(t, err)
	require.True(t, ok)
	db := f.h.DB
	require.NoError(t, db.Model(&domain.DedicatedContact{}).Where("user_id=?", f.parentID).Updates(map[string]any{"active": false, "confirmed": false}).Error)
	row, err := f.portal.RemindNotice(f.ctx, f.tc, id)
	require.NoError(t, err)
	require.EqualValues(t, 0, row["reminded_count"])
	assertRowCount(t, f.h, &domain.NoticeReminder{}, 0, "notice_id=?", id)
	require.NoError(t, db.Model(&domain.DedicatedContact{}).Where("user_id=?", f.parentID).Updates(map[string]any{"active": true, "confirmed": true}).Error)
	f.act("suspend", "parent", "")
	_, err = f.portal.RemindNotice(f.ctx, f.tc, id)
	require.Error(t, err)
	f.act("resume", "parent", "")
	claims, err := auth.ParseAccess(f.h.Secret, f.login("teacher", f.ctxOpenID()).Token)
	require.NoError(t, err)
	ctx, err := f.h.Auth.DedicatedRequest(context.Background(), claims)
	require.NoError(t, err)
	for i := 0; i < 2; i++ {
		row, err = f.portal.RemindNotice(ctx, f.tc, id)
		require.NoError(t, err)
		require.EqualValues(t, 1-i, row["reminded_count"])
	}
	assertRowCount(t, f.h, &domain.Message{}, 1, "reference_id=? AND student_id=? AND user_id=? AND kindergarten_id=?", id, f.childID, f.parentID, f.kg.ID)
	f.act("suspend", "teacher", "")
	_, err = f.portal.RemindNotice(ctx, f.tc, id)
	require.Error(t, err)
}
func (f *scheduledClass) ctxOpenID() string {
	var row domain.UserIdentity
	require.NoError(f.t, f.h.DB.Where("user_id=? AND app_id=?", f.tc.UserID, f.app("teacher")).First(&row).Error)
	return row.OpenID
}

func TestDedicatedScheduledNoticeAdminRevoked(t *testing.T) {
	f := newScheduledClass(t)
	db, ctx := f.h.DB, context.Background()
	kg := f.kg.ID
	admin := seedMember(t, f.h, "", "", memberRole{"admin", f.kg})
	t.Cleanup(func() {
		f.h.HardDelete(t, &domain.OperationLog{}, "kindergarten_id=?", kg)
		f.h.HardDelete(t, &domain.NoticeTarget{}, "kindergarten_id=?", kg)
		f.h.HardDelete(t, &domain.Notice{}, "creator_id=? AND kindergarten_id=?", admin.ID, kg)
	})
	svc := service.NewNoticeService(f.repo, repository.NewOperationLogRepo(db))
	when := time.Now().Add(time.Hour).Format(time.RFC3339)
	req := service.CreateNoticeReq{Title: "admin", Content: "synthetic", Category: "other", ClassIDs: []uint64{f.tc.ClassID}, ScheduledAt: &when}
	_, err := svc.CreateNotice(ctx, kg, admin.ID, req, "", "")
	require.ErrorIs(t, err, repository.ErrNoticeAuthorityChanged)
	assertRowCount(t, f.h, &domain.Notice{}, 0, "kindergarten_id=?", kg)
	role := db.Model(&domain.UserRole{}).Where("kindergarten_id=? AND user_id=? AND role='admin'", kg, admin.ID)
	require.NoError(t, role.Update("admin_role", "super_admin").Error)
	for _, revoke := range []bool{false, true} {
		row, err := svc.CreateNotice(ctx, kg, admin.ID, req, "", "")
		require.NoError(t, err)
		id := row["id"].(uint64)
		if !revoke {
			// The admin is the sender. A disabled teacher app and unusable
			// cross-app record must not block this parent-only dispatch.
			f.act("suspend", "teacher", "")
			f.write("compat-"+f.pair.Teacher.BuildSHA256+"-"+f.pair.Parent.BuildSHA256, struct{}{})
		}
		now := time.Now()
		audit := repository.NewScopedAuditRepo(db, f.pairs)
		require.NoError(t, audit.DecideNotice(ctx, &domain.ContentAudit{KindergartenID: kg, TargetID: id, ReviewerID: &admin.ID, Status: domain.AuditStatusApproved, ReviewedAt: &now}))
		if revoke {
			require.NoError(t, db.Model(&domain.UserRole{}).Where("kindergarten_id=? AND user_id=?", kg, admin.ID).Update("admin_role", "").Error)
		}
		ok, err := f.repo.PublishScheduledNotice(ctx, id, time.Now().Add(2*time.Hour))
		require.NoError(t, err)
		require.Equal(t, !revoke, ok)
	}
}

func TestDedicatedScheduledNoticeCancelOnDelete(t *testing.T) {
	f := newScheduledClass(t)
	id := f.create()
	ctx := context.Background()
	affected, err := f.repo.SoftDeleteNotice(ctx, f.kg.ID, id)
	require.NoError(t, err)
	require.EqualValues(t, 1, affected)
	ok, err := f.repo.PublishScheduledNotice(ctx, id, time.Now().Add(2*time.Hour))
	require.NoError(t, err)
	require.False(t, ok)
	var count int64
	require.NoError(t, f.h.DB.Table("miniapp_notice_dispatches").Where("notice_id=? AND state='cancelled' AND reason='deleted'", id).Count(&count).Error)
	require.EqualValues(t, 1, count)
}
