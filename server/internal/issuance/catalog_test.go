package issuance

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

var checked = time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)

func testCatalog(t *testing.T) Catalog {
	t.Helper()
	return Catalog{Directory: t.TempDir(), Environment: "staging", Now: func() time.Time { return checked.Add(time.Hour) }}
}
func target(role string) Target {
	t := Target{KindergartenID: 2, AppID: "wx0000000000000001", PeerID: "wx0000000000000002", Role: role, Name: "示例老师"}
	if role == "parent" {
		t.AppID, t.PeerID = t.PeerID, t.AppID
		t.Name = "示例家长"
	}
	return t
}
func put(t *testing.T, c Catalog, file string, v any) {
	t.Helper()
	raw, err := json.Marshal(v)
	require.NoError(t, err)
	require.NoError(t, os.WriteFile(filepath.Join(c.Directory, file), raw, 0600))
}
func publish(t *testing.T, c Catalog, app Target, version, hash string) Receipt {
	t.Helper()
	r := Receipt{Target: app, Environment: c.Environment, ReleaseVersion: version, BrandVersion: "brand1", BuildSHA256: strings.Repeat(hash, 64), BrandSHA256: strings.Repeat("f", 64), ReviewRef: "review-v1", PublishedAt: checked}
	put(t, c, app.AppID+"."+version+".json", r)
	put(t, c, "brand-2-brand1.json", Brand{KindergartenID: app.KindergartenID, Environment: c.Environment, BrandVersion: "brand1", BrandSHA256: r.BrandSHA256, Teacher: target("teacher").AppID, Parent: target("parent").AppID})
	return r
}
func compatible(t *testing.T, c Catalog, a, b Receipt) {
	t.Helper()
	put(t, c, "compat-"+a.BuildSHA256+"-"+b.BuildSHA256+".json", Compatibility{TeacherBuild: a.BuildSHA256, ParentBuild: b.BuildSHA256, KindergartenID: a.KindergartenID, Environment: c.Environment, CheckedAt: checked, EvidenceRef: "test-group-1", Compatible: true})
}
func TestReceiptIsBoundToTargetAndPublishedBuild(t *testing.T) {
	c := testCatalog(t)
	a := target("teacher")
	expected := publish(t, c, a, "1.0", "a")
	r, err := c.Resolve(a, "1.0")
	require.NoError(t, err)
	require.Equal(t, expected, r)
	require.Len(t, r.Digest(), 64)
	for _, change := range []func(*Receipt){
		func(r *Receipt) { r.KindergartenID++ }, func(r *Receipt) { r.AppID = r.PeerID },
		func(r *Receipt) { r.PeerID = r.AppID }, func(r *Receipt) { r.Role = "parent" },
		func(r *Receipt) { r.Environment = "production" }, func(r *Receipt) { r.Name += "x" },
		func(r *Receipt) { r.BrandVersion = "other" }, func(r *Receipt) { r.BrandSHA256 = strings.Repeat("b", 64) },
		func(r *Receipt) { r.ReleaseVersion = "1.1" }, func(r *Receipt) { r.PublishedAt = checked.Add(24 * time.Hour) },
		func(r *Receipt) { r.BuildSHA256 = "unknown" }, func(r *Receipt) { r.ReviewRef = "https://invalid.test/?secret" },
	} {
		wrong := expected
		change(&wrong)
		put(t, c, a.AppID+".1.0.json", wrong)
		_, err = c.Resolve(a, "1.0")
		require.ErrorIs(t, err, ErrEvidence)
		require.NotEqual(t, expected.Digest(), wrong.Digest())
	}
	for _, s := range []string{"", "../unsafe", "a?x", "a..", strings.Repeat("a", 65)} {
		require.False(t, ValidVersion(s))
	}
}
func TestUpgradeRequiresAllFourCombinations(t *testing.T) {
	c := testCatalog(t)
	a, b := target("teacher"), target("parent")
	aa := []Receipt{publish(t, c, a, "v1", "a"), publish(t, c, a, "v2", "b")}
	bb := []Receipt{publish(t, c, b, "v1", "c"), publish(t, c, b, "v2", "d")}
	for _, x := range aa {
		for _, y := range bb {
			require.ErrorIs(t, c.CheckMatrix(aa, bb), ErrEvidence)
			compatible(t, c, x, y)
		}
	}
	require.NoError(t, c.CheckMatrix(aa, bb))
	require.ErrorIs(t, c.CheckMatrix(bb, aa), ErrEvidence)
	require.ErrorIs(t, c.CheckMatrix(aa, nil), ErrEvidence)
	bb[1].KindergartenID++
	require.ErrorIs(t, c.CheckMatrix(aa, bb), ErrEvidence)
}

func TestUpgradePlanRequiresMeasuredPeersBeforeFirstReplacement(t *testing.T) {
	c := testCatalog(t)
	teacher, parent := target("teacher"), target("parent")
	before := publish(t, c, teacher, "v1", "a")
	oldParent := publish(t, c, parent, "v1", "b")
	after := publish(t, c, teacher, "v2", "c")
	nextParent := publish(t, c, parent, "v2", "d")
	compatible(t, c, before, oldParent)
	compatible(t, c, after, oldParent)
	plan := Upgrade{KindergartenID: 2, Environment: "staging", TeacherBefore: before.BuildSHA256, TeacherAfter: after.BuildSHA256, ParentBefore: oldParent.BuildSHA256, ParentAfter: nextParent.BuildSHA256}
	check := func() error { return c.CheckUpgrade(before, oldParent, after) }
	require.ErrorIs(t, check(), ErrEvidence)
	put(t, c, "upgrade-"+after.BuildSHA256+".json", plan)
	require.ErrorIs(t, check(), ErrEvidence)
	compatible(t, c, before, nextParent)
	require.ErrorIs(t, check(), ErrEvidence)
	compatible(t, c, after, nextParent)
	require.ErrorIs(t, check(), ErrEvidence, "missing counterpart plan")
	require.ErrorIs(t, c.CheckUpgrade(after, oldParent, nextParent), ErrEvidence)
	wrong := plan
	wrong.TeacherBefore = after.BuildSHA256
	put(t, c, "upgrade-"+nextParent.BuildSHA256+".json", wrong)
	require.ErrorIs(t, check(), ErrEvidence, "conflicting counterpart plan")
	put(t, c, "upgrade-"+nextParent.BuildSHA256+".json", plan)
	require.NoError(t, check())
	require.NoError(t, c.CheckUpgrade(after, oldParent, nextParent))
	require.NoError(t, c.CheckUpgrade(before, oldParent, nextParent))
	require.NoError(t, c.CheckUpgrade(before, nextParent, after))
	plan.ParentBefore = strings.Repeat("9", 64)
	put(t, c, "upgrade-"+after.BuildSHA256+".json", plan)
	require.ErrorIs(t, check(), ErrEvidence)
}

func TestReceiptRejectsUnbuildableNames(t *testing.T) {
	c := testCatalog(t)
	a := target("teacher")
	for _, name := range []string{"甲园/老师", "甲园\\老师", "甲园<老师>", "甲\u200b园", "甲\ue001园", "甲\u0378园", "HTtp:老师", "HTTPS:老师", "token\u3000:fixture", "wx0123456789abcdef"} {
		a.Name = name
		publish(t, c, a, "v1", "a")
		_, err := c.Resolve(a, "v1")
		require.ErrorIs(t, err, ErrEvidence, "invalid public name %q", name)
	}
	for _, name := range []string{"小树苗·教师端", "Secret Garden", strings.Repeat("🌳", 64)} {
		a.Name = name
		publish(t, c, a, "v1", "a")
		_, err := c.Resolve(a, "v1")
		require.NoError(t, err)
	}
}

func TestRejectsReplacedBrandAndExplicitFailure(t *testing.T) {
	c := testCatalog(t)
	a, b := target("teacher"), target("parent")
	x := publish(t, c, a, "v1", "1")
	y := publish(t, c, b, "v1", "2")
	row := Compatibility{TeacherBuild: x.BuildSHA256, ParentBuild: y.BuildSHA256, KindergartenID: a.KindergartenID, Environment: c.Environment, CheckedAt: checked, EvidenceRef: "test-1", Compatible: false}
	put(t, c, "compat-"+x.BuildSHA256+"-"+y.BuildSHA256+".json", row)
	require.ErrorIs(t, c.CheckMatrix([]Receipt{x}, []Receipt{y}), ErrEvidence)
	put(t, c, "brand-2-brand1.json", Brand{KindergartenID: a.KindergartenID, Environment: c.Environment, BrandVersion: x.BrandVersion, BrandSHA256: x.BrandSHA256, Teacher: b.AppID, Parent: a.AppID})
	_, err := c.Resolve(a, x.ReleaseVersion)
	require.ErrorIs(t, err, ErrEvidence)
}
func TestInvalidAndUntrustedReceiptIsNotReflected(t *testing.T) {
	c := testCatalog(t)
	a := target("teacher")
	r := publish(t, c, a, "1", "a")
	raw, err := json.Marshal(r)
	require.NoError(t, err)
	for _, extra := range []string{`"role":"parent",`, `"Role":"parent",`, `"secret":"fake",`, `"unused":null,`} {
		b := fmt.Sprintf("{%s%s", extra, raw[1:])
		require.NoError(t, os.WriteFile(filepath.Join(c.Directory, a.AppID+".1.json"), []byte(b), 0600))
		_, err = c.Resolve(a, "1")
		require.Equal(t, ErrEvidence, err)
	}
	c.Directory = "."
	_, err = c.Resolve(a, "1")
	require.Equal(t, ErrEvidence, err)
}
