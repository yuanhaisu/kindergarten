package authharness_test

import (
	"context"
	"reflect"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/config"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
)

const teacherHomePath = "/api/v1/teacher/home/overview"

// One legacy teacher works in two dedicated gardens and a shared garden.
// Each dedicated home must agree with its own profile, even after a change
// to the shared account. The roster's real name takes precedence.
func TestDedicatedTeacherHomeDisplayProfile(t *testing.T) {
	lab := newBusinessLab(t)
	h, a, b := lab.h, lab.open(), lab.open()
	c := seedKindergartenWithChannel(t, h, "共享园", domain.AppChannelShared)
	app := uniqueAppID("shared-home")
	seedSharedClient(t, h, app, "teacher")
	oid := uniqueOpenID("teacher-home")
	uid := seedMember(t, h, a.app("teacher"), oid, memberRole{"teacher", a.kg}, memberRole{"teacher", b.kg}, memberRole{"teacher", c}).ID
	seedIdentityFor(t, h, uid, b.app("teacher"), oid)
	seedIdentityFor(t, h, uid, app, oid)
	a.member(uid, "teacher", uniquePhone())
	b.member(uid, "teacher", uniquePhone())
	for _, g := range []*dmpGarden{a, b, {dmpLab: lab.dmpLab, kg: c}} {
		teacherMediaClass(t, g, uid)
	}
	t.Cleanup(func() {
		h.HardDelete(t, &domain.File{}, "user_id=?", uid)
		require.NoError(t, h.DB.Exec("DELETE FROM dedicated_user_profiles WHERE user_id=?", uid).Error)
	})
	realName := func(g *dmpGarden, name string) {
		require.NoError(t, h.DB.Model(&domain.TeacherProfile{}).Where("user_id=? AND kindergarten_id=?", uid, g.kg.ID).Update("real_name", name).Error)
	}
	realName(a, "   ")
	realName(b, "乙园真名")
	login := func(g *dmpGarden, id string) string {
		token := g.login("teacher", id).Token
		expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/common/consent", token, map[string]any{"policy_version": service.CurrentPrivacyPolicyVersion}), 200, nil)
		return token
	}
	ta, tb := login(a, oid), login(b, oid)
	shared := loginWithClient(t, h, app, oid).Token
	set := func(token, alias, avatar string) {
		expectBusiness(t, h.PutJSONWithToken(t, "/api/v1/common/user/profile", token, map[string]any{"nickname": alias}), 200, nil)
		expectBusiness(t, h.PutJSONWithToken(t, "/api/v1/common/user/avatar", token, map[string]any{"avatar": avatar}), 200, nil)
	}
	// A successful read may sign private media, but must not backfill an
	// assignment, mutate a roster/account, or write an audit entry.
	snapshot := func() [][]map[string]any {
		var rows [][]map[string]any
		for _, table := range []string{"users", "teacher_profiles", "dedicated_user_profiles", "operation_logs"} {
			key, order := "user_id", "id"
			if table == "users" {
				key = "id"
			}
			if table == "dedicated_user_profiles" {
				order = "kindergarten_id, identity_id, member_version"
			}
			var data []map[string]any
			require.NoError(t, h.DB.Table(table).Where(key+"=?", uid).Order(order).Find(&data).Error)
			rows = append(rows, data)
		}
		return rows
	}
	check := func(token, alias, name, avatar string, private bool) {
		t.Helper()
		before := snapshot()
		var profile service.ProfileInfo
		var home struct {
			Name   string `json:"teacher_name"`
			Avatar string `json:"teacher_avatar"`
		}
		start := time.Now()
		expectBusiness(t, h.Get(t, "/api/v1/common/user/profile", token), 200, &profile)
		expectBusiness(t, h.Get(t, teacherHomePath, token), 200, &home)
		require.Equal(t, alias, profile.Nickname)
		require.Equal(t, name, home.Name)
		for _, got := range []string{profile.Avatar, home.Avatar} {
			if private {
				growthPhotoExpiry(t, got, avatar, "", start, time.Now())
			} else {
				require.True(t, got == avatar, "wrong teacher avatar")
			}
		}
		require.True(t, reflect.DeepEqual(before, snapshot()), "home changed profile or audit rows")
	}
	const trusted = "https://wx.qlogo.cn/"
	set(shared, "全局", trusted+"shared")
	check(ta, "", "老师", "", false)
	set(ta, "甲昵称", trusted+"alpha")
	set(tb, "乙昵称", trusted+"beta")
	set(shared, "全局改名", trusted+"changed")
	check(ta, "甲昵称", "甲昵称", trusted+"alpha", false)
	check(tb, "乙昵称", "乙园真名", trusted+"beta", false)

	// Production's dedicated-only HTTP group rejects shared tokens. Check
	// the shared portal behavior directly using the same account.
	ctx := context.Background()
	portal := service.NewTeacherPortalService(h.DB, nil, nil, nil, repository.NewNoticeRepo(h.DB), nil, config.FaceConfig{})
	tc, err := portal.ResolveContext(ctx, uid, c.ID)
	require.NoError(t, err)
	overview, err := portal.HomeOverview(ctx, tc)
	require.NoError(t, err)
	require.Equal(t, "全局改名", overview["teacher_name"])
	require.Equal(t, trusted+"changed", overview["teacher_avatar"])

	files := service.NewFileService(repository.NewFileRepo(h.DB), &mediaStore{}, mediaModules{})
	file, err := files.Upload(mediaContext(t, a, "teacher", oid), uid, a.kg.ID, mediaFile(t), "avatar")
	require.NoError(t, err)
	set(ta, "甲昵称", file.FileURL)
	check(ta, "甲昵称", "甲昵称", file.FileURL, true)
	check(tb, "乙昵称", "乙园真名", trusted+"beta", false)

	h.HardDelete(t, &domain.UserIdentity{}, "user_id=? AND app_id=?", uid, a.app("teacher"))
	next := uniqueOpenID("replacement")
	seedIdentityFor(t, h, uid, a.app("teacher"), next)
	expectBusiness(t, h.Get(t, teacherHomePath, ta), 401, nil)
	check(login(a, next), "", "老师", "", false)
	check(tb, "乙昵称", "乙园真名", trusted+"beta", false)
}

func TestDedicatedTeacherHomeProfileUnavailable(t *testing.T) {
	lab := newBusinessLab(t)
	f := privateMediaInGarden(t, lab.open())
	h, uid := f.h, f.tc.UserID
	_, err := h.Auth.RecordConsent(f.teacherCtx, uid, service.CurrentPrivacyPolicyVersion, "teacher", "", "")
	require.NoError(t, err)
	stable := lab.unchanged(t,
		businessRows{"users", "id=?", uid},
		businessRows{"teacher_profiles", "user_id=?", uid},
		businessRows{"operation_logs", "user_id=?", uid},
	)
	onSessionQuery(t, h, "dedicated_user_profiles", failSessionQuery)
	// Class resolution for unrelated teacher operations must not depend on
	// the optional display profile. The workbench itself must fail closed.
	_, err = f.teacher.ResolveContext(f.teacherCtx, uid, f.garden.kg.ID)
	require.NoError(t, err)
	res := h.Get(t, teacherHomePath, f.teacherLogin.Token)
	expectBusiness(t, res, 503, nil)
	requireSessionFailure(t, res, 503, "teacher_name", "teacher_avatar")
	stable()
	assertNoDedicatedProfile(t, h.DB, uid)
}

func TestDedicatedTeacherHomeRosterUnavailable(t *testing.T) {
	lab := newBusinessLab(t)
	f := privateMediaInGarden(t, lab.open())
	h, uid := f.h, f.tc.UserID
	_, err := h.Auth.RecordConsent(f.teacherCtx, uid, service.CurrentPrivacyPolicyVersion, "teacher", "", "")
	require.NoError(t, err)
	stable := lab.unchanged(t,
		businessRows{"users", "id=?", uid},
		businessRows{"teacher_profiles", "user_id=?", uid},
	)
	assertNoDedicatedProfile(t, h.DB, uid)
	// Fail only the current roster record. The assignment count, display
	// profile and subsequent retry must all remain available.
	const name = "test:teacher_home_roster"
	hit := false
	require.NoError(t, h.DB.Callback().Query().Before("gorm:query").Register(name, func(q *gorm.DB) {
		if _, ok := q.Statement.Dest.(*domain.TeacherProfile); !hit && ok && q.Statement.Table == "teacher_profiles" {
			hit = true
			failSessionQuery(q)
		}
	}))
	t.Cleanup(func() { require.NoError(t, h.DB.Callback().Query().Remove(name)) })
	res := h.Get(t, teacherHomePath, f.teacherLogin.Token)
	require.True(t, hit)
	expectBusiness(t, res, 503, nil)
	requireSessionFailure(t, res, 503, "teacher_name", "teacher_avatar")
	require.Equal(t, 200, h.Get(t, teacherHomePath, f.teacherLogin.Token).Status)
	assertNoDedicatedProfile(t, h.DB, uid)
	stable()
}
