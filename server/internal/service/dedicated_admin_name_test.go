package service

import (
	"context"
	"crypto/rand"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

type rosterAdminEpoch struct{ changes int }

func (e *rosterAdminEpoch) TenantEpoch(context.Context, string) (time.Time, error) {
	return time.Time{}, nil
}

func (e *rosterAdminEpoch) BumpTenantEpoch(context.Context, string, time.Time) error {
	e.changes++
	return nil
}

func TestDedicatedAdministratorNameIsolation(t *testing.T) {
	f := setupContacts(t)
	db, ctx, kg, uid := f.db, f.ctx, f.kgA.ID, f.actor.AdminUserID
	epochs := &rosterAdminEpoch{}
	s := NewAdminService(db, repository.NewUserRepo(db), repository.NewUserRoleRepo(db), repository.NewAdminRepo(db),
		repository.NewKindergartenRepo(db), repository.NewOperationLogRepo(db), epochs)
	role := &domain.AdminRole{KindergartenID: kg, Name: "本园管理"}
	require.NoError(t, db.Create(role).Error)
	read := func(t *testing.T, id uint64) string {
		t.Helper()
		var user domain.User
		require.NoError(t, db.First(&user, id).Error)
		return user.Nickname
	}
	edit := func(name string, roleID *uint64) error {
		_, err := s.UpdateAdmin(ctx, kg, uid, uid, UpdateAdminReq{Nickname: &name, RoleID: roleID}, "", "")
		return err
	}
	require.NoError(t, edit("", nil))
	require.Empty(t, read(t, uid))
	require.NoError(t, edit("本园昵称", nil))
	require.Equal(t, "本园昵称", read(t, uid))
	another := &domain.UserRole{UserID: uid, KindergartenID: &f.kgB.ID, Role: "parent"}
	require.NoError(t, db.Create(another).Error)
	t.Run("echo-with-role", func(t *testing.T) {
		rows, _, err := s.admins.ListAdmins(ctx, kg, "", 0, 10)
		require.NoError(t, err)
		require.Len(t, rows, 1)
		require.Empty(t, rows[0].Nickname)
		require.NoError(t, edit(rows[0].Nickname, &role.ID))
		var link domain.UserAdminRole
		require.NoError(t, db.Where("user_id=? AND kindergarten_id=?", uid, kg).First(&link).Error)
		require.Equal(t, role.ID, link.AdminRoleID)
		require.Equal(t, "本园昵称", read(t, uid))
	})
	t.Run("rename", func(t *testing.T) {
		require.ErrorIs(t, edit("非本园资料", nil), ErrDedicatedContactReview)
		require.Equal(t, "本园昵称", read(t, uid))
	})
	require.NoError(t, db.Delete(another).Error)
	t.Run("historical-role", func(t *testing.T) {
		require.ErrorIs(t, edit("历史来源不明", nil), ErrDedicatedContactReview)
		require.Equal(t, "本园昵称", read(t, uid))
	})
	t.Run("reused-account", func(t *testing.T) {
		u := &domain.User{Nickname: "原有昵称", Phone: "13000000097"}
		require.NoError(t, db.Create(u).Error)
		require.NoError(t, db.Create(&domain.UserRole{UserID: u.ID, KindergartenID: &f.kgB.ID, Role: "parent"}).Error)
		in := CreateAdminReq{Phone: u.Phone, RoleID: role.ID, Nickname: "新管理员", Password: rand.Text() + "aA8"}
		resp, err := s.CreateAdmin(ctx, kg, uid, in, "", "")
		require.NoError(t, err)
		require.Equal(t, u.ID, resp.ID)
		require.Equal(t, 1, epochs.changes)
		require.Equal(t, "原有昵称", read(t, u.ID))
	})
	t.Run("shared-channel", func(t *testing.T) {
		shared := &domain.Kindergarten{Name: "共享园", AppChannel: domain.AppChannelShared}
		require.NoError(t, db.Create(shared).Error)
		u := &domain.User{Nickname: "共享原名"}
		require.NoError(t, db.Create(u).Error)
		require.NoError(t, db.Create(&domain.UserRole{UserID: u.ID, KindergartenID: &shared.ID, Role: "admin"}).Error)
		name := "共享新名"
		_, err := s.UpdateAdmin(ctx, shared.ID, u.ID, u.ID, UpdateAdminReq{Nickname: &name}, "", "")
		require.NoError(t, err)
		require.Equal(t, name, read(t, u.ID))
	})
}
