package authharness_test

import (
	"context"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/app"
	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/testutil/authharness"
)

// Exercise the same registration, JWT, Casbin and permission middleware as
// production. Only the permission resolver is replaced by a narrow allowlist.
type contactPermissions struct{ allowed string }

func (p *contactPermissions) ResolveAdminCodes(_ context.Context, _, _ uint64) ([]string, bool, error) {
	return []string{p.allowed}, false, nil
}

func TestTeacherInvitationUnbindRejectsPreviousCode(t *testing.T) {
	h := authharness.New(t)
	f, teachers := teacherLifecycle(t, h)
	engine, err := app.NewRouter(app.NewAppHandler(h.Handler), h.Enforcer, app.JWTSecret(h.Secret), app.PlatformJWTSecret(h.PlatformSecret), &contactPermissions{allowed: "teacher:manage"}, nil, nil, nil)
	require.NoError(t, err)
	h.Engine = engine
	uid, kg := f.Teacher.ID, f.KG.ID
	bound := seedIdentityFor(t, h, uid, f.AppID, uniqueOpenID("previous"))
	issued, err := teachers.RegenerateTeacherInvitation(context.Background(), kg, 1, uid)
	require.NoError(t, err)
	path := fmt.Sprintf("/api/v1/admin/teachers/%d/identities/%d", uid, bound.ID)
	res := h.Do(t, http.MethodDelete, path, adminSupportToken(t, h, kg), nil)
	require.Equal(t, http.StatusOK, res.Status)
	assertRowCount(t, h, &domain.OperationLog{}, 1, "kindergarten_id=? AND action='unbind_identity' AND target_id=?", kg, bound.ID)
	rejected := submitInvitation(t, h, f.PendingTok, issued.Token)
	require.Equal(t, 40020, rejected.EnvelopeCode(t))
	assertRowCount(t, h, &domain.UserIdentity{}, 1, "user_id=?", f.PendingID)
	fresh, err := teachers.RegenerateTeacherInvitation(context.Background(), kg, 1, uid)
	require.NoError(t, err)
	require.Equal(t, http.StatusOK, submitInvitation(t, h, f.PendingTok, fresh.Token).Status)
}

func TestDedicatedContactAdminHTTP(t *testing.T) {
	h := authharness.New(t)
	perms := &contactPermissions{}
	engine, err := app.NewRouter(app.NewAppHandler(h.Handler), h.Enforcer, app.JWTSecret(h.Secret), app.PlatformJWTSecret(h.PlatformSecret), perms, nil, nil, nil)
	require.NoError(t, err)
	h.Engine = engine
	kg := seedKindergartenEntry(t, h, "contacts-admin", domain.AppChannelDedicated, uniquePublicCode("ca"))
	foreign := seedKindergartenEntry(t, h, "contacts-foreign", domain.AppChannelDedicated, uniquePublicCode("cf"))
	token := adminSupportToken(t, h, kg.ID)
	outsider := adminSupportToken(t, h, foreign.ID)
	nonAdmin, err := auth.SignAccess(h.Secret, "990002", []string{"teacher"}, kg.ID, time.Hour)
	require.NoError(t, err)
	parent := seedParentAccount(t, h, uniquePhone(), kg)
	st := seedSupportChild(t, h, kg, parent.ID, "HTTP")
	teacher := domain.User{Nickname: "teacher", Phone: uniquePhone()}
	require.NoError(t, h.DB.Create(&teacher).Error)
	t.Cleanup(func() {
		h.HardDelete(t, &domain.ClassTeacher{}, "user_id=?", teacher.ID)
		h.HardDelete(t, &domain.TeacherProfile{}, "user_id=?", teacher.ID)
		h.HardDelete(t, &domain.UserRole{}, "user_id=?", teacher.ID)
		h.HardDelete(t, &domain.User{}, "id=?", teacher.ID)
	})
	require.NoError(t, h.DB.Create(&domain.UserRole{UserID: teacher.ID, KindergartenID: &kg.ID, Role: "teacher"}).Error)
	require.NoError(t, h.DB.Create(&domain.TeacherProfile{UserID: teacher.ID, KindergartenID: kg.ID, Status: 1, JoinDate: time.Now()}).Error)
	require.NoError(t, h.DB.Create(&domain.ClassTeacher{ClassID: st.ClassID, UserID: teacher.ID, Status: 1, Title: domain.TeacherTitleHead}).Error)
	local := seedClient(t, h, uniqueWxAppID(), domain.ClientRoleTeacher, domain.ClientStatusEnabled)
	require.NoError(t, h.DB.Model(local).Updates(map[string]any{"scope_kind": domain.ClientScopeKindergarten, "scope_id": kg.ID}).Error)
	t.Cleanup(func() {
		h.HardDelete(t, &domain.MiniappEndpoint{}, "kindergarten_id=?", kg.ID)
		h.HardDelete(t, &domain.MiniappPair{}, "kindergarten_id=?", kg.ID)
		h.HardDelete(t, &domain.OperationLog{}, "kindergarten_id=?", kg.ID)
		h.HardDelete(t, &domain.ClassShareDecision{}, "kindergarten_id=?", kg.ID)
		h.HardDelete(t, &domain.DedicatedContact{}, "kindergarten_id=?", kg.ID)
		require.NoError(t, h.DB.Exec("DELETE FROM dedicated_member_revisions WHERE kindergarten_id=?", kg.ID).Error)
		require.NoError(t, h.DB.Exec("DELETE FROM dedicated_contact_history WHERE kindergarten_id=?", kg.ID).Error)
	})
	require.NoError(t, h.DB.Create(&domain.MiniappPair{KindergartenID: kg.ID, Revision: 1}).Error)
	require.NoError(t, h.DB.Exec("INSERT INTO miniapp_endpoints(client_id,kindergarten_id,role,name) VALUES (?,?,'teacher','Demo')", local.ID, kg.ID).Error)
	teacherPath := fmt.Sprintf("/api/v1/admin/teachers/%d", teacher.ID)
	parentPath := fmt.Sprintf("/api/v1/admin/parents/%d", parent.ID)
	req := func(phone string) map[string]any {
		return map[string]any{"phone": phone, "auth_version": 0, "reason": "in_person"}
	}
	teacherPhone, parentPhone := uniquePhone(), uniquePhone()
	for _, tc := range []struct {
		path, role, other, phone string
		id                       uint64
	}{
		{teacherPath, "teacher", "parent", teacherPhone, teacher.ID},
		{parentPath, "parent", "teacher", parentPhone, parent.ID},
	} {
		url := tc.path + "/contact/confirm"
		send := func(who string, payload any) *authharness.Response {
			return h.PostJSONWithToken(t, url, who, payload)
		}
		perms.allowed = tc.role + ":view"
		require.Equal(t, http.StatusForbidden, send(token, req(tc.phone)).Status)
		perms.allowed = tc.other + ":manage"
		require.Equal(t, http.StatusForbidden, send(token, req(tc.phone)).Status)
		perms.allowed = tc.role + ":manage"
		require.Equal(t, http.StatusUnauthorized, send("", req(tc.phone)).Status)
		require.Equal(t, http.StatusForbidden, send(nonAdmin, req(tc.phone)).Status)
		require.Equal(t, http.StatusNotFound, send(outsider, req(tc.phone)).Status)
		wrong := fmt.Sprintf("/api/v1/admin/%ss/%d/contact/confirm", tc.role, parent.ID)
		if tc.role == "parent" {
			wrong = fmt.Sprintf("/api/v1/admin/parents/%d/contact/confirm", teacher.ID)
		}
		require.Equal(t, http.StatusNotFound, h.PostJSONWithToken(t, wrong, token, req(tc.phone)).Status)
		for key, val := range map[string]any{"kindergarten_id": foreign.ID, "role": tc.other, "app_id": local.AppID, "auth_version": nil, "reason": "unsafe free text", "phone": "123"} {
			bad := req(tc.phone)
			bad[key] = val
			r := send(token, bad)
			require.Equal(t, http.StatusUnprocessableEntity, r.Status, key)
			require.NotContains(t, string(r.Body), tc.phone)
		}
		malformed := fmt.Sprintf(`{"phone":"%s","auth_version":2,"auth_version":0,"reason":"in_person"}`, tc.phone)
		require.Equal(t, http.StatusUnprocessableEntity, h.Do(t, http.MethodPost, url, token, []byte(malformed)).Status)
		repo := repository.NewDedicatedContactRepo(h.DB)
		none, err := repo.Member(context.Background(), kg.ID, tc.role, tc.id, false)
		require.NoError(t, err)
		require.Nil(t, none)
		payload := req(tc.phone)
		version := uint64(0)
		if tc.role == "parent" {
			for _, status := range []int{2, 1} {
				require.Equal(t, http.StatusOK, h.PutJSONWithToken(t, tc.path+"/status", token, map[string]any{"status": status}).Status)
				version++
			}
			obsolete := send(token, payload)
			require.Equal(t, http.StatusConflict, obsolete.Status)
			require.Contains(t, string(obsolete.Body), "重新打开")
			assertRowCount(t, h, &domain.DedicatedContact{}, 0, "kindergarten_id=? AND role=? AND user_id=?", kg.ID, tc.role, tc.id)
			assertRowCount(t, h, &domain.OperationLog{}, 0, "kindergarten_id=? AND target_id=? AND action='confirm_contact'", kg.ID, tc.id)
			payload["auth_version"] = version
		}
		accepted := send(token, payload)
		require.Equal(t, http.StatusOK, accepted.Status)
		require.Zero(t, accepted.EnvelopeCode(t))
		member, err := repo.FindByUser(context.Background(), kg.ID, tc.role, tc.id, false)
		require.NoError(t, err)
		require.NotNil(t, member)
		require.Equal(t, tc.phone, member.Phone)
		require.True(t, member.Confirmed)
		require.Equal(t, version+1, member.AuthVersion)
		stale := send(token, payload)
		require.Equal(t, http.StatusConflict, stale.Status)
		require.Contains(t, string(stale.Body), "重新打开")
		require.NotContains(t, string(stale.Body), tc.phone)
	}
	bound := seedIdentityFor(t, h, teacher.ID, local.AppID, "synthetic-open-local")
	second := seedClient(t, h, uniqueWxAppID(), "teacher", domain.ClientStatusEnabled)
	otherID := seedIdentityFor(t, h, teacher.ID, second.AppID, "synthetic-open-other")
	lookup := teacherPath + "/support"
	unlink := func(id uint64, who string) *authharness.Response {
		return h.Do(t, http.MethodDelete, fmt.Sprintf("%s/identities/%d", teacherPath, id), who, nil)
	}
	for _, permission := range []string{"teacher:view", "parent:manage"} {
		perms.allowed = permission
		require.Equal(t, http.StatusForbidden, h.Get(t, lookup, token).Status)
		require.Equal(t, http.StatusForbidden, unlink(bound.ID, token).Status)
	}
	perms.allowed = "teacher:manage"
	require.Equal(t, http.StatusNotFound, h.Get(t, lookup, outsider).Status)
	require.Equal(t, http.StatusNotFound, unlink(bound.ID, outsider).Status)
	require.Equal(t, http.StatusNotFound, unlink(otherID.ID, token).Status)
	resp := h.Get(t, lookup, token)
	require.Equal(t, http.StatusOK, resp.Status)
	var view supportViewJSON
	resp.DecodeData(t, &view)
	require.Equal(t, teacherPhone, view.Phone)
	require.Len(t, view.Memberships, 1)
	require.Len(t, view.Identities, 1)
	require.Equal(t, bound.ID, view.Identities[0].ID)
	for _, hidden := range []string{teacher.Phone, bound.OpenID, otherID.OpenID, second.AppID} {
		require.NotContains(t, string(resp.Body), hidden)
	}
	released := unlink(bound.ID, token)
	require.Equal(t, http.StatusOK, released.Status)
	var unbound unbindRespJSON
	released.DecodeData(t, &unbound)
	require.Equal(t, bound.ID, unbound.UnboundIdentityID)
	require.Empty(t, unbound.Identities)
	require.Equal(t, http.StatusNotFound, unlink(bound.ID, token).Status)
	var stored domain.UserIdentity
	require.NoError(t, h.DB.First(&stored, otherID.ID).Error)
	c, err := repository.NewDedicatedContactRepo(h.DB).FindByUser(context.Background(), kg.ID, "teacher", teacher.ID, false)
	require.NoError(t, err)
	require.NotNil(t, c)
	require.False(t, c.Confirmed)
	require.EqualValues(t, 2, c.AuthVersion)
	var logs []domain.OperationLog
	require.NoError(t, h.DB.Where("kindergarten_id=? AND action='confirm_contact'", kg.ID).Find(&logs).Error)
	require.Len(t, logs, 2)
	for _, log := range logs {
		require.EqualValues(t, 990001, log.UserID)
		require.NotContains(t, log.Detail, teacherPhone)
		require.NotContains(t, log.Detail, parentPhone)
	}
	require.Equal(t, http.StatusOK, h.PutJSONWithToken(t, teacherPath+"/status", token, map[string]any{"status": 2}).Status)
	change := h.PutJSONWithToken(t, teacherPath, token, map[string]any{
		"class_assignments": []map[string]any{{"class_id": st.ClassID, "title": "assistant"}},
	})
	require.Equal(t, http.StatusConflict, change.Status)
	require.Equal(t, 40900, change.EnvelopeCode(t))
	assertRowCount(t, h, &domain.ClassTeacher{}, 1, "class_id=? AND user_id=? AND title=?", st.ClassID, teacher.ID, domain.TeacherTitleHead)
}
