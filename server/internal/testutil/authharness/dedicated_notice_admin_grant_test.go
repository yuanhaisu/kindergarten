package authharness_test

import (
	"context"
	"database/sql"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
)

type queuedAdmin struct {
	*scheduledClass
	user, role, notice uint64
	grants             *repository.AdminRepo
	roles              *service.RoleService
}

func queueAdminNotice(t *testing.T, code string) *queuedAdmin {
	t.Helper()
	f := newScheduledClass(t)
	db, kg, ctx := f.h.DB, f.kg.ID, context.Background()
	admin := seedMember(t, f.h, "", "", memberRole{"admin", f.kg})
	grants := repository.NewAdminRepo(db)
	log := repository.NewOperationLogRepo(db)
	g := &queuedAdmin{scheduledClass: f, user: admin.ID, grants: grants, roles: service.NewRoleService(db, grants, log)}
	t.Cleanup(func() {
		f.h.HardDelete(t, &domain.UserAdminRole{}, "user_id=? AND kindergarten_id=?", admin.ID, kg)
		f.h.HardDelete(t, &domain.OperationLog{}, "kindergarten_id=?", kg)
		f.h.HardDelete(t, &domain.ContentAudit{}, "kindergarten_id=? AND reviewer_id=?", kg, admin.ID)
		f.h.HardDelete(t, &domain.NoticeTarget{}, "kindergarten_id=?", kg)
		f.h.HardDelete(t, &domain.Notice{}, "creator_id=? AND kindergarten_id=?", admin.ID, kg)
	})
	g.role = g.createRole("schedule", code)
	require.NoError(t, grants.CreateUserAdminRole(ctx, &domain.UserAdminRole{UserID: g.user, KindergartenID: kg, AdminRoleID: g.role}))
	when := time.Now().Add(time.Hour).Format(time.RFC3339)
	n, err := service.NewNoticeService(f.repo, log).CreateNotice(ctx, kg, g.user, service.CreateNoticeReq{
		Title: "admin", Content: "synthetic", Category: "other", ClassIDs: []uint64{f.tc.ClassID}, ScheduledAt: &when,
	}, "", "")
	require.NoError(t, err)
	g.notice = n["id"].(uint64)
	now := time.Now()
	require.NoError(t, repository.NewScopedAuditRepo(db, f.pairs).DecideNotice(ctx, &domain.ContentAudit{KindergartenID: kg, TargetID: g.notice, ReviewerID: &g.user, Status: domain.AuditStatusApproved, ReviewedAt: &now}))
	return g
}

func (g *queuedAdmin) createRole(name, code string) uint64 {
	g.t.Helper()
	r, err := g.roles.CreateRole(context.Background(), g.kg.ID, g.user, service.CreateRoleReq{Name: name, Permissions: []string{code}}, "", "")
	require.NoError(g.t, err)
	g.t.Cleanup(func() {
		g.h.HardDelete(g.t, &domain.AdminRolePermission{}, "role_id=?", r.ID)
		g.h.HardDelete(g.t, &domain.AdminRole{}, "id=? AND kindergarten_id=?", r.ID, g.kg.ID)
	})
	return r.ID
}

func (g *queuedAdmin) permissions(codes ...string) {
	g.t.Helper()
	_, err := g.roles.UpdateRole(context.Background(), g.kg.ID, g.user, g.role, service.UpdateRoleReq{Permissions: codes}, "", "")
	require.NoError(g.t, err)
}

func (g *queuedAdmin) assign(role uint64) {
	g.t.Helper()
	require.NoError(g.t, g.h.DB.Transaction(func(tx *gorm.DB) error {
		return g.grants.UpsertUserAdminRoleTx(tx, g.user, g.kg.ID, role)
	}))
}

func (g *queuedAdmin) expectPublication(want bool) {
	g.t.Helper()
	ctx := context.Background()
	for _, first := range []bool{true, false} {
		sent, err := g.repo.PublishScheduledNotice(ctx, g.notice, time.Now().Add(2*time.Hour))
		require.NoError(g.t, err)
		require.Equal(g.t, want && first, sent)
	}
	var n domain.Notice
	require.NoError(g.t, g.h.DB.First(&n, g.notice).Error)
	state := "published"
	if !want {
		state = "cancelled"
		require.Equal(g.t, domain.NoticeStatusDraft, n.Status)
		require.Nil(g.t, n.PublishedAt)
		require.Nil(g.t, n.ScheduledAt)
	}
	var events int64
	require.NoError(g.t, g.h.DB.Table("miniapp_notice_dispatches").Where("notice_id=? AND kindergarten_id=? AND state=?", g.notice, g.kg.ID, state).Count(&events).Error)
	require.EqualValues(g.t, 1, events)
}

func TestDedicatedScheduledNoticeGrantContinuity(t *testing.T) {
	for _, code := range []string{"notice:manage", "*"} {
		t.Run("revoke_and_restore_"+code, func(t *testing.T) {
			g := queueAdminNotice(t, code)
			g.permissions("dashboard:view")
			g.permissions(code)
			g.expectPublication(false)
		})
	}
	t.Run("other_permission_unchanged_grant", func(t *testing.T) {
		g := queueAdminNotice(t, "notice:manage")
		g.permissions("notice:manage", "dashboard:view")
		g.assign(g.role)
		g.expectPublication(true)
	})
	t.Run("role_away_and_back", func(t *testing.T) {
		g := queueAdminNotice(t, "notice:manage")
		other := g.createRole("view", "dashboard:view")
		g.assign(other)
		g.assign(g.role)
		g.expectPublication(false)
	})
	t.Run("same_timestamp_and_noop", func(t *testing.T) {
		g := queueAdminNotice(t, "notice:manage")
		ctx := context.Background()
		other := g.createRole("viewer", "dashboard:view")
		link := func() *domain.UserAdminRole {
			row, err := g.grants.FindUserAdminRole(ctx, g.user, g.kg.ID)
			require.NoError(t, err)
			require.NotNil(t, row)
			return row
		}
		// A future row timestamp models a wall clock that cannot advance.
		before := link()
		require.NoError(t, g.h.DB.Model(before).UpdateColumn("updated_at", time.Now().Add(time.Hour)).Error)
		before = link()
		require.NoError(t, g.grants.UpdateUserAdminRole(ctx, g.user, g.kg.ID, g.role))
		require.Equal(t, before.UpdatedAt, link().UpdatedAt)
		require.NoError(t, g.grants.UpdateUserAdminRole(ctx, g.user, g.kg.ID, other))
		mid := link()
		g.assign(g.role)
		after := link()
		require.Equal(t, before.ID, after.ID)
		require.True(t, mid.UpdatedAt.After(before.UpdatedAt))
		require.True(t, after.UpdatedAt.After(mid.UpdatedAt))
	})
	t.Run("inactive_role", func(t *testing.T) {
		g := queueAdminNotice(t, "notice:manage")
		require.NoError(t, g.h.DB.Where("id=? AND kindergarten_id=?", g.role, g.kg.ID).Delete(&domain.AdminRole{}).Error)
		g.expectPublication(false)
	})
	t.Run("ambiguous_roles", func(t *testing.T) {
		g := queueAdminNotice(t, "notice:manage")
		other := g.createRole("second", "notice:manage")
		require.NoError(t, g.grants.CreateUserAdminRole(context.Background(), &domain.UserAdminRole{
			UserID: g.user, KindergartenID: g.kg.ID, AdminRoleID: other,
		}))
		g.expectPublication(false)
	})
	t.Run("old_snapshot", func(t *testing.T) {
		g := queueAdminNotice(t, "notice:manage")
		ctx := context.Background()
		tx := g.h.DB.Begin(&sql.TxOptions{Isolation: sql.LevelRepeatableRead})
		require.NoError(t, tx.Error)
		defer tx.Rollback()
		var n domain.Notice
		require.NoError(t, tx.First(&n, g.notice).Error)
		var old repository.NoticeAuthority
		require.NoError(t, tx.Table("miniapp_notice_dispatches").Where("notice_id=? AND state='queued'", g.notice).Take(&old).Error)
		g.permissions("dashboard:view")
		_, err := g.pairs.NoticeAuthority(ctx, tx, &n, old)
		require.ErrorIs(t, err, repository.ErrNoticeAuthorityChanged)
	})
}
