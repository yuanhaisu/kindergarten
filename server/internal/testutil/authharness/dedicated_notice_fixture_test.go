package authharness_test

import (
	"context"
	"encoding/json"
	"fmt"
	"reflect"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/config"
	"kindergarten-server/internal/domain"
	handler "kindergarten-server/internal/handler/http"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

// Keep the production consent check even though the shared auth fixture
// defaults to optional consent. The actual lookup is still AuthService's.
type noticeConsent struct{ *service.AuthService }

func (noticeConsent) ConsentEnforced() bool { return true }

type noticeLab struct{ *dmpLab }

type noticeModules struct{}

func (noticeModules) Decide(context.Context, uint64, string, bool) (service.ModuleDecision, error) {
	return service.ModuleDecision{Allowed: true}, nil
}

// Keep the scheduled notice tests independent of other portal suites.
// Bind through the real HTTP handlers, including consent and app scoping.
func newNoticeLab(t *testing.T) *noticeLab {
	h := authharness.New(t)
	lab := &noticeLab{dmpLab: newDMPLab(t, h)}
	h.WeChat.StubAnyWXACode([]byte("synthetic-png"))
	h.WeChat.SetCodeEnvVersion("trial")
	db := h.DB
	notices := repository.NewScopedNoticeRepo(db, h.Pairs)
	pickups := repository.NewPickupRepo(db)
	calendar := repository.NewCalendarRepo(db)
	teacher := service.NewTeacherPortalService(db, calendar, pickups, repository.NewMessageRepo(db), notices, nil, config.FaceConfig{})
	parent := service.NewParentPortalService(db, repository.NewParentRepo(db), repository.NewUserRoleRepo(db), repository.NewStudentRepo(db), repository.NewClassRepo(db), pickups, calendar, notices)
	parent.SetModuleAuthorizer(noticeModules{})
	staff := dispatchTeacher(&dmpGarden{dmpLab: lab.dmpLab})
	api := handler.NewHandler(
		h.Auth, nil, nil, nil, nil, nil, nil, staff, nil, nil, nil, nil,
		nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil,
		teacher, parent, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil,
		nil, nil, nil, nil, nil, nil, nil, nil, nil, h.Pairs,
	)
	status := service.NewKindergartenStatusService(repository.NewKindergartenRepo(db), h.RedisClient)
	v1 := h.Engine.Group("/api/v1",
		middleware.AuthJWT(h.Secret, h.Auth.TokenRevoker(), h.Auth.TenantEpochStore()),
		middleware.RequireDedicatedMiniapp, h.Handler.RequireDedicatedSession, middleware.RequirePasswordChange(h.Auth),
		middleware.RequireActiveKindergarten(status), middleware.RequireBoundAccount(),
		middleware.CasbinRBAC(h.Enforcer), middleware.ModuleGate(noticeModules{}),
	)
	// As in authharness's parent QR route, the synthetic admin is only a
	// fixture for issuing invitations. Admin permissions are tested separately.
	v1.GET("/admin/teachers/:id/invitation/qrcode", api.GetTeacherInviteQRCode)
	v1.Use(middleware.RequireConsent(noticeConsent{h.Auth}))
	v1.POST("/teacher/notices", api.TeacherCreateNotice)
	v1.GET("/parent/students", api.ParentListStudents)
	return lab
}

// Neither a failed equality check nor a decoder error should dump a token,
// phone code or signed media URL in the test logs.
func expectNotice(t *testing.T, r *authharness.Response, status int, dst any) {
	t.Helper()
	var env struct {
		Code int
		Data json.RawMessage
	}
	require.NoError(t, json.Unmarshal(r.Body, &env))
	require.Equal(t, status, r.Status, "business code %d", env.Code)
	if status >= 400 {
		require.NotZero(t, env.Code)
		require.True(t, string(env.Data) == "null", "denial returned private data")
		require.False(t, strings.Contains(string(r.Body), "Signature="))
		return
	}
	require.Zero(t, env.Code)
	if dst != nil {
		require.NoError(t, json.Unmarshal(env.Data, dst))
	}
}

// Snapshot only this synthetic pair's rows, including timestamps, ownership
// and soft deletes. A count alone would miss updates to an existing receipt.
type noticeRows struct {
	table, where string
	arg          any
}

func (l *noticeLab) unchanged(t *testing.T, rows ...noticeRows) func() {
	t.Helper()
	read := func(q noticeRows) []map[string]any {
		t.Helper()
		order := "id"
		if q.table == "miniapp_bindings" {
			order = "identity_id"
		}
		var data []map[string]any
		require.NoError(t, l.h.DB.Table(q.table).Where(q.where, q.arg).Order(order).Find(&data).Error)
		return data
	}
	before := make([][]map[string]any, len(rows))
	for i, q := range rows {
		before[i] = read(q)
	}
	calls := len(l.h.WeChat.Calls())
	return func() {
		t.Helper()
		for i, q := range rows {
			require.True(t, reflect.DeepEqual(before[i], read(q)), "changed %s", q.table)
		}
		require.Equal(t, calls, len(l.h.WeChat.Calls()), "unexpected WeChat call")
	}
}

type noticeGarden struct {
	*dmpGarden
	teacherID, parentID           uint64
	child                         domain.Student
	teacher, parent               *service.LoginResult
	invite, publicCode, phoneCode string
}

const noticeEntryQR = "/api/v1/admin/kindergarten/parent-qrcode"

// Each code must be exchanged by exactly the selected application.
func (g *noticeGarden) checkCall(t *testing.T, n int, role, method string) authharness.WeChatCall {
	t.Helper()
	calls := g.h.WeChat.Calls()
	require.Equal(t, n+1, len(calls))
	require.Equal(t, g.app(role), calls[n].AppID)
	require.Equal(t, method, calls[n].Method)
	return calls[n]
}

func (l *noticeLab) enroll(phone, oid string) *noticeGarden {
	t, h := l.t, l.h
	t.Helper()
	g := &noticeGarden{dmpGarden: l.open()}
	g.teacherID = g.roster("teacher", phone).ID
	g.parentID = g.roster("parent", phone).ID
	require.NoError(t, h.DB.Where("kindergarten_id=?", g.kg.ID).First(&g.child).Error)
	link := &domain.ClassTeacher{UserID: g.teacherID, ClassID: g.child.ClassID, Title: domain.TeacherTitleHead, Status: 1}
	require.NoError(t, h.DB.Create(link).Error)
	t.Cleanup(func() {
		h.HardDelete(t, link, "id=?", link.ID)
		h.HardDelete(t, &domain.TeacherInvitation{}, "user_id=?", g.teacherID)
		h.HardDelete(t, &domain.OperationLog{}, "kindergarten_id=?", g.kg.ID)
		h.HardDelete(t, &domain.Message{}, "user_id IN ?", []uint64{g.parentID, g.teacherID})
		require.NoError(t, h.DB.Exec("DELETE FROM miniapp_bindings WHERE kindergarten_id=?", g.kg.ID).Error)
		require.NoError(t, h.DB.Exec("DELETE FROM miniapp_consents WHERE kindergarten_id=?", g.kg.ID).Error)
	})
	admin := adminSupportToken(t, h, g.kg.ID)
	n := len(h.WeChat.Calls())
	res := h.Get(t, fmt.Sprintf("/api/v1/admin/teachers/%d/invitation/qrcode", g.teacherID), admin)
	require.Equal(t, 200, res.Status)
	call := g.checkCall(t, n, "teacher", "GetWXACodeUnlimit")
	require.Equal(t, "trial", call.EnvVersion)
	var ok bool
	g.invite, ok = strings.CutPrefix(call.Code, "invite_code=")
	require.True(t, ok && g.invite != "")
	var entry service.ParentEntryQRCode
	expectNotice(t, h.Get(t, noticeEntryQR, admin), 200, &entry)
	call = g.checkCall(t, n+1, "parent", "GetParentWXACodeUnlimit")
	require.Equal(t, "trial", call.EnvVersion)
	require.Equal(t, service.ParentEntryQRPage, call.Page)
	require.True(t, entry.Scene == call.Code)
	g.publicCode, ok = strings.CutPrefix(entry.Scene, service.ParentEntryScenePrefix)
	require.True(t, ok && g.publicCode != "" && g.publicCode == entry.PublicCode)
	g.phoneCode = uniqueCode("dmp-phone")
	h.WeChat.StubAppPhone(g.app("parent"), g.phoneCode, phone)
	for _, role := range []string{"teacher", "parent"} {
		n = len(h.WeChat.Calls())
		login := g.pending(role, oid)
		g.checkCall(t, n, role, "Code2Session")
		require.True(t, login.ConsentRequired)
		expectNotice(t, h.PostJSONWithToken(t, "/api/v1/common/consent", login.Token, gin.H{"policy_version": service.CurrentPrivacyPolicyVersion}), 200, nil)
		if role == "teacher" {
			g.teacher = login
		} else {
			g.parent = login
		}
	}
	return g
}

func (g *noticeGarden) checkSession(t *testing.T, login *service.LoginResult, role string, uid uint64) {
	t.Helper()
	require.NotNil(t, login.User)
	require.Equal(t, uid, login.User.ID)
	require.Len(t, login.User.Roles, 1)
	require.Equal(t, role, login.User.Roles[0].Role)
	claims, err := auth.ParseAccess(g.h.Secret, login.Token)
	require.NoError(t, err)
	require.Equal(t, g.kg.ID, claims.KindergartenID)
	require.Equal(t, g.app(role), claims.AppID)
	require.NotNil(t, claims.Dedicated)
	require.Equal(t, role, claims.Dedicated.Role)
	require.False(t, login.ConsentRequired)
}

func (l *noticeLab) bindPair(oid string) (*noticeGarden, *noticeGarden) {
	t, h := l.t, l.h
	t.Helper()
	phone := fmt.Sprintf("139%08d", 1234)
	a, b := l.enroll(phone, oid), l.enroll(phone, oid)
	require.True(t, a.publicCode != b.publicCode && a.invite != b.invite)
	gardens := []uint64{a.kg.ID, b.kg.ID}
	users := []uint64{a.teacherID, a.parentID, b.teacherID, b.parentID}
	for i, uid := range users {
		require.NotContains(t, users[:i], uid)
	}
	// Both invites are still live here. Using the other garden's scan must
	// fail before it consumes the invite or calls WeChat.
	stable := l.unchanged(t,
		noticeRows{"teacher_invitations", "kindergarten_id IN ?", gardens},
		noticeRows{"miniapp_bindings", "kindergarten_id IN ?", gardens},
		noticeRows{"user_identities", "app_id IN ?", []string{a.app("teacher"), a.app("parent"), b.app("teacher"), b.app("parent")}},
		noticeRows{"user_roles", "kindergarten_id IN ?", gardens},
		noticeRows{"dedicated_contacts", "kindergarten_id IN ?", gardens},
		noticeRows{"operation_logs", "kindergarten_id IN ? AND action IN ('bind_invite','bind_parent_phone')", gardens},
	)
	for _, pair := range [][2]*noticeGarden{{a, b}, {b, a}} {
		g, other := pair[0], pair[1]
		denied := h.PostJSONWithToken(t, inviteBindPath, g.teacher.Token, gin.H{"invite_code": other.invite})
		expectNotice(t, denied, 400, nil)
		require.Equal(t, 40020, denied.EnvelopeCode(t))
		denied = h.PostJSONWithToken(t, phoneBindPath, g.parent.Token, gin.H{"wx_phone_code": g.phoneCode, "public_code": other.publicCode})
		expectNotice(t, denied, 400, nil)
		require.Equal(t, 40033, denied.EnvelopeCode(t))
		stable()
	}
	for _, pair := range [][2]*noticeGarden{{a, b}, {b, a}} {
		g, other := pair[0], pair[1]
		var teacher service.LoginResult
		expectNotice(t, h.PostJSONWithToken(t, inviteBindPath, g.teacher.Token, gin.H{"invite_code": g.invite}), 200, &teacher)
		g.teacher = &teacher
		g.checkSession(t, g.teacher, "teacher", g.teacherID)
		g.assertAudit(g.teacherID, "bind_invite", 1, g.invite)
		n := len(h.WeChat.Calls())
		bind := func(code string) *authharness.Response {
			return h.PostJSONWithToken(t, phoneBindPath, g.parent.Token, gin.H{"wx_phone_code": code, "public_code": g.publicCode})
		}
		// A valid foreign phone code is rejected by this application's
		// WeChat boundary. It cannot claim the local account.
		denied := bind(other.phoneCode)
		expectNotice(t, denied, 400, nil)
		require.Equal(t, 40030, denied.EnvelopeCode(t))
		g.checkCall(t, n, "parent", "GetPhoneNumber")
		g.assertAudit(g.parentID, "bind_parent_phone", 0)
		var parent service.ParentBindPhoneResult
		expectNotice(t, bind(g.phoneCode), 200, &parent)
		g.checkCall(t, n+1, "parent", "GetPhoneNumber")
		require.Len(t, parent.Kindergartens, 1)
		require.Equal(t, g.kg.ID, parent.Kindergartens[0].KindergartenID)
		g.parent = parent.LoginResult
		g.checkSession(t, g.parent, "parent", g.parentID)
		g.assertAudit(g.parentID, "bind_parent_phone", 1, g.phoneCode, phone)
	}
	sessions := []*service.LoginResult{a.teacher, a.parent, b.teacher, b.parent}
	for i, session := range sessions {
		require.True(t, session.Token != "" && session.RefreshToken != "")
		for _, previous := range sessions[:i] {
			require.True(t, previous.Token != session.Token && previous.RefreshToken != session.RefreshToken)
		}
	}
	return a, b
}

const noticeChildrenPath = "/api/v1/parent/students"

func (g *noticeGarden) checkChildren(t *testing.T, ids ...uint64) {
	t.Helper()
	var data struct{ List []struct{ ID uint64 } }
	expectNotice(t, g.h.Get(t, noticeChildrenPath, g.parent.Token), 200, &data)
	var got []uint64
	for _, s := range data.List {
		got = append(got, s.ID)
	}
	require.ElementsMatch(t, ids, got)
}

func (g *dmpGarden) noticeTeacherContext(oid string) context.Context {
	t := g.t
	t.Helper()
	claims, err := auth.ParseAccess(g.h.Secret, g.login("teacher", oid).Token)
	require.NoError(t, err)
	ctx, err := g.h.Auth.DedicatedRequest(context.Background(), claims)
	require.NoError(t, err)
	return ctx
}
