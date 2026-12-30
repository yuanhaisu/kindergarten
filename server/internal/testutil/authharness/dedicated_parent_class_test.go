package authharness_test

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/service"
)

const parentClassInfoPath = "/api/v1/parent/class/info"

type parentClassTeacher struct {
	ID               uint64
	Nickname, Avatar string
	Title, Phone     string
}

func newParentClassLab(t *testing.T) *businessLab {
	t.Helper()
	lab := newBusinessLab(t)
	h := lab.h
	h.Authenticated.GET("/parent/class/info", middleware.RequireDedicatedMiniapp,
		middleware.RequireConsent(businessConsent{h.Auth}), h.Handler.ParentClassInfo)
	return lab
}

func parentClassReader(t *testing.T, f *privateMediaFixture) func() []parentClassTeacher {
	t.Helper()
	_, err := f.h.Auth.RecordConsent(f.parentCtx, f.pc.UserID, service.CurrentPrivacyPolicyVersion, "parent", "", "")
	require.NoError(t, err)
	return func() []parentClassTeacher {
		t.Helper()
		var info struct {
			ID       uint64
			Teachers []parentClassTeacher
		}
		path := parentClassInfoPath + studentQuery(f.pc.CurrentStudent.ID)
		expectBusiness(t, f.h.Get(t, path, f.parentLogin.Token), 200, &info)
		require.Equal(t, f.tc.ClassID, info.ID)
		return info.Teachers
	}
}

// The same teacher has three independent display profiles. Neither the
// viewer's own profile nor the teacher's global account is a fallback.
func TestDedicatedParentClassTeacherDisplays(t *testing.T) {
	lab := newParentClassLab(t)
	h, a, b := lab.h, lab.open(), lab.open()
	first, second := privateMediaInGarden(t, a), privateMediaInGarden(t, b)
	readA, readB := parentClassReader(t, first), parentClassReader(t, second)
	c := seedKindergartenWithChannel(t, h, "共享园", domain.AppChannelShared)
	app, oid := uniqueAppID("class-staff"), uniqueOpenID("class-staff")
	seedSharedClient(t, h, app, "teacher")
	uid := seedMember(t, h, a.app("teacher"), oid, memberRole{"teacher", a.kg}, memberRole{"teacher", b.kg}, memberRole{"teacher", c}).ID
	seedIdentityFor(t, h, uid, b.app("teacher"), oid)
	seedIdentityFor(t, h, uid, app, oid)
	for _, f := range []*privateMediaFixture{first, second} {
		f.garden.member(uid, "teacher", "13800000019")
		link := &domain.ClassTeacher{UserID: uid, ClassID: f.tc.ClassID, Title: domain.TeacherTitleAssistant, Status: 1}
		require.NoError(t, h.DB.Create(link).Error)
		t.Cleanup(func() { h.HardDelete(t, link, "id=?", link.ID) })
	}
	t.Cleanup(func() {
		require.NoError(t, h.DB.Exec("DELETE FROM dedicated_user_profiles WHERE user_id IN ?", []uint64{uid, first.pc.UserID, first.tc.UserID}).Error)
	})
	const base = "https://wx.qlogo.cn/"
	set := func(token, name string) {
		expectBusiness(t, h.PutJSONWithToken(t, "/api/v1/common/user/profile", token, map[string]any{"nickname": name}), 200, nil)
		expectBusiness(t, h.PutJSONWithToken(t, "/api/v1/common/user/avatar", token, map[string]any{"avatar": base + name}), 200, nil)
	}
	set(first.parentLogin.Token, "viewer")
	set(first.teacherLogin.Token, "head")
	set(loginWithClient(t, h, app, oid).Token, "global")
	set(a.login("teacher", oid).Token, "alpha")
	set(b.login("teacher", oid).Token, "beta")
	check := func(read func() []parentClassTeacher, head, assistant string) {
		t.Helper()
		rows := read()
		require.Len(t, rows, 2)
		require.Equal(t, "head", rows[0].Title)
		require.Equal(t, uid, rows[1].ID)
		require.Equal(t, "assistant", rows[1].Title)
		require.Equal(t, "138****0019", rows[1].Phone)
		for i, name := range []string{head, assistant} {
			want := ""
			if name != "" {
				want = base + name
			}
			require.Equal(t, name, rows[i].Nickname)
			require.True(t, rows[i].Avatar == want, "wrong display avatar")
		}
	}
	check(readA, "head", "alpha")
	check(readB, "", "beta")
	expectBusiness(t, h.Get(t, parentClassInfoPath, first.parentLogin.Token), 422, nil)
	expectBusiness(t, h.Get(t, parentClassInfoPath+studentQuery(second.pc.CurrentStudent.ID), first.parentLogin.Token), 403, nil)
	left := seedSupportChild(t, h, a.kg, first.pc.UserID, "已离园")
	require.NoError(t, h.DB.Model(left).Update("status", 2).Error)
	expectBusiness(t, h.Get(t, parentClassInfoPath+studentQuery(left.ID), first.parentLogin.Token), 403, nil)
}

func TestDedicatedParentClassTeacherEligibility(t *testing.T) {
	lab := newParentClassLab(t)
	f := privateMediaInGarden(t, lab.open())
	h, g, uid := f.h, f.garden, f.tc.UserID
	read := parentClassReader(t, f)
	const phone = "138****0012"
	const avatar = "https://wx.qlogo.cn/current"
	var identity domain.UserIdentity
	require.NoError(t, h.DB.Where("user_id=? AND app_id=?", uid, g.app("teacher")).First(&identity).Error)
	require.NoError(t, h.DB.Model(&domain.User{}).Where("id=?", uid).Updates(map[string]any{
		"nickname": "global", "avatar": "https://wx.qlogo.cn/global",
	}).Error)
	t.Cleanup(func() {
		require.NoError(t, h.DB.Exec("DELETE FROM dedicated_user_profiles WHERE user_id=?", uid).Error)
	})
	setName := func(token, name string) {
		t.Helper()
		expectBusiness(t, h.PutJSONWithToken(t, "/api/v1/common/user/profile", token, map[string]any{"nickname": name}), 200, nil)
	}
	check := func(name, image, number string) {
		t.Helper()
		rows := read()
		require.Len(t, rows, 1)
		require.Equal(t, uid, rows[0].ID)
		require.Equal(t, name, rows[0].Nickname)
		require.True(t, rows[0].Avatar == image, "wrong display avatar")
		require.Equal(t, number, rows[0].Phone)
	}
	// An avatar alone must not expose a global name or a real name.
	expectBusiness(t, h.PutJSONWithToken(t, "/api/v1/common/user/avatar", f.teacherLogin.Token, map[string]any{"avatar": avatar}), 200, nil)
	check("", avatar, phone)
	setName(f.teacherLogin.Token, "home")
	check("home", avatar, phone)

	foreignRole := &domain.UserRole{UserID: uid, Role: domain.ClientRoleParent, KindergartenID: &g.kg.ID}
	require.NoError(t, h.DB.Create(foreignRole).Error)
	check("", "", phone)
	h.HardDelete(t, foreignRole, "id=?", foreignRole.ID)
	require.NoError(t, h.DB.Model(&domain.UserIdentity{}).Where("id=?", identity.ID).Update("app_id", strings.ToUpper(identity.AppID)).Error)
	check("", "", phone)
	require.NoError(t, h.DB.Model(&domain.UserIdentity{}).Where("id=?", identity.ID).Update("app_id", identity.AppID).Error)
	g.act("suspend", "teacher", "")
	check("", "", phone)
	g.act("resume", "teacher", "")
	check("home", avatar, phone)

	// A new term can restore the masked contact without reviving the old display.
	changeTerm := func(status, version int, active bool) {
		t.Helper()
		require.NoError(t, h.DB.Model(&domain.TeacherProfile{}).Where("user_id=? AND kindergarten_id=?", uid, g.kg.ID).Update("status", status).Error)
		require.NoError(t, h.DB.Model(&domain.DedicatedContact{}).Where("user_id=? AND kindergarten_id=?", uid, g.kg.ID).
			Updates(map[string]any{"active": active, "confirmed": active, "auth_version": version}).Error)
	}
	changeTerm(2, 2, false)
	check("", "", "")
	changeTerm(1, 3, true)
	check("", "", phone)
	setName(g.login("teacher", identity.OpenID).Token, "new")
	check("new", "", phone)
	h.HardDelete(t, &domain.UserIdentity{}, "id=?", identity.ID)
	check("", "", phone)
	seedIdentityFor(t, h, uid, identity.AppID, uniqueOpenID("rebound"))
	check("", "", phone)
}

func TestDedicatedParentClassDisplayUnavailable(t *testing.T) {
	lab := newParentClassLab(t)
	f := privateMediaInGarden(t, lab.open())
	read := parentClassReader(t, f)
	stable := lab.unchanged(t,
		businessRows{"users", "id=?", f.tc.UserID},
		businessRows{"teacher_profiles", "user_id=?", f.tc.UserID},
		businessRows{"operation_logs", "user_id=?", f.tc.UserID},
	)
	onSessionQuery(t, f.h, "dp", failSessionQuery)
	path := parentClassInfoPath + studentQuery(f.pc.CurrentStudent.ID)
	requireSessionFailure(t, f.h.Get(t, path, f.parentLogin.Token), 503, "teachers", "nickname", "avatar")
	require.Len(t, read(), 1)
	stable()
	assertNoDedicatedProfile(t, f.h.DB, f.tc.UserID)
}
