package authharness_test

import (
	"context"
	"encoding/json"
	"strconv"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/issuance"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

func TestDedicatedSessionRejectsOrphanClientBeforeWeChat(t *testing.T) {
	h := authharness.New(t)
	kg := seedKindergartenWithChannel(t, h, "只有客户端", domain.AppChannelDedicated)
	client := seedDedicatedClient(t, h, uniqueAppID("orphan"), "parent", kg.ID)
	code, openID := uniqueCode("orphan"), uniqueOpenID("orphan")
	h.WeChat.StubCode2Session(code, openID, "")
	cleanupBindUsers(t, h, client.AppID, openID)
	res := h.PostJSON(t, "/api/v1/auth/login/wechat", map[string]any{"app_id": client.AppID, "code": code, "role": "parent", "kindergarten_id": kg.ID, "release_version": "1"})
	require.NotEqual(t, 200, res.Status)
	require.Empty(t, h.WeChat.Calls())
}

func TestDedicatedSessionDoesNotAcceptDedicatedContextOnSharedClient(t *testing.T) {
	h := authharness.New(t)
	app := uniqueAppID("mixed")
	seedSharedClient(t, h, app, "parent")
	code, openID := uniqueCode("mixed"), uniqueOpenID("mixed")
	h.WeChat.StubCode2Session(code, openID, "")
	cleanupBindUsers(t, h, app, openID)
	res := h.PostJSON(t, "/api/v1/auth/login/wechat", map[string]any{"app_id": app, "code": code, "role": "parent", "kindergarten_id": 9, "release_version": "1"})
	requireSessionFailure(t, res, 403, code, openID, app)
	require.Empty(t, h.WeChat.Calls())
}

func TestDedicatedSessionVerifiesEveryAxis(t *testing.T) {
	h := authharness.New(t)
	lab := newDMPLab(t, h)
	a, b := lab.open(), lab.open()
	for _, g := range []*dmpGarden{a, b} {
		for _, role := range []string{"parent", "teacher"} {
			oid := uniqueOpenID("pending")
			cleanupBindUsers(t, h, g.app(role), oid)
			other := map[string]string{"teacher": "parent", "parent": "teacher"}[role]
			for _, tc := range []struct {
				field  string
				value  any
				status int
			}{
				{"app_id", nil, 422},
				{"code", nil, 422},
				{"code", "   ", 422},
				{"role", nil, 422},
				{"role", "", 422},
				{"role", sourceFailure, 422},
				{"kindergarten_id", nil, 422},
				{"kindergarten_id", 0, 422},
				{"release_version", nil, 422},
				{"release_version", "", 422},
				{"release_version", "1..0", 422},
				{"kindergarten_id", g.kg.ID + 7, 403},
				{"release_version", "2", 403},
				{"role", other, 403},
				{"app_id", g.app(other), 403},
			} {
				req := g.credentials(role, oid)
				code := req["code"].(string)
				if tc.value == nil {
					delete(req, tc.field)
				} else {
					req[tc.field] = tc.value
				}
				n := len(h.WeChat.Calls())
				result := h.PostJSON(t, "/api/v1/auth/login/wechat", req)
				requireSessionFailure(t, result, tc.status, code, oid, g.app(role), g.app(other))
				require.Len(t, h.WeChat.Calls(), n)
			}
			login := g.login(role, oid)
			calls := h.WeChat.Calls()
			require.Equal(t, g.app(role), calls[len(calls)-1].AppID)
			require.Empty(t, login.User.Roles)
			require.Equal(t, 403, h.Get(t, "/api/v1/parent/home/ping", login.Token).Status)
			require.Empty(t, listMemberships(t, h, login.Token))
			refreshOK(t, h, login.RefreshToken)
		}
	}
	req := a.credentials("teacher", uniqueOpenID("not-issued"))
	req["app_id"] = b.app("teacher")
	req["kindergarten_id"] = b.kg.ID
	wrong := h.PostJSON(t, "/api/v1/auth/login/wechat", req)
	require.Equal(t, 400, wrong.Status)
	require.Equal(t, 40002, wrong.EnvelopeCode(t))
	require.NotContains(t, string(wrong.Body), req["code"])
}

func TestDedicatedSessionRejectsUnknownLoginFields(t *testing.T) {
	h := authharness.New(t)
	g := newDMPLab(t, h).open()
	const path = "/api/v1/auth/login/wechat"
	oid := uniqueOpenID("shape")
	cleanupBindUsers(t, h, g.app("parent"), oid)
	req := g.credentials("parent", oid)
	raw, err := json.Marshal(req)
	require.NoError(t, err)
	for _, tail := range []string{
		`,"synthetic-private-diagnostic":"private-value"}`,
		`,"Role":"parent"}`,
		`,"role":"parent"}`,
		`} {}`,
	} {
		body := []byte(string(raw[:len(raw)-1]) + tail)
		res := h.Do(t, "POST", path, "", body)
		requireSessionFailure(t, res, 422, oid, req["code"].(string), "private-value")
		require.Empty(t, h.WeChat.Calls())
		require.Zero(t, h.Redis.CountPrefix("refresh:"))
	}
	g.act("suspend", "parent", "")
	requireSessionFailure(t, h.PostJSON(t, path, req), 403, oid, req["code"].(string))
	require.Empty(t, h.WeChat.Calls())

	// Existing shared clients may omit role and send additional metadata.
	app := uniqueAppID("legacy")
	seedSharedClient(t, h, app, "parent")
	code := uniqueCode("legacy")
	h.WeChat.StubCode2Session(code, oid, "")
	cleanupBindUsers(t, h, app, oid)
	res := h.PostJSON(t, path, map[string]any{"app_id": app, "code": code, "legacy": true})
	require.Equal(t, 200, res.Status)
	require.Len(t, h.WeChat.Calls(), 1)
}

func TestDedicatedSessionRevocationSurvivesRestore(t *testing.T) {
	h := authharness.New(t)
	lab := newDMPLab(t, h)
	a, b := lab.open(), lab.open()
	oid := uniqueOpenID("member")
	uid := seedMember(t, h, a.app("teacher"), oid, memberRole{"teacher", a.kg}, memberRole{"teacher", b.kg}).ID
	require.NoError(t, h.DB.Create(&domain.UserIdentity{AppID: b.app("teacher"), OpenID: oid, UserID: uid}).Error)
	contact := a.member(uid, "teacher", "13800000019")
	b.member(uid, "teacher", "13800000029")
	left, right := a.login("teacher", oid), b.login("teacher", oid)
	require.NotEqual(t, left.User.Phone, right.User.Phone)
	require.NotContains(t, left.User.Phone, "13800000019")
	profile := func(token string) int { return h.Get(t, "/api/v1/common/user/profile", token).Status }
	require.Equal(t, 200, profile(left.Token))
	require.Equal(t, 200, profile(right.Token))
	a.act("suspend", "teacher", "")
	require.Equal(t, 401, profile(left.Token))
	require.Equal(t, 200, profile(right.Token))
	a.act("resume", "teacher", "")
	require.Equal(t, 401, profile(left.Token))
	require.Equal(t, 401, refreshRequest(t, h, left.RefreshToken).Status)
	left = a.login("teacher", oid)
	require.Equal(t, 200, profile(left.Token))
	require.NoError(t, h.DB.Model(contact).Update("auth_version", contact.AuthVersion+1).Error)
	require.Equal(t, 401, profile(left.Token))
	require.Equal(t, 401, refreshRequest(t, h, left.RefreshToken).Status)
	require.Equal(t, 200, profile(refreshOK(t, h, right.RefreshToken).Token))
	left = a.login("teacher", oid)
	require.NoError(t, h.DB.Model(&domain.TeacherProfile{}).Where("user_id=? AND kindergarten_id=?", uid, a.kg.ID).Update("status", 2).Error)
	require.Equal(t, 401, profile(left.Token))
	require.Equal(t, 401, refreshRequest(t, h, left.RefreshToken).Status)
	require.Equal(t, 200, profile(b.login("teacher", oid).Token))
}

func TestDedicatedSessionConflictsAndParentRelations(t *testing.T) {
	h := authharness.New(t)
	g := newDMPLab(t, h).open()
	oid := uniqueOpenID("parent")
	user := seedMember(t, h, g.app("parent"), oid, memberRole{"parent", g.kg})
	rejected := func() {
		res := h.PostJSON(t, "/api/v1/auth/login/wechat", g.credentials("parent", oid))
		require.Equal(t, 409, res.Status, string(res.Body))
		require.NotContains(t, string(res.Body), oid)
	}
	rejected()
	c := g.member(user.ID, "parent", "13800000001")
	login := g.login("parent", oid)
	require.NoError(t, h.DB.Model(c).Update("confirmed", false).Error)
	rejected()
	require.NoError(t, h.DB.Model(c).Update("confirmed", true).Error)
	extra := domain.UserRole{UserID: user.ID, Role: "teacher", KindergartenID: &g.kg.ID}
	require.NoError(t, h.DB.Create(&extra).Error)
	rejected()
	h.HardDelete(t, &domain.UserRole{}, "id=?", extra.ID)
	require.NoError(t, h.DB.Where("user_id=?", user.ID).Delete(&domain.StudentParent{}).Error)
	require.Equal(t, 401, h.Get(t, "/api/v1/common/user/profile", login.Token).Status)
	require.Equal(t, 401, refreshRequest(t, h, login.RefreshToken).Status)
	rejected()
}

func TestDedicatedSessionOldLoginCannotCreateAfterSuspendResume(t *testing.T) {
	h := authharness.New(t)
	g := newDMPLab(t, h).open()
	oid := uniqueOpenID("late")
	req := g.credentials("teacher", oid)
	h.WeChat.BeforeSessionResponse = func() { g.act("suspend", "teacher", ""); g.act("resume", "teacher", "") }
	res := h.PostJSON(t, "/api/v1/auth/login/wechat", req)
	require.Equal(t, 403, res.Status)
	var count int64
	require.NoError(t, h.DB.Model(&domain.UserIdentity{}).Where("app_id=? AND open_id=?", g.app("teacher"), oid).Count(&count).Error)
	require.Zero(t, count)
}

func TestDedicatedSessionRequiresFreshSourceOnAnotherInstance(t *testing.T) {
	h := authharness.New(t)
	g := newDMPLab(t, h).open()
	id, oid := g.app("teacher"), uniqueOpenID("second")
	u := seedMember(t, h, id, oid, memberRole{"teacher", g.kg})
	c := g.member(u.ID, "teacher", "13800000019")
	login := g.login("teacher", oid)
	// Independently assembled service, issuer signing key and persisted state.
	db := h.DB
	replica := service.NewAuthService(repository.NewUserRepo(db), repository.NewUserRoleRepo(db), h.WeChat, service.NewClientService(repository.NewClientRepo(db)), repository.NewUserIdentityRepo(db), nil, nil, repository.NewKindergartenRepo(db), h.RedisClient, h.Secret, time.Minute, time.Hour, repository.NewConsentRepo(db), false, nil, nil, nil)
	keys := dmpKeys{}
	for k, v := range g.keys {
		keys[k] = v
	}
	replica.SetDedicatedPairs(service.NewPairService(db).WithDelivery(keys, issuance.Catalog{Environment: "staging", Directory: g.directory}))
	claims, err := auth.ParseAccess(h.Secret, login.Token)
	require.NoError(t, err)
	ctx := context.Background()
	check := func() error { _, e := replica.DedicatedRequest(ctx, claims); return e }
	require.NoError(t, check())
	require.NotZero(t, claims.IdentityID)
	require.Equal(t, claims.IdentityID, claims.Dedicated.IdentityID)
	for _, mismatched := range []uint64{0, claims.IdentityID + 1} {
		other := *claims
		other.IdentityID = mismatched
		_, err = replica.DedicatedRequest(ctx, &other)
		require.ErrorIs(t, err, service.ErrTokenRevoked)
	}
	old := keys[id]
	delete(keys, id)
	require.ErrorIs(t, check(), service.ErrAuthStorageUnavailable)
	keys[id] = old
	require.NoError(t, check())
	legacy, err := auth.SignClientAccess(h.Secret, strconv.FormatUint(u.ID, 10), []string{"teacher"}, g.kg.ID, auth.ClientScope{AppID: id, Kind: domain.ClientScopeKindergarten, ID: g.kg.ID, OpenID: oid}, time.Minute)
	require.NoError(t, err)
	require.Equal(t, 401, h.Get(t, "/api/v1/common/user/profile", legacy).Status)
	require.NoError(t, h.DB.Model(c).Updates(map[string]any{"auth_version": c.AuthVersion + 1, "active": false, "confirmed": false}).Error)
	require.ErrorIs(t, check(), service.ErrTokenRevoked)
	require.NoError(t, h.DB.Model(c).Updates(map[string]any{"active": true, "confirmed": true, "auth_version": c.AuthVersion + 1}).Error)
	require.ErrorIs(t, check(), service.ErrTokenRevoked)
	_, err = replica.RefreshToken(ctx, login.RefreshToken)
	require.ErrorIs(t, err, service.ErrTokenRevoked)
}

func TestDedicatedSessionUnbindRevokesSnapshotInSameTransaction(t *testing.T) {
	h := authharness.New(t)
	g := newDMPLab(t, h).open()
	oid := uniqueOpenID("siblings")
	u := seedMember(t, h, g.app("parent"), oid, memberRole{"parent", g.kg})
	g.member(u.ID, "parent", "13800000009")
	sibling := seedSupportChild(t, h, g.kg, u.ID, "另一名幼儿")
	first := g.login("parent", oid)
	claims, err := auth.ParseAccess(h.Secret, first.Token)
	require.NoError(t, err)
	ctx, err := h.Auth.DedicatedRequest(context.Background(), claims)
	require.NoError(t, err)
	portal := service.NewParentPortalService(h.DB, nil, nil, nil, nil, nil, nil, nil)
	var other domain.StudentParent
	require.NoError(t, h.DB.Where("user_id=? AND student_id<>?", u.ID, sibling.ID).First(&other).Error)
	var selected domain.Student
	require.NoError(t, h.DB.First(&selected, other.StudentID).Error)
	pc := &service.ParentPortalContext{KindergartenID: g.kg.ID, UserID: u.ID, CurrentStudent: &selected}
	require.ErrorIs(t, portal.UnbindStudent(ctx, pc, sibling.ID), service.ErrParentNotFound, "cannot unbind an unselected child")
	path := "/api/v1/parent/students/" + strconv.FormatUint(sibling.ID, 10)
	deleted := h.Do(t, "DELETE", path, first.Token, nil)
	require.Equal(t, 200, deleted.Status, string(deleted.Body))
	require.Equal(t, 401, h.Do(t, "DELETE", path, first.Token, nil).Status)
	require.Equal(t, 401, h.Get(t, "/api/v1/common/user/profile", first.Token).Status)
	require.Equal(t, 401, refreshRequest(t, h, first.RefreshToken).Status)
	next := g.login("parent", oid)
	require.Equal(t, 200, h.Get(t, "/api/v1/common/user/profile", next.Token).Status)
	// The stale request started with an old snapshot but reached the write late.
	require.ErrorIs(t, portal.UnbindStudent(ctx, pc, other.StudentID), service.ErrTokenRevoked)
	require.NoError(t, h.DB.First(&other, other.ID).Error)
	lastPath := "/api/v1/parent/students/" + strconv.FormatUint(other.StudentID, 10)
	require.Equal(t, 200, h.Do(t, "DELETE", lastPath, next.Token, nil).Status)
	require.Equal(t, 401, h.Get(t, "/api/v1/common/user/profile", next.Token).Status)
	require.Equal(t, 401, refreshRequest(t, h, next.RefreshToken).Status)
	assertRowCount(t, h, &domain.StudentParent{}, 0, "user_id=?", u.ID)
}

func TestDedicatedSessionWeChatUnavailable(t *testing.T) {
	h := authharness.New(t)
	g := newDMPLab(t, h).open()
	for _, role := range []string{"parent", "teacher"} {
		oid := uniqueOpenID("unavailable")
		cleanupBindUsers(t, h, g.app(role), oid)
		req := g.credentials(role, oid)
		n := len(h.WeChat.Calls())
		h.WeChat.SessionFailure = context.DeadlineExceeded
		res := h.PostJSON(t, "/api/v1/auth/login/wechat", req)
		h.WeChat.SessionFailure = nil
		require.Equal(t, 503, res.Status)
		require.Equal(t, 50300, res.EnvelopeCode(t))
		require.NotContains(t, string(res.Body), req["code"])
		require.NotContains(t, string(res.Body), "deadline")
		require.NotContains(t, string(res.Body), "token")
		require.Len(t, h.WeChat.Calls(), n+1, "never retry with the other application")
		var count int64
		require.NoError(t, h.DB.Unscoped().Model(&domain.UserIdentity{}).
			Where("app_id=? AND open_id=?", g.app(role), oid).Count(&count).Error)
		require.Zero(t, count)
		missing := g.credentials(role, "")
		res = h.PostJSON(t, "/api/v1/auth/login/wechat", missing)
		require.Equal(t, 503, res.Status)
		require.Equal(t, 50300, res.EnvelopeCode(t))
		require.NotEmpty(t, g.login(role, oid).Token)
	}
}
