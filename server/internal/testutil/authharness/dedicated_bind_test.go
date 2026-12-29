package authharness_test

import (
	"context"
	"errors"
	"fmt"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
	"strings"
	"testing"
	"time"
)

const phoneBindPath = "/api/v1/common/user/bind-parent-phone"
const inviteBindPath = "/api/v1/common/user/bind-invite"

func TestDedicatedBindRequiresSameSourceAndIdentity(t *testing.T) {
	h := authharness.New(t)
	g := newDMPLab(t, h).open()
	oid := uniqueOpenID("original")
	g.roster("parent", "13800000021")
	pending := g.pending("parent", oid)
	claims, err := auth.ParseAccess(h.Secret, pending.Token)
	require.NoError(t, err)
	ctx, err := h.Auth.DedicatedRequest(context.Background(), claims)
	require.NoError(t, err)
	code := uniqueCode("phone")
	h.WeChat.StubAppPhone(g.app("parent"), code, "13800000021")
	base := service.ParentBindPhoneInput{UserID: pending.User.ID, IdentityID: claims.IdentityID, AppID: g.app("parent"), OpenID: oid, WxPhoneCode: code}
	wrongSource, wrongIdentity := base, base
	wrongSource.UserID++
	wrongIdentity.IdentityID++
	n := len(h.WeChat.Calls())
	for _, in := range []service.ParentBindPhoneInput{wrongSource, wrongIdentity} {
		_, err = h.Auth.BindParentPhone(ctx, in)
		require.ErrorIs(t, err, service.ErrTokenRevoked)
		require.Len(t, h.WeChat.Calls(), n)
	}
	_, err = h.Auth.BindParentPhone(ctx, base)
	require.NoError(t, err)
	_, err = h.Auth.DedicatedBindRetry(context.Background(), claims, "parent")
	require.NoError(t, err)
	claims.IdentityID++
	_, err = h.Auth.DedicatedBindRetry(context.Background(), claims, "parent")
	require.ErrorIs(t, err, service.ErrTokenRevoked)
}

func (g *dmpGarden) roster(role, phone string) *domain.User {
	u := seedMember(g.t, g.h, g.app(role), "", memberRole{role, g.kg})
	g.member(u.ID, role, phone)
	return u
}
func (g *dmpGarden) pending(role, oid string) *service.LoginResult {
	u := seedMember(g.t, g.h, g.app(role), oid)
	login := g.login(role, oid)
	require.Equal(g.t, u.ID, login.User.ID)
	require.Empty(g.t, login.User.Roles)
	return login
}
func (g *dmpGarden) invite(uid uint64) *domain.TeacherInvitation {
	inv := &domain.TeacherInvitation{UserID: uid, KindergartenID: g.kg.ID, Token: fmt.Sprintf("TestOnly%dX%d", uid, time.Now().UnixNano()), Status: domain.TeacherInvitationPending, ExpiresAt: time.Now().Add(time.Hour)}
	require.NoError(g.t, g.h.DB.Create(inv).Error)
	g.t.Cleanup(func() { g.h.HardDelete(g.t, inv, "id=?", inv.ID) })
	return inv
}
func (g *dmpGarden) assertAudit(uid uint64, action string, want int, excluded ...string) {
	g.t.Helper()
	var rows []domain.OperationLog
	require.NoError(g.t, g.h.DB.Where("module=? AND action=? AND user_id=? AND kindergarten_id=?", "auth", action, uid, g.kg.ID).Find(&rows).Error)
	require.Len(g.t, rows, want)
	for _, r := range rows {
		for _, value := range excluded {
			require.NotContains(g.t, r.Detail, value)
		}
	}
}
func TestDedicatedBindParentSamePhoneSeparateGardensAndRole(t *testing.T) {
	h := authharness.New(t)
	lab := newDMPLab(t, h)
	a, b := lab.open(), lab.open()
	const phone = "13900000012"
	// Pre-enrolled other roles and the shared account must be untouched.
	shared := seedParentAccount(t, h, phone, seedKindergartenWithChannel(t, h, "共享样本", domain.AppChannelShared))
	teacher := a.roster("teacher", phone)
	teacherInvite := a.invite(teacher.ID)
	oid := uniqueOpenID("same")
	var bound []uint64
	for _, g := range []*dmpGarden{a, b} {
		target := g.roster("parent", phone)
		pending := g.pending("parent", oid)
		code := uniqueCode("phone")
		h.WeChat.StubAppPhone(g.app("parent"), code, phone)
		req := map[string]any{"wx_phone_code": code, "kindergarten_id": g.kg.ID}
		calls := len(h.WeChat.Calls())
		for i := 0; i < 2; i++ {
			res := h.PostJSONWithToken(t, phoneBindPath, pending.Token, req)
			require.Equal(t, 200, res.Status, string(res.Body))
			var payload service.ParentBindPhoneResult
			res.DecodeData(t, &payload)
			require.Equal(t, target.ID, payload.User.ID)
			require.Len(t, payload.Kindergartens, 1)
			require.Equal(t, g.kg.ID, payload.Kindergartens[0].KindergartenID)
			require.Equal(t, 200, h.Get(t, "/api/v1/common/user/profile", payload.Token).Status)
		}
		require.Len(t, h.WeChat.Calls(), calls+1, "idempotent retry must not exchange a single-use phone code again")
		require.Equal(t, g.app("parent"), h.WeChat.Calls()[calls].AppID)
		g.assertAudit(target.ID, "bind_parent_phone", 1, oid, code, phone)
		require.Equal(t, 401, h.Get(t, "/api/v1/common/user/profile", pending.Token).Status)
		require.Equal(t, 401, refreshRequest(t, h, pending.RefreshToken).Status)
		require.NotEqual(t, 200, h.PostJSONWithToken(t, phoneBindPath, pending.Token, map[string]string{"wx_phone_code": "different"}).Status)
		require.Len(t, h.WeChat.Calls(), calls+1)
		require.Equal(t, target.ID, g.login("parent", oid).User.ID)
		require.NotContains(t, bound, target.ID)
		require.NotEqual(t, shared.ID, target.ID)
		require.NotEqual(t, teacher.ID, target.ID)
		bound = append(bound, target.ID)
	}
	teacherLogin := a.pending("teacher", oid)
	res := h.PostJSONWithToken(t, inviteBindPath, teacherLogin.Token, map[string]string{"invite_code": teacherInvite.Token})
	require.Equal(t, 200, res.Status, string(res.Body))
	var login service.LoginResult
	res.DecodeData(t, &login)
	require.Equal(t, teacher.ID, login.User.ID)
	require.Equal(t, teacher.ID, a.login("teacher", oid).User.ID)
	var u domain.User
	require.NoError(t, h.DB.First(&u, shared.ID).Error)
	require.Equal(t, phone, u.Phone)
}

func TestDedicatedBindParentRejectsConflictAndWrongScope(t *testing.T) {
	h := authharness.New(t)
	lab := newDMPLab(t, h)
	a, b := lab.open(), lab.open()
	phone := "13900000013"
	uid := a.roster("parent", phone).ID
	owner := uniqueOpenID("owner")
	other := uniqueOpenID("blocked")
	pending := a.pending("parent", other)
	h.WeChat.StubAppPhone(a.app("parent"), "lab-code", phone)
	n := len(h.WeChat.Calls())
	for _, req := range []map[string]any{{"wx_phone_code": "lab-code", "kindergarten_id": b.kg.ID}, {"wx_phone_code": "lab-code", "public_code": "wrong"}} {
		require.NotEqual(t, 200, h.PostJSONWithToken(t, phoneBindPath, pending.Token, req).Status)
	}
	require.Len(t, h.WeChat.Calls(), n)
	bind := func(code string) *authharness.Response {
		return h.PostJSONWithToken(t, phoneBindPath, pending.Token, map[string]string{"wx_phone_code": code})
	}
	h.WeChat.StubAppPhone(b.app("parent"), "another-app", phone)
	require.Equal(t, 40030, bind("another-app").EnvelopeCode(t))
	require.NoError(t, h.DB.Model(&domain.DedicatedContact{}).Where("user_id=?", uid).Update("confirmed", false).Error)
	denied := bind("lab-code")
	require.Equal(t, 409, denied.Status, string(denied.Body))
	require.NoError(t, h.DB.Model(&domain.DedicatedContact{}).Where("user_id=?", uid).Update("confirmed", true).Error)
	require.NoError(t, h.DB.Create(&domain.UserIdentity{AppID: a.app("parent"), OpenID: owner, UserID: uid}).Error)
	h.WeChat.StubAppPhone(a.app("parent"), "owner-check", phone)
	second := bind("owner-check")
	require.Equal(t, 409, second.Status)
	require.NotContains(t, string(second.Body), phone)
	require.NotContains(t, string(second.Body), owner)
	require.Equal(t, uid, a.login("parent", owner).User.ID)
	require.Empty(t, a.login("parent", other).User.Roles)
	a.assertAudit(uid, "bind_parent_phone", 0)
}

func TestDedicatedBindTeacherInviteConcurrentAndRevokedRetry(t *testing.T) {
	h := authharness.New(t)
	lab := newDMPLab(t, h)
	a, b := lab.open(), lab.open()
	u := a.roster("teacher", "13800000010")
	inv := a.invite(u.ID)
	p1, p2 := a.pending("teacher", uniqueOpenID("p1")), a.pending("teacher", uniqueOpenID("p2"))
	foreign := b.pending("teacher", uniqueOpenID("foreign"))
	bind := func(p *service.LoginResult, code string) *authharness.Response {
		return h.PostJSONWithToken(t, inviteBindPath, p.Token, map[string]string{"invite_code": code})
	}
	require.Equal(t, 40020, bind(foreign, inv.Token).EnvelopeCode(t))
	require.Equal(t, 40020, bind(p1, strings.ToLower(inv.Token)).EnvelopeCode(t))
	type attempt struct {
		pending *service.LoginResult
		res     *authharness.Response
	}
	out := make(chan attempt, 2)
	start := make(chan struct{})
	for _, p := range []*service.LoginResult{p1, p2} {
		go func(pending *service.LoginResult) { <-start; out <- attempt{pending, bind(pending, inv.Token)} }(p)
	}
	close(start)
	left, right := <-out, <-out
	if left.res.Status != 200 {
		left, right = right, left
	}
	require.Equal(t, 200, left.res.Status, string(left.res.Body))
	require.Equal(t, 400, right.res.Status)
	require.Equal(t, 40021, right.res.EnvelopeCode(t))
	require.NotContains(t, string(right.res.Body), inv.Token)
	require.Equal(t, 40020, bind(foreign, inv.Token).EnvelopeCode(t))
	require.Equal(t, 40020, bind(right.pending, strings.ToLower(inv.Token)).EnvelopeCode(t))
	require.Equal(t, 200, bind(left.pending, inv.Token).Status)
	require.Equal(t, 403, h.Get(t, "/api/v1/parent/home/ping", right.pending.Token).Status)
	require.NoError(t, h.DB.First(inv, inv.ID).Error)
	require.Equal(t, int8(domain.TeacherInvitationUsed), inv.Status)
	a.assertAudit(u.ID, "bind_invite", 1, inv.Token)
	var ids []domain.UserIdentity
	require.NoError(t, h.DB.Where("user_id=?", u.ID).Find(&ids).Error)
	require.Len(t, ids, 1)
	h.HardDelete(t, &domain.UserIdentity{}, "id=?", ids[0].ID)
	require.NotEqual(t, 200, bind(left.pending, inv.Token).Status)
	var count int64
	require.NoError(t, h.DB.Model(&domain.UserIdentity{}).Where("user_id=?", u.ID).Count(&count).Error)
	require.Zero(t, count)
}

func TestDedicatedBindInviteUnavailable(t *testing.T) {
	h := authharness.New(t)
	g := newDMPLab(t, h).open()
	u := g.roster("teacher", uniquePhone())
	p := g.pending("teacher", uniqueOpenID("unavailable"))
	expired, revoked := g.invite(u.ID), g.invite(u.ID)
	require.NoError(t, h.DB.Model(expired).Update("expires_at", time.Now().Add(-time.Hour)).Error)
	require.NoError(t, h.DB.Delete(revoked).Error)
	for _, code := range []string{expired.Token, revoked.Token, uniqueCode("unknown")} {
		resp := h.PostJSONWithToken(t, inviteBindPath, p.Token, map[string]string{"invite_code": code})
		require.Equal(t, 400, resp.Status)
		require.Equal(t, 40020, resp.EnvelopeCode(t))
		require.NotContains(t, string(resp.Body), code)
	}
	g.assertAudit(u.ID, "bind_invite", 0)
}

func TestDedicatedBindTeacherAuditFailureRollsBack(t *testing.T) {
	h := authharness.New(t)
	g := newDMPLab(t, h).open()
	u := g.roster("teacher", "13800000011")
	oid := uniqueOpenID("rollback")
	p := g.pending("teacher", oid)
	inv := g.invite(u.ID)
	const hook = "test_only:fail_dedicated_binding_audit"
	require.NoError(t, h.DB.Callback().Create().Before("gorm:create").Register(hook, func(tx *gorm.DB) {
		if row, ok := tx.Statement.Dest.(*domain.OperationLog); ok && row.UserID == u.ID && row.Action == "bind_invite" {
			fault := errors.New("synthetic audit failure")
			require.ErrorIs(t, tx.AddError(fault), fault)
		}
	}))
	defer func() { require.NoError(t, h.DB.Callback().Create().Remove(hook)) }()
	res := h.PostJSONWithToken(t, inviteBindPath, p.Token, map[string]string{"invite_code": inv.Token})
	require.GreaterOrEqual(t, res.Status, 500)
	require.NotContains(t, string(res.Body), "synthetic")
	require.NoError(t, h.DB.First(inv, inv.ID).Error)
	require.Equal(t, int8(domain.TeacherInvitationPending), inv.Status)
	var id domain.UserIdentity
	require.NoError(t, h.DB.Where("app_id=? AND open_id=?", g.app("teacher"), oid).First(&id).Error)
	require.Equal(t, p.User.ID, id.UserID)
	g.assertAudit(u.ID, "bind_invite", 0)
}

func TestDedicatedBindConsentIsPinnedToIdentityAndGarden(t *testing.T) {
	h := authharness.New(t)
	lab := newDMPLab(t, h)
	a, b := lab.open(), lab.open()
	const phone = "13900000014"
	u := seedMember(t, h, "", "", memberRole{"teacher", a.kg}, memberRole{"teacher", b.kg})
	a.member(u.ID, "teacher", phone)
	b.member(u.ID, "teacher", phone)
	require.NoError(t, h.DB.Create(&domain.UserConsent{UserID: u.ID, PolicyVersion: service.CurrentPrivacyPolicyVersion, Source: "teacher", ConsentedAt: time.Now()}).Error)
	t.Cleanup(func() { h.HardDelete(t, &domain.UserConsent{}, "user_id=?", u.ID) })
	oid := uniqueOpenID("consent")
	require.NoError(t, h.DB.Create(&domain.UserIdentity{UserID: u.ID, AppID: b.app("teacher"), OpenID: oid}).Error)
	require.True(t, b.login("teacher", oid).ConsentRequired)
	original := a.pending("teacher", oid)
	require.True(t, original.ConsentRequired)
	for i := 0; i < 2; i++ {
		res := h.PostJSONWithToken(t, "/api/v1/common/consent", original.Token, map[string]string{"policy_version": service.CurrentPrivacyPolicyVersion})
		require.Equal(t, 200, res.Status, string(res.Body))
	}
	inv := a.invite(u.ID)
	res := h.PostJSONWithToken(t, inviteBindPath, original.Token, map[string]string{"invite_code": inv.Token})
	require.Equal(t, 200, res.Status, string(res.Body))
	var login service.LoginResult
	res.DecodeData(t, &login)
	require.False(t, login.ConsentRequired)
	require.False(t, a.login("teacher", oid).ConsentRequired)
	require.True(t, b.login("teacher", oid).ConsentRequired)
	h.HardDelete(t, &domain.UserIdentity{}, "user_id=? AND app_id=?", u.ID, a.app("teacher"))
	require.NoError(t, h.DB.Create(&domain.UserIdentity{UserID: u.ID, AppID: a.app("teacher"), OpenID: oid}).Error)
	require.True(t, a.login("teacher", oid).ConsentRequired, "a revoked identity must not regain a previous grant")
}

func TestDedicatedBindParentChangesDuringPhoneExchange(t *testing.T) {
	h := authharness.New(t)
	g := newDMPLab(t, h).open()
	phone := "13900000017"
	uid := g.roster("parent", phone).ID
	oid := uniqueOpenID("late-phone")
	p := g.pending("parent", oid)
	h.WeChat.StubAppPhone(g.app("parent"), "late", phone)
	h.WeChat.BeforePhoneResponse = func() { g.act("suspend", "parent", ""); g.act("resume", "parent", "") }
	res := h.PostJSONWithToken(t, phoneBindPath, p.Token, map[string]string{"wx_phone_code": "late"})
	require.Equal(t, 401, res.Status)
	var id domain.UserIdentity
	require.NoError(t, h.DB.Where("app_id=? AND open_id=?", g.app("parent"), oid).First(&id).Error)
	require.Equal(t, p.User.ID, id.UserID)
	g.assertAudit(uid, "bind_parent_phone", 0)
}

func TestDedicatedBindConflictIsLocalAndDoesNotResurrectHistory(t *testing.T) {
	h := authharness.New(t)
	g := newDMPLab(t, h).open()
	disputed := g.roster("teacher", "13800000014")
	other := g.roster("teacher", "13800000015")
	clash := &domain.UserRole{UserID: disputed.ID, KindergartenID: &g.kg.ID, Role: "parent"}
	require.NoError(t, h.DB.Create(clash).Error)
	inv := g.invite(disputed.ID)
	oid := uniqueOpenID("local-conflict")
	p := g.pending("teacher", oid)
	denied := h.PostJSONWithToken(t, inviteBindPath, p.Token, map[string]string{"invite_code": inv.Token})
	require.Equal(t, 409, denied.Status)
	require.NoError(t, h.DB.First(inv, inv.ID).Error)
	require.Equal(t, int8(domain.TeacherInvitationPending), inv.Status)
	g.assertAudit(disputed.ID, "bind_invite", 0)
	ok := h.PostJSONWithToken(t, inviteBindPath, p.Token, map[string]string{"invite_code": g.invite(other.ID).Token})
	require.Equal(t, 200, ok.Status, string(ok.Body))
	g.assertAudit(other.ID, "bind_invite", 1)
	var roles int64
	require.NoError(t, h.DB.Model(&domain.UserRole{}).Where("user_id=?", disputed.ID).Count(&roles).Error)
	require.EqualValues(t, 2, roles)
}

func TestDedicatedBindPhoneUnavailable(t *testing.T) {
	h := authharness.New(t)
	g := newDMPLab(t, h).open()
	oid := uniqueOpenID("phone-service")
	pending := g.pending("parent", oid)
	const phone = "13900000016"
	target := g.roster("parent", phone)
	bind := func(code string) *authharness.Response {
		return h.PostJSONWithToken(t, phoneBindPath, pending.Token, map[string]string{"wx_phone_code": code})
	}
	n := len(h.WeChat.Calls())
	h.WeChat.PhoneFailure = context.DeadlineExceeded
	failed := bind("sample-outage")
	h.WeChat.PhoneFailure = nil
	require.Equal(t, 503, failed.Status)
	require.Equal(t, 50300, failed.EnvelopeCode(t))
	require.NotContains(t, string(failed.Body), "sample-outage")
	require.NotContains(t, string(failed.Body), "deadline")
	require.NotContains(t, string(failed.Body), phone)
	require.Len(t, h.WeChat.Calls(), n+1)
	bad := bind("not-issued")
	require.Equal(t, 40030, bad.EnvelopeCode(t))
	var identity domain.UserIdentity
	require.NoError(t, h.DB.Where("app_id=? AND open_id=?", g.app("parent"), oid).First(&identity).Error)
	require.Equal(t, pending.User.ID, identity.UserID)
	var before int64
	require.NoError(t, h.DB.Table("miniapp_bindings").Where("identity_id=?", identity.ID).Count(&before).Error)
	require.Zero(t, before)
	g.assertAudit(target.ID, "bind_parent_phone", 0)
	h.WeChat.StubAppPhone(g.app("parent"), "fresh-sample", phone)
	require.Equal(t, 200, bind("fresh-sample").Status)
	g.assertAudit(target.ID, "bind_parent_phone", 1)
}
