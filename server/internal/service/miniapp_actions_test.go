package service_test

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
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

type evidenceKeys struct {
	active map[string]auth.WeChatTarget
	wait   func()
	check  func()
}

func (k *evidenceKeys) VerifyDedicated(_ context.Context, appID, role string) (auth.WeChatTarget, error) {
	v, ok := k.active[appID]
	if k.wait != nil {
		k.wait()
	}
	if !ok || v.Role != role {
		return auth.WeChatTarget{}, auth.ErrDedicatedWeChatUnavailable
	}
	return v, nil
}
func (k *evidenceKeys) DedicatedReady(t auth.WeChatTarget) bool {
	if k.check != nil {
		k.check()
	}
	return t.AppID != "" && k.active[t.AppID] == t
}

type delivery struct {
	t        *testing.T
	h        *authharness.Harness
	kg       domain.Kindergarten
	keys     *evidenceKeys
	catalog  issuance.Catalog
	registry *service.PairService
	pair     service.PairDetail
	receipts map[string]issuance.Receipt
}

func prepareDelivery(t *testing.T, h *authharness.Harness) *delivery {
	t.Helper()
	kg := pairGarden(t, h)
	d := &delivery{t: t, h: h, kg: kg, keys: &evidenceKeys{active: map[string]auth.WeChatTarget{}}, catalog: issuance.Catalog{Directory: t.TempDir(), Environment: "staging"}, receipts: map[string]issuance.Receipt{}}
	d.registry = d.restart()
	r := registration(kg.ID)
	var err error
	d.pair, err = d.registry.Register(context.Background(), kg.ID, r, "platform")
	require.NoError(t, err)
	for _, app := range []struct{ role, id string }{{"teacher", r.Teacher.AppID}, {"parent", r.Parent.AppID}} {
		d.keys.active[app.id] = auth.WeChatTarget{AppID: app.id, Role: app.role, Version: 1, Fingerprint: strings.Repeat("e", 64)}
	}
	return d
}
func (d *delivery) restart() *service.PairService {
	return service.NewPairService(d.h.DB).WithDelivery(d.keys, d.catalog)
}
func (d *delivery) act(action, role, version string) error {
	d.t.Helper()
	p, err := d.registry.Apply(context.Background(), d.kg.ID, service.PairAction{Revision: d.pair.Revision, Action: action, Role: role, ReleaseVersion: version, Reason: "验收操作"}, "platform")
	if err == nil {
		require.Equal(d.t, d.pair.Revision+1, p.Revision)
		d.pair = p
	}
	return err
}
func (d *delivery) must(action, role, version string) {
	d.t.Helper()
	require.NoError(d.t, d.act(action, role, version), action)
}
func (d *delivery) write(name string, record any) {
	d.t.Helper()
	data, err := json.Marshal(record)
	require.NoError(d.t, err)
	require.NoError(d.t, os.WriteFile(filepath.Join(d.catalog.Directory, name+".json"), data, 0600))
}
func (d *delivery) publish(role, version string, hash string) issuance.Receipt {
	d.t.Helper()
	app, peer := d.pair.Teacher, d.pair.Parent
	if role == "parent" {
		app, peer = peer, app
	}
	r := issuance.Receipt{Target: issuance.Target{KindergartenID: d.kg.ID, AppID: app.AppID, PeerID: peer.AppID, Role: role, Name: app.Name}, Environment: "staging", ReleaseVersion: version, BrandVersion: "b1", BrandSHA256: strings.Repeat("f", 64), ReviewRef: "review-" + version, BuildSHA256: strings.Repeat(hash, 64), PublishedAt: time.Now().UTC().Add(-time.Hour)}
	d.write(fmt.Sprintf("brand-%d-b1", d.kg.ID), issuance.Brand{KindergartenID: d.kg.ID, Environment: "staging", BrandVersion: "b1", BrandSHA256: r.BrandSHA256, Teacher: d.pair.Teacher.AppID, Parent: d.pair.Parent.AppID})
	d.write(app.AppID+"."+version, r)
	d.receipts[role+version] = r
	return r
}
func (d *delivery) compatible(a, b issuance.Receipt) {
	d.write("compat-"+a.BuildSHA256+"-"+b.BuildSHA256, issuance.Compatibility{KindergartenID: d.kg.ID, Environment: "staging", TeacherBuild: a.BuildSHA256, ParentBuild: b.BuildSHA256, Compatible: true, CheckedAt: time.Now().UTC().Add(-time.Minute), EvidenceRef: "fixture-record"})
}
func (d *delivery) open() {
	d.t.Helper()
	d.must("verify", "teacher", "")
	d.must("verify", "parent", "")
	a := d.publish("teacher", "1", "a")
	b := d.publish("parent", "1", "b")
	d.compatible(a, b)
	d.must("release", "teacher", "1")
	d.must("release", "parent", "1")
	d.must("open", "", "")
}
func (d *delivery) live(role string) (service.LiveMiniapp, error) {
	a := d.pair.Teacher
	if role == "parent" {
		a = d.pair.Parent
	}
	return d.restart().Resolve(context.Background(), d.kg.ID, a.AppID, role, a.ReleaseVersion)
}

func TestPairHalfPublicationAndIndependentRestart(t *testing.T) {
	h, clients := newClientService(t)
	a := prepareDelivery(t, h)
	a.open()
	b := prepareDelivery(t, h)
	ctx := context.Background()
	original := a.pair
	checkA := func() {
		t.Helper()
		detail, err := a.restart().Detail(ctx, a.kg.ID)
		require.NoError(t, err)
		require.Equal(t, original, detail)
		_, err = a.live("teacher")
		require.NoError(t, err)
		_, err = a.live("parent")
		require.NoError(t, err)
	}
	checkA()
	b.must("verify", "teacher", "")
	teacher := b.publish("teacher", "1", "1")
	b.must("release", "teacher", "1")
	require.ErrorIs(t, b.act("open", "", ""), service.ErrPairConflict)
	_, err := b.live("teacher")
	require.Error(t, err)
	checkA()
	b.must("verify", "parent", "")
	require.Error(t, b.act("release", "parent", "1"))
	parent := b.publish("parent", "1", "2")
	require.Error(t, b.act("release", "parent", "1"))
	b.compatible(teacher, parent)
	b.must("release", "parent", "1")
	b.must("open", "", "")
	_, err = b.live("teacher")
	require.NoError(t, err)
	_, err = b.live("parent")
	require.NoError(t, err)
	_, err = a.restart().Resolve(ctx, a.kg.ID, b.pair.Parent.AppID, "parent", "1")
	require.Error(t, err)
	_, err = b.restart().Resolve(ctx, b.kg.ID, a.pair.Parent.AppID, "parent", "1")
	require.Error(t, err)
	for _, bad := range []struct{ role, version string }{{"teacher", "1"}, {"parent", "2"}, {"parent", ""}} {
		_, err = b.restart().Resolve(ctx, b.kg.ID, b.pair.Parent.AppID, bad.role, bad.version)
		require.Error(t, err)
	}
	delete(b.keys.active, b.pair.Teacher.AppID)
	_, err = b.live("teacher")
	require.Error(t, err)
	_, err = b.live("parent")
	require.NoError(t, err)
	checkA()
	_, err = clients.SyncFromConfig(ctx, nil)
	require.NoError(t, err)
	shared := sharedSpecs(teacherAppID163, parentAppID163)
	_, err = clients.SyncFromConfig(ctx, shared)
	require.NoError(t, err)
	got, err := clients.FindEnabledForRole(ctx, "teacher")
	require.NoError(t, err)
	require.Equal(t, teacherAppID163, got.AppID)
	checkA()
	old := a.pair
	_, err = service.NewClientService(repository.NewClientRepo(h.DB)).SyncFromConfig(ctx, sharedSpecs(a.pair.Teacher.AppID, parentAppID163))
	require.Error(t, err)
	require.Equal(t, original, old)
	checkA()
}

func TestPairCredentialDriftBeforeCommitRollsBack(t *testing.T) {
	d := prepareDelivery(t, authharness.New(t))
	checks := 0
	d.keys.check = func() {
		checks++
		if checks == 2 {
			delete(d.keys.active, d.pair.Teacher.AppID)
		}
	}
	require.ErrorIs(t, d.act("verify", "teacher", ""), service.ErrPairUnavailable)
	p, err := d.restart().Detail(context.Background(), d.kg.ID)
	require.NoError(t, err)
	require.Equal(t, uint64(1), p.Revision)
	require.Nil(t, p.Teacher.VerifiedAt)
}

func TestPairSuspendResumeRotationAndClose(t *testing.T) {
	h := authharness.New(t)
	d := prepareDelivery(t, h)
	d.open()
	a, err := d.live("teacher")
	require.NoError(t, err)
	b, err := d.live("parent")
	require.NoError(t, err)
	d.must("suspend", "teacher", "")
	_, err = d.live("teacher")
	require.Error(t, err)
	now, err := d.live("parent")
	require.NoError(t, err)
	require.Equal(t, b, now)
	d.registry = d.restart()
	d.must("resume", "teacher", "")
	now, err = d.live("teacher")
	require.NoError(t, err)
	require.Greater(t, now.AuthVersion, a.AuthVersion)
	key := d.keys.active[d.pair.Teacher.AppID]
	key.Fingerprint = strings.Repeat("a", 64)
	d.keys.active[key.AppID] = key
	_, err = d.live("teacher")
	require.Error(t, err)
	require.ErrorIs(t, d.act("verify", "teacher", ""), service.ErrPairConflict)
	key.Version++
	d.keys.active[key.AppID] = key
	d.must("verify", "teacher", "")
	rotated, err := d.live("teacher")
	require.NoError(t, err)
	require.Greater(t, rotated.AuthVersion, now.AuthVersion)
	key.Version--
	d.keys.active[key.AppID] = key
	require.ErrorIs(t, d.act("verify", "teacher", ""), service.ErrPairConflict)
	require.Error(t, d.act("rollback", "parent", "1"))
	d.must("close", "", "")
	require.False(t, d.pair.BusinessOpen)
	_, err = d.live("parent")
	require.Error(t, err)
	key.Version++
	d.keys.active[key.AppID] = key
	d.must("open", "", "")
	later, err := d.live("parent")
	require.NoError(t, err)
	require.Greater(t, later.AuthVersion, b.AuthVersion)
}

func TestPairActionRechecksRevisionAfterExternalCall(t *testing.T) {
	h := authharness.New(t)
	d := prepareDelivery(t, h)
	d.open()
	start, done := make(chan struct{}), make(chan struct{})
	d.keys.wait = func() { close(start); <-done }
	ctx := context.Background()
	result := make(chan error, 1)
	rev := d.pair.Revision
	go func() {
		_, err := d.restart().Apply(ctx, d.kg.ID, service.PairAction{Revision: rev, Action: "verify", Role: "teacher", Reason: "重新核验"}, "operator")
		result <- err
	}()
	select {
	case <-start:
	case <-time.After(5 * time.Second):
		t.Fatal("verification never started")
	}
	d.must("suspend", "teacher", "")
	close(done)
	require.ErrorIs(t, <-result, service.ErrPairConflict)
	pair, err := d.restart().Detail(ctx, d.kg.ID)
	require.NoError(t, err)
	require.True(t, pair.Teacher.Suspended)
	require.Equal(t, rev+1, pair.Revision)
	var logs []domain.PlatformOperationLog
	require.NoError(t, h.DB.Where("kindergarten_id=? AND module='miniapps'", d.kg.ID).Find(&logs).Error)
	var failed bool
	for _, row := range logs {
		require.NotContains(t, row.Detail, "fingerprint")
		if row.Operator == "operator" && strings.Contains(row.Detail, "failed") {
			failed = true
		}
	}
	require.True(t, failed)
}

func TestPairUpgradeAndRollbackCheckBoundEvidence(t *testing.T) {
	d := prepareDelivery(t, authharness.New(t))
	d.open()
	a, b := d.receipts["teacher1"], d.receipts["parent1"]
	next := d.publish("teacher", "2", "c")
	require.Error(t, d.act("release", "teacher", "2"))
	d.compatible(next, b)
	d.write("upgrade-"+next.BuildSHA256, issuance.Upgrade{KindergartenID: d.kg.ID, Environment: "staging", TeacherBefore: a.BuildSHA256, TeacherAfter: next.BuildSHA256, ParentBefore: b.BuildSHA256, ParentAfter: b.BuildSHA256})
	d.must("release", "teacher", "2")
	require.Equal(t, "1", d.pair.Teacher.RollbackVersion)
	_, err := d.restart().Resolve(context.Background(), d.kg.ID, a.AppID, "teacher", "1")
	require.Error(t, err)
	require.Error(t, d.act("rollback", "teacher", "3"))
	copy := a
	copy.BuildSHA256 = strings.Repeat("d", 64)
	d.write(a.AppID+".1", copy)
	d.compatible(copy, b)
	require.Error(t, d.act("rollback", "teacher", "1"))
	d.write(a.AppID+".1", a)
	d.must("rollback", "teacher", "1")
	require.Equal(t, "1", d.pair.Teacher.ReleaseVersion)
	require.Equal(t, "2", d.pair.Teacher.RollbackVersion)
	_, err = d.live("teacher")
	require.NoError(t, err)
	a.ReviewRef = "unrelated"
	d.write(a.AppID+".1", a)
	_, err = d.live("teacher")
	require.Error(t, err)
	d.must("close", "", "")
}
