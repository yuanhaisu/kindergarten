package service_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/issuance"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
	"kindergarten-server/pkg/log"
)

// Each subprocess has its own connection pool and credentials. The parent
// keeps only the test database, synthetic release records and fake Redis alive.
type pairBoot struct {
	Keys, Releases, Redis, Shared, SharedParent string
	Environment                                 string
}

type pairRequest struct {
	Method, Path, Bearer string
	Persistent           bool
	CacheVersion         uint64
	Body                 json.RawMessage
	Fault                string
}

type pairProcess struct {
	t           *testing.T
	boot        pairBoot
	send        *json.Encoder
	recv        *json.Decoder
	stop        func()
	platform    string
	nextFault   string
	duringToken func()
}

func startPairProcess(t *testing.T, h *authharness.Harness, cfg pairBoot) *pairProcess {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	t.Cleanup(cancel)
	exe, err := os.Executable()
	require.NoError(t, err)
	cmd := exec.CommandContext(ctx, exe, "-test.run=^TestPairProcessRestart$")
	cmd.Env = append(os.Environ(), "KDG_PAIR_WORKER=1", authharness.RequireDBEnv+"=true")
	var logs bytes.Buffer
	cmd.Stderr = &logs
	in, err := cmd.StdinPipe()
	require.NoError(t, err)
	out, err := cmd.StdoutPipe()
	require.NoError(t, err)
	require.NoError(t, cmd.Start())
	stop := sync.OnceFunc(func() {
		_ = in.Close()
		if err := cmd.Wait(); err != nil {
			t.Errorf("pair subprocess failed: %v", err)
		}
		if pairLeak(logs.Bytes()) {
			t.Error("synthetic credential in application logs")
		}
	})
	t.Cleanup(stop)
	platform, err := auth.SignPlatformAccess(h.PlatformSecret, "pair-check", time.Hour)
	require.NoError(t, err)
	p := &pairProcess{t: t, boot: cfg, send: json.NewEncoder(in), recv: json.NewDecoder(out), stop: stop, platform: platform}
	require.NoError(t, p.send.Encode(cfg))
	return p
}

// Installed only in a single-test subprocess. Never delegate to a network transport.
type pairTransport struct {
	fault string
	calls int
	hold  func()
}

func (w *pairTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	w.calls++
	q := r.URL.Query()
	id := q.Get("appid")
	if r.URL.Host != "api.weixin.qq.com" || !strings.HasPrefix(q.Get("secret"), "pair-canary-"+id+"-") {
		return nil, fmt.Errorf("unexpected synthetic WeChat request")
	}
	fault := w.fault
	w.fault = ""
	if fault == "timeout" {
		<-r.Context().Done() // Real net/http client timeout, no synthetic timeout error.
		return nil, r.Context().Err()
	}
	var data string
	switch r.URL.Path {
	case "/cgi-bin/token":
		if fault == "hold" {
			w.hold()
		}
		data = fmt.Sprintf("{\"access_token\":\"ticket-%s\",\"expires_in\":7200}", q.Get("secret"))
	case "/sns/jscode2session":
		data = fmt.Sprintf("{\"openid\":\"member-%s\"}", id)
	default:
		return nil, fmt.Errorf("unknown synthetic WeChat endpoint")
	}
	if fault == "upstream" || fault == "rejected" || fault == "invalid-code" {
		code := -1 // A busy provider does not repudiate a working credential.
		switch fault {
		case "rejected":
			code = 40001
		case "invalid-code":
			code = 40029
		}
		data = fmt.Sprintf("{\"errcode\":%d,\"errmsg\":%q}", code, r.URL.String()+" pair-canary-upstream")
	}
	return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(data))}, nil
}

func pairLeak(data []byte) bool {
	return bytes.Contains(data, []byte("pair-canary")) || bytes.Contains(data, []byte("api.weixin.qq.com"))
}

func servePairProcess(t *testing.T) {
	// The pipe carries only test requests/replies. Keep application logs
	// separate and check them without echoing a failed request or token.
	send, recv := json.NewEncoder(os.Stdout), json.NewDecoder(os.Stdin)
	os.Stdout = os.Stderr
	log.Init("debug", true)
	var cfg pairBoot
	require.NoError(t, recv.Decode(&cfg))
	if cfg.Environment == "" {
		cfg.Environment = "staging"
	}
	require.Equal(t, "staging", cfg.Environment)
	h := authharness.New(t)
	wire := &pairTransport{hold: func() {
		require.NoError(t, send.Encode("waiting"))
		var signal string
		require.NoError(t, recv.Decode(&signal))
		require.Equal(t, "continue", signal)
	}}
	http.DefaultTransport = wire
	cache := redis.NewClient(&redis.Options{Addr: cfg.Redis, Protocol: 2, DisableIdentity: true, MaxRetries: -1})
	t.Cleanup(func() { _ = cache.Close() })
	wx := auth.NewWeChatClient(cfg.Shared, "pair-canary-"+cfg.Shared+"-1",
		cfg.SharedParent, "pair-canary-"+cfg.SharedParent+"-1", "trial", cache).WithDedicated(cfg.Keys, cfg.Environment)
	*h.Pairs = *h.Pairs.WithDelivery(wx, issuance.Catalog{Directory: cfg.Releases, Environment: cfg.Environment})
	// Session refresh is a one-shot operation. All instances must use the same
	// store, otherwise an absent refresh record would look like a revocation.
	gardens := repository.NewKindergartenRepo(h.DB)
	*h.Auth = *service.NewAuthService(repository.NewUserRepo(h.DB), repository.NewUserRoleRepo(h.DB), wx,
		service.NewClientService(repository.NewClientRepo(h.DB)), repository.NewUserIdentityRepo(h.DB),
		nil, service.NewKindergartenStatusService(gardens, cache), gardens, cache, h.Secret, time.Minute*15, time.Hour,
		repository.NewConsentRepo(h.DB), false, nil, nil, nil)
	h.Auth.SetDedicatedPairs(h.Pairs)
	registerProcessBusiness(h)
	var probe func(pairRequest) profileProbe
	for {
		var req pairRequest
		err := recv.Decode(&req)
		if err == io.EOF {
			return
		}
		require.NoError(t, err)
		if req.Persistent {
			if probe == nil {
				probe = startProfileProbe(t, h)
			}
			require.NoError(t, send.Encode(probe(req)))
			continue
		}
		if req.CacheVersion > 0 {
			claims, err := auth.ParseAccess(h.Secret, req.Bearer)
			require.NoError(t, err)
			ctx, err := h.Auth.DedicatedRequest(t.Context(), claims)
			require.NoError(t, err)
			key := fmt.Sprintf("pair-canary-%s-%d", claims.AppID, req.CacheVersion)
			before := wire.calls
			got, err := wx.GetAccessToken(ctx, claims.AppID, key)
			require.NoError(t, send.Encode(err == nil && got == "ticket-"+key && before == wire.calls))
			continue
		}
		wire.fault = req.Fault
		res := h.Do(t, req.Method, req.Path, req.Bearer, req.Body)
		require.Empty(t, wire.fault, "fault was never exercised")
		require.NoError(t, send.Encode(res))
	}
}

func (p *pairProcess) cached(login service.LoginResult, version uint64) {
	p.t.Helper()
	require.NoError(p.t, p.send.Encode(pairRequest{Bearer: login.Token, CacheVersion: version}))
	var hit bool
	require.NoError(p.t, p.recv.Decode(&hit))
	require.True(p.t, hit, "expected approved WeChat token without a new upstream call")
}

func requireProcessDenial(t *testing.T, body []byte) {
	t.Helper()
	var denied struct {
		Code int
		Data json.RawMessage
	}
	require.NoError(t, json.Unmarshal(body, &denied))
	require.NotZero(t, denied.Code)
	require.True(t, len(denied.Data) == 0 || string(denied.Data) == "null", "denial returned data")
	require.False(t, bytes.Contains(body, []byte("Signature=")), "denial returned a media signature")
}

func (p *pairProcess) call(method, path, bearer string, body any, status int, result any) {
	p.t.Helper()
	var data []byte
	if body != nil {
		var err error
		data, err = json.Marshal(body)
		require.NoError(p.t, err)
	}
	require.NoError(p.t, p.send.Encode(pairRequest{Method: method, Path: "/api/v1" + path, Bearer: bearer, Body: data, Fault: p.nextFault}))
	p.nextFault = ""
	if p.duringToken != nil {
		var signal string
		require.NoError(p.t, p.recv.Decode(&signal))
		require.Equal(p.t, "waiting", signal)
		p.duringToken()
		p.duringToken = nil
		require.NoError(p.t, p.send.Encode("continue"))
	}
	var res authharness.Response
	require.NoError(p.t, p.recv.Decode(&res))
	require.False(p.t, pairLeak(res.Body))
	require.Equal(p.t, status, res.Status, "%s %s", method, path)
	if status == 401 || status == 403 || status == 400 || status == 503 {
		requireProcessDenial(p.t, res.Body)
	}
	if path == "/auth/login/wechat" {
		switch status {
		case http.StatusServiceUnavailable:
			require.Equal(p.t, 50300, res.EnvelopeCode(p.t))
		case http.StatusBadRequest:
			require.Equal(p.t, 40002, res.EnvelopeCode(p.t))
		}
	}
	if (status == 200 || status == 201) && result != nil {
		// Keep raw responses (including newly issued JWTs) out of test logs,
		// even if a contract regression makes a successful reply undecodable.
		var env struct{ Data json.RawMessage }
		require.NoError(p.t, json.Unmarshal(res.Body, &env))
		require.NoError(p.t, json.Unmarshal(env.Data, result))
	}
}

func pairPath(id uint64) string {
	return fmt.Sprintf("/platform/kindergartens/%d/miniapps", id)
}

func (p *pairProcess) action(d *delivery, action, role string, status int) {
	p.t.Helper()
	version := ""
	if action == "release" {
		version = "1"
	}
	p.actionAt(d, action, role, version, status)
}

func (p *pairProcess) actionAt(d *delivery, action, role, version string, status int) {
	p.t.Helper()
	data := map[string]any{"revision": d.pair.Revision, "action": action, "reason": "合成测试"}
	if role != "" {
		data["role"] = role
	}
	if version != "" {
		data["release_version"] = version
	}
	var next service.PairDetail
	p.call("POST", pairPath(d.kg.ID)+"/actions", p.platform, data, status, &next)
	if status != 200 {
		return
	}
	require.Equal(p.t, d.pair.Revision+1, next.Revision)
	d.pair = next
}

func (p *pairProcess) checkFailedTeacherVerification(gardenID, revision uint64) {
	p.t.Helper()
	var page struct{ List []domain.PlatformOperationLog }
	path := fmt.Sprintf("/platform/logs?module=miniapps&kindergarten_id=%d&page_size=1", gardenID)
	p.call("GET", path, p.platform, nil, 200, &page)
	require.Len(p.t, page.List, 1)
	require.Equal(p.t, "verify/teacher", page.List[0].Action)
	var detail struct {
		Result   string
		Revision uint64
	}
	require.NoError(p.t, json.Unmarshal([]byte(page.List[0].Detail), &detail))
	require.Equal(p.t, "failed", detail.Result)
	require.Equal(p.t, revision, detail.Revision)
}

func writePairKey(t *testing.T, dir, id, role string, version uint64) {
	t.Helper()
	data := fmt.Sprintf("{\"app_id\":%q,\"role\":%q,\"version\":%d,\"secret\":\"pair-canary-%s-%d\"}", id, role, version, id, version)
	require.NoError(t, os.WriteFile(filepath.Join(dir, id+".json"), []byte(data), 0600))
}

func (p *pairProcess) register(d *delivery, keys string) {
	p.t.Helper()
	p.call("PUT", pairPath(d.kg.ID), p.platform, registration(d.kg.ID), 200, &d.pair)
	require.Equal(p.t, uint64(1), d.pair.Revision)
	require.False(p.t, d.pair.BusinessOpen)
	writePairKey(p.t, keys, d.pair.Teacher.AppID, "teacher", 1)
	writePairKey(p.t, keys, d.pair.Parent.AppID, "parent", 1)
}

func (p *pairProcess) open(d *delivery, left, right string) {
	p.t.Helper()
	p.action(d, "verify", "teacher", 200)
	p.action(d, "verify", "parent", 200)
	d.compatible(d.publish("teacher", "1", left), d.publish("parent", "1", right))
	p.action(d, "release", "teacher", 200)
	p.action(d, "release", "parent", 200)
	p.action(d, "open", "", 200)
	// Compare HTTP snapshots across the restart, including timestamps as
	// encoded for the platform, independent of the driver's local time zone.
	p.call("GET", pairPath(d.kg.ID), p.platform, nil, 200, &d.pair)
	require.True(p.t, d.pair.BusinessOpen)
}

func pairMember(t *testing.T, h *authharness.Harness, id uint64, app, role string) {
	t.Helper()
	pairMemberForUser(t, h, id, app, role, nil)
}

func pairMemberForUser(t *testing.T, h *authharness.Harness, id uint64, app, role string, u *domain.User) {
	t.Helper()
	create := func(row any) {
		require.NoError(t, h.DB.Create(row).Error)
		t.Cleanup(func() { require.NoError(t, h.DB.Unscoped().Delete(row).Error) })
	}
	if u == nil {
		u = &domain.User{}
	}
	if u.ID == 0 {
		create(u)
	}
	create(&domain.UserIdentity{UserID: u.ID, AppID: app, OpenID: "member-" + app})
	if id == 0 {
		return
	}
	create(&domain.UserRole{UserID: u.ID, KindergartenID: &id, Role: role})
	create(&domain.DedicatedContact{UserID: u.ID, KindergartenID: id, Role: role, Phone: "13800000009", AuthVersion: 1, Confirmed: true, Active: true})
	if role == "teacher" {
		create(&domain.TeacherProfile{UserID: u.ID, KindergartenID: id, RealName: "老师", JoinDate: time.Now(), Status: 1})
	} else {
		create(&domain.ParentProfile{UserID: u.ID, KindergartenID: id, RealName: "家长", Status: 1})
		class := &domain.Class{KindergartenID: id, Name: "样本班"}
		create(class)
		student := &domain.Student{KindergartenID: id, ClassID: class.ID, Name: "样本", Birthday: time.Now().AddDate(-5, 0, 0), EnrollDate: time.Now(), Status: 1}
		create(student)
		create(&domain.StudentParent{UserID: u.ID, StudentID: student.ID, Relation: domain.RelationMother, IsPrimary: true})
	}
	t.Cleanup(func() {
		h.HardDelete(t, &domain.OperationLog{}, "user_id=? AND kindergarten_id=? AND module='auth'", u.ID, id)
		require.NoError(t, h.DB.Exec("DELETE FROM dedicated_user_profiles WHERE user_id=? AND kindergarten_id=?", u.ID, id).Error)
	})
}

const pairProfile = "/common/user/profile"

func (p *pairProcess) login(d *delivery, role string, status int) service.LoginResult {
	p.t.Helper()
	return p.loginAt(d, role, "1", status)
}

func (p *pairProcess) loginAt(d *delivery, role, version string, status int) service.LoginResult {
	p.t.Helper()
	app := d.pair.Teacher
	if role == "parent" {
		app = d.pair.Parent
	}
	payload := map[string]any{"kindergarten_id": d.kg.ID, "app_id": app.AppID, "role": role, "release_version": version, "code": "pair-canary-code"}
	var login service.LoginResult
	p.call("POST", "/auth/login/wechat", "", payload, status, &login)
	if status != 200 {
		return login
	}
	require.NotNil(p.t, login.User)
	require.Len(p.t, login.User.Roles, 1)
	require.Equal(p.t, role, login.User.Roles[0].Role)
	require.Equal(p.t, &d.kg.ID, login.User.Roles[0].KindergartenID)
	return login
}

func (p *pairProcess) access(login service.LoginResult, status int) {
	p.t.Helper()
	p.call("GET", pairProfile, login.Token, nil, status, nil)
}

func (p *pairProcess) refresh(login service.LoginResult, status int) service.LoginResult {
	p.t.Helper()
	var refreshed service.LoginResult
	payload := map[string]string{"refresh_token": login.RefreshToken}
	p.call("POST", "/auth/refresh", "", payload, status, &refreshed)
	if status == 200 {
		require.NotNil(p.t, refreshed.User)
		require.Equal(p.t, login.User.ID, refreshed.User.ID)
		p.access(refreshed, 200)
	}
	return refreshed
}

func TestPairProcessRestart(t *testing.T) {
	if os.Getenv("KDG_PAIR_WORKER") == "1" {
		servePairProcess(t)
		return
	}
	t.Run("firstA", func(t *testing.T) { checkPairRestart(t, false) })
	t.Run("firstB", func(t *testing.T) { checkPairRestart(t, true) })
}

func checkPairRestart(t *testing.T, reverse bool) {
	h := authharness.New(t)
	cfg := pairBoot{Keys: t.TempDir(), Releases: t.TempDir(), Redis: h.Redis.Addr()}
	require.NoError(t, os.Chmod(cfg.Keys, 0700))
	garden := func() *delivery {
		catalog := issuance.Catalog{Directory: cfg.Releases, Environment: "staging"}
		return &delivery{t: t, kg: pairGarden(t, h), catalog: catalog, receipts: map[string]issuance.Receipt{}}
	}
	a, b := garden(), garden()
	cfg.Shared = fmt.Sprintf("test-pair-shared-%d", a.kg.ID)
	shared := domain.Client{AppID: cfg.Shared, Role: "teacher", ScopeKind: domain.ClientScopeShared, Status: domain.ClientStatusEnabled}
	require.NoError(t, h.DB.Create(&shared).Error)
	t.Cleanup(func() { h.HardDelete(t, &domain.Client{}, "id=?", shared.ID) })
	pairMember(t, h, 0, cfg.Shared, "teacher")
	if reverse {
		a, b = b, a
	}
	for _, d := range []*delivery{a, b} {
		reg := registration(d.kg.ID)
		pairMember(t, h, d.kg.ID, reg.Teacher.AppID, "teacher")
		pairMember(t, h, d.kg.ID, reg.Parent.AppID, "parent")
	}
	first := startPairProcess(t, h, cfg)
	first.register(a, cfg.Keys)
	first.open(a, "a", "b")
	teacher, parent := first.login(a, "teacher", 200), first.login(a, "parent", 200)
	first.register(b, cfg.Keys)
	first.stop()
	next := startPairProcess(t, h, cfg)
	for _, d := range []*delivery{a, b} {
		var snapshot service.PairDetail
		next.call("GET", pairPath(d.kg.ID), next.platform, nil, 200, &snapshot)
		require.Equal(t, d.pair, snapshot)
		admin, err := auth.SignAccess(h.Secret, "990001", []string{"admin"}, d.kg.ID, time.Hour)
		require.NoError(t, err)
		var view service.GardenPair
		next.call("GET", "/admin/kindergarten/miniapps", admin, nil, 200, &view)
		require.Equal(t, d == a, view.Teacher.Available)
		require.Equal(t, d == a, view.Parent.Available)
	}
	for _, login := range []service.LoginResult{teacher, parent} {
		next.access(login, 200)
		refreshed := next.refresh(login, 200)
		before, err := auth.ParseAccess(h.Secret, login.Token)
		require.NoError(t, err)
		after, err := auth.ParseAccess(h.Secret, refreshed.Token)
		require.NoError(t, err)
		require.NotZero(t, before.IdentityID)
		require.Equal(t, before.IdentityID, after.IdentityID)
		require.Equal(t, before.Dedicated, after.Dedicated)
	}
	next.login(b, "teacher", 403)
	next.login(b, "parent", 403)
	next.open(b, "c", "d")
	other := cfg
	other.Keys = t.TempDir()
	require.NoError(t, os.Chmod(other.Keys, 0700))
	for _, d := range []*delivery{a, b} {
		writePairKey(t, other.Keys, d.pair.Teacher.AppID, "teacher", 1)
		writePairKey(t, other.Keys, d.pair.Parent.AppID, "parent", 1)
	}
	replica := startPairProcess(t, h, other)
	old, unused := next.login(a, "teacher", 200), next.login(a, "teacher", 200)
	parent = next.login(a, "parent", 200)
	peerTeacher, peerParent := next.login(b, "teacher", 200), next.login(b, "parent", 200)
	for _, login := range []service.LoginResult{old, parent, peerTeacher, peerParent} {
		replica.access(login, 200)
	}
	// TC-DMP-0005. Reserve a second, unconsumed refresh token for the
	// post-resume assertion. Replaying an already consumed one proves nothing.
	next.action(a, "suspend", "teacher", 200)
	replica.access(old, 401)
	replica.refresh(old, 401)
	next.stop()
	active := startPairProcess(t, h, cfg)
	active.login(a, "teacher", 403)
	active.access(unused, 401)
	replica.call("PUT", pairProfile, parent.Token, map[string]string{"nickname": "同园家长"}, 200, nil)
	var profile service.UserInfo
	active.call("GET", pairProfile, parent.Token, nil, 200, &profile)
	require.Equal(t, "同园家长", profile.Nickname)
	for _, login := range []service.LoginResult{peerTeacher, peerParent, parent} {
		active.refresh(login, 200)
	}
	active.action(a, "resume", "teacher", 200)
	replica.access(unused, 401)
	replica.refresh(unused, 401)
	teacher = replica.login(a, "teacher", 200)
	active.access(teacher, 200)
	active.stop()

	// TC-DMP-0008. This process boots without one application's key.
	app := a.pair.Teacher.AppID
	require.NoError(t, os.Remove(filepath.Join(cfg.Keys, app+".json")))
	restored := startPairProcess(t, h, cfg)
	restored.login(a, "teacher", 503)
	restored.access(teacher, 503)
	restored.action(a, "verify", "teacher", 503)
	restored.call("POST", "/auth/login/wechat", "", map[string]string{"app_id": cfg.Shared, "role": "teacher", "code": "pair-canary-shared"}, 200, nil)
	restored.access(restored.login(a, "parent", 200), 200)
	restored.access(restored.login(b, "teacher", 200), 200)
	restored.access(restored.login(b, "parent", 200), 200)
	writePairKey(t, cfg.Keys, app, "parent", 1)
	restored.login(a, "teacher", 503)
	restored.action(a, "verify", "teacher", 503)
	writePairKey(t, cfg.Keys, app, "teacher", 1)
	restored.action(a, "verify", "teacher", 200)
	restored.access(teacher, 200)
	// TC-DMP-0021. Provider failures and invalid codes must not expose or revoke a good credential.
	restored.nextFault = "upstream"
	restored.action(a, "verify", "teacher", 503)
	replica.checkFailedTeacherVerification(a.kg.ID, a.pair.Revision)
	restored.nextFault = "timeout"
	restored.login(a, "teacher", http.StatusServiceUnavailable)
	restored.nextFault = "invalid-code"
	restored.login(a, "teacher", http.StatusBadRequest)
	restored.access(teacher, http.StatusOK)
	replica.checkFailedTeacherVerification(a.kg.ID, a.pair.Revision)

	// TC-DMP-0020. Leave the old process on v1, including during the late
	// response. Only the database revision and cache partition distinguish v2.
	replica.cached(teacher, 1)
	replica.cached(peerTeacher, 1)
	stale := replica.login(a, "teacher", 200)
	replica.nextFault = "hold"
	replica.duringToken = func() {
		writePairKey(t, cfg.Keys, app, "teacher", 2)
		restored.action(a, "verify", "teacher", 200)
		restored.cached(restored.login(a, "teacher", 200), 2)
	}
	requestRevision := a.pair.Revision
	replica.action(a, "verify", "teacher", 409)
	restored.checkFailedTeacherVerification(a.kg.ID, requestRevision)
	replica.login(a, "teacher", 503)
	replica.access(teacher, 503)
	replica.refresh(stale, 503)
	replica.action(a, "verify", "teacher", 409)
	restored.access(teacher, 401)
	restored.refresh(teacher, 401)
	latest := restored.login(a, "teacher", 200)
	restored.cached(latest, 2)
	restored.cached(peerTeacher, 1)
	replica.cached(peerTeacher, 1)
	replica.access(latest, 503)
	replica.access(peerTeacher, 200)
	replica.access(peerParent, 200)
	writePairKey(t, other.Keys, app, "teacher", 2)
	replica.action(a, "verify", "teacher", 200)
	replica.access(teacher, 401)
	replica.access(latest, 200)
	fresh := replica.refresh(latest, 200)
	replica.cached(peerTeacher, 1)
	var current service.PairDetail
	replica.call("GET", pairPath(a.kg.ID), replica.platform, nil, 200, &current)
	require.Equal(t, a.pair, current)
	restored.call("GET", pairPath(b.kg.ID), restored.platform, nil, 200, &current)
	require.Equal(t, b.pair, current)
	// A definitive invalidation is persisted despite the 503. Both processes
	// must reject old grants even if their local files and token caches agree.
	sameGardenParent := restored.login(a, "parent", 200)
	restored.nextFault = "rejected"
	restored.action(a, "verify", "teacher", 503)
	var revoked service.PairDetail
	replica.call("GET", pairPath(a.kg.ID), replica.platform, nil, 200, &revoked)
	require.Equal(t, a.pair.Revision+1, revoked.Revision)
	replica.checkFailedTeacherVerification(a.kg.ID, revoked.Revision)
	require.True(t, revoked.BusinessOpen)
	require.True(t, revoked.Parent.Verified)
	require.Nil(t, revoked.Teacher.VerifiedAt)
	require.False(t, revoked.Teacher.Verified)
	a.pair = revoked
	for _, worker := range []*pairProcess{restored, replica} {
		worker.access(fresh, 401)
		worker.login(a, "teacher", 403)
		worker.access(sameGardenParent, 200)
		worker.access(peerTeacher, 200)
	}
	replica.refresh(fresh, 401)
	replica.action(a, "verify", "teacher", 409)
	writePairKey(t, cfg.Keys, app, "teacher", 3)
	restored.action(a, "verify", "teacher", 200)
	renewed := restored.login(a, "teacher", 200)
	restored.cached(renewed, 3)
	restored.access(fresh, 401)
	replica.access(renewed, 503)
	writePairKey(t, other.Keys, app, "teacher", 3)
	replica.access(renewed, 200)
	replica.access(fresh, 401)
	replica.access(sameGardenParent, 200)
	replica.access(peerTeacher, 200)
	var logs []domain.PlatformOperationLog
	require.NoError(t, h.DB.Where("kindergarten_id=? AND module='miniapps' AND action='verify/teacher'", a.kg.ID).Find(&logs).Error)
	var failed int
	for _, row := range logs {
		require.False(t, pairLeak([]byte(row.Detail)))
		if strings.Contains(row.Detail, "failed") {
			failed++
		}
	}
	require.Equal(t, 7, failed) // Missing, malformed, transient, late, downgraded, revoked and replayed.
}
