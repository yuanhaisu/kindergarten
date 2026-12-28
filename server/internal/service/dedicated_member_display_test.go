package service

import (
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
)

func TestDedicatedMemberDisplaysParent(t *testing.T) {
	f := setupContacts(t)
	db, kg := f.db, f.kgA.ID
	const phone = "13000000121"
	const role = domain.ClientRoleParent
	child, err := f.students.CreateStudent(f.ctx, kg, f.actor.AdminUserID, studentForm(f.classA.ID, "child", phone), "", "")
	require.NoError(t, err)
	contact, err := f.repo.FindByPhone(f.ctx, kg, role, phone, false)
	require.NoError(t, err)
	require.NotNil(t, contact)
	uid := contact.UserID
	client := domain.Client{
		AppID: fmt.Sprintf("wx%016x", kg), Role: role, ScopeKind: domain.ClientScopeKindergarten,
		ScopeID: kg, Status: domain.ClientStatusEnabled,
	}
	require.NoError(t, db.Create(&client).Error)
	require.NoError(t, db.Create(&domain.MiniappPair{KindergartenID: kg, Revision: 1, BusinessOpen: true}).Error)
	now := time.Now()
	endpoint := domain.MiniappEndpoint{
		ClientID: client.ID, KindergartenID: kg, Role: role, Name: "parent",
		AuthVersion: 1, CredentialVersion: 1, VerifiedAt: &now,
	}
	require.NoError(t, db.Create(&endpoint).Error)
	identity := domain.UserIdentity{UserID: uid, AppID: client.AppID, OpenID: "synthetic"}
	require.NoError(t, db.Create(&identity).Error)
	profile := dedicatedUserProfile{
		KindergartenID: kg, UserID: uid, SourceRole: role, Nickname: "  local  ", Avatar: "https://wx.qlogo.cn/local",
		IdentityID: identity.ID, ContactID: contact.ID, MemberVersion: contact.AuthVersion,
	}
	require.NoError(t, db.Create(&profile).Error)
	read := func(garden uint64, source string, ids ...uint64) map[uint64]memberDisplay {
		t.Helper()
		rows, err := loadDedicatedMemberDisplays(f.ctx, db, garden, source, ids)
		require.NoError(t, err)
		return rows
	}
	want := memberDisplay{
		Name: "local", Avatar: profile.Avatar,
		IdentityID: identity.ID, ContactID: contact.ID, MemberVersion: contact.AuthVersion,
	}
	require.Equal(t, map[uint64]memberDisplay{uid: want}, read(kg, role, uid, uid, f.actor.AdminUserID))
	require.Empty(t, read(kg, role))
	require.Empty(t, read(f.kgB.ID, role, uid))
	require.Empty(t, read(kg, domain.ClientRoleTeacher, uid))
	_, err = loadDedicatedMemberDisplays(f.ctx, db, kg, "admin", []uint64{uid})
	require.ErrorIs(t, err, ErrMediaForbidden)
	_, err = loadDedicatedMemberDisplays(f.ctx, db, 0, role, []uint64{uid})
	require.ErrorIs(t, err, ErrMediaForbidden)

	// The nickname filter must see the same current sources as the displayed rows.
	matching := func() []uint64 {
		t.Helper()
		query, err := dedicatedDisplayQuery(f.ctx, db, kg, role)
		require.NoError(t, err)
		query = query.Select("dp.user_id").Where("dp.nickname LIKE ?", "%local%").Group("dp.user_id").Having("COUNT(*) = 1")
		var ids []uint64
		require.NoError(t, db.Model(&domain.User{}).Where("id IN (?)", query).Pluck("id", &ids).Error)
		return ids
	}
	require.Equal(t, []uint64{uid}, matching())
	for _, extra := range []*domain.UserRole{
		{UserID: uid, Role: role, KindergartenID: &kg},
		{UserID: uid, Role: role},
		{UserID: uid, Role: domain.ClientRoleTeacher, KindergartenID: &f.kgB.ID},
	} {
		require.NoError(t, db.Create(extra).Error)
		require.Empty(t, read(kg, role, uid))
		require.Empty(t, matching())
		require.NoError(t, db.Delete(extra).Error)
		require.Equal(t, want, read(kg, role, uid)[uid])
	}
	for _, status := range []string{domain.ClientStatusDisabled, "ENABLED"} {
		require.NoError(t, db.Model(&client).Update("status", status).Error)
		require.Empty(t, read(kg, role, uid))
		require.Empty(t, matching())
	}
	require.NoError(t, db.Model(&client).Update("status", domain.ClientStatusEnabled).Error)
	for _, field := range []string{"auth_version", "credential_version"} {
		require.NoError(t, db.Model(&endpoint).Update(field, 0).Error)
		require.Empty(t, read(kg, role, uid))
		require.Empty(t, matching())
		require.NoError(t, db.Model(&endpoint).Update(field, 1).Error)
	}
	require.Equal(t, want, read(kg, role, uid)[uid])
	require.NoError(t, db.Model(&domain.Student{}).Where("id=?", child.ID).Update("status", 2).Error)
	require.Empty(t, read(kg, role, uid))
	require.Empty(t, matching())
}
