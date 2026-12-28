package authharness_test

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/stretchr/testify/require"
	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/issuance"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Synthetic delivery records for an isolated database, never WeChat evidence.
type dmpKeys map[string]auth.WeChatTarget

func (k dmpKeys) VerifyDedicated(_ context.Context, id, role string) (auth.WeChatTarget, error) {
	v, ok := k[id]
	if !ok || v.Role != role {
		return auth.WeChatTarget{}, auth.ErrDedicatedWeChatUnavailable
	}
	return v, nil
}
func (k dmpKeys) DedicatedReady(target auth.WeChatTarget) bool {
	return target.AppID != "" && k[target.AppID] == target
}

type dmpLab struct {
	t         *testing.T
	h         *authharness.Harness
	keys      dmpKeys
	directory string
	pairs     *service.PairService
}
type dmpGarden struct {
	*dmpLab
	kg   *domain.Kindergarten
	pair service.PairDetail
}

func newDMPLab(t *testing.T, h *authharness.Harness) *dmpLab {
	t.Helper()
	lab := &dmpLab{t: t, h: h, keys: dmpKeys{}, directory: t.TempDir()}
	lab.pairs = service.NewPairService(h.DB).WithDelivery(lab.keys, issuance.Catalog{Directory: lab.directory, Environment: "staging"})
	h.Auth.SetDedicatedPairs(lab.pairs)
	return lab
}
func (l *dmpLab) write(name string, data any) {
	b, err := json.Marshal(data)
	require.NoError(l.t, err)
	require.NoError(l.t, os.WriteFile(filepath.Join(l.directory, name+".json"), b, 0600))
}
func (l *dmpLab) open() *dmpGarden {
	t, h := l.t, l.h
	t.Helper()
	kg := seedKindergartenWithChannel(t, h, "验收专属园", domain.AppChannelDedicated)
	t.Cleanup(func() {
		require.NoError(t, h.DB.Exec("DELETE FROM miniapp_bindings WHERE kindergarten_id=?", kg.ID).Error)
		require.NoError(t, h.DB.Exec("DELETE FROM miniapp_consents WHERE kindergarten_id=?", kg.ID).Error)
		h.HardDelete(t, &domain.OperationLog{}, "kindergarten_id=? AND module=? AND action IN ?", kg.ID, "auth", []string{"bind_parent_phone", "bind_invite"})
		require.NoError(t, h.DB.Exec("DELETE FROM miniapp_pairs WHERE kindergarten_id=?", kg.ID).Error)
		h.HardDelete(t, &domain.Client{}, "scope_kind=? AND scope_id=?", domain.ClientScopeKindergarten, kg.ID)
		h.HardDelete(t, &domain.PlatformOperationLog{}, "kindergarten_id=? AND module=?", kg.ID, "miniapps")
	})
	a := service.AppRegistration{AppID: fmt.Sprintf("wx%016x", kg.ID*2), Name: "老师端"}
	b := service.AppRegistration{AppID: fmt.Sprintf("wx%016x", kg.ID*2+1), Name: "家长端"}
	p, err := l.pairs.Register(context.Background(), kg.ID, service.PairRegistration{Teacher: a, Parent: b, Reason: "合成验证"}, "lab")
	require.NoError(t, err)
	g := &dmpGarden{dmpLab: l, kg: kg, pair: p}
	now := time.Now().UTC().Add(-time.Hour)
	brand := strings.Repeat("f", 64)
	l.write(fmt.Sprintf("brand-%d-b1", kg.ID), issuance.Brand{KindergartenID: kg.ID, Environment: "staging", Teacher: a.AppID, Parent: b.AppID, BrandVersion: "b1", BrandSHA256: brand})
	left, right := fmt.Sprintf("%064x", kg.ID*2), fmt.Sprintf("%064x", kg.ID*2+1)
	for _, row := range []struct {
		app, peer   service.AppRegistration
		role, build string
	}{{a, b, "teacher", left}, {b, a, "parent", right}} {
		id := row.app.AppID
		l.keys[id] = auth.WeChatTarget{AppID: id, Role: row.role, Version: 1, Fingerprint: strings.Repeat("a", 64)}
		g.act("verify", row.role, "")
		l.write(id+".1", issuance.Receipt{Target: issuance.Target{KindergartenID: kg.ID, AppID: id, PeerID: row.peer.AppID, Role: row.role, Name: row.app.Name}, Environment: "staging", ReleaseVersion: "1", BrandVersion: "b1", BrandSHA256: brand, BuildSHA256: row.build, ReviewRef: "fixture", PublishedAt: now})
	}
	l.write("compat-"+left+"-"+right, issuance.Compatibility{KindergartenID: kg.ID, Environment: "staging", TeacherBuild: left, ParentBuild: right, CheckedAt: now.Add(time.Minute), EvidenceRef: "fixture", Compatible: true})
	g.act("release", "teacher", "1")
	g.act("release", "parent", "1")
	g.act("open", "", "")
	return g
}
func (g *dmpGarden) act(action, role, version string) {
	p, err := g.pairs.Apply(context.Background(), g.kg.ID, service.PairAction{Revision: g.pair.Revision, Action: action, Role: role, ReleaseVersion: version, Reason: "合成验证"}, "lab")
	require.NoError(g.t, err)
	g.pair = p
}
func (g *dmpGarden) app(role string) string {
	if role == "teacher" {
		return g.pair.Teacher.AppID
	}
	return g.pair.Parent.AppID
}
func (g *dmpGarden) member(uid uint64, role, phone string) *domain.DedicatedContact {
	t, h := g.t, g.h
	t.Helper()
	c := &domain.DedicatedContact{KindergartenID: g.kg.ID, UserID: uid, Phone: phone, Role: role, AuthVersion: 1, Active: true, Confirmed: true}
	require.NoError(t, h.DB.Create(c).Error)
	t.Cleanup(func() { h.HardDelete(t, &domain.DedicatedContact{}, "id=?", c.ID) })
	if role == "parent" {
		p := &domain.ParentProfile{UserID: uid, KindergartenID: g.kg.ID, RealName: "家长", Status: 1}
		require.NoError(t, h.DB.Create(p).Error)
		t.Cleanup(func() { h.HardDelete(t, p, "id=?", p.ID) })
		seedSupportChild(t, h, g.kg, uid, "测试孩子")
	} else {
		p := &domain.TeacherProfile{UserID: uid, KindergartenID: g.kg.ID, RealName: "老师", Status: 1, JoinDate: time.Now()}
		require.NoError(t, h.DB.Create(p).Error)
		t.Cleanup(func() { h.HardDelete(t, p, "id=?", p.ID) })
	}
	return c
}
func (g *dmpGarden) credentials(role, openID string) map[string]any {
	app, code := g.app(role), uniqueCode("login")
	g.h.WeChat.StubAppSession(app, code, openID)
	return map[string]any{"app_id": app, "role": role, "code": code, "kindergarten_id": g.kg.ID, "release_version": "1"}
}
func (g *dmpGarden) login(role, openID string) *service.LoginResult {
	g.t.Helper()
	res := g.h.PostJSON(g.t, "/api/v1/auth/login/wechat", g.credentials(role, openID))
	require.Equal(g.t, 200, res.Status, string(res.Body))
	var login service.LoginResult
	res.DecodeData(g.t, &login)
	return &login
}
