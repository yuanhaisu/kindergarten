package service_test

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/issuance"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

func registerArchive(p *pairProcess, h *authharness.Harness, catalog issuance.Catalog, row archivePair) *delivery {
	t := p.t
	t.Helper()
	d := &delivery{t: t, h: h, catalog: catalog, kg: pairGardenWithID(t, h, row.Teacher.KindergartenID)}
	for _, app := range []issuance.Receipt{row.Teacher, row.Parent} {
		pairMember(t, h, d.kg.ID, app.AppID, app.Role)
		writePairKey(t, p.boot.Keys, app.AppID, app.Role, 1)
	}
	registration := service.PairRegistration{Reason: "合成归档验收",
		Teacher: service.AppRegistration{AppID: row.Teacher.AppID, Name: row.Teacher.Name},
		Parent:  service.AppRegistration{AppID: row.Parent.AppID, Name: row.Parent.Name}}
	p.call("PUT", pairPath(d.kg.ID), p.platform, registration, 200, &d.pair)
	require.Equal(t, row.Revision, d.pair.Revision)
	require.False(t, d.pair.BusinessOpen)
	return d
}

func archiveSnapshot(p *pairProcess, d *delivery, row archivePair) {
	p.t.Helper()
	p.snapshot(d)
	require.True(p.t, d.pair.BusinessOpen)
	check := func(app *service.AppDetail, r issuance.Receipt) {
		p.t.Helper()
		require.True(p.t, app.Verified && !app.Suspended)
		require.Equal(p.t, r.AppID, app.AppID)
		require.Equal(p.t, r.Name, app.Name)
		require.Equal(p.t, r.ReleaseVersion, app.ReleaseVersion)
		require.Equal(p.t, r.BrandVersion, app.BrandVersion)
		require.Equal(p.t, r.BuildSHA256, app.BuildSHA256)
		require.Equal(p.t, r.ReviewRef, app.ReviewRef)
	}
	check(d.pair.Teacher, row.Teacher)
	check(d.pair.Parent, row.Parent)
	p.target(d, row.Teacher.ReleaseVersion, 200)
	p.t.Logf("archive transition garden=%d revision=%d candidate=%s teacher=%s parent=%s builds=%s/%s",
		d.kg.ID, d.pair.Revision, row.Candidate, d.pair.Teacher.ReleaseVersion, d.pair.Parent.ReleaseVersion,
		d.pair.Teacher.BuildSHA256, d.pair.Parent.BuildSHA256)
}

// TC-DMP-0022. A missing receipt and an absent review are distinct errors.
// Use the actual compiled versions for BOTH denied logins, including the side
// without a release on file. The control garden remains open throughout.
func archiveHalfRelease(writer, reader *pairProcess, d *delivery, old archivePair, first, second string, control func(*pairProcess)) {
	t := d.t
	t.Helper()
	other := old.receipt(second)
	file := other.AppID + "." + other.ReleaseVersion
	require.NoError(t, os.Remove(filepath.Join(d.catalog.Directory, file+".json")))
	writer.action(d, "verify", first, 200)
	writer.actionAt(d, "release", first, old.receipt(first).ReleaseVersion, 200)
	closed := func() {
		t.Helper()
		require.False(t, d.pair.BusinessOpen)
		reader.snapshot(d)
		reader.loginAt(d, "teacher", old.Teacher.ReleaseVersion, 403)
		reader.loginAt(d, "parent", old.Parent.ReleaseVersion, 403)
		reader.target(d, old.Teacher.ReleaseVersion, 403)
		control(reader)
	}
	closed()
	writer.action(d, "verify", second, 200)
	before := processAudit(d)
	for _, issue := range []string{"missing", "unreviewed"} {
		if issue == "unreviewed" {
			withdrawn := other
			withdrawn.ReviewRef = ""
			d.write(file, withdrawn)
		}
		writer.actionAt(d, "release", second, other.ReleaseVersion, 409)
		writer.action(d, "open", "", 409)
		closed()
		t.Logf("archive rejected %s %s; ordinary users denied", issue, second)
	}
	archiveWriteReceipt(d, other)
	writer.actionAt(d, "release", second, other.ReleaseVersion, 200)
	closed()
	writer.action(d, "open", "", 200)
	archiveSnapshot(reader, d, old)
	release := "release/" + second
	assertProcessAudit(d, before, []string{release, "open", release, "open"}, []string{release, "open"})
}

// TC-DMP-0023/0024. An incorrect candidate cannot change the serving pair.
// If a current record is inconsistent at runtime, the route lookup must fail
// without disclosing a target. Only disposable test records are ever edited.
func archiveRejectChanges(writer, reader *pairProcess, d *delivery, rows archiveBatch, role string, control func(*pairProcess)) {
	t := d.t
	t.Helper()
	old, next, other := rows[archiveBefore], rows[archiveAfter], rows[archiveControl]
	current, replacement, foreign := old.receipt(role), next.receipt(role), other.receipt(role)
	before := processAudit(d)
	var failed []string
	reject := func() {
		t.Helper()
		writer.actionAt(d, "release", role, replacement.ReleaseVersion, 409)
		failed = append(failed, "release/"+role)
		reader.snapshot(d)
		control(reader)
	}
	for _, change := range []struct {
		name   string
		mutate func(*issuance.Receipt)
	}{
		{"garden", func(r *issuance.Receipt) { r.KindergartenID = foreign.KindergartenID }},
		{"app", func(r *issuance.Receipt) { r.AppID = foreign.AppID }},
		{"peer", func(r *issuance.Receipt) { r.PeerID = foreign.PeerID }},
		{"brand", func(r *issuance.Receipt) { r.BrandSHA256 = foreign.BrandSHA256 }},
		{"build", func(r *issuance.Receipt) { r.BuildSHA256 = foreign.BuildSHA256 }},
		{"environment", func(r *issuance.Receipt) { r.Environment = "production" }},
		{"version", func(r *issuance.Receipt) { r.ReleaseVersion = current.ReleaseVersion }},
	} {
		bad := replacement
		change.mutate(&bad)
		d.write(replacement.AppID+"."+replacement.ReleaseVersion, bad)
		reject()
		reader.target(d, old.Teacher.ReleaseVersion, 200)
		archiveWriteReceipt(d, replacement)

		bad = current
		change.mutate(&bad)
		if change.name == "version" {
			bad.ReleaseVersion = replacement.ReleaseVersion
		}
		d.write(current.AppID+"."+current.ReleaseVersion, bad)
		reader.target(d, old.Teacher.ReleaseVersion, 403)
		archiveWriteReceipt(d, current)
		reader.target(d, old.Teacher.ReleaseVersion, 200)
		t.Logf("archive rejected %s mismatch for %s at release and route lookup", change.name, role)
	}
	for _, row := range rows[:archiveControl] {
		archiveWriteObservation(d, row, false)
		reject()
		if row == old {
			reader.target(d, old.Teacher.ReleaseVersion, 403)
		}
		archiveWriteObservation(d, row, true)
		reader.target(d, old.Teacher.ReleaseVersion, 200)
		t.Logf("archive rejected incompatibility candidate=%s teacher=%s parent=%s",
			row.Candidate, row.Teacher.ReleaseVersion, row.Parent.ReleaseVersion)
	}
	assertProcessAudit(d, before, failed, nil)
}

func (rows archiveBatch) rollbackCheck(d *delivery, row archivePair, role string, refused bool) {
	d.t.Helper()
	if os.Getenv("KDG_PAIR_ARCHIVE") == "" {
		return
	}
	var result struct {
		Refused  bool
		Revision uint64
		Teacher  string `json:"teacher_build_sha256"`
		Parent   string `json:"parent_build_sha256"`
	}
	rows.verifyAgainst(d.t, map[string]any{"evidence": d.catalog.Directory, "live": d.pair,
		"role": role, "target": row.receipt(role).ReleaseVersion}, &result)
	require.Equal(d.t, refused, result.Refused)
	if !refused {
		require.Equal(d.t, d.pair.Revision, result.Revision)
		require.Equal(d.t, row.Teacher.BuildSHA256, result.Teacher)
		require.Equal(d.t, row.Parent.BuildSHA256, result.Parent)
	}
	d.t.Logf("archive rollback preflight role=%s revision=%d refused=%t", role, d.pair.Revision, refused)
}

func checkArchiveDelivery(t *testing.T, rows archiveBatch, first, second string) {
	catalog := rows.catalog(t)
	h := authharness.New(t)
	cfg := pairBoot{Keys: t.TempDir(), Releases: catalog.Directory, Redis: h.Redis.Addr(), Environment: catalog.Environment}
	require.NoError(t, os.Chmod(cfg.Keys, 0700))
	writer, reader := startPairProcess(t, h, cfg), startPairProcess(t, h, cfg)
	old, next, other := rows[archiveBefore], rows[archiveAfter], rows[archiveControl]
	b := registerArchive(writer, h, catalog, other)
	for _, app := range []issuance.Receipt{other.Teacher, other.Parent} {
		writer.action(b, "verify", app.Role, 200)
		writer.actionAt(b, "release", app.Role, app.ReleaseVersion, 200)
	}
	writer.action(b, "open", "", 200)
	archiveSnapshot(reader, b, other)
	control := processControlAt(writer, reader, b, other.Teacher.ReleaseVersion, other.Parent.ReleaseVersion)
	a := registerArchive(writer, h, catalog, old)
	archiveHalfRelease(writer, reader, a, old, first, second, control)
	current := processProfilesAt(writer, reader, a, old.Teacher.ReleaseVersion, old.Parent.ReleaseVersion)
	task := processTask(writer, reader, a, current["parent"])
	mark := processMark(a, task, current["parent"])

	// TC-DMP-0025. A compatible candidate without served history is ineligible.
	before := processAudit(a)
	reserve := map[string]service.LoginResult{}
	for _, role := range []string{first, second} {
		reserve[role] = writer.loginAt(a, role, old.receipt(role).ReleaseVersion, 200)
		require.True(t, reserve[role].RefreshToken != "" && reserve[role].RefreshToken != current[role].RefreshToken)
		rows.rollbackCheck(a, next, role, true)
		writer.actionAt(a, "rollback", role, next.receipt(role).ReleaseVersion, 409)
		reader.snapshot(a)
		reader.signedProfile(current[role], role)
	}
	writer.action(a, "close", "", 200)
	reader.snapshot(a)
	require.False(t, a.pair.BusinessOpen)
	reader.target(a, old.Teacher.ReleaseVersion, 403)
	for _, role := range []string{first, second} {
		reader.revoked(current[role])
		reader.loginAt(a, role, old.receipt(role).ReleaseVersion, 403)
	}
	reader.receipt(task, current["parent"], 401)
	require.Equal(t, mark, processMark(a, task, current["parent"]))
	control(reader)
	writer.action(a, "open", "", 200)
	archiveSnapshot(reader, a, old)
	assertProcessAudit(a, before, []string{"rollback/" + first, "rollback/" + second}, []string{"close", "open"})
	for _, role := range []string{first, second} {
		reader.access(current[role], 401)
		reader.revoked(reserve[role])
		version := old.receipt(role).ReleaseVersion
		current[role] = writer.loginAt(a, role, version, 200)
		reserve[role] = writer.loginAt(a, role, version, 200)
		require.True(t, reserve[role].RefreshToken != "" && reserve[role].RefreshToken != current[role].RefreshToken)
		reader.signedProfile(current[role], role)
	}
	archiveRejectChanges(writer, reader, a, rows, first, control)

	step := func(action, role, peer string, from, to archivePair) {
		t.Helper()
		if action == "rollback" {
			rows.rollbackCheck(a, to, role, false)
		}
		oldLogin := current[role]
		writer.actionAt(a, action, role, to.receipt(role).ReleaseVersion, 200)
		archiveSnapshot(reader, a, to)
		reader.revoked(oldLogin)
		reader.loginAt(a, role, from.receipt(role).ReleaseVersion, 403)
		if role == "teacher" {
			reader.target(a, from.Teacher.ReleaseVersion, 403)
		} else {
			reader.receipt(task, oldLogin, 401)
		}
		require.Equal(t, mark, processMark(a, task, current["parent"]))
		reader.signedProfile(current[peer], peer)
		fresh := writer.loginAt(a, role, to.receipt(role).ReleaseVersion, 200)
		require.Equal(t, oldLogin.User.ID, fresh.User.ID)
		current[role] = fresh
		reader.signedProfile(fresh, role)
		reader.receipt(task, current["parent"], 200)
		mark = processMark(a, task, current["parent"])
		control(reader)
	}
	mixed, back := rows[archiveNewOld], rows[archiveOldNew]
	if first == "parent" {
		mixed, back = back, mixed
	}
	before = processAudit(a)
	step("release", first, second, old, mixed)
	writer.stop()
	reader.stop()
	writer, reader = startPairProcess(t, h, cfg), startPairProcess(t, h, cfg)
	archiveSnapshot(reader, a, mixed)
	reader.signedProfile(current[first], first)
	control(reader)
	step("release", second, first, mixed, next)
	assertProcessAudit(a, before, nil, []string{"release/" + first, "release/" + second})

	before = processAudit(a)
	local := old.receipt(first)
	a.write(local.AppID+"."+local.ReleaseVersion, other.receipt(first))
	writer.actionAt(a, "rollback", first, local.ReleaseVersion, 409)
	reader.snapshot(a)
	reader.signedProfile(current[first], first)
	control(reader)
	archiveWriteReceipt(a, local)
	archiveWriteObservation(a, back, false)
	writer.actionAt(a, "rollback", first, local.ReleaseVersion, 409)
	reader.snapshot(a)
	archiveWriteObservation(a, back, true)
	step("rollback", first, second, next, back)
	step("rollback", second, first, back, old)
	assertProcessAudit(a, before, []string{"rollback/" + first, "rollback/" + first}, []string{"rollback/" + first, "rollback/" + second})
	for _, role := range []string{first, second} {
		reader.revoked(reserve[role])
		reader.signedProfile(current[role], role)
		reader.refresh(current[role], 200)
	}
	reader.receipt(task, reserve["parent"], 401)
	require.Equal(t, mark, processMark(a, task, current["parent"]))
	control(reader)
}
