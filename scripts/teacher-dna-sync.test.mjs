import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as teacherDna from './teacher-dna-sync.mjs';
import { buildFingerprint, designFingerprint, sourceFingerprint, stampBuildTarget } from './design-evidence.mjs';
import { createSyntheticManifest, createSyntheticTarget } from './fixtures/design-evidence-fixture.mjs';
import { requiredScreenshotStates } from './design-state-matrix.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const script = path.join(repoRoot, 'scripts/teacher-dna-sync.mjs');
const designRel = 'docs/design-previews/2026-11-19-teacher-dna-validation';
const fixtureNow = new Date().toISOString();
const fixtureAt = (minutes) => new Date(Date.parse(fixtureNow) + minutes * 60 * 1000).toISOString();

async function createTeacherDnaFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'teacher-dna-sync-'));
  const copyFile = (relative) => {
    const source = path.join(repoRoot, relative);
    if (!fs.existsSync(source)) return;
    const target = path.join(root, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
  };
  for (const file of [
    'scripts/teacher-dna-sync.mjs',
    'scripts/design-source-graph.mjs',
    'scripts/design-state-matrix.mjs',
    'scripts/design-sync.mjs',
    'scripts/design-evidence.mjs',
    'scripts/design-semantic-gate.mjs',
    'scripts/build-theme-css.mjs',
    'docs/design-evidence/gate-checkpoint.json',
    'shared-design-tokens/tokens.json',
    'shared-design-tokens/build/css/themes.css',
    'shared-design-tokens/build/css/tokens-teacher.css',
    'shared-design-tokens/build/scss/tokens-teacher.scss',
    `${designRel}/_shared/production-inventory.mjs`,
    `${designRel}/_shared/production-inventory.contract.json`,
    `${designRel}/_shared/fonts.css`,
    `${designRel}/_shared/teacher-dna.css`,
    `${designRel}/_shared/teacher-dna.js`,
    `${designRel}/_shared/notice-cover.svg`,
    `${designRel}/_shared/task-cover-autumn.svg`,
  ]) copyFile(file);
  const fixtureCheckpointFile = path.join(root, 'docs/design-evidence/gate-checkpoint.json');
  const fixtureCheckpoint = JSON.parse(fs.readFileSync(fixtureCheckpointFile, 'utf8'));
  fixtureCheckpoint.verifiedAt = fixtureAt(-60);
  fs.writeFileSync(fixtureCheckpointFile, `${JSON.stringify(fixtureCheckpoint, null, 2)}\n`);
  fs.cpSync(path.join(repoRoot, 'teacher/src'), path.join(root, 'teacher/src'), { recursive: true });
  fs.cpSync(path.join(repoRoot, 'shared-ui'), path.join(root, 'shared-ui'), { recursive: true });
  fs.cpSync(path.join(repoRoot, `${designRel}/teacher`), path.join(root, `${designRel}/teacher`), { recursive: true });
  fs.cpSync(path.join(repoRoot, `${designRel}/_shared`), path.join(root, `${designRel}/_shared`), {
    recursive: true,
    filter: (source) => !source.endsWith('.png'),
  });
  fs.mkdirSync(path.join(root, 'docs/design-evidence'), { recursive: true });
  const teacherPolicy = { ...JSON.parse(fs.readFileSync(path.join(repoRoot, 'docs/design-evidence/semantic-policy.json'), 'utf8')), surface: 'teacher', synthetic: true };
  fs.writeFileSync(path.join(root, 'docs/design-evidence/semantic-policy-teacher.json'), `${JSON.stringify(teacherPolicy, null, 2)}\n`);
  const buildDir = path.join(root, 'teacher/dist/dev/mp-weixin');
  fs.mkdirSync(buildDir, { recursive: true });
  const buildStartedAt = fixtureAt(-120);
  const buildCompletedAt = fixtureAt(-119);
  const appFile = path.join(buildDir, 'app.js');
  fs.writeFileSync(appFile, '// synthetic teacher build fixture\n');
  fs.utimesSync(appFile, new Date(buildStartedAt), new Date(buildCompletedAt));
  fs.writeFileSync(path.join(buildDir, 'design-build.json'), `${JSON.stringify({ sha256: buildFingerprint(root, 'teacher'), commit: 'synthetic-teacher', tree: 'synthetic-tree', dirty: false, sourceSha256: sourceFingerprint(root, 'teacher'), designSourceSha256: designFingerprint(root, 'teacher'), createdAt: buildCompletedAt, targets: {} }, null, 2)}\n`);
  fs.writeFileSync(path.join(buildDir, 'design-build-session.json'), `${JSON.stringify({ schemaVersion: 1, surface: 'teacher', attestation: 'synthetic-fixture', command: 'synthetic-fixture', startedAt: buildStartedAt, completedAt: buildCompletedAt, commit: 'synthetic-teacher', tree: 'synthetic-tree', dirty: false, sourceSha256: sourceFingerprint(root, 'teacher'), designSha256: designFingerprint(root, 'teacher'), distSha256: buildFingerprint(root, 'teacher') }, null, 2)}\n`);
  const fixtureScript = path.join(root, 'scripts/teacher-dna-sync.mjs');
  return {
    root,
    lockFile: path.join(root, designRel, 'teacher-dna.lock.json'),
    run(...args) {
      return spawnSync(process.execPath, [fixtureScript, ...args, '--test-only-synthetic-fixture'], { cwd: root, encoding: 'utf8', env: { ...process.env, NODE_ENV: 'test' } });
    },
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

async function createTeacherEvidence(fixture, face, tier = 'v1') {
  const fixtureModule = await import(pathToFileURL(path.join(fixture.root, 'scripts/teacher-dna-sync.mjs')).href);
  const entries = await fixtureModule.buildEntries();
  const entry = tier === 'v1' ? entries.v1[face] : entries.baseline[face];
  const checkpointFile = path.join(fixture.root, 'docs/design-evidence/gate-checkpoint.json');
  const checkpoint = {
    uri: 'docs/design-evidence/gate-checkpoint.json',
    sha256: crypto.createHash('sha256').update(fs.readFileSync(checkpointFile)).digest('hex'),
  };
  const unstamped = fixtureModule.faceEvidenceFingerprints(entry.route, { targetId: face, designSha256: entry.designSha256, allowUnstamped: true, requireSemanticPolicy: tier !== 'baseline', allowSyntheticFixture: true });
  stampBuildTarget(fixture.root, 'teacher', face, unstamped, { allowSyntheticFixture: true });
  const current = fixtureModule.faceEvidenceFingerprints(entry.route, { targetId: face, designSha256: entry.designSha256, requireSemanticPolicy: tier !== 'baseline', allowSyntheticFixture: true });
  const target = createSyntheticTarget({
    artifactRoot: path.join(fixture.root, 'evidence'),
    target: {
      targetType: 'design-surface',
      targetId: face,
      surface: 'teacher',
      tier,
      route: entry.route,
      source: entry.source,
      query: null,
      designRef: `${designRel}/${entry.designDir}`,
      screenshotStates: requiredScreenshotStates({ targetType: 'design-surface', targetId: face, surface: 'teacher', tier }) || ['default'],
    },
    current,
    checkpoint,
  });
  const manifestFile = path.join(fixture.root, `evidence-${face}.json`);
  fs.writeFileSync(manifestFile, `${JSON.stringify(createSyntheticManifest([target], checkpoint), null, 2)}\n`);
  return { manifestFile, target, current };
}

test('teacher production inventory preserves route and design-face tiers', () => {
  assert.deepEqual(teacherDna.validateInventoryShape(), []);
  assert.equal(teacherDna.inventory.v1Faces.length, 8);
  assert.equal(new Set(teacherDna.inventory.v1Faces.map((item) => item.route)).size, 6);
  assert.equal(teacherDna.inventory.baselineFaces.length, 7);
  assert.equal(new Set(teacherDna.inventory.baselineFaces.map((item) => item.route)).size, 5);
  assert.equal(teacherDna.inventory.noDnaRoutes.length, 14);
  const noticeFaces = teacherDna.inventory.v1Faces.filter((item) => item.route === 'pages/notice/index');
  assert.deepEqual(noticeFaces.map((item) => item.face), ['08-notice-index', '08a-notice-detail', '08b-notice-receipts']);
  for (const item of [...teacherDna.inventory.v1Faces, ...teacherDna.inventory.baselineFaces]) {
    assert.ok(fs.existsSync(path.join(repoRoot, `teacher/src/${item.route}.vue`)), item.route);
  }
  for (const route of teacherDna.inventory.noDnaRoutes) {
    assert.ok(fs.existsSync(path.join(repoRoot, `teacher/src/${route}.vue`)), route);
  }
});

test('reopen clears teacher acceptance and records current pending baselines', async () => {
  const entries = await teacherDna.buildEntries();
  const lock = structuredClone(teacherDna.loadLock());
  const selected = teacherDna.reopenTargets(lock, entries, ['01-growth-create', '06-growth-index'], '#321 runtime evidence pending');
  assert.deepEqual(selected.map((item) => item.target), ['01-growth-create', '06-growth-index']);
  const create = lock.v1['01-growth-create'];
  const index = lock.baseline['06-growth-index'];
  assert.equal(create.status, 'pending');
  assert.equal(index.status, 'functional-pending');
  for (const saved of [create, index]) {
    assert.equal(saved.reviewedAt, null);
    assert.equal(saved.reason, '#321 runtime evidence pending');
    assert.ok(saved.codeSha256);
    assert.ok(saved.depsSha);
    assert.ok(saved.supportSha256);
    assert.ok(saved.sharedSha256);
    assert.ok(saved.tokenSha256);
    assert.equal(saved.evidence, undefined);
  }
});

test('teacher inventory contract rejects same-count route and design-face replacement', () => {
  const contract = JSON.parse(fs.readFileSync(path.join(repoRoot, `${designRel}/_shared/production-inventory.contract.json`), 'utf8'));
  assert.deepEqual(teacherDna.validateInventoryContract(teacherDna.inventory, contract), []);
  const replaced = structuredClone(teacherDna.inventory);
  replaced.v1Faces[0].route = 'pages/notice/index';
  assert.ok(teacherDna.validateInventoryContract(replaced, contract).length > 0);
  const noDnaReplaced = structuredClone(teacherDna.inventory);
  noDnaReplaced.noDnaRoutes[0] = 'pages/notice/index';
  assert.ok(teacherDna.validateInventoryContract(noDnaReplaced, contract).length > 0);
});

test('committed teacher lock is pending and never counts baseline or NO_DNA as DNA', async () => {
  const entries = await teacherDna.buildEntries();
  const lock = teacherDna.loadLock();
  assert.equal(Object.keys(lock.v1).length, 8);
  assert.equal(Object.values(lock.v1).filter((item) => item.status === 'accepted').length, 0);
  assert.equal(Object.keys(lock.baseline).length, 7);
  assert.ok(Object.values(lock.baseline).every((item) => item.status === 'functional-pending'));
  assert.equal(Object.keys(lock.noDna).length, 14);
  assert.ok(Object.values(lock.noDna).every((item) => item.status === 'follow-up'));
  assert.equal(lock.inventorySha256, entries.inventorySha256);
  const checked = spawnSync(process.execPath, [script, 'check'], { cwd: repoRoot, encoding: 'utf8' });
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
});

test('teacher sync creates a complete pending production lock in a fixture repository', async () => {
  const fixture = await createTeacherDnaFixture();
  try {
    const synced = fixture.run('sync');
    assert.equal(synced.status, 0, synced.stdout + synced.stderr);
    const lock = JSON.parse(fs.readFileSync(fixture.lockFile, 'utf8'));
    assert.equal(Object.keys(lock.v1).length, 8);
    assert.equal(Object.keys(lock.baseline).length, 7);
    assert.equal(Object.keys(lock.noDna).length, 14);
    assert.equal(fixture.run('check', '--evidence-root', path.join(fixture.root, 'evidence')).status, 0);
  } finally {
    fixture.cleanup();
  }
});

test('teacher accept requires evidence and rejects baseline or NO_DNA DNA acceptance', async () => {
  const fixture = await createTeacherDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    const noEvidence = fixture.run('accept', '01-growth-create', '--reason', 'synthetic acceptance');
    assert.equal(noEvidence.status, 1, noEvidence.stdout + noEvidence.stderr);
    assert.match(noEvidence.stderr, /--evidence/);

    const baseline = fixture.run('accept', '03-notice-create', '--reason', 'synthetic acceptance');
    assert.equal(baseline.status, 1, baseline.stdout + baseline.stderr);
    assert.match(baseline.stderr, /--functional/);

    const noDna = fixture.run('accept', 'pages/calendar/index', '--reason', 'synthetic acceptance');
    assert.equal(noDna.status, 1, noDna.stdout + noDna.stderr);
    assert.match(noDna.stderr, /NO_DNA|未知/);
  } finally {
    fixture.cleanup();
  }
});

test('teacher v1 evidence accepts while baseline remains functional-only', async () => {
  const fixture = await createTeacherDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    const v1 = await createTeacherEvidence(fixture, '01-growth-create');
    const accepted = fixture.run('accept', '01-growth-create', '--evidence', v1.manifestFile, '--evidence-root', path.join(fixture.root, 'evidence'), '--reason', 'synthetic v1 acceptance');
    assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);

    const baseline = await createTeacherEvidence(fixture, '03-notice-create', 'baseline');
    const functional = fixture.run('accept', '03-notice-create', '--functional', '--evidence', baseline.manifestFile, '--evidence-root', path.join(fixture.root, 'evidence'), '--reason', 'synthetic functional acceptance');
    assert.equal(functional.status, 0, functional.stdout + functional.stderr);

    const lock = JSON.parse(fs.readFileSync(fixture.lockFile, 'utf8'));
    assert.equal(lock.v1['01-growth-create'].status, 'accepted');
    assert.equal(lock.baseline['03-notice-create'].status, 'functional-pass');
    assert.notEqual(lock.baseline['03-notice-create'].status, 'accepted');
    assert.equal(fixture.run('check', '--evidence-root', path.join(fixture.root, 'evidence')).status, 0);
  } finally {
    fixture.cleanup();
  }
});

test('teacher baseline functional-pass does not require a DNA semantic policy', async () => {
  const fixture = await createTeacherDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    fs.rmSync(path.join(fixture.root, 'docs/design-evidence/semantic-policy-teacher.json'));
    const buildManifestFile = path.join(fixture.root, 'teacher/dist/dev/mp-weixin/design-build.json');
    const buildManifest = JSON.parse(fs.readFileSync(buildManifestFile, 'utf8'));
    buildManifest.designSourceSha256 = designFingerprint(fixture.root, 'teacher');
    fs.writeFileSync(buildManifestFile, `${JSON.stringify(buildManifest, null, 2)}\n`);
    const sessionFile = path.join(fixture.root, 'teacher/dist/dev/mp-weixin/design-build-session.json');
    const session = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    session.designSha256 = designFingerprint(fixture.root, 'teacher');
    fs.writeFileSync(sessionFile, `${JSON.stringify(session, null, 2)}\n`);
    const evidence = await createTeacherEvidence(fixture, '03-notice-create', 'baseline');
    const accepted = fixture.run('accept', '03-notice-create', '--functional', '--evidence', evidence.manifestFile, '--evidence-root', path.join(fixture.root, 'evidence'), '--reason', 'synthetic functional acceptance without DNA policy');
    assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);
    const lock = JSON.parse(fs.readFileSync(fixture.lockFile, 'utf8'));
    assert.equal(lock.baseline['03-notice-create'].status, 'functional-pass');
    assert.equal(lock.baseline['03-notice-create'].evidence.targetId, '03-notice-create');
  } finally {
    fixture.cleanup();
  }
});

test('teacher no-change sync preserves accepted and functional-pass evidence', async () => {
  const fixture = await createTeacherDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    const v1 = await createTeacherEvidence(fixture, '01-growth-create');
    const baseline = await createTeacherEvidence(fixture, '03-notice-create', 'baseline');
    assert.equal(fixture.run('accept', '01-growth-create', '--evidence', v1.manifestFile, '--evidence-root', path.join(fixture.root, 'evidence'), '--reason', 'synthetic v1 acceptance').status, 0);
    assert.equal(fixture.run('accept', '03-notice-create', '--functional', '--evidence', baseline.manifestFile, '--evidence-root', path.join(fixture.root, 'evidence'), '--reason', 'synthetic baseline acceptance').status, 0);
    const before = JSON.parse(fs.readFileSync(fixture.lockFile, 'utf8'));
    assert.equal(fixture.run('sync').status, 0);
    const after = JSON.parse(fs.readFileSync(fixture.lockFile, 'utf8'));
    assert.deepEqual(after.v1['01-growth-create'], before.v1['01-growth-create']);
    assert.deepEqual(after.baseline['03-notice-create'], before.baseline['03-notice-create']);
    assert.equal(fixture.run('check', '--evidence-root', path.join(fixture.root, 'evidence')).status, 0);
  } finally {
    fixture.cleanup();
  }
});

test('teacher check rejects empty evidence for accepted v1 and functional baseline faces', async () => {
  const fixture = await createTeacherDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    const lock = JSON.parse(fs.readFileSync(fixture.lockFile, 'utf8'));
    lock.v1['01-growth-create'] = { ...lock.v1['01-growth-create'], status: 'accepted', codeSha256: 'a'.repeat(64), depsSha: 'b'.repeat(64), reviewedAt: '2026-12-10', reason: 'synthetic empty evidence', evidence: {} };
    lock.baseline['03-notice-create'] = { ...lock.baseline['03-notice-create'], status: 'functional-pass', codeSha256: 'a'.repeat(64), depsSha: 'b'.repeat(64), reviewedAt: '2026-12-10', reason: 'synthetic empty evidence', evidence: {} };
    fs.writeFileSync(fixture.lockFile, `${JSON.stringify(lock, null, 2)}\n`);
    const checked = fixture.run('check');
    assert.equal(checked.status, 1, checked.stdout + checked.stderr);
    assert.match(checked.stderr, /01-growth-create:.*evidence/);
    assert.match(checked.stderr, /03-notice-create:.*evidence/);
  } finally {
    fixture.cleanup();
  }
});

test('teacher baseline source drift invalidates functional-pass evidence', async () => {
  const fixture = await createTeacherDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    const evidence = await createTeacherEvidence(fixture, '03-notice-create', 'baseline');
    const evidenceRoot = path.join(fixture.root, 'evidence');
    const accepted = fixture.run('accept', '03-notice-create', '--functional', '--evidence', evidence.manifestFile, '--evidence-root', evidenceRoot, '--reason', 'synthetic baseline acceptance');
    assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);
    assert.equal(fixture.run('check', '--evidence-root', evidenceRoot).status, 0);
    fs.appendFileSync(path.join(fixture.root, 'teacher/src/pages/notice/create.vue'), '\n<!-- synthetic baseline source drift -->\n');
    const drifted = fixture.run('check', '--evidence-root', evidenceRoot);
    assert.equal(drifted.status, 1, drifted.stdout + drifted.stderr);
    assert.match(drifted.stderr, /codeSha256|depsSha|当前基线|source 指纹/);
  } finally {
    fixture.cleanup();
  }
});

test('teacher NO_DNA lock identity must match inventory route, source and tier', async () => {
  const fixture = await createTeacherDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    const lock = JSON.parse(fs.readFileSync(fixture.lockFile, 'utf8'));
    lock.noDna['pages/calendar/index'].source = 'teacher/src/pages/wrong.vue';
    lock.noDna['pages/calendar/create'].tier = 'v1';
    fs.writeFileSync(fixture.lockFile, `${JSON.stringify(lock, null, 2)}\n`);
    const checked = fixture.run('check');
    assert.equal(checked.status, 1, checked.stdout + checked.stderr);
    assert.match(checked.stderr, /NO_DNA|route\/source\/tier/);
  } finally {
    fixture.cleanup();
  }
});

test('teacher shared-base drift reopens accepted v1 faces on sync', async () => {
  const fixture = await createTeacherDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    const evidence = await createTeacherEvidence(fixture, '02-home-feed');
    assert.equal(fixture.run('accept', '02-home-feed', '--evidence', evidence.manifestFile, '--evidence-root', path.join(fixture.root, 'evidence'), '--reason', 'synthetic acceptance').status, 0);
    fs.appendFileSync(path.join(fixture.root, 'shared-ui/AppButton.vue'), '\n<!-- synthetic teacher shared drift -->\n');
    assert.equal(fixture.run('check').status, 1);
    assert.equal(fixture.run('sync').status, 0);
    const lock = JSON.parse(fs.readFileSync(fixture.lockFile, 'utf8'));
    assert.equal(lock.v1['02-home-feed'].status, 'pending');
    assert.equal(lock.v1['02-home-feed'].evidence, undefined);
    assert.equal(fixture.run('check', '--evidence-root', path.join(fixture.root, 'evidence')).status, 0);
  } finally {
    fixture.cleanup();
  }
});

test('teacher reopen rejects partial shared drift and --reopen-affected expands every accepted face', async () => {
  const fixture = await createTeacherDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    const v1 = await createTeacherEvidence(fixture, '01-growth-create');
    const baseline = await createTeacherEvidence(fixture, '03-notice-create', 'baseline');
    const evidenceRoot = path.join(fixture.root, 'evidence');
    assert.equal(fixture.run('accept', '01-growth-create', '--evidence', v1.manifestFile, '--evidence-root', evidenceRoot, '--reason', 'synthetic v1 before shared drift').status, 0);
    assert.equal(fixture.run('accept', '03-notice-create', '--functional', '--evidence', baseline.manifestFile, '--evidence-root', evidenceRoot, '--reason', 'synthetic baseline before shared drift').status, 0);
    const beforeText = fs.readFileSync(fixture.lockFile, 'utf8');
    const before = JSON.parse(beforeText);
    assert.equal(before.v1['01-growth-create'].status, 'accepted');
    assert.equal(before.baseline['03-notice-create'].status, 'functional-pass');

    fs.appendFileSync(path.join(fixture.root, 'shared-ui/AppButton.vue'), '\n<!-- shared drift before teacher reopen -->\n');
    fs.appendFileSync(path.join(fixture.root, 'teacher/src/App.vue'), '\n<!-- support drift before teacher reopen -->\n');
    const rejected = fixture.run('reopen', '01-growth-create', '--reason', 'only one accepted face');
    assert.equal(rejected.status, 1, rejected.stdout + rejected.stderr);
    assert.match(rejected.stderr, /--shared|reopen-affected/);
    assert.equal(fs.readFileSync(fixture.lockFile, 'utf8'), beforeText, '拒绝部分重开时不得推进全局基线或改写锁');
    assert.equal(fixture.run('check').status, 1, 'shared drift 必须继续阻断 check');

    const reopened = fixture.run(
      'reopen',
      '01-growth-create',
      '--shared',
      '--reopen-affected',
      '--reason',
      'shared drift affects every accepted teacher face',
    );
    assert.equal(reopened.status, 0, reopened.stdout + reopened.stderr);
    const after = JSON.parse(fs.readFileSync(fixture.lockFile, 'utf8'));
    assert.equal(after.v1['01-growth-create'].status, 'pending');
    assert.equal(after.v1['01-growth-create'].evidence, undefined);
    assert.equal(after.baseline['03-notice-create'].status, 'functional-pending');
    assert.equal(after.baseline['03-notice-create'].evidence, undefined);
    assert.notEqual(after.support.sha256, before.support.sha256);
    assert.notEqual(after.shared.sha256, before.shared.sha256);
    assert.equal(after.token.sha256, before.token.sha256);
    assert.equal(fixture.run('check', '--evidence-root', evidenceRoot).status, 0);
  } finally {
    fixture.cleanup();
  }
});

test('teacher DNA lock reads and writes reject a repo-external directory junction', async (t) => {
  const fixture = await createTeacherDnaFixture();
  const outside = path.join(path.dirname(fixture.root), `${path.basename(fixture.root)}-design-outside`);
  try {
    assert.equal(fixture.run('sync').status, 0);
    const designRoot = path.join(fixture.root, designRel);
    fs.renameSync(designRoot, outside);
    try {
      fs.symlinkSync(outside, designRoot, process.platform === 'win32' ? 'junction' : 'dir');
    } catch (error) {
      if (['EPERM', 'EACCES'].includes(error.code)) {
        t.skip('directory junction creation is not permitted on this host');
        return;
      }
      throw error;
    }
    const readEscape = fixture.run('check');
    assert.equal(readEscape.status, 1, readEscape.stdout + readEscape.stderr);
    assert.match(readEscape.stderr, /symlink|逃逸|repo/);
    fs.rmSync(path.join(outside, 'teacher-dna.lock.json'), { force: true });
    const writeEscape = fixture.run('sync');
    assert.equal(writeEscape.status, 1, writeEscape.stdout + writeEscape.stderr);
    assert.match(writeEscape.stderr, /symlink|逃逸|repo/);
    assert.equal(fs.existsSync(path.join(outside, 'teacher-dna.lock.json')), false);
  } finally {
    fixture.cleanup();
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('teacher design hash follows shared assets referenced by approved entries', async () => {
  const fixture = await createTeacherDnaFixture();
  try {
    const synced = fixture.run('sync');
    assert.equal(synced.status, 0, synced.stdout + synced.stderr);
    for (const relative of [
      `${designRel}/_shared/notice-cover.svg`,
      `${designRel}/_shared/task-cover-autumn.svg`,
    ]) {
      const file = path.join(fixture.root, relative);
      const original = fs.readFileSync(file);
      fs.appendFileSync(file, '\n<!-- synthetic shared asset drift -->\n');
      const drifted = fixture.run('check');
      assert.equal(drifted.status, 1, drifted.stdout + drifted.stderr);
      assert.match(drifted.stderr, /设计源变了/);
      fs.writeFileSync(file, original);
    }
  } finally {
    fixture.cleanup();
  }
});

test('teacher design drift reopens an accepted v1 face', async () => {
  const fixture = await createTeacherDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    const evidence = await createTeacherEvidence(fixture, '09-tasks-index');
    assert.equal(fixture.run('accept', '09-tasks-index', '--evidence', evidence.manifestFile, '--evidence-root', path.join(fixture.root, 'evidence'), '--reason', 'synthetic acceptance').status, 0);
    const style = path.join(fixture.root, designRel, 'teacher/09-tasks-index/styles.css');
    fs.appendFileSync(style, '\n/* synthetic design drift */\n');
    const drifted = fixture.run('check');
    assert.equal(drifted.status, 1, drifted.stdout + drifted.stderr);
    assert.match(drifted.stderr, /设计源变了/);
    assert.equal(fixture.run('sync').status, 0);
    const lock = JSON.parse(fs.readFileSync(fixture.lockFile, 'utf8'));
    assert.equal(lock.v1['09-tasks-index'].status, 'pending');
    assert.equal(lock.v1['09-tasks-index'].evidence, undefined);
  } finally {
    fixture.cleanup();
  }
});
