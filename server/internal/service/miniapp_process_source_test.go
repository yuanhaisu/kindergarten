package service_test

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

const pairSourceFaultEnv = "KDG_PAIR_SOURCE_FAULT"

// Install this only in the selected child. Returning a query error keeps
// the connection pool, the rest of MySQL and the shared Redis cache live.
func registerSourceFault(h *authharness.Harness) {
	flag := os.Getenv(pairSourceFaultEnv)
	if flag == "" {
		return
	}
	err := h.DB.Callback().Query().Before("gorm:query").Register("test:pair_source", func(tx *gorm.DB) {
		if tx.Statement.Table != "miniapp_pairs" {
			return
		}
		if _, err := os.Stat(flag); err == nil {
			// GORM propagates the callback failure through tx.Error.
			_ = tx.AddError(errors.New("synthetic pair source unavailable"))
		}
	})
	if err != nil {
		panic(err)
	}
}

// TC-DMP-0016. Only the reader loses access to the authoritative pair
// records. The independent writer can still revoke grants during the outage.
func TestPairProcessSourceOutage(t *testing.T) {
	t.Run("A", func(t *testing.T) { checkSourceOutage(t, false) })
	t.Run("B", func(t *testing.T) { checkSourceOutage(t, true) })
}

func checkSourceOutage(t *testing.T, reverse bool) {
	writer, reader, a, b := processGardens(t, reverse)
	writer.open(a, "a", "b")
	reader.stop()
	fault := filepath.Join(t.TempDir(), "unavailable")
	t.Setenv(pairSourceFaultEnv, fault)
	reader = startPairProcess(t, a.h, reader.boot)

	type warmGarden struct {
		d        *delivery
		sessions map[string]service.LoginResult
		spares   map[string]service.LoginResult
		task     domain.ParentTask
		mark     domain.TaskReadMark
	}
	var gardens []warmGarden
	roles := []string{"teacher", "parent"}
	reused := false
	for _, d := range []*delivery{a, b} {
		sessions := processProfiles(writer, reader, d)
		task := processTask(writer, reader, d, sessions["parent"])
		spares := map[string]service.LoginResult{}
		for _, role := range roles {
			spares[role] = writer.login(d, role, 200)
			require.True(t, spares[role].RefreshToken != "" && sessions[role].RefreshToken != spares[role].RefreshToken)
			reader.access(spares[role], 200)
			reader.cached(sessions[role], 1)
			reader.persistentProfile(sessions[role], 200, reused)
			reused = true
		}
		gardens = append(gardens, warmGarden{d, sessions, spares, task, processMark(d, task, sessions["parent"])})
	}
	beforeA, beforeB := processAudit(a), processAudit(b)
	// Refresh tokens are one-shot, so use separate sessions for outage
	// attempts and reserve the warm sessions for recovery checks.
	require.NoError(t, os.WriteFile(fault, nil, 0600))
	for _, g := range gardens {
		for _, role := range roles {
			login := g.sessions[role]
			reader.persistentProfile(login, 503, true)
			reader.rename(login, "故障期间写入", 503)
			reader.refresh(g.spares[role], 503)
			reader.login(g.d, role, 503)
			writer.signedProfile(login, role)
			writer.cached(login, 1)
		}
		reader.receipt(g.task, g.sessions["parent"], 503)
		require.Equal(t, g.mark, processMark(g.d, g.task, g.sessions["parent"]))
		writer.snapshot(g.d)
	}
	writer.action(a, "suspend", "parent", 200)
	writer.action(a, "resume", "parent", 200)
	reader.persistentProfile(gardens[0].sessions["parent"], 503, true)
	require.NoError(t, os.Remove(fault))

	for _, g := range gardens {
		reader.snapshot(g.d)
		for _, role := range roles {
			login := g.sessions[role]
			if g.d == a && role == "parent" {
				reader.persistentProfile(login, 401, true)
				reader.revoked(login)
				reader.receipt(g.task, login, 401)
				login = reader.login(g.d, role, 200)
			}
			reader.signedProfile(login, role)
			reader.cached(login, 1)
			writer.signedProfile(reader.refresh(login, 200), role)
		}
		require.Equal(t, g.mark, processMark(g.d, g.task, g.sessions["parent"]))
	}
	assertProcessAudit(a, beforeA, nil, []string{"suspend/parent", "resume/parent"})
	require.Equal(t, beforeB, processAudit(b))
}

// TC-DMP-0001. Register the second garden only after the first has
// active users. Restart both processes before publishing the second pair.
func TestPairProcessSourceSecondGarden(t *testing.T) {
	t.Run("A_then_B", func(t *testing.T) { checkSecondGarden(t, false) })
	t.Run("B_then_A", func(t *testing.T) { checkSecondGarden(t, true) })
}

func checkSecondGarden(t *testing.T, reverse bool) {
	writer, reader, first, second := newProcessGardens(t, reverse)
	writer.register(first, writer.boot.Keys)
	writer.open(first, "a", "b")
	firstSessions := processProfiles(writer, reader, first)
	firstTask := processTask(writer, reader, first, firstSessions["parent"])
	before := processAudit(first)

	// Use distinguishable names, so a garden reading its peer's view
	// cannot pass when both pairs eventually have the same availability.
	r := registration(second.kg.ID)
	r.Teacher.Name, r.Parent.Name = "杏花园丁", "杏花家长"
	writer.call("PUT", pairPath(second.kg.ID), writer.platform, r, 200, &second.pair)
	require.Equal(t, uint64(1), second.pair.Revision)
	require.Equal(t, r.Teacher, second.pair.Teacher.AppRegistration)
	require.Equal(t, r.Parent, second.pair.Parent.AppRegistration)
	writePairKey(t, writer.boot.Keys, r.Teacher.AppID, "teacher", 1)
	writePairKey(t, writer.boot.Keys, r.Parent.AppID, "parent", 1)
	writer.stop()
	reader.stop()
	writer = startPairProcess(t, first.h, writer.boot)
	reader = startPairProcess(t, first.h, reader.boot)
	for _, p := range []*pairProcess{writer, reader} {
		p.platformViews(first, second)
		p.closed(second)
		for _, role := range []string{"teacher", "parent"} {
			p.signedProfile(firstSessions[role], role)
		}
	}
	reader.open(second, "c", "d")
	secondSessions := processProfiles(reader, writer, second)
	secondTask := processTask(reader, writer, second, secondSessions["parent"])
	for _, p := range []*pairProcess{writer, reader} {
		p.platformViews(first, second)
	}
	for _, g := range []struct {
		d        *delivery
		sessions map[string]service.LoginResult
		task     domain.ParentTask
	}{{first, firstSessions, firstTask}, {second, secondSessions, secondTask}} {
		writer.target(g.d, "1", 200)
		reader.receipt(g.task, g.sessions["parent"], 200)
		for _, role := range []string{"teacher", "parent"} {
			old := g.sessions[role]
			writer.signedProfile(old, role)
			fresh := reader.refresh(old, 200)
			writer.signedProfile(fresh, role)
			writer.signedProfile(reader.login(g.d, role, 200), role)
			prior, err := auth.ParseAccess(g.d.h.Secret, old.Token)
			require.NoError(t, err)
			current, err := auth.ParseAccess(g.d.h.Secret, fresh.Token)
			require.NoError(t, err)
			require.NotZero(t, prior.IdentityID)
			require.Equal(t, prior.IdentityID, current.IdentityID)
			require.NotNil(t, prior.Dedicated)
			require.Equal(t, prior.Dedicated, current.Dedicated)
		}
	}
	require.Equal(t, before, processAudit(first))
}

func gardenAdmin(d *delivery) string {
	d.t.Helper()
	token, err := auth.SignAccess(d.h.Secret, "990001", []string{"admin"}, d.kg.ID, time.Hour)
	require.NoError(d.t, err)
	return token
}

const gardenAppsPath = "/admin/kindergarten/miniapps"

func (p *pairProcess) platformViews(a, b *delivery) {
	t := p.t
	t.Helper()
	var page struct{ List []json.RawMessage }
	p.call("GET", "/platform/kindergartens?keyword="+url.QueryEscape(a.kg.Name), p.platform, nil, 200, &page)
	for _, d := range []*delivery{a, b} {
		var matches int
		for _, raw := range page.List {
			var row service.PlatformKindergartenRow
			require.NoError(t, json.Unmarshal(raw, &row))
			if row.ID != d.kg.ID {
				continue
			}
			matches++
			require.Equal(t, domain.AppChannelDedicated, row.AppChannel)
			require.True(t, row.PairRegistered)
			require.Equal(t, d.pair.BusinessOpen, row.BusinessOpen)
			for _, private := range []string{
				a.pair.Teacher.AppID, a.pair.Parent.AppID, b.pair.Teacher.AppID, b.pair.Parent.AppID,
				"app_id", "credential", "verified_at", "review_ref", "release_version",
				"build_sha256", "brand_version", "rollback_version",
			} {
				require.False(t, bytes.Contains(raw, []byte(private)), "pair details in garden list")
			}
		}
		require.Equal(t, 1, matches)
		var raw json.RawMessage
		p.call("GET", pairPath(d.kg.ID), p.platform, nil, 200, &raw)
		var detail service.PairDetail
		decoder := json.NewDecoder(bytes.NewReader(raw))
		decoder.DisallowUnknownFields()
		require.NoError(t, decoder.Decode(&detail))
		require.Equal(t, d.pair, detail)
		// The detail view must agree with the independently published
		// receipts for both applications.
		reg := registration(d.kg.ID)
		require.Equal(t, reg.Teacher.AppID, detail.Teacher.AppID)
		require.Equal(t, reg.Parent.AppID, detail.Parent.AppID)
		for role, app := range map[string]*service.AppDetail{"teacher": detail.Teacher, "parent": detail.Parent} {
			require.False(t, app.Suspended)
			require.Empty(t, app.RollbackVersion)
			require.Equal(t, d.pair.BusinessOpen, app.Verified)
			require.Equal(t, d.pair.BusinessOpen, app.VerifiedAt != nil)
			r, published := d.receipts[role+"1"]
			require.Equal(t, d.pair.BusinessOpen, published)
			if published {
				require.False(t, app.VerifiedAt.IsZero())
				require.Equal(t, d.kg.ID, r.KindergartenID)
				require.Equal(t, role, r.Role)
				require.Equal(t, r.AppID, app.AppID)
			}
			require.Equal(t, r.ReleaseVersion, app.ReleaseVersion)
			require.Equal(t, r.ReviewRef, app.ReviewRef)
			require.Equal(t, r.BrandVersion, app.BrandVersion)
			require.Equal(t, r.BuildSHA256, app.BuildSHA256)
		}
		var view map[string]any
		p.call("GET", gardenAppsPath, gardenAdmin(d), nil, 200, &view)
		require.Equal(t, map[string]any{
			"teacher": map[string]any{"name": d.pair.Teacher.Name, "available": d.pair.BusinessOpen},
			"parent":  map[string]any{"name": d.pair.Parent.Name, "available": d.pair.BusinessOpen},
		}, view)
	}
}

// TC-DMP-0006. Exercise the live admin and miniapp sessions from both
// gardens against the same platform endpoints as an authorized operator.
func TestPairProcessSourcePlatformScope(t *testing.T) {
	t.Run("target_A", func(t *testing.T) { checkPlatformScope(t, false) })
	t.Run("target_B", func(t *testing.T) { checkPlatformScope(t, true) })
}

func checkPlatformScope(t *testing.T, reverse bool) {
	writer, reader, a, b := processGardens(t, reverse)
	writer.open(a, "a", "b")
	beforeA, beforeB := processAudit(a), processAudit(b)
	path := pairPath(a.kg.ID)
	writer.platformViews(a, b)
	for _, origin := range []*delivery{a, b} {
		other := a
		if origin == a {
			other = b
		}
		admin := gardenAdmin(origin)
		reader.call("GET", fmt.Sprintf("%s?kindergarten_id=%d", gardenAppsPath, other.kg.ID), admin, nil, 403, nil)
		teacher, parent := writer.login(origin, "teacher", 200), writer.login(origin, "parent", 200)
		reader.access(teacher, 200)
		reader.access(parent, 200)
		for _, credential := range []string{admin, teacher.Token, parent.Token} {
			denied := func(method, endpoint string, body any) {
				t.Helper()
				reader.call(method, endpoint, credential, body, 401, nil)
				// Re-read after every denial, so even a transient revision
				// bump followed by another action is observable.
				writer.snapshot(a)
				writer.snapshot(b)
			}
			denied("GET", "/platform/kindergartens", nil)
			denied("GET", path, nil)
			denied("PUT", path, registration(a.kg.ID))
			for _, action := range []string{"open", "close", "verify", "release", "suspend", "resume", "rollback"} {
				roles := []string{"teacher", "parent"}
				if action == "open" || action == "close" {
					roles = []string{""}
				}
				for _, role := range roles {
					body := map[string]any{"action": action, "revision": a.pair.Revision, "reason": "合成测试"}
					if role != "" {
						body["role"] = role
					}
					if action == "release" || action == "rollback" {
						body["release_version"] = "1"
					}
					denied("POST", path+"/actions", body)
				}
			}
		}
		reader.access(teacher, 200)
		reader.access(parent, 200)
	}
	require.Equal(t, beforeA, processAudit(a))
	require.Equal(t, beforeB, processAudit(b))
	// No rollback candidate exists. Check the failure and the two valid
	// operations using the real platform identity and server-side reasons.
	writer.actionAt(a, "rollback", "teacher", "1", 409)
	writer.action(a, "suspend", "teacher", 200)
	reader.action(a, "resume", "teacher", 200)
	assertProcessAudit(a, beforeA, []string{"rollback/teacher"}, []string{"suspend/teacher", "resume/teacher"})
	rows := processAudit(a)[len(beforeA):]
	for i, reason := range []string{"回退应用版本", "紧急停用应用", "重新启用应用"} {
		var detail struct{ Reason string }
		require.NoError(t, json.Unmarshal([]byte(rows[i].Detail), &detail))
		require.Equal(t, reason, detail.Reason)
		require.Equal(t, "kindergarten", rows[i].TargetType)
	}
	require.Equal(t, beforeB, processAudit(b))
	writer.platformViews(a, b)
}

// TC-DMP-0008. A new process may have a syntactically valid but rejected
// credential. Also cover rejection of the key that was already approved.
func TestPairProcessSourceCredential(t *testing.T) {
	for _, role := range []string{"teacher", "parent"} {
		t.Run("A_"+role, func(t *testing.T) { checkSourceCredential(t, false, role) })
		t.Run("B_"+role, func(t *testing.T) { checkSourceCredential(t, true, role) })
	}
}

// This client and its bound parent exist only in this isolated test.
// Its AppID must never be used to serve a dedicated application.
func sharedParentFixture(d *delivery, cfg *pairBoot) uint64 {
	t, h := d.t, d.h
	t.Helper()
	cfg.SharedParent = fmt.Sprintf("test-pair-parent-%d", d.kg.ID)
	create := func(row any) {
		require.NoError(t, h.DB.Create(row).Error)
		t.Cleanup(func() { require.NoError(t, h.DB.Unscoped().Delete(row).Error) })
	}
	create(&domain.Client{AppID: cfg.SharedParent, Role: "parent", ScopeKind: domain.ClientScopeShared, Status: domain.ClientStatusEnabled})
	kg := &domain.Kindergarten{Name: "共享对照园", AppChannel: domain.AppChannelShared, Status: domain.KindergartenStatusActive}
	create(kg)
	u := &domain.User{}
	create(u)
	create(&domain.UserIdentity{UserID: u.ID, AppID: cfg.SharedParent, OpenID: "member-" + cfg.SharedParent})
	create(&domain.UserRole{UserID: u.ID, KindergartenID: &kg.ID, Role: "parent"})
	create(&domain.ParentProfile{UserID: u.ID, KindergartenID: kg.ID, RealName: "家长", Status: 1})
	t.Cleanup(func() {
		h.HardDelete(t, &domain.OperationLog{}, "user_id=? AND kindergarten_id=? AND module='auth'", u.ID, kg.ID)
	})
	return kg.ID
}

func (p *pairProcess) sharedParent(h *authharness.Harness, kgID uint64) service.LoginResult {
	p.t.Helper()
	var login service.LoginResult
	body := map[string]string{"app_id": p.boot.SharedParent, "role": "parent", "code": "pair-canary-shared"}
	p.call("POST", "/auth/login/wechat", "", body, 200, &login)
	claims, err := auth.ParseAccess(h.Secret, login.Token)
	require.NoError(p.t, err)
	require.Nil(p.t, claims.Dedicated)
	require.Equal(p.t, p.boot.SharedParent, claims.AppID)
	require.NotNil(p.t, login.User)
	require.Len(p.t, login.User.Roles, 1)
	require.Equal(p.t, &kgID, login.User.Roles[0].KindergartenID)
	require.Equal(p.t, "parent", login.User.Roles[0].Role)
	p.access(login, 200)
	return login
}

func checkSourceCredential(t *testing.T, reverse bool, role string) {
	writer, reader, a, b := processGardens(t, reverse)
	writer.open(a, "a", "b")
	control := processControl(writer, reader, b)
	id, peer := a.pair.Teacher.AppID, "parent"
	if role == "parent" {
		id, peer = a.pair.Parent.AppID, "teacher"
	}
	old, spare := writer.login(a, role, 200), writer.login(a, role, 200)
	other := writer.login(a, peer, 200)
	reader.cached(old, 1)
	reader.stop()
	cfg := reader.boot
	sharedID := sharedParentFixture(a, &cfg)
	cfg.Keys = t.TempDir()
	require.NoError(t, os.Chmod(cfg.Keys, 0700))
	for _, d := range []*delivery{a, b} {
		writePairKey(t, cfg.Keys, d.pair.Teacher.AppID, "teacher", 1)
		writePairKey(t, cfg.Keys, d.pair.Parent.AppID, "parent", 1)
	}
	writePairKey(t, cfg.Keys, id, role, 2)
	reader = startPairProcess(t, a.h, cfg)
	reader.nextFault = "rejected"
	reader.action(a, "verify", role, 503)
	reader.login(a, role, 503)
	reader.access(old, 503)
	reader.refresh(writer.login(a, role, 200), 503)
	reader.access(other, 200)
	control(reader)
	// A rejected candidate cannot revoke a different active credential.
	writer.snapshot(a)
	writer.cached(old, 1)
	writer.access(old, 200)
	shared := reader.sharedParent(a.h, sharedID)
	reader.stop()

	// Rejection of the approved key is different: its revocation must
	// persist across processes even when they still have a warm token.
	cfg.Keys = writer.boot.Keys
	reader = startPairProcess(t, a.h, cfg)
	reader.nextFault = "rejected"
	reader.action(a, "verify", role, 503)
	var revoked service.PairDetail
	writer.call("GET", pairPath(a.kg.ID), writer.platform, nil, 200, &revoked)
	require.Equal(t, a.pair.Revision+1, revoked.Revision)
	require.True(t, revoked.BusinessOpen)
	bad, good := revoked.Teacher, revoked.Parent
	if role == "parent" {
		bad, good = revoked.Parent, revoked.Teacher
	}
	require.False(t, bad.Verified)
	require.Nil(t, bad.VerifiedAt)
	require.True(t, good.Verified)
	a.pair = revoked
	for _, p := range []*pairProcess{writer, reader} {
		p.snapshot(a)
		p.login(a, role, 403)
		p.access(old, 401)
		p.access(other, 200)
		p.cached(other, 1)
		control(p)
	}
	writer.revoked(old)
	reader.refresh(shared, 200)
	reader.sharedParent(a.h, sharedID)
	writer.action(a, "verify", role, 409)
	writePairKey(t, cfg.Keys, id, role, 3)
	reader.action(a, "verify", role, 200)
	writer.snapshot(a)
	writer.revoked(spare)
	fresh := writer.login(a, role, 200)
	reader.cached(fresh, 3)
	reader.access(other, 200)
	control(writer)
}
