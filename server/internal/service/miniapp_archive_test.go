package service_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/issuance"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
	"kindergarten-server/internal/testutil/testdb"
)

// KDG_PAIR_ARCHIVE points to an isolated synthetic build root containing
// registry/, archive/ and the five reports. KDG_PAIR_CLI optionally selects
// cli.mjs from a separate trusted build checkout. Never run candidate code.
// Only missing operator records (reviews, publication times, compatibility)
// are simulated. This test must not be treated as evidence of WeChat approval.
type archivePair struct {
	Teacher, Parent                       issuance.Receipt
	Source, Candidate, Logo, Theme, Color string
	Revision                              uint64
}

const (
	archiveBefore = iota
	archiveOldNew
	archiveNewOld
	archiveAfter
	archiveControl
	archiveSize
)

type archiveBatch [archiveSize]archivePair

func (row archivePair) receipt(role string) issuance.Receipt {
	if role == "parent" {
		return row.Parent
	}
	return row.Teacher
}

func (row archivePair) observation() issuance.Compatibility {
	return issuance.Compatibility{
		KindergartenID: row.Teacher.KindergartenID, Environment: row.Teacher.Environment,
		TeacherBuild: row.Teacher.BuildSHA256, ParentBuild: row.Parent.BuildSHA256,
		Compatible: true, EvidenceRef: "synthetic-" + row.Candidate[:24], CheckedAt: row.Teacher.PublishedAt,
	}
}

func (row archivePair) consistentWith(base archivePair) bool {
	return row.Teacher.Target == base.Teacher.Target && row.Parent.Target == base.Parent.Target &&
		row.Teacher.BrandVersion == base.Teacher.BrandVersion && row.Teacher.BrandSHA256 == base.Teacher.BrandSHA256 &&
		row.Theme == base.Theme && row.Color == base.Color && row.Logo == base.Logo && row.Revision >= base.Revision
}

func (rows archiveBatch) valid() bool {
	old, next, other := rows[archiveBefore], rows[archiveAfter], rows[archiveControl]
	if old.Teacher.KindergartenID == other.Teacher.KindergartenID ||
		old.Teacher.AppID == other.Teacher.AppID || old.Teacher.AppID == other.Parent.AppID ||
		old.Parent.AppID == other.Teacher.AppID || old.Parent.AppID == other.Parent.AppID ||
		old.Teacher.ReleaseVersion == next.Teacher.ReleaseVersion || old.Parent.ReleaseVersion == next.Parent.ReleaseVersion ||
		old.Teacher.BuildSHA256 == next.Teacher.BuildSHA256 || old.Parent.BuildSHA256 == next.Parent.BuildSHA256 ||
		rows[archiveOldNew].Teacher != old.Teacher || rows[archiveOldNew].Parent != next.Parent ||
		rows[archiveNewOld].Teacher != next.Teacher || rows[archiveNewOld].Parent != old.Parent {
		return false
	}
	seen := map[string]bool{}
	for i, row := range rows {
		a, b := row.Teacher, row.Parent
		if row.Source != old.Source || row.Source == "" || len(row.Candidate) != 64 || seen[row.Candidate] ||
			(i != archiveControl && !row.consistentWith(old)) || row.Revision == 0 ||
			a.Environment != "staging" || b.Environment != a.Environment || a.KindergartenID == 0 ||
			a.KindergartenID != b.KindergartenID || a.Role != "teacher" || b.Role != "parent" ||
			a.AppID != b.PeerID || a.PeerID != b.AppID || a.BrandVersion != b.BrandVersion || a.BrandSHA256 != b.BrandSHA256 {
			return false
		}
		seen[row.Candidate] = true
	}
	return true
}

// Keep ordinary Go CI independent of node and of any private build directory.
// The import path never falls back here when the requested archive is invalid.
func syntheticArchive() archiveBatch {
	digest := func(s string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(s))) }
	pair := func(id uint64, teacher, parent string, revision uint64) archivePair {
		r := registration(id)
		app := func(role, version string, own, peer service.AppRegistration) issuance.Receipt {
			return issuance.Receipt{
				Target:      issuance.Target{KindergartenID: id, Role: role, AppID: own.AppID, Name: own.Name, PeerID: peer.AppID},
				Environment: "staging", ReleaseVersion: version, BrandVersion: "fixture",
				BrandSHA256: digest(r.Teacher.AppID), BuildSHA256: digest(own.AppID + version),
			}
		}
		return archivePair{Teacher: app("teacher", teacher, r.Teacher, r.Parent), Parent: app("parent", parent, r.Parent, r.Teacher),
			Source: "synthetic-ci", Candidate: digest(r.Teacher.AppID + teacher + "/" + parent), Revision: revision,
			Logo: digest(r.Parent.AppID), Theme: "default-v1", Color: "#173220"}
	}
	return archiveBatch{
		pair(910017, "1.0", "2.0", 1), pair(910017, "1.0", "2.1", 2), pair(910017, "1.1", "2.0", 2),
		pair(910017, "1.1", "2.1", 2), pair(910018, "1.0", "2.0", 1),
	}
}

func archiveVerifier(t *testing.T, input map[string]any, out any) {
	t.Helper()
	input["root"] = os.Getenv("KDG_PAIR_ARCHIVE")
	input["cli"] = os.Getenv("KDG_PAIR_CLI")
	input["registry"] = t.TempDir()
	request, err := json.Marshal(input)
	require.NoError(t, err)
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Minute)
	defer cancel()
	cmd := exec.CommandContext(ctx, "node", "testdata/miniapp-archive.mjs")
	// Do not pass the test DSN or application secrets to build tooling.
	cmd.Env = []string{"GIT_NO_LAZY_FETCH=1", "GIT_NO_REPLACE_OBJECTS=1"}
	for _, name := range []string{"PATH", "SystemRoot", "HOME", "USERPROFILE", "TEMP", "TMP"} {
		if value, ok := os.LookupEnv(name); ok {
			cmd.Env = append(cmd.Env, name+"="+value)
		}
	}
	cmd.Stdin = bytes.NewReader(request)
	data, err := cmd.Output()
	require.NoError(t, err, "archive verifier rejected input; check the trusted CLI, registry and five build reports")
	require.NoError(t, json.Unmarshal(data, out))
}

func loadArchive(t *testing.T) archiveBatch {
	t.Helper()
	var rows archiveBatch
	if dir, ok := os.LookupEnv("KDG_PAIR_ARCHIVE"); ok {
		require.True(t, filepath.IsAbs(dir), "use an absolute synthetic archive path")
		var verified []archivePair
		archiveVerifier(t, map[string]any{}, &verified)
		require.Len(t, verified, archiveSize)
		copy(rows[:], verified)
		t.Log("archive mode: verified build bytes; synthetic publication and compatibility")
	} else {
		rows = syntheticArchive()
		t.Log("archive mode: synthetic CI fixtures only")
	}
	require.True(t, rows.valid(), "archive must bind the four exact combinations and an independent control")
	published := time.Now().UTC().Add(-time.Minute)
	for i := range rows {
		row := &rows[i]
		for _, r := range []*issuance.Receipt{&row.Teacher, &row.Parent} {
			require.Len(t, r.BuildSHA256, 64)
			r.PublishedAt, r.ReviewRef = published, "synthetic-"+r.BuildSHA256[:24]
		}
		t.Logf("archive row garden=%d revision=%d environment=%s apps=%s/%s source=%s candidate=%s teacher=%s parent=%s builds=%s/%s logo=%s brand=%s theme=%s color=%s",
			row.Teacher.KindergartenID, row.Revision, row.Teacher.Environment, row.Teacher.AppID, row.Parent.AppID,
			row.Source, row.Candidate, row.Teacher.ReleaseVersion, row.Parent.ReleaseVersion,
			row.Teacher.BuildSHA256, row.Parent.BuildSHA256, row.Logo, row.Teacher.BrandSHA256, row.Theme, row.Color)
	}
	return rows
}

func archiveWriteReceipt(d *delivery, r issuance.Receipt) {
	d.t.Helper()
	d.write(r.AppID+"."+r.ReleaseVersion, r)
}

func archiveWriteObservation(d *delivery, row archivePair, compatible bool) {
	d.t.Helper()
	observation := row.observation()
	observation.Compatible = compatible
	d.write("compat-"+observation.TeacherBuild+"-"+observation.ParentBuild, observation)
}

// Re-read the source before checking operator records or the current rollback
// target. A different build batch cannot silently replace the one imported.
func (rows archiveBatch) verifyAgainst(t *testing.T, input map[string]any, out any) {
	t.Helper()
	var expected [archiveSize]string
	for i, row := range rows {
		expected[i] = row.Candidate
	}
	input["expected"] = expected
	archiveVerifier(t, input, out)
}

func (rows archiveBatch) catalog(t *testing.T) issuance.Catalog {
	t.Helper()
	old, next := rows[archiveBefore], rows[archiveAfter]
	d := &delivery{t: t, catalog: issuance.Catalog{Directory: t.TempDir(), Environment: old.Teacher.Environment}}
	for _, row := range rows {
		a, b := row.Teacher, row.Parent
		d.write(fmt.Sprintf("brand-%d-%s", a.KindergartenID, a.BrandVersion), issuance.Brand{
			KindergartenID: a.KindergartenID, Environment: a.Environment, BrandVersion: a.BrandVersion,
			BrandSHA256: a.BrandSHA256, Teacher: a.AppID, Parent: b.AppID,
		})
		for _, r := range []issuance.Receipt{a, b} {
			archiveWriteReceipt(d, r)
			actual, err := d.catalog.Resolve(r.Target, r.ReleaseVersion)
			require.NoError(t, err)
			require.Equal(t, r, actual)
		}
		archiveWriteObservation(d, row, true)
		require.NoError(t, d.catalog.CheckMatrix([]issuance.Receipt{a}, []issuance.Receipt{b}))
	}
	plan := issuance.Upgrade{KindergartenID: old.Teacher.KindergartenID, Environment: old.Teacher.Environment,
		TeacherBefore: old.Teacher.BuildSHA256, TeacherAfter: next.Teacher.BuildSHA256,
		ParentBefore: old.Parent.BuildSHA256, ParentAfter: next.Parent.BuildSHA256}
	for _, r := range []issuance.Receipt{next.Teacher, next.Parent} {
		d.write("upgrade-"+r.BuildSHA256, plan)
	}
	for _, r := range []issuance.Receipt{next.Teacher, next.Parent} {
		approved, err := d.catalog.ResolveUpgrade(old.Teacher, old.Parent, r)
		require.NoError(t, err)
		require.Equal(t, plan, approved)
	}
	if os.Getenv("KDG_PAIR_ARCHIVE") != "" {
		var report struct{ Checked bool }
		rows.verifyAgainst(t, map[string]any{"evidence": d.catalog.Directory}, &report)
		require.True(t, report.Checked)
		t.Log("archive catalog: five publication checks and the four-way upgrade checked against the Go catalog")
	}
	return d.catalog
}

func TestPairArchiveMatrix(t *testing.T) {
	good := syntheticArchive()
	require.True(t, good.valid())
	for name, change := range map[string]func(*archiveBatch){
		"missing":    func(m *archiveBatch) { m[archiveNewOld] = archivePair{} },
		"swapped":    func(m *archiveBatch) { m[archiveOldNew], m[archiveNewOld] = m[archiveNewOld], m[archiveOldNew] },
		"sameGarden": func(m *archiveBatch) { m[archiveControl] = m[archiveBefore] },
		"sharedApp": func(m *archiveBatch) {
			m[archiveControl].Teacher.AppID = m[archiveBefore].Parent.AppID
			m[archiveControl].Parent.PeerID = m[archiveBefore].Parent.AppID
		},
		"otherSource":      func(m *archiveBatch) { m[archiveAfter].Source = "other" },
		"otherBuild":       func(m *archiveBatch) { m[archiveOldNew].Parent.BuildSHA256 = m[archiveControl].Parent.BuildSHA256 },
		"otherLogo":        func(m *archiveBatch) { m[archiveNewOld].Logo = m[archiveControl].Logo },
		"wrongEnvironment": func(m *archiveBatch) { m[archiveControl].Parent.Environment = "production" },
	} {
		t.Run(name, func(t *testing.T) {
			bad := good
			change(&bad)
			require.False(t, bad.valid())
		})
	}
}

func TestPairArchiveDelivery(t *testing.T) {
	rows := loadArchive(t)
	if os.Getenv(authharness.TestDSNEnv) == "" {
		// Never fall back to a development database for externally supplied IDs.
		require.Empty(t, os.Getenv("KDG_PAIR_ARCHIVE"), "an archive requires a dedicated MySQL test database")
		require.False(t, testdb.RequireMySQL(), "MySQL is required")
		rows.catalog(t)
		t.Log("archive mode: offline catalog only; no MySQL configured")
		return
	}
	t.Setenv(authharness.RequireDBEnv, "true")
	for _, order := range [][2]string{{"teacher", "parent"}, {"parent", "teacher"}} {
		t.Run(order[0]+"First", func(t *testing.T) {
			checkArchiveDelivery(t, rows, order[0], order[1])
		})
	}
}
