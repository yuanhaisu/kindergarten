package authharness_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/issuance"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

// Exercise the real login, platform permission checks, onboarding transaction,
// operator audit, registry, lifecycle and both client sessions. Only WeChat,
// the release receipts and their compatibility evidence are synthetic.
func loginDMPPlatform(t *testing.T, h *authharness.Harness) (string, string) {
	t.Helper()
	pass := fmt.Sprintf("Fixture%dA", time.Now().UnixNano())
	hash, err := service.HashPassword(pass)
	require.NoError(t, err)
	op := domain.PlatformAdmin{Username: fmt.Sprintf("dmp%d", time.Now().UnixNano()), PasswordHash: hash, Status: 1}
	require.NoError(t, h.DB.Create(&op).Error)
	t.Cleanup(func() { h.HardDelete(t, &op, "id=?", op.ID) })
	res := h.PostJSON(t, "/api/v1/platform/auth/login", map[string]string{"username": op.Username, "password": pass})
	require.Equal(t, 200, res.Status)
	var login service.PlatformLoginResult
	res.DecodeData(t, &login)
	require.NotEmpty(t, login.Token)
	return login.Token, op.Username
}

func newPlatformGarden(t *testing.T, l *dmpLab, token string) *domain.Kindergarten {
	t.Helper()
	h := l.h
	const url = "/api/v1/platform/kindergartens"
	body := map[string]string{"app_channel": "dedicated", "name": "双端合成园", "principal": "合成园长",
		"phone": fmt.Sprintf("13%09d", time.Now().UnixNano()%1000000000), "admin_password": fmt.Sprintf("Seed%dA", time.Now().UnixNano())}
	assertRowCount(t, h, &domain.User{}, 0, "phone=?", body["phone"])
	require.Equal(t, 401, h.PostJSON(t, url, body).Status)
	res := h.PostJSONWithToken(t, url, token, body)
	require.Equal(t, http.StatusCreated, res.Status)
	var result service.OnboardResult
	res.DecodeData(t, &result)
	id := result.KindergartenID
	require.NotZero(t, id)
	var role domain.UserRole
	require.NoError(t, h.DB.Where("kindergarten_id=? AND role='admin'", id).First(&role).Error)
	require.NotZero(t, role.UserID)
	t.Cleanup(func() {
		h.HardDelete(t, &domain.MiniappPair{}, "kindergarten_id=?", id)
		h.HardDelete(t, &domain.Client{}, "scope_kind=? AND scope_id=?", domain.ClientScopeKindergarten, id)
		h.HardDelete(t, &domain.PlatformOperationLog{}, "kindergarten_id=?", id)
		h.HardDelete(t, &domain.Entitlement{}, "kindergarten_id=?", id)
		h.HardDelete(t, &domain.AdminRolePermission{}, "role_id IN (SELECT id FROM admin_roles WHERE kindergarten_id=?)", id)
		h.HardDelete(t, &domain.UserAdminRole{}, "kindergarten_id=?", id)
		h.HardDelete(t, &domain.AdminRole{}, "kindergarten_id=?", id)
		h.HardDelete(t, &domain.UserRole{}, "kindergarten_id=?", id)
		h.HardDelete(t, &domain.User{}, "id=? AND phone=?", role.UserID, body["phone"])
		h.HardDelete(t, &domain.Kindergarten{}, "id=?", id)
	})
	require.True(t, result.MustChangePassword)
	require.NotEmpty(t, result.PublicCode)
	require.NotContains(t, string(res.Body), body["admin_password"])
	var kg domain.Kindergarten
	require.NoError(t, h.DB.First(&kg, id).Error)
	require.Equal(t, domain.AppChannelDedicated, kg.AppChannel)
	require.Equal(t, 409, h.PostJSONWithToken(t, url, token, body).Status)
	// A conflicting phone makes a good positive control: a valid body gets
	// through validation and reaches the uniqueness check without a new write.
	delete(body, "app_channel")
	require.Equal(t, 409, h.PostJSONWithToken(t, url, token, body).Status)
	raw, err := json.Marshal(body)
	require.NoError(t, err)
	for _, prefix := range []string{
		`"app_channel":"dedicated","app_channel":"shared",`,
		`"APP_CHANNEL":"dedicated",`,
		`"app_channel":null,`,
		`"app_channel":"",`,
		`"app_channel":"group",`,
		`"app_id":"not-allowed",`,
		`"teacher":{"name":"not-allowed"},`,
		`"name":"another",`,
	} {
		res := h.Do(t, http.MethodPost, url, token, []byte("{"+prefix+string(raw[1:])))
		require.Equal(t, http.StatusUnprocessableEntity, res.Status, prefix)
	}
	require.Equal(t, 422, h.Do(t, http.MethodPost, url, token, append(raw, '{', '}')).Status)
	require.Equal(t, 422, h.PostJSONWithToken(t, url+"?app_channel=dedicated", token, body).Status)
	return &kg
}

func TestDedicatedPlatformOnboardThroughOpeningAndClose(t *testing.T) {
	h := authharness.New(t)
	platform, op := loginDMPPlatform(t, h)
	lab := newDMPLab(t, h)
	kg := newPlatformGarden(t, lab, platform)
	g := &dmpGarden{dmpLab: lab, kg: kg}
	path := fmt.Sprintf("/api/v1/platform/kindergartens/%d/miniapps", kg.ID)
	const local = "/api/v1/admin/kindergarten/miniapps"
	admin := adminSupportToken(t, h, kg.ID)
	state := func(ready bool) {
		t.Helper()
		res := h.Get(t, local, admin)
		require.Equal(t, 200, res.Status)
		var view service.GardenPair
		res.DecodeData(t, &view)
		require.Equal(t, ready, view.Teacher.Available)
		require.Equal(t, ready, view.Parent.Available)
		for _, key := range []string{"app_id", "revision", "fingerprint", "credential", "review_ref"} {
			require.NotContains(t, string(res.Body), key)
		}
		var count int64
		require.NoError(t, h.DB.Model(&domain.Client{}).Where("scope_kind=? AND scope_id=? AND status=?", domain.ClientScopeKindergarten, kg.ID, domain.ClientStatusEnabled).Count(&count).Error)
		if ready {
			require.EqualValues(t, 2, count)
		} else {
			require.Zero(t, count)
		}
	}
	state(false)
	app := func(n uint64, name string) service.AppRegistration {
		return service.AppRegistration{AppID: fmt.Sprintf("wx%016x", kg.ID*2+n), Name: name}
	}
	a, b := app(0, "星园老师"), app(1, "星园家长")
	register := service.PairRegistration{Teacher: a, Parent: b, Reason: "新园接入"}
	rejected := register
	rejected.Parent = rejected.Teacher
	require.Equal(t, 422, h.PutJSONWithToken(t, path, platform, rejected).Status)
	res := h.PutJSONWithToken(t, path, platform, register)
	require.Equal(t, 200, res.Status)
	res.DecodeData(t, &g.pair)
	require.EqualValues(t, 1, g.pair.Revision)
	state(false)
	act := func(action, role, version string, status int) {
		t.Helper()
		body := map[string]any{"revision": g.pair.Revision, "action": action, "reason": "合成验证"}
		if role != "" {
			body["role"] = role
		}
		if version != "" {
			body["release_version"] = version
		}
		res := h.PostJSONWithToken(t, path+"/actions", platform, body)
		require.Equal(t, status, res.Status, "%s %s: %d", action, role, res.EnvelopeCode(t))
		after, err := lab.pairs.Detail(context.Background(), kg.ID)
		require.NoError(t, err)
		if status == 200 {
			require.Equal(t, g.pair.Revision+1, after.Revision)
		} else {
			require.Equal(t, g.pair.Revision, after.Revision)
		}
		g.pair = after
	}
	act("open", "", "", 409)
	act("verify", "teacher", "", 503)
	now := time.Now().UTC().Add(-time.Hour)
	brand := strings.Repeat("f", 64)
	lab.write(fmt.Sprintf("brand-%d-b1", kg.ID), issuance.Brand{KindergartenID: kg.ID, Environment: "staging", Teacher: a.AppID, Parent: b.AppID, BrandVersion: "b1", BrandSHA256: brand})
	left, right := fmt.Sprintf("%064x", kg.ID*2), fmt.Sprintf("%064x", kg.ID*2+1)
	for _, row := range []struct {
		app, peer   service.AppRegistration
		role, build string
	}{{a, b, "teacher", left}, {b, a, "parent", right}} {
		id := row.app.AppID
		lab.keys[id] = auth.WeChatTarget{AppID: id, Role: row.role, Version: 1, Fingerprint: strings.Repeat("a", 64)}
		act("verify", row.role, "", 200)
		lab.write(id+".1", issuance.Receipt{Target: issuance.Target{KindergartenID: kg.ID, AppID: id, PeerID: row.peer.AppID, Role: row.role, Name: row.app.Name}, Environment: "staging", ReleaseVersion: "1", BrandVersion: "b1", BrandSHA256: brand, BuildSHA256: row.build, ReviewRef: "fixture", PublishedAt: now})
	}
	act("release", "teacher", "1", 200)
	act("open", "", "", 409)
	state(false)
	act("release", "parent", "1", 409) // no compatibility evidence yet
	lab.write("compat-"+left+"-"+right, issuance.Compatibility{KindergartenID: kg.ID, Environment: "staging", TeacherBuild: left, ParentBuild: right, CheckedAt: now.Add(time.Minute), EvidenceRef: "fixture", Compatible: true})
	act("release", "parent", "1", 200)
	state(false)
	act("open", "", "", 200)
	state(true)
	sessions := map[string]*service.LoginResult{}
	for _, role := range []string{"teacher", "parent"} {
		oid := uniqueOpenID("onboard")
		member := seedMember(t, h, g.app(role), oid, memberRole{role, kg})
		g.member(member.ID, role, "13800000773")
		sessions[role] = g.login(role, oid)
	}
	act("rollback", "teacher", "0", 409)
	state(true)
	act("close", "", "", 200)
	state(false)
	for _, login := range sessions {
		require.Equal(t, 401, refreshRequest(t, h, login.RefreshToken).Status)
	}
	assertRowCount(t, h, &domain.PlatformOperationLog{}, 3, "kindergarten_id=? AND operator=? AND module='miniapps' AND action='open'", kg.ID, op)
	assertRowCount(t, h, &domain.PlatformOperationLog{}, 1, "kindergarten_id=? AND operator=? AND module='miniapps' AND action='close'", kg.ID, op)
}
