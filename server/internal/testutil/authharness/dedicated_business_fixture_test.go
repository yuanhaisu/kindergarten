package authharness_test

import (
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
	"kindergarten-server/pkg/media"
	"kindergarten-server/pkg/response"
)

// Keep the production consent check even though the shared auth fixture
// defaults to optional consent. The actual lookup is still AuthService's.
type businessConsent struct{ *service.AuthService }

func (businessConsent) ConsentEnforced() bool { return true }

type businessLab struct {
	*dmpLab
	mediaCalls  int
	beforeMedia func()
}

// Register only the two portals under test. All requests go through the
// same auth, Casbin and private-media checks as in router.go. The module
// plan is synthetic, as are the isolated WeChat and object-store fixtures.
func newBusinessLab(t *testing.T) *businessLab {
	h := authharness.New(t)
	lab := &businessLab{dmpLab: newDMPLab(t, h)}
	h.WeChat.StubAnyWXACode([]byte("synthetic-png"))
	h.WeChat.SetCodeEnvVersion("trial")
	db := h.DB
	notices := repository.NewScopedNoticeRepo(db, h.Pairs)
	pickups := repository.NewPickupRepo(db)
	calendar := repository.NewCalendarRepo(db)
	teacher := service.NewTeacherPortalService(db, calendar, pickups, repository.NewMessageRepo(db), notices, nil, config.FaceConfig{})
	parent := service.NewParentPortalService(db, repository.NewParentRepo(db), repository.NewUserRoleRepo(db), repository.NewStudentRepo(db), repository.NewClassRepo(db), pickups, calendar, notices)
	parent.SetModuleAuthorizer(mediaModules{})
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
		middleware.CasbinRBAC(h.Enforcer), middleware.ModuleGate(mediaModules{}), h.Handler.ScopePrivateMedia,
	)
	// As in authharness's parent QR route, the synthetic admin is only a
	// fixture for issuing invitations. Admin permissions are tested separately.
	v1.GET("/admin/teachers/:id/invitation/qrcode", api.GetTeacherInviteQRCode)
	v1.Use(lab.trackMedia, middleware.RequireConsent(businessConsent{h.Auth}))
	v1.GET("/doctor/health/queue", h.Handler.DoctorGetQueue)
	v1.GET("/doctor/health/today/stats", h.Handler.DoctorTodayStats)
	v1.POST("/doctor/health/check/ensure", h.Handler.DoctorEnsureCheck)
	v1.POST("/doctor/health/checks/batch", h.Handler.DoctorSubmitCheckBatch)
	v1.GET("/doctor/health/check/:id", h.Handler.DoctorGetCheckDetail)
	v1.PUT("/doctor/health/check/:id", h.Handler.DoctorSubmitCheck)
	v1.POST("/doctor/health/check/:id/media", h.Handler.DoctorAddMedia)
	v1.GET("/teacher/home/overview", api.TeacherHomeOverview)
	v1.GET("/teacher/class/students/:id", api.TeacherClassStudent)
	v1.GET("/teacher/class/students", api.TeacherClassStudents)
	v1.GET("/teacher/leaves", api.TeacherListLeaves)
	v1.GET("/teacher/leaves/:id", api.TeacherGetLeave)
	v1.GET("/teacher/home/todos", api.TeacherHomeTodos)
	v1.GET("/teacher/messages", api.TeacherListMessages)
	v1.GET("/teacher/growth/logs/:id/comments", api.TeacherGrowthComments)
	v1.GET("/teacher/tasks/:id/share-card", api.TeacherGetTaskShareCard)
	v1.GET("/teacher/tasks/:id/checkins", api.TeacherTaskCheckins)
	v1.GET("/teacher/tasks/:id/checkins/:checkin_id/history", api.TeacherTaskCheckinHistory)
	v1.POST("/teacher/tasks", api.TeacherCreateTask)
	v1.GET("/teacher/notices/:id", api.TeacherGetNotice)
	v1.POST("/teacher/notices", api.TeacherCreateNotice)
	v1.POST("/teacher/notices/preview", api.TeacherPreviewNotice)
	v1.PUT("/teacher/notices/:id", api.TeacherUpdateNotice)
	v1.GET("/teacher/notices/:id/read-status", api.TeacherNoticeReadStatus)
	v1.POST("/teacher/notices/:id/remind", api.TeacherRemindNotice)
	v1.GET("/teacher/growth/logs", api.TeacherListGrowthLogs)
	v1.POST("/teacher/growth/logs", api.TeacherCreateGrowthLog)
	v1.GET("/teacher/growth/logs/:id", api.TeacherGetGrowthLog)
	v1.POST("/teacher/albums", api.TeacherCreateAlbum)
	v1.POST("/teacher/albums/:id/publish", api.TeacherPublishAlbum)
	v1.GET("/teacher/albums/:id", api.TeacherGetAlbum)
	v1.PUT("/teacher/albums/:id", api.TeacherUpdateAlbum)
	v1.POST("/teacher/pickup/manual", api.TeacherPickupManual)
	v1.POST("/teacher/pickup/verify", api.TeacherPickupVerify)
	v1.POST("/teacher/pickup/confirm", api.TeacherPickupConfirm)
	v1.GET("/parent/students", api.ParentListStudents)
	v1.GET("/parent/home/announcements", api.ParentAnnouncements)
	v1.GET("/parent/tasks/:id", api.ParentGetTask)
	v1.GET("/parent/tasks/public-wall", api.ParentTaskPublicWall)
	v1.POST("/parent/tasks/:id/checkin", api.ParentCheckinTask)
	v1.DELETE("/parent/tasks/checkins/:checkin_id", api.ParentWithdrawTaskCheckin)
	v1.POST("/parent/tasks/checkins/:checkin_id/resubmit", api.ParentResubmitTaskCheckin)
	v1.POST("/parent/tasks/:id/read", api.ParentMarkTaskRead)
	v1.GET("/parent/notices/:id", api.ParentGetNotice)
	v1.PUT("/parent/notices/:id/read", api.ParentMarkNoticeRead)
	v1.PUT("/parent/notices/:id/confirm", api.ParentConfirmNotice)
	v1.GET("/parent/growth/feed/:id", api.ParentGrowthDetail)
	v1.POST("/parent/growth/feed/:id/like", api.ParentGrowthLike)
	v1.GET("/parent/class-albums/:id", api.ParentGetClassAlbum)
	v1.GET("/parent/pickup/qrcode", api.ParentPickupQRCode)
	v1.POST("/parent/pickup/designate", api.ParentPickupDesignate)
	v1.GET("/parent/pickup/authorized-persons", api.ParentAuthorizedPersons)
	v1.POST("/parent/pickup/authorized-persons", api.ParentCreateAuthorizedPerson)
	v1.PUT("/parent/pickup/authorized-persons/:id", api.ParentUpdateAuthorizedPerson)
	v1.DELETE("/parent/pickup/authorized-persons/:id", api.ParentDeleteAuthorizedPerson)
	return lab
}

// Count entry to the actual media resolver, even if it would discard the
// result. A denial must never reach it. A signed growth photo calibrates it.
func (l *businessLab) trackMedia(c *gin.Context) {
	resolve := c.MustGet("response.request_media").(response.MediaResolver)
	response.SetRequestMedia(c, func(refs []media.Reference) (map[media.Reference]string, bool) {
		l.mediaCalls++
		if l.beforeMedia != nil {
			l.beforeMedia()
		}
		return resolve(refs)
	})
	c.Next()
}

// Neither a failed equality check nor a decoder error should dump a token,
// pickup code or signed media URL in the test logs.
func expectBusiness(t *testing.T, r *authharness.Response, status int, dst any) {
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
type businessRows struct {
	table, where string
	arg          any
}

func (l *businessLab) unchanged(t *testing.T, rows ...businessRows) func() {
	t.Helper()
	check := l.checkSideEffects(t, rows...)
	return func() { t.Helper(); check(0) }
}

func (l *businessLab) checkSideEffects(t *testing.T, rows ...businessRows) func(int) {
	t.Helper()
	read := func(q businessRows) []map[string]any {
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
	mediaCalls := l.mediaCalls
	return func(expectedExchanges int) {
		t.Helper()
		for i, q := range rows {
			require.True(t, reflect.DeepEqual(before[i], read(q)), "changed %s", q.table)
		}
		require.Equal(t, calls+expectedExchanges, len(l.h.WeChat.Calls()), "unexpected WeChat call")
		require.Equal(t, mediaCalls, l.mediaCalls, "unexpected private media resolution")
	}
}

type businessGarden struct {
	*dmpGarden
	teacherID, parentID           uint64
	child                         domain.Student
	teacher, parent               *service.LoginResult
	invite, publicCode, phoneCode string
}

const businessEntryQR = "/api/v1/admin/kindergarten/parent-qrcode"

// Each code must be exchanged by exactly the selected application.
func (g *businessGarden) checkCall(t *testing.T, n int, role, method string) authharness.WeChatCall {
	t.Helper()
	calls := g.h.WeChat.Calls()
	require.Equal(t, n+1, len(calls))
	require.Equal(t, g.app(role), calls[n].AppID)
	require.Equal(t, method, calls[n].Method)
	return calls[n]
}

func (l *businessLab) enroll(phone, oid string) *businessGarden {
	t, h := l.t, l.h
	t.Helper()
	g := &businessGarden{dmpGarden: l.open()}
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
	expectBusiness(t, h.Get(t, businessEntryQR, admin), 200, &entry)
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
		expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/common/consent", login.Token, gin.H{"policy_version": service.CurrentPrivacyPolicyVersion}), 200, nil)
		if role == "teacher" {
			g.teacher = login
		} else {
			g.parent = login
		}
	}
	return g
}

func (g *businessGarden) checkSession(t *testing.T, login *service.LoginResult, role string, uid uint64) {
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

func businessTestPhone() string { return fmt.Sprintf("139%08d", 1234) }

func (l *businessLab) bindPair(oid string) (*businessGarden, *businessGarden) {
	t, h := l.t, l.h
	t.Helper()
	phone := businessTestPhone()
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
		businessRows{"teacher_invitations", "kindergarten_id IN ?", gardens},
		businessRows{"miniapp_bindings", "kindergarten_id IN ?", gardens},
		businessRows{"user_identities", "app_id IN ?", []string{a.app("teacher"), a.app("parent"), b.app("teacher"), b.app("parent")}},
		businessRows{"user_roles", "kindergarten_id IN ?", gardens},
		businessRows{"dedicated_contacts", "kindergarten_id IN ?", gardens},
		businessRows{"operation_logs", "kindergarten_id IN ? AND action IN ('bind_invite','bind_parent_phone')", gardens},
	)
	for _, pair := range [][2]*businessGarden{{a, b}, {b, a}} {
		g, other := pair[0], pair[1]
		denied := h.PostJSONWithToken(t, inviteBindPath, g.teacher.Token, gin.H{"invite_code": other.invite})
		expectBusiness(t, denied, 400, nil)
		require.Equal(t, 40020, denied.EnvelopeCode(t))
		denied = h.PostJSONWithToken(t, phoneBindPath, g.parent.Token, gin.H{"wx_phone_code": g.phoneCode, "public_code": other.publicCode})
		expectBusiness(t, denied, 400, nil)
		require.Equal(t, 40033, denied.EnvelopeCode(t))
		stable()
	}
	for _, pair := range [][2]*businessGarden{{a, b}, {b, a}} {
		g, other := pair[0], pair[1]
		var teacher service.LoginResult
		expectBusiness(t, h.PostJSONWithToken(t, inviteBindPath, g.teacher.Token, gin.H{"invite_code": g.invite}), 200, &teacher)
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
		expectBusiness(t, denied, 400, nil)
		require.Equal(t, 40030, denied.EnvelopeCode(t))
		g.checkCall(t, n, "parent", "GetPhoneNumber")
		g.assertAudit(g.parentID, "bind_parent_phone", 0)
		var parent service.ParentBindPhoneResult
		expectBusiness(t, bind(g.phoneCode), 200, &parent)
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
