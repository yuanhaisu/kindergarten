package service_test

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/http/httptrace"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/issuance"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

type processRosterManager struct{}

// Exercise the production consent gate on task reads and receipts even
// though the shared authentication harness defaults to optional consent.
type processConsent struct{ *service.AuthService }

func (processConsent) ConsentEnforced() bool { return true }

func (processRosterManager) ResolveAdminCodes(_ context.Context, kg, uid uint64) ([]string, bool, error) {
	if kg != 0 && uid == 990001 {
		return []string{"teacher:manage"}, false, nil
	}
	return nil, false, nil
}

func registerProcessBusiness(h *authharness.Harness) {
	registerSourceFault(h)
	g := h.Authenticated.Group("/admin/teachers/:id", middleware.RequirePermission(processRosterManager{}))
	g.PUT("/status", h.Handler.UpdateTeacherStatus)
	g.GET("/support", h.Handler.AdminGetTeacherSupport)
	g.DELETE("/identities/:identity_id", h.Handler.AdminUnbindTeacherIdentity)
	g.POST("/contact/confirm", h.Handler.AdminConfirmTeacherContact)
	g.POST("/invitation", h.Handler.RegenerateTeacherInvitation)
	tasks := h.Authenticated.Group("/parent/tasks", middleware.RequireConsent(processConsent{h.Auth}))
	tasks.GET("/:id", h.Handler.ParentGetTask)
	tasks.POST("/:id/read", h.Handler.ParentMarkTaskRead)
}

// Both workers use the same synthetic catalog, MySQL database and Redis.
// A and B share the same roster phone but have separate accounts per role.
func processGardens(t *testing.T, reverse bool) (*pairProcess, *pairProcess, *delivery, *delivery) {
	t.Helper()
	return processTeacherGardens(t, reverse, nil)
}

func processTeacherGardens(t *testing.T, reverse bool, teacher *domain.User) (*pairProcess, *pairProcess, *delivery, *delivery) {
	t.Helper()
	writer, reader, a, b := seedProcessGardens(t, reverse, teacher)
	writer.register(b, writer.boot.Keys)
	writer.open(b, "e", "f")
	writer.register(a, writer.boot.Keys)
	return writer, reader, a, b
}

func newProcessGardens(t *testing.T, reverse bool) (*pairProcess, *pairProcess, *delivery, *delivery) {
	t.Helper()
	return seedProcessGardens(t, reverse, nil)
}

func seedProcessGardens(t *testing.T, reverse bool, teacher *domain.User) (*pairProcess, *pairProcess, *delivery, *delivery) {
	t.Helper()
	h := authharness.New(t)
	cfg := pairBoot{Keys: t.TempDir(), Releases: t.TempDir(), Redis: h.Redis.Addr()}
	require.NoError(t, os.Chmod(cfg.Keys, 0700))
	garden := func() *delivery {
		kg := pairGarden(t, h)
		r := registration(kg.ID)
		pairMemberForUser(t, h, kg.ID, r.Teacher.AppID, "teacher", teacher)
		pairMember(t, h, kg.ID, r.Parent.AppID, "parent")
		catalog := issuance.Catalog{Directory: cfg.Releases, Environment: "staging"}
		return &delivery{t: t, h: h, kg: kg, catalog: catalog, receipts: map[string]issuance.Receipt{}}
	}
	a, b := garden(), garden()
	if reverse {
		a, b = b, a
	}
	writer, reader := startPairProcess(t, h, cfg), startPairProcess(t, h, cfg)
	return writer, reader, a, b
}

func (p *pairProcess) rename(login service.LoginResult, name string, status int) {
	p.t.Helper()
	p.call("PUT", pairProfile, login.Token, map[string]string{"nickname": name}, status, nil)
}

func (p *pairProcess) profile(login service.LoginResult, name string) string {
	p.t.Helper()
	var user service.UserInfo
	p.call("GET", pairProfile, login.Token, nil, 200, &user)
	require.Equal(p.t, login.User.ID, user.ID)
	require.Equal(p.t, name, user.Nickname)
	return user.Avatar
}

func TestPairProcessTeacherTurnover(t *testing.T) {
	t.Run("leaveA", func(t *testing.T) { checkProcessTeacher(t, false, nil) })
	t.Run("leaveB", func(t *testing.T) { checkProcessTeacher(t, true, nil) })
}

func TestPairProcessLegacyTeacherTurnover(t *testing.T) {
	// Only the legacy account is shared. Each school keeps its own app
	// identity, teacher profile, contact and authorization revision.
	t.Run("leaveA", func(t *testing.T) { checkProcessTeacher(t, false, &domain.User{}) })
	t.Run("leaveB", func(t *testing.T) { checkProcessTeacher(t, true, &domain.User{}) })
}

type profileProbe struct {
	Status int
	Reused bool
}

// Real HTTP/1.1 keep-alive on loopback. Only expose the authenticated
// profile reader and never use the worker's stubbed WeChat transport.
func startProfileProbe(t *testing.T, h *authharness.Harness) func(pairRequest) profileProbe {
	mux := http.NewServeMux()
	mux.Handle("GET /api/v1"+pairProfile, h.Engine)
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	client := srv.Client()
	client.Timeout = 10 * time.Second
	return func(in pairRequest) profileProbe {
		var got profileProbe
		trace := &httptrace.ClientTrace{GotConn: func(info httptrace.GotConnInfo) { got.Reused = info.Reused }}
		req, err := http.NewRequestWithContext(httptrace.WithClientTrace(t.Context(), trace), in.Method, srv.URL+in.Path, nil)
		require.NoError(t, err)
		req.Header.Set("Authorization", "Bearer "+in.Bearer)
		res, err := client.Do(req)
		require.NoError(t, err)
		defer func() { require.NoError(t, res.Body.Close()) }()
		raw, err := io.ReadAll(res.Body)
		require.NoError(t, err)
		require.False(t, pairLeak(raw))
		got.Status = res.StatusCode
		if got.Status == 401 || got.Status == 503 {
			requireProcessDenial(t, raw)
		}
		return got
	}
}

func (p *pairProcess) persistentProfile(login service.LoginResult, status int, reused bool) {
	p.t.Helper()
	req := pairRequest{Method: "GET", Path: "/api/v1" + pairProfile, Bearer: login.Token, Persistent: true}
	require.NoError(p.t, p.send.Encode(req))
	var got profileProbe
	require.NoError(p.t, p.recv.Decode(&got))
	require.Equal(p.t, profileProbe{Status: status, Reused: reused}, got)
}

// TC-DMP-0015. Use the roster HTTP endpoint, with no edits to membership
// tables after sign-in. Reserve one unused refresh token until reinstatement.
func checkProcessTeacher(t *testing.T, reverse bool, legacy *domain.User) {
	writer, reader, a, b := processTeacherGardens(t, reverse, legacy)
	// The roster review checks that this teacher has a current class.
	var class domain.Class
	require.NoError(t, a.h.DB.Where("kindergarten_id=?", a.kg.ID).First(&class).Error)
	var staff domain.TeacherProfile
	require.NoError(t, a.h.DB.Where("kindergarten_id=?", a.kg.ID).First(&staff).Error)
	link := domain.ClassTeacher{UserID: staff.UserID, ClassID: class.ID, Title: domain.TeacherTitleHead, Status: 1}
	require.NoError(t, a.h.DB.Create(&link).Error)
	t.Cleanup(func() { a.h.HardDelete(t, &link, "id=?", link.ID) })
	writer.open(a, "a", "b")
	old, reserve := writer.login(a, "teacher", 200), writer.login(a, "teacher", 200)
	require.True(t, old.RefreshToken != "" && reserve.RefreshToken != "" && old.RefreshToken != reserve.RefreshToken)
	parent, peer, other := writer.login(a, "parent", 200), writer.login(b, "teacher", 200), writer.login(b, "parent", 200)
	if legacy != nil {
		require.Equal(t, legacy.ID, old.User.ID)
		require.Equal(t, old.User.ID, peer.User.ID)
	} else {
		require.NotEqual(t, old.User.ID, peer.User.ID)
	}
	// Use separate pre-departure refresh tokens for the peer school while
	// the teacher is away and again after the original school rebinds them.
	const peerName = "另园在职"
	writer.rename(peer, peerName, 200)
	peerReserve := writer.login(b, "teacher", 200)
	require.Equal(t, peer.User.ID, peerReserve.User.ID)
	require.Equal(t, peerName, peerReserve.User.Nickname)
	require.True(t, peer.RefreshToken != "" && peerReserve.RefreshToken != "" && peer.RefreshToken != peerReserve.RefreshToken)
	refreshPeer := func(session service.LoginResult) service.LoginResult {
		t.Helper()
		next := reader.refresh(session, 200)
		require.Equal(t, peer.User.Roles, next.User.Roles)
		require.Equal(t, peerName, next.User.Nickname)
		writer.profile(next, peerName)
		return next
	}
	checkPeers := func() {
		t.Helper()
		reader.profile(peer, peerName)
		for _, session := range []service.LoginResult{parent, other} {
			reader.access(session, 200)
		}
	}
	checkPeers()
	reader.rename(old, "任职期间", 200)
	writer.profile(old, "任职期间")
	reader.access(old, 200)
	reader.access(reserve, 200)
	reader.cached(old, 1)
	reader.persistentProfile(old, 200, false)

	admin, err := auth.SignAccess(a.h.Secret, "990001", []string{"admin"}, a.kg.ID, time.Hour)
	require.NoError(t, err)
	path := fmt.Sprintf("/admin/teachers/%d", old.User.ID)
	t.Cleanup(func() {
		a.h.HardDelete(t, &domain.OperationLog{}, "kindergarten_id=?", a.kg.ID)
		a.h.HardDelete(t, &domain.TeacherInvitation{}, "kindergarten_id=?", a.kg.ID)
		require.NoError(t, a.h.DB.Exec("DELETE FROM miniapp_bindings WHERE kindergarten_id=?", a.kg.ID).Error)
		require.NoError(t, a.h.DB.Exec("DELETE FROM dedicated_contact_history WHERE kindergarten_id=?", a.kg.ID).Error)
		require.NoError(t, a.h.DB.Exec("DELETE FROM dedicated_member_revisions WHERE kindergarten_id=?", a.kg.ID).Error)
	})
	status := func(value int) {
		t.Helper()
		var got service.UpdateTeacherStatusResp
		writer.call("PUT", path+"/status", admin, map[string]any{"status": value, "reason": "合成验收"}, 200, &got)
		require.Equal(t, old.User.ID, got.ID)
		require.EqualValues(t, value, got.Status)
	}
	status(2)
	reader.persistentProfile(old, 401, true)
	reader.revoked(old)
	reader.login(a, "teacher", 409)
	reader.cached(peer, 1)
	checkPeers()
	renewed := refreshPeer(peer)
	status(1)
	reader.persistentProfile(reserve, 401, true)
	reader.access(reserve, 401)
	reader.rename(reserve, "未经复核", 401)
	reader.login(a, "teacher", 409)
	checkPeers()
	reader.profile(renewed, peerName)

	// Reinstatement requires a fresh review, including the original identity
	// being released before this exact same synthetic WeChat user rebinds.
	var support service.SupportUserView
	writer.call("GET", path+"/support", admin, nil, 200, &support)
	require.Len(t, support.Identities, 1)
	review := func(want int) {
		t.Helper()
		var member struct {
			Contact *service.ContactState
			Phone   string
		}
		writer.call("GET", path, admin, nil, 200, &member)
		require.NotNil(t, member.Contact)
		require.False(t, member.Contact.Confirmed)
		require.Greater(t, member.Contact.AuthVersion, uint64(1))
		writer.call("POST", path+"/contact/confirm", admin, map[string]any{
			"auth_version": member.Contact.AuthVersion, "phone": member.Phone, "reason": "in_person",
		}, want, nil)
	}
	review(409)
	writer.call("DELETE", fmt.Sprintf("%s/identities/%d", path, support.Identities[0].ID), admin, nil, 200, nil)
	writer.call("POST", path+"/invitation", admin, nil, 409, nil)
	review(200)
	var invitation service.TeacherInvitationInfo
	writer.call("POST", path+"/invitation", admin, nil, 201, &invitation)
	require.True(t, invitation.Token != "")
	var pending service.LoginResult
	reader.call("POST", "/auth/login/wechat", "", map[string]any{
		"kindergarten_id": a.kg.ID, "app_id": a.pair.Teacher.AppID, "role": "teacher", "release_version": "1", "code": "pair-canary-return",
	}, 200, &pending)
	require.NotNil(t, pending.User)
	require.NotEqual(t, old.User.ID, pending.User.ID)
	claims, err := auth.ParseAccess(a.h.Secret, pending.Token)
	require.NoError(t, err)
	require.NotZero(t, claims.IdentityID)
	t.Cleanup(func() {
		a.h.HardDelete(t, &domain.UserIdentity{}, "id=? AND app_id=?", claims.IdentityID, a.pair.Teacher.AppID)
		a.h.HardDelete(t, &domain.OperationLog{}, "user_id=? AND module='auth'", pending.User.ID)
		a.h.HardDelete(t, &domain.User{}, "id=?", pending.User.ID)
	})
	require.Empty(t, pending.User.Roles)
	var bound service.LoginResult
	writer.call("POST", "/common/user/bind-invite", pending.Token, map[string]string{"invite_code": invitation.Token}, 200, &bound)
	require.NotNil(t, bound.User)
	require.Equal(t, old.User.ID, bound.User.ID)
	reader.persistentProfile(reserve, 401, true)
	reader.persistentProfile(bound, 200, true)
	reader.revoked(reserve)
	// Revocation is member-specific. The approved app credential remains
	// cached and can service the newly reviewed membership.
	reader.cached(bound, 1)
	// The old display record survives but cannot follow a new identity.
	reader.profile(bound, "")
	var names []string
	require.NoError(t, a.h.DB.Table("dedicated_user_profiles").
		Where("kindergarten_id=? AND user_id=?", a.kg.ID, old.User.ID).Pluck("nickname", &names).Error)
	require.Equal(t, []string{"任职期间"}, names)
	reader.rename(bound, "复职后", 200)
	writer.profile(writer.login(a, "teacher", 200), "复职后")
	checkPeers()
	reader.profile(renewed, peerName)
	refreshPeer(peerReserve)
	for _, session := range []service.LoginResult{bound, parent, other} {
		reader.refresh(session, 200)
	}
}

func forProcessRollouts(t *testing.T, check func(*testing.T, bool, string, string)) {
	t.Helper()
	for _, garden := range []string{"A", "B"} {
		for _, order := range [][2]string{{"teacher", "parent"}, {"parent", "teacher"}} {
			t.Run(garden+"_"+order[0]+"First", func(t *testing.T) { check(t, garden == "B", order[0], order[1]) })
		}
	}
}

func (p *pairProcess) snapshot(d *delivery) {
	p.t.Helper()
	var current service.PairDetail
	p.call("GET", pairPath(d.kg.ID), p.platform, nil, 200, &current)
	require.Equal(p.t, d.pair, current)
}

func (p *pairProcess) target(d *delivery, teacherVersion string, status int) {
	p.t.Helper()
	path := fmt.Sprintf("/public/miniapps/parent-target?app_id=%s&release_version=%s&kindergarten_id=%d", d.pair.Teacher.AppID, teacherVersion, d.kg.ID)
	var target map[string]string
	p.call("GET", path, "", nil, status, &target)
	if status == 200 {
		require.Equal(p.t, map[string]string{"parent_app_id": d.pair.Parent.AppID}, target)
	}
}

// Preserve the other garden's existing sessions and data through every
// transition, even when the two applications use the same version strings.
func processControl(writer, reader *pairProcess, d *delivery) func(*pairProcess) {
	writer.t.Helper()
	return processControlAt(writer, reader, d, "1", "1")
}

func processControlAt(writer, reader *pairProcess, d *delivery, teacherVersion, parentVersion string) func(*pairProcess) {
	writer.t.Helper()
	teacher := writer.loginAt(d, "teacher", teacherVersion, 200)
	parent := writer.loginAt(d, "parent", parentVersion, 200)
	writer.rename(teacher, "对照老师", 200)
	writer.rename(parent, "对照家长", 200)
	before := processAudit(d)
	task := processTask(writer, reader, d, parent)
	mark := processMark(d, task, parent)
	return func(active *pairProcess) {
		active.t.Helper()
		active.snapshot(d)
		active.profile(teacher, "对照老师")
		active.profile(parent, "对照家长")
		active.target(d, teacherVersion, 200)
		require.Equal(active.t, before, processAudit(d))
		require.Equal(active.t, mark, processMark(d, task, parent))
	}
}

func (p *pairProcess) closed(d *delivery) {
	p.t.Helper()
	require.False(p.t, d.pair.BusinessOpen)
	p.snapshot(d)
	p.login(d, "teacher", 403)
	p.login(d, "parent", 403)
	p.target(d, "1", 403)
}

// A real parent task and child in this garden. The test writes its read
// receipt only through the portal, including attempts with retired grants.
func processTask(writer, reader *pairProcess, d *delivery, parent service.LoginResult) domain.ParentTask {
	t, h := d.t, d.h
	t.Helper()
	var child domain.Student
	var staff domain.TeacherProfile
	require.NoError(t, h.DB.Where("kindergarten_id=?", d.kg.ID).First(&child).Error)
	require.NoError(t, h.DB.Where("kindergarten_id=?", d.kg.ID).First(&staff).Error)
	now := time.Now()
	row := domain.ParentTask{
		KindergartenID: d.kg.ID, ClassID: child.ClassID, TargetStudentID: child.ID, CreatorID: staff.UserID,
		Title: "亲子阅读", LearningLink: "合成验收", Frequency: domain.TaskFrequencyOnce,
		StartDate: now.AddDate(0, 0, -1), EndDate: now.AddDate(0, 0, 1), Status: 1,
	}
	require.NoError(t, h.DB.Create(&row).Error)
	t.Cleanup(func() {
		h.HardDelete(t, &domain.TaskReadMark{}, "task_id=?", row.ID)
		h.HardDelete(t, &row, "id=?", row.ID)
		require.NoError(t, h.DB.Exec("DELETE FROM miniapp_consents WHERE kindergarten_id=? AND actor_id=? AND role='parent'", d.kg.ID, parent.User.ID).Error)
	})
	reader.receipt(row, parent, 403)
	writer.call("POST", "/common/consent", parent.Token, map[string]string{"policy_version": service.CurrentPrivacyPolicyVersion}, 200, nil)
	reader.receipt(row, parent, 200)
	return row
}

func (p *pairProcess) receipt(task domain.ParentTask, parent service.LoginResult, status int) {
	p.t.Helper()
	path := fmt.Sprintf("/parent/tasks/%d", task.ID)
	query := fmt.Sprintf("?student_id=%d", task.TargetStudentID)
	var detail struct {
		ID    uint64
		Title string
	}
	p.call("GET", path+query, parent.Token, nil, status, &detail)
	var result map[string]string
	p.call("POST", path+"/read"+query, parent.Token, nil, status, &result)
	if status == 200 {
		require.Equal(p.t, task.ID, detail.ID)
		require.Equal(p.t, task.Title, detail.Title)
		require.NotEmpty(p.t, result["last_read_at"])
	}
}

func TestPairProcessHalfPublication(t *testing.T) {
	forProcessRollouts(t, checkProcessHalfPublication)
}

// TC-DMP-0022. Credential verification and platform inspection remain
// possible. No ordinary request has a preview flag or a shared fallback.
func checkProcessHalfPublication(t *testing.T, reverse bool, first, second string) {
	writer, reader, a, b := processGardens(t, reverse)
	control := processControl(writer, reader, b)
	control(reader)
	hash := map[string]string{"teacher": "a", "parent": "b"}
	writer.action(a, "verify", first, 200)
	a.publish(first, "1", hash[first])
	writer.action(a, "release", first, 200)
	reader.closed(a)
	writer.action(a, "verify", second, 200)
	before := processAudit(a)
	writer.action(a, "release", second, 409) // no publication record
	writer.action(a, "open", "", 409)
	reader.closed(a)
	control(reader)

	approved := a.publish(second, "1", hash[second])
	withdrawn := approved
	withdrawn.ReviewRef = ""
	a.write(approved.AppID+".1", withdrawn)
	a.compatible(a.receipts["teacher1"], a.receipts["parent1"])
	writer.action(a, "release", second, 409)
	writer.action(a, "open", "", 409)
	reader.closed(a)
	control(reader)

	a.write(approved.AppID+".1", approved)
	writer.action(a, "release", second, 200)
	reader.closed(a)
	writer.action(a, "open", "", 200)
	reader.snapshot(a)
	reader.target(a, "1", 200)
	reader.access(writer.login(a, "teacher", 200), 200)
	processTask(writer, reader, a, writer.login(a, "parent", 200))
	release := "release/" + second
	assertProcessAudit(a, before, []string{release, "open", release, "open"}, []string{release, "open"})
	control(reader)
}

func TestPairProcessCloseReopen(t *testing.T) {
	t.Run("closeA", func(t *testing.T) { checkProcessClose(t, false) })
	t.Run("closeB", func(t *testing.T) { checkProcessClose(t, true) })
}

// TC-DMP-0025. A catalog entry alone cannot provide rollback history.
// Closing must protect both roles and keep the existing task and audit trail.
func checkProcessClose(t *testing.T, reverse bool) {
	writer, reader, a, b := processGardens(t, reverse)
	control := processControl(writer, reader, b)
	writer.open(a, "a", "b")
	current := processProfiles(writer, reader, a)
	task := processTask(writer, reader, a, current["parent"])
	original := processMark(a, task, current["parent"])
	before := processAudit(a)
	reserve := map[string]service.LoginResult{}
	for _, role := range []string{"teacher", "parent"} {
		reserve[role] = writer.login(a, role, 200)
		require.True(t, reserve[role].RefreshToken != "" && reserve[role].RefreshToken != current[role].RefreshToken)
	}
	neverTeacher, neverParent := a.publish("teacher", "0", "c"), a.publish("parent", "0", "d")
	a.compatible(neverTeacher, a.receipts["parent1"])
	a.compatible(a.receipts["teacher1"], neverParent)
	for _, role := range []string{"teacher", "parent"} {
		writer.actionAt(a, "rollback", role, "0", 409)
		reader.snapshot(a)
		reader.signedProfile(current[role], role)
	}
	control(reader)
	writer.action(a, "close", "", 200)
	reader.closed(a)
	for _, role := range []string{"teacher", "parent"} {
		reader.revoked(current[role])
	}
	reader.receipt(task, current["parent"], 401)
	require.Equal(t, original, processMark(a, task, current["parent"]))
	control(reader)
	writer.action(a, "open", "", 200)
	reader.snapshot(a)
	reader.target(a, "1", 200)
	for _, role := range []string{"teacher", "parent"} {
		reader.revoked(reserve[role])
		fresh := writer.login(a, role, 200)
		require.Equal(t, current[role].User.ID, fresh.User.ID)
		reader.signedProfile(fresh, role)
		if role == "parent" {
			reader.receipt(task, reserve[role], 401)
			require.Equal(t, original, processMark(a, task, fresh))
			reader.receipt(task, fresh, 200)
		}
	}
	assertProcessAudit(a, before, []string{"rollback/teacher", "rollback/parent"}, []string{"close", "open"})
	control(reader)
}

func processMark(d *delivery, task domain.ParentTask, parent service.LoginResult) domain.TaskReadMark {
	d.t.Helper()
	var rows []domain.TaskReadMark
	require.NoError(d.t, d.h.DB.Unscoped().Where("task_id=?", task.ID).Find(&rows).Error)
	require.Len(d.t, rows, 1)
	mark := rows[0]
	require.Equal(d.t, d.kg.ID, mark.KindergartenID)
	require.Equal(d.t, parent.User.ID, mark.UserID)
	require.Equal(d.t, task.TargetStudentID, mark.StudentID)
	require.NotNil(d.t, mark.LastReadAt)
	require.False(d.t, mark.DeletedAt.Valid)
	return mark
}

func processAudit(d *delivery) []domain.PlatformOperationLog {
	d.t.Helper()
	var logs []domain.PlatformOperationLog
	require.NoError(d.t, d.h.DB.Where("kindergarten_id=? AND module='miniapps'", d.kg.ID).Order("id").Find(&logs).Error)
	require.NotEmpty(d.t, logs)
	return logs
}

func assertProcessAudit(d *delivery, before []domain.PlatformOperationLog, rejected, accepted []string) {
	t := d.t
	t.Helper()
	rows := processAudit(d)
	require.Len(t, rows, len(before)+len(rejected)+len(accepted))
	require.Equal(t, before, rows[:len(before)])
	var prior struct{ Revision uint64 }
	require.NoError(t, json.Unmarshal([]byte(before[len(before)-1].Detail), &prior))
	revision := prior.Revision
	for i, action := range append(rejected, accepted...) {
		row := rows[len(before)+i]
		require.Equal(t, action, row.Action)
		require.Equal(t, "pair-check", row.Operator)
		require.Equal(t, d.kg.ID, row.TargetID)
		require.False(t, row.CreatedAt.IsZero())
		var detail struct {
			Result, Reason string
			Revision       uint64
		}
		require.NoError(t, json.Unmarshal([]byte(row.Detail), &detail))
		require.NotEmpty(t, detail.Reason)
		if i < len(rejected) {
			require.Equal(t, "failed", detail.Result)
		} else {
			revision++
			require.Equal(t, "success", detail.Result)
		}
		require.Equal(t, revision, detail.Revision)
	}
	require.Equal(t, d.pair.Revision, revision)
}

// Only the metadata of a synthetic upload is seeded. The real avatar update
// and read handlers verify ownership and sign locally; no storage I/O.
func processProfiles(writer, reader *pairProcess, d *delivery) map[string]service.LoginResult {
	d.t.Helper()
	return processProfilesAt(writer, reader, d, "1", "1")
}

func processProfilesAt(writer, reader *pairProcess, d *delivery, teacherVersion, parentVersion string) map[string]service.LoginResult {
	t := d.t
	t.Helper()
	sessions := map[string]service.LoginResult{}
	for _, app := range []struct{ role, version string }{{"teacher", teacherVersion}, {"parent", parentVersion}} {
		role := app.role
		login := writer.loginAt(d, role, app.version, 200)
		sessions[role] = login
		claims, err := auth.ParseAccess(d.h.Secret, login.Token)
		require.NoError(t, err)
		require.NotNil(t, claims.Dedicated)
		file := domain.File{KindergartenID: d.kg.ID, UserID: login.User.ID, BizType: "avatar", FileType: "image",
			SourceRole: role, SourceIdentityID: claims.IdentityID, SourceContactID: claims.Dedicated.ContactID,
			SourceMemberVersion: claims.Dedicated.MemberVersion, FileURL: fmt.Sprintf("private/uploads/avatar/pair-%d.jpg", login.User.ID)}
		require.NoError(t, d.h.DB.Create(&file).Error)
		t.Cleanup(func() { d.h.HardDelete(t, &file, "id=?", file.ID) })
		writer.rename(login, role, 200)
		writer.call("PUT", "/common/user/avatar", login.Token, map[string]string{"avatar": file.FileURL}, 200, nil)
		reader.signedProfile(login, role)
	}
	return sessions
}

func (p *pairProcess) signedProfile(login service.LoginResult, name string) {
	p.t.Helper()
	url := p.profile(login, name)
	signed := strings.Contains(url, "Signature=") && strings.Contains(url, fmt.Sprintf("pair-%d.jpg", login.User.ID))
	require.True(p.t, signed, "expected signed avatar for current member")
}

func (p *pairProcess) revoked(login service.LoginResult) {
	p.t.Helper()
	p.access(login, 401)
	p.refresh(login, 401)
	p.rename(login, "已撤权写入", 401)
}

func TestPairProcessUpgradeRollback(t *testing.T) {
	forProcessRollouts(t, checkProcessUpgrade)
}

// TC-DMP-0024/0025. Changing and rolling back the same side first traverses
// both mixed versions. Repeat with the opposite order and garden.
func checkProcessUpgrade(t *testing.T, reverse bool, first, second string) {
	writer, reader, a, b := processGardens(t, reverse)
	control := processControl(writer, reader, b)
	writer.open(a, "a", "b")
	current := processProfiles(writer, reader, a)
	reserve := map[string]service.LoginResult{"teacher": writer.login(a, "teacher", 200), "parent": writer.login(a, "parent", 200)}
	task := processTask(writer, reader, a, current["parent"])
	mark := processMark(a, task, current["parent"])
	reader.target(a, "1", 200)
	control(reader)
	t.Log("teacher=1 parent=1")
	before := processAudit(a)
	a.planUpgrade()
	// Reject a negative observation for any of the four combinations,
	// including the one this particular upgrade order would never serve.
	var failed []string
	for _, teacher := range []issuance.Receipt{a.receipts["teacher1"], a.receipts["teacher2"]} {
		for _, parent := range []issuance.Receipt{a.receipts["parent1"], a.receipts["parent2"]} {
			a.write("compat-"+teacher.BuildSHA256+"-"+parent.BuildSHA256, issuance.Compatibility{
				KindergartenID: a.kg.ID, Environment: "staging", TeacherBuild: teacher.BuildSHA256, ParentBuild: parent.BuildSHA256,
				Compatible: false, CheckedAt: time.Now().UTC().Add(-time.Minute), EvidenceRef: "fixture-failure",
			})
			writer.actionAt(a, "release", first, "2", 409)
			failed = append(failed, "release/"+first)
			reader.snapshot(a)
			if teacher.ReleaseVersion == "1" && parent.ReleaseVersion == "1" {
				reader.target(a, "1", 403)
			}
			a.compatible(teacher, parent)
			reader.target(a, "1", 200)
			reader.signedProfile(current[first], first)
			t.Logf("rejected incompatibility teacher=%s parent=%s", teacher.ReleaseVersion, parent.ReleaseVersion)
		}
	}
	control(reader)
	names := map[string]string{"teacher": "teacher", "parent": "parent"}
	step := func(action, role, peer, teacherVersion, parentVersion string) {
		t.Helper()
		version, retired := "2", "1"
		if action == "rollback" {
			version, retired = "1", "2"
		}
		old := current[role]
		writer.actionAt(a, action, role, version, 200)
		reader.snapshot(a)
		require.True(t, a.pair.BusinessOpen)
		require.Equal(t, teacherVersion, a.pair.Teacher.ReleaseVersion)
		require.Equal(t, parentVersion, a.pair.Parent.ReleaseVersion)
		require.Equal(t, a.receipts["teacher"+teacherVersion].BuildSHA256, a.pair.Teacher.BuildSHA256)
		require.Equal(t, a.receipts["parent"+parentVersion].BuildSHA256, a.pair.Parent.BuildSHA256)
		reader.revoked(old)
		reader.loginAt(a, role, retired, 403)
		if role == "teacher" {
			reader.target(a, retired, 403)
		} else {
			reader.receipt(task, old, 401)
		}
		require.Equal(t, mark, processMark(a, task, current["parent"]))
		reader.signedProfile(current[peer], names[peer])
		reader.target(a, teacherVersion, 200)
		for _, app := range []struct{ role, version string }{{"teacher", teacherVersion}, {"parent", parentVersion}} {
			fresh := writer.loginAt(a, app.role, app.version, 200)
			require.Equal(t, current[app.role].User.ID, fresh.User.ID)
			reader.signedProfile(fresh, names[app.role])
			current[app.role] = fresh
		}
		names[role] = role + "-" + version
		writer.rename(current[role], names[role], 200)
		reader.signedProfile(current[role], names[role])
		reader.receipt(task, current["parent"], 200)
		mark = processMark(a, task, current["parent"])
		control(reader)
		t.Logf("%s %s: teacher=%s parent=%s", action, role, teacherVersion, parentVersion)
	}
	left, right := "2", "1"
	if first == "parent" {
		left, right = right, left
	}
	step("release", first, second, left, right)
	// Restart both workers at the mixed version. The next deployment must
	// use the original persisted plan, with the same sessions and receipts.
	writer.stop()
	reader.stop()
	writer = startPairProcess(t, a.h, writer.boot)
	reader = startPairProcess(t, a.h, reader.boot)
	reader.snapshot(a)
	reader.signedProfile(current[first], names[first])
	control(reader)
	step("release", second, first, "2", "2")
	assertProcessAudit(a, before, failed, []string{"release/" + first, "release/" + second})

	before = processAudit(a)
	// A valid record for the same role/version at the other garden must not
	// be accepted even under the local file name.
	local := a.receipts[first+"1"]
	a.write(local.AppID+".1", b.receipts[first+"1"])
	writer.actionAt(a, "rollback", first, "1", 409)
	reader.snapshot(a)
	reader.signedProfile(current[first], names[first])
	control(reader)
	a.write(local.AppID+".1", local)
	step("rollback", first, second, right, left)
	step("rollback", second, first, "1", "1")
	assertProcessAudit(a, before, []string{"rollback/" + first}, []string{"rollback/" + first, "rollback/" + second})
	// Matching version strings after rollback must not revive an original
	// grant. Both refresh tokens here have remained unconsumed since v1.
	for _, role := range []string{"teacher", "parent"} {
		reader.revoked(reserve[role])
		reader.signedProfile(current[role], names[role])
		reader.refresh(current[role], 200)
	}
	reader.receipt(task, reserve["parent"], 401)
	require.Equal(t, mark, processMark(a, task, current["parent"]))
	control(reader)
}
