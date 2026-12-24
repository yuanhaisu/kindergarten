import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as parentDna from './parent-dna-sync.mjs';
import { buildFingerprint, designFingerprint, sourceFingerprint, stampBuildTarget, gitState } from './design-evidence.mjs';
import { validateParentEvidenceCheck } from './design-final-gate.mjs';
import { createSyntheticManifest, createSyntheticTarget } from './fixtures/design-evidence-fixture.mjs';
import { requiredScreenshotStates } from './design-state-matrix.mjs';

const {
  WAVE1_SLUGS,
  WAVE3_SLUGS,
  CARRY_OVER_SLUGS,
  HIDDEN_SLUGS,
  buildEntries,
  loadLock,
  stalePageReasons,
  reopenPages,
} = parentDna;

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixtureNow = new Date().toISOString();
const fixtureAt = (minutes) => new Date(Date.parse(fixtureNow) + minutes * 60 * 1000).toISOString();

async function createParentDnaFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'parent-dna-sync-'));
  const copyFile = (relative) => {
    const source = path.join(repoRoot, relative);
    if (!fs.existsSync(source)) return;
    const target = path.join(root, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
  };
  for (const file of [
    'scripts/parent-dna-sync.mjs',
    'scripts/design-source-graph.mjs',
    'scripts/design-state-matrix.mjs',
    'scripts/design-policy-input.mjs',
    'website/content/site.ts',
    'scripts/design-sync.mjs',
    'scripts/design-evidence.mjs',
    'scripts/visual-review.mjs',
    'scripts/design-semantic-gate.mjs',
    'scripts/design-build-stamp.mjs',
    'scripts/design-build-session.mjs',
    'scripts/build-theme-css.mjs',
    'docs/design-evidence/gate-checkpoint.json',
    'docs/design-evidence/semantic-policy.json',
    'docs/design-evidence/guard-design-contract.json',
    'docs/design-evidence/guard-policy.json',
    'shared-design-tokens/tokens.json',
    'shared-design-tokens/build/css/themes.css',
    'shared-design-tokens/build/css/tokens-parent.css',
    'shared-design-tokens/build/scss/tokens-parent.scss',
  ]) copyFile(file);
  const fixtureCheckpointFile = path.join(root, 'docs/design-evidence/gate-checkpoint.json');
  const fixtureCheckpoint = JSON.parse(fs.readFileSync(fixtureCheckpointFile, 'utf8'));
  fixtureCheckpoint.verifiedAt = fixtureAt(-60);
  fs.writeFileSync(fixtureCheckpointFile, `${JSON.stringify(fixtureCheckpoint, null, 2)}\n`);
  fs.cpSync(path.join(repoRoot, 'shared-ui'), path.join(root, 'shared-ui'), { recursive: true });
  fs.cpSync(path.join(repoRoot, 'parent/src'), path.join(root, 'parent/src'), { recursive: true });
  const buildDir = path.join(root, 'parent/dist/dev/mp-weixin');
  fs.mkdirSync(buildDir, { recursive: true });
  const buildStartedAt = fixtureAt(-120);
  const buildCompletedAt = fixtureAt(-119);
  const appFile = path.join(buildDir, 'app.js');
  fs.writeFileSync(appFile, '// synthetic parent build fixture\n');
  fs.utimesSync(appFile, new Date(buildStartedAt), new Date(buildCompletedAt));

  const designRel = 'docs/design-previews/2026-11-13-parent-dna-opendesign';
  const entries = await buildEntries();
  for (const page of Object.values(entries.pages)) {
    fs.cpSync(path.join(repoRoot, designRel, 'parent-chosen', page.slug), path.join(root, designRel, 'parent-chosen', page.slug), {
      recursive: true,
      filter: (source) => !source.endsWith('.png'),
    });
  }
  fs.cpSync(path.join(repoRoot, designRel, '_shared'), path.join(root, designRel, '_shared'), {
    recursive: true,
    filter: (source) => !source.endsWith('.png'),
  });
  fs.writeFileSync(path.join(buildDir, 'design-build.json'), `${JSON.stringify({ sha256: buildFingerprint(root, 'parent'), commit: 'synthetic-parent', tree: 'synthetic-tree', dirty: false, sourceSha256: sourceFingerprint(root, 'parent'), designSourceSha256: designFingerprint(root, 'parent'), createdAt: buildCompletedAt, targets: {} }, null, 2)}\n`);
  fs.writeFileSync(path.join(buildDir, 'design-build-session.json'), `${JSON.stringify({ schemaVersion: 1, surface: 'parent', attestation: 'synthetic-fixture', command: 'synthetic-fixture', startedAt: buildStartedAt, completedAt: buildCompletedAt, commit: 'synthetic-parent', tree: 'synthetic-tree', dirty: false, sourceSha256: sourceFingerprint(root, 'parent'), designSha256: designFingerprint(root, 'parent'), distSha256: buildFingerprint(root, 'parent') }, null, 2)}\n`);

  const fixtureScript = path.join(root, 'scripts/parent-dna-sync.mjs');
  return {
    root,
    lockFile: path.join(root, designRel, 'parent-dna.lock.json'),
    run(...args) {
      return spawnSync(process.execPath, [fixtureScript, ...args, '--test-only-synthetic-fixture'], { cwd: root, encoding: 'utf8', env: { ...process.env, NODE_ENV: 'test' } });
    },
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

async function createParentEvidence(fixture, slug, stateKey = null) {
  const fixtureModule = await import(pathToFileURL(path.join(fixture.root, 'scripts/parent-dna-sync.mjs')).href);
  const entries = await fixtureModule.buildEntries();
  const entry = stateKey ? entries.states[stateKey] : entries.pages[slug];
  const checkpointFile = path.join(fixture.root, 'docs/design-evidence/gate-checkpoint.json');
  const checkpoint = {
    uri: 'docs/design-evidence/gate-checkpoint.json',
    sha256: crypto.createHash('sha256').update(fs.readFileSync(checkpointFile)).digest('hex'),
  };
  const targetId = stateKey || slug;
  const unstamped = fixtureModule.pageEvidenceFingerprints(entry.route, { targetId, designSha256: entry.designSha, allowUnstamped: true, allowSyntheticFixture: true });
  stampBuildTarget(fixture.root, 'parent', targetId, unstamped, { allowSyntheticFixture: true });
  const current = fixtureModule.pageEvidenceFingerprints(entry.route, { targetId, designSha256: entry.designSha, allowSyntheticFixture: true });
  const target = createSyntheticTarget({
    artifactRoot: path.join(fixture.root, 'evidence'),
    target: {
      targetType: stateKey ? 'state' : 'page',
      targetId: stateKey || slug,
      surface: 'parent',
      tier: 'v1',
      route: entry.route,
      source: stateKey ? `parent/src/${entry.route}.vue` : entry.source,
      query: stateKey ? entry.query : null,
      designRef: `docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/${slug}`,
      screenshotStates: stateKey ? [entry.state] : requiredScreenshotStates({ targetType: 'page', targetId: slug, surface: 'parent', tier: 'v1' }) || ['default'],
    },
    current,
    checkpoint,
  });
  const manifestFile = path.join(fixture.root, 'evidence-manifest.json');
  fs.writeFileSync(manifestFile, `${JSON.stringify(createSyntheticManifest([target], checkpoint), null, 2)}\n`);
  return { manifestFile, target, current };
}

test('parent DNA lock checks the committed B inventory and historical bindings', async () => {
  const { createReview } = await import('./design-pr.mjs');
  const entries = await buildEntries();
  const lock = loadLock();
  assert.equal(Object.values(lock.pages).filter(p => p.status !== 'hidden').length, 29);
  assert.equal(Object.values(lock.pages).filter(p => p.status === 'hidden').length, 4);
  assert.equal(Object.keys(lock.states).length, 13);
  parentDna.commandCheck(entries, createReview(() => {}));
});

test('reopen clears accepted evidence and records honest current pending baselines', async () => {
  const entries = await buildEntries();
  const lock = structuredClone(loadLock());
  const selected = reopenPages(lock, entries, ['11-growth', '12-growth-detail', '31-profile'], '#321 runtime evidence pending');
  assert.deepEqual(selected.map((page) => page.slug).sort(), ['11-growth', '12-growth-detail', '31-profile']);
  for (const page of selected) {
    const saved = lock.pages[page.slug];
    const fingerprint = parentDna.pageFingerprint(page.route);
    assert.equal(saved.status, 'pending');
    assert.equal(saved.reviewedAt, null);
    assert.equal(saved.reason, '#321 runtime evidence pending');
    assert.equal(saved.codeSha256, fingerprint.sha256);
    assert.equal(saved.depsSha, fingerprint.depsSha);
    assert.equal(saved.evidence, undefined);
    assert.deepEqual(stalePageReasons(page, saved), [], page.slug);
  }
  assert.throws(() => reopenPages(lock, entries, ['14-growth-report'], 'invalid hidden reopen'), /hidden 页不能 reopen/);
});

test('reopen refuses shared drift when only one accepted page is selected', async () => {
  const fixture = await createParentDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    const fixtureModule = await import(pathToFileURL(path.join(fixture.root, 'scripts/parent-dna-sync.mjs')).href);
    const entries = await fixtureModule.buildEntries();
    const lock = JSON.parse(fs.readFileSync(fixture.lockFile, 'utf8'));
    for (const slug of ['11-growth', '31-profile']) {
      const fingerprint = fixtureModule.pageFingerprint(entries.pages[slug].route);
      lock.pages[slug] = {
        ...lock.pages[slug],
        status: 'accepted',
        codeSha256: fingerprint.sha256,
        depsSha: fingerprint.depsSha,
        supportSha256: lock.support.sha256,
        sharedSha256: lock.shared.sha256,
        tokenSha256: lock.token.sha256,
        reviewedAt: '2026-12-11',
        reason: 'accepted before shared drift',
      };
    }
    fs.writeFileSync(fixture.lockFile, `${JSON.stringify(lock, null, 2)}\n`);
    assert.equal(fixture.run('check').status, 0);

    fs.appendFileSync(path.join(fixture.root, 'shared-ui/AppButton.vue'), '<!-- shared drift -->\n');
    const before = fs.readFileSync(fixture.lockFile, 'utf8');
    const rejected = fixture.run('reopen', '11-growth', '--reason', 'only one page');
    assert.equal(rejected.status, 1, rejected.stdout + rejected.stderr);
    assert.match(rejected.stderr, /--shared|reopen-affected/);
    assert.equal(fs.readFileSync(fixture.lockFile, 'utf8'), before, '拒绝时不得刷新全局基线或改写锁');
    assert.equal(fixture.run('check').status, 1, '漂移必须继续阻断 check');

    const accepted = fixture.run(
      'reopen',
      '11-growth',
      '--shared',
      '--reopen-affected',
      '--reason',
      'shared drift affects every accepted page',
    );
    assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);
    const reopened = JSON.parse(fs.readFileSync(fixture.lockFile, 'utf8'));
    assert.equal(reopened.pages['11-growth'].status, 'pending');
    assert.equal(reopened.pages['31-profile'].status, 'pending');
    assert.notEqual(reopened.shared.sha256, JSON.parse(before).shared.sha256);
    assert.equal(fixture.run('check').status, 0);
  } finally {
    fixture.cleanup();
  }
});

test('reopen all accepted targets without --shared updates global baselines and stays checkable', async () => {
  const fixture = await createParentDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    const evidenceRoot = path.join(fixture.root, 'evidence');
    const pageEvidence = await createParentEvidence(fixture, '01-home');
    const acceptedPage = fixture.run('accept', '01-home', '--evidence', pageEvidence.manifestFile, '--evidence-root', evidenceRoot, '--reason', 'synthetic page before global drift');
    assert.equal(acceptedPage.status, 0, acceptedPage.stdout + acceptedPage.stderr);
    const stateEvidence = await createParentEvidence(fixture, '09-leave-create', '09-leave-create:error');
    const acceptedState = fixture.run('accept', '09-leave-create:error', '--evidence', stateEvidence.manifestFile, '--evidence-root', evidenceRoot, '--reason', 'synthetic state before global drift');
    assert.equal(acceptedState.status, 0, acceptedState.stdout + acceptedState.stderr);
    const before = JSON.parse(fs.readFileSync(fixture.lockFile, 'utf8'));
    assert.equal(before.pages['01-home'].status, 'accepted');
    assert.equal(before.states['09-leave-create:error'].status, 'accepted');

    fs.appendFileSync(path.join(fixture.root, 'shared-ui/AppButton.vue'), '\n<!-- global shared drift before explicit all-target reopen -->\n');
    const reopened = fixture.run('reopen', '01-home', '09-leave-create:error', '--reason', 'explicitly reopen every accepted target after shared drift');
    assert.equal(reopened.status, 0, reopened.stdout + reopened.stderr);
    const after = JSON.parse(fs.readFileSync(fixture.lockFile, 'utf8'));
    assert.equal(after.pages['01-home'].status, 'pending');
    assert.equal(after.pages['01-home'].evidence, undefined);
    assert.equal(after.states['09-leave-create:error'].status, 'pending');
    assert.equal(after.states['09-leave-create:error'].evidence, undefined);
    assert.notEqual(after.shared.sha256, before.shared.sha256);
    assert.equal(fixture.run('check').status, 0);
  } finally {
    fixture.cleanup();
  }
});

test('Wave 2 carry-over reopen writes checkable pending state and rejects unsupported classifications', async () => {
  const entries = await buildEntries();
  const lock = structuredClone(loadLock());
  for (const slug of parentDna.WAVE2_SLUGS) {
    const fingerprint = parentDna.pageFingerprint(entries.pages[slug].route);
    lock.pages[slug] = {
      ...lock.pages[slug],
      wave: 0,
      status: 'carry-over',
      codeSha256: fingerprint.sha256,
      depsSha: fingerprint.depsSha,
      reviewedAt: '2026-12-05',
      reason: 'legacy Wave 0 carry-over fixture',
    };
  }

  const selected = reopenPages(lock, entries, [...parentDna.WAVE2_SLUGS], 'Wave 2 implementation pending');
  assert.deepEqual(selected.map((page) => page.slug).sort(), [...parentDna.WAVE2_SLUGS].sort());
  for (const slug of parentDna.WAVE2_SLUGS) {
    const saved = lock.pages[slug];
    const fingerprint = parentDna.pageFingerprint(entries.pages[slug].route);
    assert.equal(saved.wave, 2);
    assert.equal(saved.status, 'pending');
    assert.equal(saved.reviewedAt, null);
    assert.equal(saved.codeSha256, fingerprint.sha256);
    assert.equal(saved.depsSha, fingerprint.depsSha);
    assert.deepEqual(stalePageReasons(entries.pages[slug], saved), [], slug);
  }

  const unsupportedEntries = structuredClone(entries);
  unsupportedEntries.pages['02-login'].wave = 0;
  const before = structuredClone(lock);
  assert.throws(
    () => reopenPages(lock, unsupportedEntries, ['02-login'], 'must not write an invalid lock'),
    /reopen.*check|check.*reopen/i,
  );
  assert.deepEqual(lock, before, '拒绝时不得留下半写的 pending 锁状态');
});

test('Wave 1 pages are pending or accepted with evidence, and carry-over baselines stay reviewed', async () => {
  const entries = await buildEntries();
  const lock = loadLock();
  assert.equal(Object.keys(entries.pages).length, 33);
  assert.equal(Object.keys(entries.states).length, 13);

  for (const slug of WAVE1_SLUGS) {
    const page = lock.pages[slug];
    assert.ok(['pending', 'accepted'].includes(page.status), slug);
    assert.equal(page.wave, 1, slug);
    if (page.status === 'accepted') {
      assert.ok(page.codeSha256, `${slug}: accepted 缺少源码指纹`);
      assert.ok(page.depsSha, `${slug}: accepted 缺少依赖指纹`);
      assert.ok(page.reviewedAt, `${slug}: accepted 缺少复核日期`);
      assert.ok(page.reason, `${slug}: accepted 缺少复核理由`);
    }
  }
  for (const slug of parentDna.WAVE2_SLUGS) {
    const page = lock.pages[slug];
    assert.ok(['pending', 'carry-over', 'accepted'].includes(page.status), slug);
    if (page.status === 'pending') assert.equal(page.wave, 2, slug);
    else if (page.status === 'carry-over') assert.equal(page.wave, 0, slug);
    else assert.ok([0, 2].includes(page.wave), slug);
    if (page.status === 'accepted' || page.status === 'carry-over') {
      assert.ok(page.codeSha256, slug);
      assert.ok(page.depsSha, slug);
      assert.ok(page.reviewedAt, slug);
      assert.ok(page.reason, slug);
    }
  }
  for (const slug of HIDDEN_SLUGS) {
    assert.equal(lock.pages[slug].status, 'hidden', slug);
  }
  assert.equal(lock.pages['32-unavailable'].route, 'pages/unavailable/index');
  assert.equal(lock.pages['32-unavailable'].source, 'parent/src/pages/unavailable/index.vue');
  assert.equal(entries.pages['32-unavailable'].route, lock.pages['32-unavailable'].route);
  assert.equal(lock.pages['07a-notice-confirm'].route, 'pages/notice/detail');
  assert.equal(lock.pages['07a-notice-confirm'].designState, 'need_confirm');
});

test('Wave 2 pages are modeled separately from Wave 1', async () => {
  assert.ok(parentDna.WAVE2_SLUGS instanceof Set);
  assert.deepEqual([...parentDna.WAVE2_SLUGS], ['02-login', '12-growth-detail']);
  assert.deepEqual([...CARRY_OVER_SLUGS], [...parentDna.WAVE2_SLUGS]);

  const entries = await buildEntries();
  for (const slug of parentDna.WAVE2_SLUGS) {
    const page = entries.pages[slug];
    assert.equal(page.wave, 2, slug);
    assert.equal(page.status, 'pending', slug);
    assert.equal(page.codeSha256, null, slug);
    assert.equal(page.depsSha, null, slug);
    assert.equal(page.reviewedAt, null, slug);
    assert.deepEqual(stalePageReasons(page, page), [], slug);
  }
  assert.equal(entries.pages['01-home'].wave, 1);
});

test('Wave 3 auth pages are pending while policy remains outside the wave', async () => {
  assert.ok(WAVE3_SLUGS instanceof Set);
  assert.deepEqual([...WAVE3_SLUGS], ['03-bind', '04-consent']);

  const entries = await buildEntries();
  for (const slug of WAVE3_SLUGS) {
    const page = entries.pages[slug];
    assert.equal(page.wave, 3, slug);
    assert.equal(page.status, 'pending', slug);
    assert.equal(page.codeSha256, null, slug);
    assert.equal(page.depsSha, null, slug);
    assert.equal(page.reviewedAt, null, slug);
    assert.equal(page.reason, '', slug);
  }
  assert.equal(entries.pages['05-policy'].wave, null);
  assert.equal(entries.pages['05-policy'].status, 'pending');
});

test('accepted Wave 3 pages require wave 3 and fresh evidence', async () => {
  const entries = await buildEntries();
  for (const slug of WAVE3_SLUGS) {
    const current = entries.pages[slug];
    const fingerprint = parentDna.pageFingerprint(current.route);
    const accepted = {
      ...current,
      wave: 3,
      status: 'accepted',
      codeSha256: fingerprint.sha256,
      depsSha: fingerprint.depsSha,
      reviewedAt: '2026-12-06',
      reason: 'Wave 3 acceptance fixture',
    };

    assert.deepEqual(stalePageReasons(current, accepted), [], slug);
    assert.ok(stalePageReasons(current, { ...current, wave: 2 }).includes('Wave 3 pending 页面必须为 wave 3'), slug);
    for (const status of ['carry-over', 'hidden']) {
      assert.ok(stalePageReasons(current, { ...current, status }).includes('Wave 3 页面只能是 pending 或 accepted'), slug);
    }
    assert.ok(stalePageReasons(current, { ...accepted, wave: 2 }).includes('Wave 3 accepted 页面必须为 wave 3'), slug);
    assert.ok(stalePageReasons(current, { ...accepted, codeSha256: 'stale' }).includes('页面源码变了'), slug);
    assert.ok(stalePageReasons(current, { ...accepted, depsSha: 'stale' }).includes('页面依赖变了'), slug);
    assert.ok(stalePageReasons(current, { ...accepted, reviewedAt: null }).includes('缺少复核日期'), slug);
    assert.ok(stalePageReasons(current, { ...accepted, reason: '' }).includes('缺少复核理由'), slug);
  }
});

test('sync changes only Wave 3 classification and preserves accepted entries and support', async () => {
  const entries = await buildEntries();
  const fixture = await createParentDnaFixture();
  try {
    fs.copyFileSync(
      path.join(repoRoot, 'docs/design-previews/2026-11-13-parent-dna-opendesign/parent-dna.lock.json'),
      fixture.lockFile,
    );
    const before = JSON.parse(fs.readFileSync(fixture.lockFile, 'utf8'));
    const acceptedSlugs = [...WAVE1_SLUGS, ...parentDna.WAVE2_SLUGS];
    // 生产 lock 可以诚实处于全 pending；用临时 accepted 夹具验证 sync 的保持行为。
    for (const slug of acceptedSlugs) {
      const current = entries.pages[slug];
      const fingerprint = parentDna.pageFingerprint(current.route);
      before.pages[slug] = {
        ...before.pages[slug],
        wave: current.wave,
        status: 'accepted',
        codeSha256: fingerprint.sha256,
        depsSha: fingerprint.depsSha,
        reviewedAt: '2026-12-06',
        reason: 'sync preservation fixture',
      };
    }
    fs.writeFileSync(fixture.lockFile, `${JSON.stringify(before, null, 2)}\n`);

    const synced = fixture.run('sync');
    assert.equal(synced.status, 0, synced.stdout + synced.stderr);

    const after = JSON.parse(fs.readFileSync(fixture.lockFile, 'utf8'));
    const expected = structuredClone(before);
    for (const slug of WAVE3_SLUGS) expected.pages[slug].wave = 3;
    assert.deepEqual(after, expected);
    assert.deepEqual(after.support, before.support);
    for (const slug of acceptedSlugs) assert.deepEqual(after.pages[slug], before.pages[slug], slug);
    for (const slug of HIDDEN_SLUGS) assert.deepEqual(after.pages[slug], before.pages[slug], slug);
  } finally {
    fixture.cleanup();
  }
});

test('legacy Wave 2 carry-over and accepted entries remain checkable until their own slice is accepted', async () => {
  const fixture = await createParentDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    const lockPath = fixture.lockFile;
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    const loginFingerprint = parentDna.pageFingerprint('pages/auth/login');
    const growthFingerprint = parentDna.pageFingerprint('pages/growth/detail');

    lock.pages['02-login'] = {
      ...lock.pages['02-login'],
      wave: 0,
      status: 'carry-over',
      codeSha256: loginFingerprint.sha256,
      depsSha: loginFingerprint.depsSha,
      reviewedAt: '2026-12-05',
      reason: 'legacy Wave 0 carry-over fixture',
    };
    lock.pages['12-growth-detail'] = {
      ...lock.pages['12-growth-detail'],
      wave: 0,
      status: 'accepted',
      codeSha256: growthFingerprint.sha256,
      depsSha: growthFingerprint.depsSha,
      reviewedAt: '2026-12-05',
      reason: 'legacy Wave 0 accepted fixture',
    };
    fs.writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);

    const checked = fixture.run('check');
    assert.equal(checked.status, 0, checked.stdout + checked.stderr);

    const synced = fixture.run('sync');
    assert.equal(synced.status, 0, synced.stdout + synced.stderr);
    const preserved = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    assert.equal(preserved.pages['02-login'].wave, 0);
    assert.equal(preserved.pages['02-login'].status, 'carry-over');
    assert.equal(preserved.pages['12-growth-detail'].wave, 0);
    assert.equal(preserved.pages['12-growth-detail'].status, 'accepted');
    assert.equal(preserved.pages['12-growth-detail'].codeSha256, growthFingerprint.sha256);
    assert.equal(preserved.pages['12-growth-detail'].depsSha, growthFingerprint.depsSha);

    const rechecked = fixture.run('check');
    assert.equal(rechecked.status, 0, rechecked.stdout + rechecked.stderr);
  } finally {
    fixture.cleanup();
  }
});

test('accepted Wave 2 pages require wave 2 and fresh fingerprints', async () => {
  const entries = await buildEntries();
  const current = entries.pages['02-login'];
  const fingerprint = parentDna.pageFingerprint(current.route);
  const accepted = {
    ...current,
    wave: 2,
    status: 'accepted',
    codeSha256: fingerprint.sha256,
    depsSha: fingerprint.depsSha,
    reviewedAt: '2026-12-06',
    reason: 'Wave 2 acceptance fixture',
  };

  assert.deepEqual(stalePageReasons(current, accepted), []);
  assert.ok(stalePageReasons(current, { ...accepted, wave: 1 }).includes('Wave 归属变了'));
  assert.ok(stalePageReasons(current, { ...accepted, codeSha256: 'stale' }).includes('页面源码变了'));
  assert.ok(stalePageReasons(current, { ...accepted, depsSha: 'stale' }).includes('页面依赖变了'));
  assert.ok(stalePageReasons(current, { ...accepted, reviewedAt: null }).includes('缺少复核日期'));
  assert.ok(stalePageReasons(current, { ...accepted, reason: '' }).includes('缺少复核理由'));
});

test('all 13 contract states keep their design query and production route', async () => {
  const entries = await buildEntries();
  const lock = loadLock();
  assert.equal(lock.states['17-pickup:away'].route, 'pages/pickup/index');
  assert.equal(lock.states['17-pickup:done'].query, 'state=done');
  assert.equal(lock.states['21-tasks:empty'].query, 'fixture=record&state=empty');
  assert.equal(lock.states['30-messages:detail'].route, 'pages/messages/index');
  for (const state of Object.values(entries.states)) {
    assert.equal(state.status, 'pending', state.key);
    assert.equal(lock.states[state.key].designSha, state.designSha, state.key);
  }
});

test('page lock rejects design and code drift instead of silently accepting it', async () => {
  const entries = await buildEntries();
  const current = entries.pages['02-login'];
  const fingerprint = parentDna.pageFingerprint(current.route);
  const saved = {
    ...loadLock().pages['02-login'],
    status: 'accepted',
    codeSha256: fingerprint.sha256,
    depsSha: fingerprint.depsSha,
    reviewedAt: '2026-12-06',
    reason: 'accepted drift fixture',
  };
  assert.deepEqual(stalePageReasons(current, saved), []);
  assert.ok(stalePageReasons(current, { ...saved, designSha: 'changed' }).includes('B 设计源变了'));
  assert.ok(stalePageReasons(current, { ...saved, codeSha256: 'changed' }).includes('页面源码变了'));
});

test('accept requires an explicit reason and rejects hidden pages', async t => {
  // Isolate validation from any existing accepted states bound to an older build.
  const fixture = await createParentDnaFixture();
  t.after(() => fixture.cleanup());
  assert.equal(fixture.run('sync').status, 0);
  const before = fs.readFileSync(fixture.lockFile, 'utf8');
  const noReason = fixture.run('accept', '01-home');
  assert.equal(noReason.status, 1);
  assert.match(noReason.stderr, /--reason/);

  const hidden = fixture.run('accept', '14-growth-report', '--reason', 'must stay hidden');
  assert.equal(hidden.status, 1);
  assert.match(hidden.stderr, /hidden 页不能 accept/);
  assert.equal(fs.readFileSync(fixture.lockFile, 'utf8'), before);
});

test('sync updates changed B design hashes and reopens accepted page and state review', async () => {
  const fixture = await createParentDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    const lockPath = fixture.lockFile;
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    const page = lock.pages['09-leave-create'];
    const state = lock.states['09-leave-create:error'];
    const oldDesignSha = page.designSha;
    Object.assign(page, {
      status: 'accepted',
      codeSha256: 'fixture-code',
      depsSha: 'fixture-deps',
      reviewedAt: '2026-12-05',
      reason: 'fixture acceptance',
      evidence: { manifest: 'fixture.json', sha256: 'c'.repeat(64), targetType: 'page', targetId: '09-leave-create' },
    });
    Object.assign(state, {
      status: 'accepted',
      reviewedAt: '2026-12-05',
      reason: 'fixture acceptance',
      evidence: { manifest: 'fixture.json', sha256: 'c'.repeat(64), targetType: 'state', targetId: '09-leave-create:error' },
    });
    fs.writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);

    const styleFile = path.join(fixture.root, 'docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/09-leave-create/styles.css');
    fs.appendFileSync(styleFile, '\n/* fixture design drift */\n');
    const drifted = fixture.run('check');
    assert.equal(drifted.status, 1);
    assert.match(drifted.stderr, /B 设计源变了/);

    const synced = fixture.run('sync');
    assert.equal(synced.status, 0, synced.stdout + synced.stderr);
    const converged = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    assert.notEqual(converged.pages['09-leave-create'].designSha, oldDesignSha);
    assert.equal(converged.pages['09-leave-create'].status, 'pending');
    assert.equal(converged.pages['09-leave-create'].codeSha256, null);
    assert.equal(converged.pages['09-leave-create'].depsSha, null);
    assert.equal(converged.pages['09-leave-create'].reviewedAt, null);
    assert.equal(converged.pages['09-leave-create'].reason, 'B 设计源变化，待重新复核');
    assert.equal(converged.pages['09-leave-create'].evidence, undefined);
    assert.equal(converged.states['09-leave-create:error'].designSha, converged.pages['09-leave-create'].designSha);
    assert.equal(converged.states['09-leave-create:error'].status, 'pending');
    assert.equal(converged.states['09-leave-create:error'].reviewedAt, null);
    assert.equal(converged.states['09-leave-create:error'].reason, 'B 设计源变化，待重新复核');
    assert.equal(converged.states['09-leave-create:error'].evidence, undefined);

    const checked = fixture.run('check');
    assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  } finally {
    fixture.cleanup();
  }
});

test('parent design hash follows every source loaded by the approved entry', async () => {
  const fixture = await createParentDnaFixture();
  try {
    const synced = fixture.run('sync');
    assert.equal(synced.status, 0, synced.stdout + synced.stderr);
    for (const relative of [
      'docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/21-tasks/record.css',
      'docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/22-tasks-detail/states.css',
      'docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/30-messages/task-messages.js',
      'docs/design-previews/2026-11-13-parent-dna-opendesign/_shared/logo-dna.svg',
    ]) {
      const file = path.join(fixture.root, relative);
      const original = fs.readFileSync(file);
      fs.appendFileSync(file, '\n/* synthetic loaded-source drift */\n');
      const drifted = fixture.run('check');
      assert.equal(drifted.status, 1, drifted.stdout + drifted.stderr);
      assert.match(drifted.stderr, /设计源变了/);
      fs.writeFileSync(file, original);
    }
  } finally {
    fixture.cleanup();
  }
});

test('hashVersion migration fails closed instead of washing accepted fingerprint drift', async () => {
  const fixture = await createParentDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    const lock = JSON.parse(fs.readFileSync(fixture.lockFile, 'utf8'));
    lock.hashVersion = 2;
    lock.pages['01-home'] = { ...lock.pages['01-home'], status: 'accepted', codeSha256: 'a'.repeat(64), depsSha: 'b'.repeat(64), reviewedAt: '2026-12-10', reason: 'legacy accepted before migration' };
    lock.support.sha256 = 'c'.repeat(64);
    fs.writeFileSync(fixture.lockFile, `${JSON.stringify(lock, null, 2)}\n`);
    const before = fs.readFileSync(fixture.lockFile, 'utf8');
    const migrated = fixture.run('sync');
    assert.equal(migrated.status, 1, migrated.stdout + migrated.stderr);
    assert.match(migrated.stderr, /迁移|漂移|重新验收/);
    assert.equal(fs.readFileSync(fixture.lockFile, 'utf8'), before);
  } finally {
    fixture.cleanup();
  }
});

test('hashVersion migration rejects accepted design drift instead of updating designSha', async () => {
  const fixture = await createParentDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    const evidence = await createParentEvidence(fixture, '01-home');
    const accepted = fixture.run('accept', '01-home', '--evidence', evidence.manifestFile, '--evidence-root', path.join(fixture.root, 'evidence'), '--reason', 'synthetic pre-migration acceptance');
    assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);
    const lock = JSON.parse(fs.readFileSync(fixture.lockFile, 'utf8'));
    lock.hashVersion = 2;
    fs.writeFileSync(fixture.lockFile, `${JSON.stringify(lock, null, 2)}\n`);
    const styles = path.join(fixture.root, 'docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/01-home/styles.css');
    fs.appendFileSync(styles, '\n/* synthetic migration design drift */\n');
    const before = fs.readFileSync(fixture.lockFile, 'utf8');
    const migrated = fixture.run('sync');
    assert.equal(migrated.status, 1, migrated.stdout + migrated.stderr);
    assert.match(migrated.stderr, /design|漂移|重新验收/);
    assert.equal(fs.readFileSync(fixture.lockFile, 'utf8'), before);
  } finally {
    fixture.cleanup();
  }
});

test('hashVersion migration rejects accepted state code and dependency drift', async () => {
  const fixture = await createParentDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    const key = '09-leave-create:error';
    const evidence = await createParentEvidence(fixture, '09-leave-create', key);
    const accepted = fixture.run('accept', key, '--evidence', evidence.manifestFile, '--evidence-root', path.join(fixture.root, 'evidence'), '--reason', 'synthetic pre-migration state acceptance');
    assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);
    const lock = JSON.parse(fs.readFileSync(fixture.lockFile, 'utf8'));
    lock.hashVersion = 2;
    fs.writeFileSync(fixture.lockFile, `${JSON.stringify(lock, null, 2)}\n`);
    fs.appendFileSync(path.join(fixture.root, 'parent/src/pages/leave/create.vue'), '\n<!-- synthetic state source drift -->\n');
    const before = fs.readFileSync(fixture.lockFile, 'utf8');
    const migrated = fixture.run('sync');
    assert.equal(migrated.status, 1, migrated.stdout + migrated.stderr);
    assert.match(migrated.stderr, /code\/deps|漂移|重新验收/);
    assert.equal(fs.readFileSync(fixture.lockFile, 'utf8'), before);
  } finally {
    fixture.cleanup();
  }
});

test('pages.json tabBar drift changes the support fingerprint and fails check', async () => {
  const fixture = await createParentDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    const pagesFile = path.join(fixture.root, 'parent/src/pages.json');
    const pages = JSON.parse(fs.readFileSync(pagesFile, 'utf8'));
    pages.tabBar.list[0].text = '首页漂移';
    fs.writeFileSync(pagesFile, `${JSON.stringify(pages, null, 2)}\n`);

    const checked = fixture.run('check');
    assert.equal(checked.status, 1, checked.stdout + checked.stderr);
    assert.match(checked.stderr, /DNA 底座\/图标\/tabBar 变了/);
  } finally {
    fixture.cleanup();
  }
});

test('accept requires evidence for pages and states', async () => {
  const fixture = await createParentDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    const page = fixture.run('accept', '01-home', '--reason', 'synthetic acceptance');
    assert.equal(page.status, 1, page.stdout + page.stderr);
    assert.match(page.stderr, /--evidence/);

    const state = fixture.run('accept', '09-leave-create:error', '--reason', 'synthetic acceptance');
    assert.equal(state.status, 1, state.stdout + state.stderr);
    assert.match(state.stderr, /--evidence/);

    const outside = fixture.run('accept', '01-home', '--evidence', '../outside-manifest.json', '--reason', 'must stay inside repo');
    assert.equal(outside.status, 1, outside.stdout + outside.stderr);
    assert.match(outside.stderr, /repo 外|逃逸/);
  } finally {
    fixture.cleanup();
  }
});

test('accept validates evidence and rejects stale page fingerprints', async () => {
  const fixture = await createParentDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    const evidence = await createParentEvidence(fixture, '01-home');
    const accepted = fixture.run('accept', '01-home', '--evidence', evidence.manifestFile, '--evidence-root', path.join(fixture.root, 'evidence'), '--reason', 'synthetic acceptance');
    assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);
    const lock = JSON.parse(fs.readFileSync(fixture.lockFile, 'utf8'));
    assert.equal(lock.pages['01-home'].status, 'accepted');
    assert.equal(lock.pages['01-home'].evidence.targetId, '01-home');

    const stale = await createParentEvidence(fixture, '02-login');
    stale.current.codeSha256 = 'c'.repeat(64);
    const staleManifest = JSON.parse(fs.readFileSync(stale.manifestFile, 'utf8'));
    staleManifest.targets[0].codeSha256 = 'c'.repeat(64);
    fs.writeFileSync(stale.manifestFile, `${JSON.stringify(staleManifest, null, 2)}\n`);
    const rejected = fixture.run('accept', '02-login', '--evidence', stale.manifestFile, '--evidence-root', path.join(fixture.root, 'evidence'), '--reason', 'synthetic stale acceptance');
    assert.equal(rejected.status, 1, rejected.stdout + rejected.stderr);
    assert.match(rejected.stderr, /codeSha256|不匹配/);
  } finally {
    fixture.cleanup();
  }
});

test('build evidence stays valid through dirty source commit and accept metadata writes', async () => {
  const fixture = await createParentDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    fs.writeFileSync(path.join(fixture.root, '.gitignore'), 'parent/dist/\nteacher/dist/\nevidence/\nevidence-manifest.json\n');
    execFileSync('git', ['init'], { cwd: fixture.root, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'fixture@example.com'], { cwd: fixture.root });
    execFileSync('git', ['config', 'user.name', 'fixture'], { cwd: fixture.root });
    const baselineDate = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
    execFileSync('git', ['add', '.'], { cwd: fixture.root });
    execFileSync('git', ['commit', '-m', 'fixture baseline'], { cwd: fixture.root, stdio: 'ignore', env: { ...process.env, GIT_AUTHOR_DATE: baselineDate, GIT_COMMITTER_DATE: baselineDate } });
    const startedAt = new Date(Date.now() - 120 * 60 * 1000).toISOString();
    const completedAt = new Date(Date.now() - 119 * 60 * 1000).toISOString();
    const sourceFile = path.join(fixture.root, 'parent/src/pages/index/index.vue');
    fs.appendFileSync(sourceFile, '\n<!-- synthetic dirty source before build -->\n');
    const sourceChangedAt = new Date(Date.parse(startedAt) - 60 * 1000);
    fs.utimesSync(sourceFile, sourceChangedAt, sourceChangedAt);
    const trackedFiles = execFileSync('git', ['ls-files'], { cwd: fixture.root, encoding: 'utf8' }).split('\n').filter(Boolean);
    for (const relative of trackedFiles) fs.utimesSync(path.join(fixture.root, relative), sourceChangedAt, sourceChangedAt);
    const git = gitState(fixture.root);
    assert.equal(git.dirty, true);
    const sourceSha256 = sourceFingerprint(fixture.root, 'parent');
    const appFile = path.join(fixture.root, 'parent/dist/dev/mp-weixin/app.js');
    fs.utimesSync(appFile, new Date(startedAt), new Date(completedAt));
    const manifestFile = path.join(fixture.root, 'parent/dist/dev/mp-weixin/design-build.json');
    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    Object.assign(manifest, { commit: git.commit, tree: git.tree, dirty: true, sourceSha256, createdAt: completedAt });
    fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
    const sessionFile = path.join(fixture.root, 'parent/dist/dev/mp-weixin/design-build-session.json');
    const session = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    Object.assign(session, { startedAt, completedAt, commit: git.commit, tree: git.tree, dirty: true, sourceSha256, preSourceSha256: sourceSha256, postSourceSha256: sourceSha256, preCommit: git.commit, preTree: git.tree, preDirty: true });
    fs.writeFileSync(sessionFile, `${JSON.stringify(session, null, 2)}\n`);

    const evidence = await createParentEvidence(fixture, '01-home');
    const accepted = fixture.run('accept', '01-home', '--evidence', evidence.manifestFile, '--evidence-root', path.join(fixture.root, 'evidence'), '--reason', 'stable build attestation regression');
    assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);
    const fixtureModule = await import(pathToFileURL(path.join(fixture.root, 'scripts/parent-dna-sync.mjs')).href);
    const checkpointFile = path.join(fixture.root, 'docs/design-evidence/gate-checkpoint.json');
    const checkpoint = { uri: 'docs/design-evidence/gate-checkpoint.json', sha256: crypto.createHash('sha256').update(fs.readFileSync(checkpointFile)).digest('hex') };
    const assertFinalEvidence = async () => {
      const current = fixtureModule.pageEvidenceFingerprints('pages/index/index', { targetId: '01-home', designSha256: evidence.current.designSha256, allowSyntheticFixture: true });
      const entries = await fixtureModule.buildEntries();
      const errors = validateParentEvidenceCheck({
        entries,
        lock: fixtureModule.loadLock(),
        targets: [evidence.target],
        context: { now: new Date().toISOString(), repoRoot: fixture.root, checkpoint, current },
      });
      assert.deepEqual(errors, []);
    };
    await assertFinalEvidence();
    execFileSync('git', ['add', '-A'], { cwd: fixture.root });
    execFileSync('git', ['commit', '-m', 'accept 01-home'], { cwd: fixture.root, stdio: 'ignore' });
    await assertFinalEvidence();
  } finally {
    fixture.cleanup();
  }
});

test('state accept binds query and evidence instead of reason alone', async () => {
  const fixture = await createParentDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    const evidence = await createParentEvidence(fixture, '09-leave-create', '09-leave-create:error');
    const accepted = fixture.run('accept', '09-leave-create:error', '--evidence', evidence.manifestFile, '--evidence-root', path.join(fixture.root, 'evidence'), '--reason', 'synthetic state acceptance');
    assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);
    const lock = JSON.parse(fs.readFileSync(fixture.lockFile, 'utf8'));
    assert.equal(lock.states['09-leave-create:error'].status, 'accepted');
    assert.equal(lock.states['09-leave-create:error'].query, 'state=error');
    assert.equal(lock.states['09-leave-create:error'].evidence.targetType, 'state');
  } finally {
    fixture.cleanup();
  }
});

test('accepted states require complete evidence and code fingerprints in check and accept', async () => {
  const fixture = await createParentDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    const lock = JSON.parse(fs.readFileSync(fixture.lockFile, 'utf8'));
    const key = '06-notice-index:empty';
    lock.states[key] = { ...lock.states[key], status: 'accepted', reviewedAt: '2026-12-10', reason: 'manual incomplete acceptance' };
    fs.writeFileSync(fixture.lockFile, `${JSON.stringify(lock, null, 2)}\n`);
    const check = fixture.run('check');
    assert.equal(check.status, 1, check.stdout + check.stderr);
    assert.match(check.stderr, /evidence|code|deps/);
    const accept = fixture.run('accept', '--reason', 'must reject incomplete accepted state');
    assert.equal(accept.status, 1, accept.stdout + accept.stderr);
    assert.match(accept.stderr, /accepted state|evidence|code|deps/);
  } finally {
    fixture.cleanup();
  }
});

test('accepted state check and accept validate the referenced evidence file, hash and target', async () => {
  const fixture = await createParentDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    const key = '09-leave-create:error';
    const evidence = await createParentEvidence(fixture, '09-leave-create', key);
    const evidenceRoot = path.join(fixture.root, 'evidence');
    const accepted = fixture.run('accept', key, '--evidence', evidence.manifestFile, '--evidence-root', evidenceRoot, '--reason', 'synthetic state acceptance');
    assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);
    const valid = fixture.run('check', '--evidence-root', evidenceRoot);
    assert.equal(valid.status, 0, valid.stdout + valid.stderr);

    const lockFile = fixture.lockFile;
    const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    const original = { ...lock.states[key].evidence };
    lock.states[key].evidence.manifest = 'missing-evidence.json';
    lock.states[key].evidence.sha256 = 'd'.repeat(64);
    fs.writeFileSync(lockFile, `${JSON.stringify(lock, null, 2)}\n`);
    const missing = fixture.run('check', '--evidence-root', evidenceRoot);
    assert.equal(missing.status, 1, missing.stdout + missing.stderr);
    assert.match(missing.stderr, /evidence manifest|不存在/);
    const refused = fixture.run('accept', '--evidence-root', evidenceRoot, '--reason', 'must reject missing accepted evidence');
    assert.equal(refused.status, 1, refused.stdout + refused.stderr);
    assert.match(refused.stderr, /accepted state|evidence/);

    lock.states[key].evidence = { ...original, sha256: 'e'.repeat(64) };
    fs.writeFileSync(lockFile, `${JSON.stringify(lock, null, 2)}\n`);
    const wrongHash = fixture.run('check', '--evidence-root', evidenceRoot);
    assert.equal(wrongHash.status, 1, wrongHash.stdout + wrongHash.stderr);
    assert.match(wrongHash.stderr, /hash 不匹配/);

    const manifest = JSON.parse(fs.readFileSync(evidence.manifestFile, 'utf8'));
    manifest.targets[0].query = 'state=wrong';
    fs.writeFileSync(evidence.manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
    lock.states[key].evidence = { ...original, sha256: crypto.createHash('sha256').update(fs.readFileSync(evidence.manifestFile)).digest('hex') };
    fs.writeFileSync(lockFile, `${JSON.stringify(lock, null, 2)}\n`);
    const wrongTarget = fixture.run('check', '--evidence-root', evidenceRoot);
    assert.equal(wrongTarget.status, 1, wrongTarget.stdout + wrongTarget.stderr);
    assert.match(wrongTarget.stderr, /query|验收目标/);
  } finally {
    fixture.cleanup();
  }
});

test('explicit state re-accept and shared reopen precede stale accepted evidence precheck', async () => {
  const fixture = await createParentDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    const key = '09-leave-create:error';
    const evidenceRoot = path.join(fixture.root, 'evidence');
    const first = await createParentEvidence(fixture, '09-leave-create', key);
    const accepted = fixture.run('accept', key, '--evidence', first.manifestFile, '--evidence-root', evidenceRoot, '--reason', 'synthetic initial acceptance');
    assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);
    fs.rmSync(first.manifestFile);
    const replacement = await createParentEvidence(fixture, '09-leave-create', key);
    const reaccepted = fixture.run('accept', key, '--evidence', replacement.manifestFile, '--evidence-root', evidenceRoot, '--reason', 'synthetic replacement acceptance');
    assert.equal(reaccepted.status, 0, reaccepted.stdout + reaccepted.stderr);

    fs.appendFileSync(path.join(fixture.root, 'shared-ui/AppButton.vue'), '\n<!-- synthetic shared drift before reopen -->\n');
    const reopened = fixture.run('accept', '--shared', '--reopen-affected', '--reason', 'synthetic shared reopen');
    assert.equal(reopened.status, 0, reopened.stdout + reopened.stderr);
    const lock = JSON.parse(fs.readFileSync(fixture.lockFile, 'utf8'));
    assert.equal(lock.states[key].status, 'pending');
    assert.equal(lock.states[key].evidence, undefined);
  } finally {
    fixture.cleanup();
  }
});

test('shared acknowledgement cannot preserve accepted targets without explicit reopen', async () => {
  const fixture = await createParentDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    const lockPath = fixture.lockFile;
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    lock.pages['01-home'] = {
      ...lock.pages['01-home'],
      status: 'accepted',
      codeSha256: 'a'.repeat(64),
      depsSha: 'b'.repeat(64),
      reviewedAt: '2026-12-09',
      reason: 'legacy accepted fixture',
      evidence: { manifest: 'legacy.json', sha256: 'c'.repeat(64), targetId: '01-home' },
    };
    fs.writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
    const pagesFile = path.join(fixture.root, 'parent/src/pages.json');
    const pages = JSON.parse(fs.readFileSync(pagesFile, 'utf8'));
    pages.tabBar.list[0].text = '共享变更';
    fs.writeFileSync(pagesFile, `${JSON.stringify(pages, null, 2)}\n`);

    const refused = fixture.run('accept', '--shared', '--reason', 'shared change');
    assert.equal(refused.status, 1, refused.stdout + refused.stderr);
    assert.match(refused.stderr, /--reopen-affected/);

    const reopened = fixture.run('accept', '--shared', '--reopen-affected', '--reason', 'shared change');
    assert.equal(reopened.status, 0, reopened.stdout + reopened.stderr);
    const after = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    assert.equal(after.pages['01-home'].status, 'pending');
    assert.equal(after.pages['01-home'].reviewedAt, null);
    assert.equal(after.pages['01-home'].evidence, undefined);
  } finally {
    fixture.cleanup();
  }
});

test('shared-ui and theme drift participate in check, accept refusal and explicit reopen', async () => {
  const fixture = await createParentDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    const lockPath = fixture.lockFile;
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    lock.pages['01-home'] = {
      ...lock.pages['01-home'],
      status: 'accepted',
      codeSha256: 'a'.repeat(64),
      depsSha: 'b'.repeat(64),
      reviewedAt: '2026-12-09',
      reason: 'legacy accepted fixture',
    };
    fs.writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);

    fs.appendFileSync(path.join(fixture.root, 'shared-ui/AppButton.vue'), '\n<!-- synthetic shared drift -->\n');
    const checked = fixture.run('check');
    assert.equal(checked.status, 1, checked.stdout + checked.stderr);
    assert.match(checked.stderr, /shared|共享组件/);
    const ordinary = fixture.run('accept', '02-login', '--reason', 'must not bypass shared drift');
    assert.equal(ordinary.status, 1, ordinary.stdout + ordinary.stderr);
    assert.match(ordinary.stderr, /shared|共享/);
    const reopened = fixture.run('accept', '--shared', '--reopen-affected', '--reason', 'shared drift');
    assert.equal(reopened.status, 0, reopened.stdout + reopened.stderr);
    assert.equal(JSON.parse(fs.readFileSync(lockPath, 'utf8')).pages['01-home'].status, 'pending');

    fs.appendFileSync(path.join(fixture.root, 'shared-design-tokens/build/css/themes.css'), '\n/* synthetic theme drift */\n');
    const tokenDrift = fixture.run('check');
    assert.equal(tokenDrift.status, 1, tokenDrift.stdout + tokenDrift.stderr);
    assert.match(tokenDrift.stderr, /token|主题/);
  } finally {
    fixture.cleanup();
  }
});

test('32 accept uses an explicit real route and source that exist in pages.json and disk', async () => {
  const fixture = await createParentDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    const route = 'pages/unavailable/index';
    const source = `parent/src/${route}.vue`;
    fs.mkdirSync(path.dirname(path.join(fixture.root, source)), { recursive: true });
    fs.writeFileSync(path.join(fixture.root, source), '<template><view>synthetic unavailable fixture</view></template>\n');
    const pagesFile = path.join(fixture.root, 'parent/src/pages.json');
    const pages = JSON.parse(fs.readFileSync(pagesFile, 'utf8'));
    assert.equal(pages.pages.filter(page => page.path === route).length, 1);
    const buildManifestFile = path.join(fixture.root, 'parent/dist/dev/mp-weixin/design-build.json');
    const buildManifest = JSON.parse(fs.readFileSync(buildManifestFile, 'utf8'));
    buildManifest.sourceSha256 = sourceFingerprint(fixture.root, 'parent');
    fs.writeFileSync(buildManifestFile, `${JSON.stringify(buildManifest, null, 2)}\n`);
    const sessionFile = path.join(fixture.root, 'parent/dist/dev/mp-weixin/design-build-session.json');
    const session = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    session.sourceSha256 = sourceFingerprint(fixture.root, 'parent');
    fs.writeFileSync(sessionFile, `${JSON.stringify(session, null, 2)}\n`);
    const lockPath = fixture.lockFile;
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    lock.routeOverrides = { '32-unavailable': { route, source } };
    fs.writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
    const evidence = await createParentEvidence(fixture, '32-unavailable');
    const accepted = fixture.run('accept', '32-unavailable', '--shared', '--route', route, '--source', source, '--evidence', evidence.manifestFile, '--evidence-root', path.join(fixture.root, 'evidence'), '--reason', 'synthetic real route acceptance');
    assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);
    const after = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    assert.equal(after.pages['32-unavailable'].route, route);
    assert.equal(after.pages['32-unavailable'].source, source);
    assert.equal(after.pages['32-unavailable'].status, 'accepted');
    assert.equal(fixture.run('check').status, 0);
  } finally {
    fixture.cleanup();
  }
});

test('build session runs the real build command and records pre/post attestation', async () => {
  const fixture = await createParentDnaFixture();
  try {
    const bin = path.join(fixture.root, 'fake-bin');
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, 'fake-npm.js'), "const fs=require('fs');const path=require('path');const out=path.join(process.cwd(),'dist/build/mp-weixin');fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'app.js'),'rebuilt-by-fake-npm\\n');\n");
    const npm = path.join(bin, process.platform === 'win32' ? 'npm.cmd' : 'npm');
    fs.writeFileSync(npm, process.platform === 'win32' ? '@echo off\r\nnode "%~dp0fake-npm.js"\r\n' : '#!/bin/sh\nnode "$(dirname "$0")/fake-npm.js"\n');
    if (process.platform !== 'win32') fs.chmodSync(npm, 0o755);
    const sessionScript = path.join(fixture.root, 'scripts/design-build-session.mjs');
    const result = spawnSync(process.execPath, [sessionScript, '--surface', 'parent', '--test-only-synthetic-fixture'], {
      cwd: fixture.root,
      encoding: 'utf8',
      env: { ...process.env, NODE_ENV: 'test', PATH: `${bin}${path.delimiter}${process.env.PATH || ''}` },
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const session = JSON.parse(fs.readFileSync(path.join(fixture.root, 'parent/dist/build/mp-weixin/design-build-session.json'), 'utf8'));
    assert.equal(session.attestation, 'build-command');
    assert.equal(session.command, 'npm run build:mp-weixin');
    assert.equal(session.preSourceSha256, session.postSourceSha256);
    assert.equal(session.preDesignSha256, session.postDesignSha256);
    assert.equal(fs.readFileSync(path.join(fixture.root, 'parent/dist/build/mp-weixin/app.js'), 'utf8'), 'rebuilt-by-fake-npm\n');
  } finally {
    fixture.cleanup();
  }
});

test('stamp initializes a manifest from a clean production build output', async () => {
  const fixture = await createParentDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    fs.rmSync(path.join(fixture.root, 'parent/dist/dev'), { recursive: true, force: true });
    const production = path.join(fixture.root, 'parent/dist/build/mp-weixin');
    const startedAt = new Date(Date.now() - 60 * 1000).toISOString();
    fs.mkdirSync(production, { recursive: true });
    const appFile = path.join(production, 'app.js');
    fs.writeFileSync(appFile, '// clean production build fixture\n');
    const stampScript = path.join(fixture.root, 'scripts/design-build-stamp.mjs');
    const coldStart = spawnSync(process.execPath, [stampScript, '--surface', 'parent', '--target', '01-home', '--test-only-synthetic-fixture'], { cwd: fixture.root, encoding: 'utf8', env: { ...process.env, NODE_ENV: 'test' } });
    assert.equal(coldStart.status, 1, coldStart.stdout + coldStart.stderr);
    assert.match(coldStart.stderr, /session|旧|重建/);
    const sessionScript = path.join(fixture.root, 'scripts/design-build-session.mjs');
    const old = new Date(Date.now() - 2 * 60 * 1000);
    fs.utimesSync(appFile, old, old);
    const staleSession = spawnSync(process.execPath, [sessionScript, '--surface', 'parent', '--record-only', '--started-at', startedAt], { cwd: fixture.root, encoding: 'utf8', env: { ...process.env, NODE_ENV: 'test', DESIGN_EVIDENCE_TEST_ONLY: '1' } });
    assert.equal(staleSession.status, 1, staleSession.stdout + staleSession.stderr);
    assert.match(staleSession.stderr, /dist|产物|旧/);
    fs.utimesSync(appFile, new Date(), new Date());
    const session = spawnSync(process.execPath, [sessionScript, '--surface', 'parent', '--record-only', '--started-at', startedAt], { cwd: fixture.root, encoding: 'utf8', env: { ...process.env, NODE_ENV: 'test', DESIGN_EVIDENCE_TEST_ONLY: '1' } });
    assert.equal(session.status, 0, session.stdout + session.stderr);
    const result = spawnSync(process.execPath, [stampScript, '--surface', 'parent', '--target', '01-home', '--test-only-synthetic-fixture'], { cwd: fixture.root, encoding: 'utf8', env: { ...process.env, NODE_ENV: 'test' } });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const manifest = JSON.parse(fs.readFileSync(path.join(production, 'design-build.json'), 'utf8'));
    assert.ok(manifest.targets['01-home']);
    assert.ok(manifest.sourceSha256);
    assert.ok(manifest.designSourceSha256);
    const development = path.join(fixture.root, 'parent/dist/dev/mp-weixin');
    fs.mkdirSync(development, { recursive: true });
    fs.writeFileSync(path.join(development, 'app.js'), '// ambiguous development fixture\n');
    const ambiguous = spawnSync(process.execPath, [sessionScript, '--surface', 'parent', '--record-only', '--started-at', startedAt], { cwd: fixture.root, encoding: 'utf8', env: { ...process.env, NODE_ENV: 'test', DESIGN_EVIDENCE_TEST_ONLY: '1' } });
    assert.equal(ambiguous.status, 1, ambiguous.stdout + ambiguous.stderr);
    assert.match(ambiguous.stderr, /production\/dev|DESIGN_BUILD_ROOT/);
  } finally {
    fixture.cleanup();
  }
});

test('build stamp supports guard IDs and both 32 screenshot targets', async () => {
  const fixture = await createParentDnaFixture();
  try {
    assert.equal(fixture.run('sync').status, 0);
    const route = 'pages/unavailable/index';
    const source = `parent/src/${route}.vue`;
    fs.mkdirSync(path.dirname(path.join(fixture.root, source)), { recursive: true });
    fs.writeFileSync(path.join(fixture.root, source), '<template><view>synthetic unavailable fixture</view></template>\n');
    const pagesFile = path.join(fixture.root, 'parent/src/pages.json');
    const pages = JSON.parse(fs.readFileSync(pagesFile, 'utf8'));
    assert.equal(pages.pages.filter(page => page.path === route).length, 1);
    const buildManifestFile = path.join(fixture.root, 'parent/dist/dev/mp-weixin/design-build.json');
    const buildManifest = JSON.parse(fs.readFileSync(buildManifestFile, 'utf8'));
    buildManifest.sourceSha256 = sourceFingerprint(fixture.root, 'parent');
    fs.writeFileSync(buildManifestFile, `${JSON.stringify(buildManifest, null, 2)}\n`);
    const sessionFile = path.join(fixture.root, 'parent/dist/dev/mp-weixin/design-build-session.json');
    const session = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    session.sourceSha256 = sourceFingerprint(fixture.root, 'parent');
    fs.writeFileSync(sessionFile, `${JSON.stringify(session, null, 2)}\n`);
    const stampScript = path.join(fixture.root, 'scripts/design-build-stamp.mjs');
    for (const target of ['14-growth-report:hidden-guard', '32-unavailable:default', '32-unavailable:return-home']) {
      const args = [stampScript, '--surface', 'parent', '--target', target, '--test-only-synthetic-fixture'];
      if (target.startsWith('32-unavailable:')) args.push('--route', route, '--source', source);
      const result = spawnSync(process.execPath, args, { cwd: fixture.root, encoding: 'utf8', env: { ...process.env, NODE_ENV: 'test' } });
      assert.equal(result.status, 0, result.stdout + result.stderr);
    }
    const manifest = JSON.parse(fs.readFileSync(path.join(fixture.root, 'parent/dist/dev/mp-weixin/design-build.json'), 'utf8'));
    assert.ok(manifest.targets['14-growth-report:hidden-guard']);
    assert.ok(manifest.targets['32-unavailable']);
  } finally {
    fixture.cleanup();
  }
});

test('accepted 32 cannot keep null route, source or fingerprints', async () => {
  const entries = await buildEntries();
  const current = entries.pages['32-unavailable'];
  const accepted = {
    ...current,
    status: 'accepted',
    route: null,
    source: null,
    codeSha256: null,
    depsSha: null,
    reviewedAt: '2026-12-09',
    reason: 'invalid accepted 32 fixture',
  };
  const reasons = stalePageReasons(current, accepted);
  assert.ok(reasons.some((reason) => /32-unavailable.*route|route.*32-unavailable/.test(reason)));
  assert.ok(reasons.some((reason) => reason.includes('缺少真实 source')));
  assert.ok(reasons.some((reason) => reason.includes('缺少 code 指纹')));
  assert.ok(reasons.some((reason) => reason.includes('缺少 deps 指纹')));
});

test('repo-internal symlink cannot escape the repository for evidence manifests', async (t) => {
  const fixture = await createParentDnaFixture();
  const outside = path.join(path.dirname(fixture.root), `${path.basename(fixture.root)}-outside.json`);
  const outsideSource = path.join(path.dirname(fixture.root), `${path.basename(fixture.root)}-outside.vue`);
  try {
    assert.equal(fixture.run('sync').status, 0);
    fs.writeFileSync(outside, '{}\n');
    fs.writeFileSync(outsideSource, '<template><view>outside</view></template>\n');
    const link = path.join(fixture.root, 'linked-manifest.json');
    try {
      fs.symlinkSync(outside, link);
    } catch (error) {
      if (['EPERM', 'EACCES'].includes(error.code)) {
        t.skip('symlink creation is not permitted on this host');
        return;
      }
      throw error;
    }
    const result = fixture.run('accept', '01-home', '--evidence', 'linked-manifest.json', '--reason', 'must not escape through symlink');
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /symlink|repo 外|逃逸/);

    const sourceFile = path.join(fixture.root, 'parent/src/pages/index/index.vue');
    fs.rmSync(sourceFile, { force: true });
    fs.symlinkSync(outsideSource, sourceFile);
    const sourceEscape = fixture.run('check');
    assert.equal(sourceEscape.status, 1, sourceEscape.stdout + sourceEscape.stderr);
    assert.match(sourceEscape.stderr, /source.*symlink|逃逸/);
  } finally {
    fixture.cleanup();
    fs.rmSync(outside, { force: true });
    fs.rmSync(outsideSource, { force: true });
  }
});

test('DNA lock reads and writes reject a repo-external directory junction', async (t) => {
  const fixture = await createParentDnaFixture();
  const outside = path.join(path.dirname(fixture.root), `${path.basename(fixture.root)}-design-outside`);
  try {
    assert.equal(fixture.run('sync').status, 0);
    const designRoot = path.join(fixture.root, 'docs/design-previews/2026-11-13-parent-dna-opendesign');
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
    fs.rmSync(path.join(outside, 'parent-dna.lock.json'), { force: true });
    const writeEscape = fixture.run('sync');
    assert.equal(writeEscape.status, 1, writeEscape.stdout + writeEscape.stderr);
    assert.match(writeEscape.stderr, /symlink|逃逸|repo/);
    assert.equal(fs.existsSync(path.join(outside, 'parent-dna.lock.json')), false);
  } finally {
    fixture.cleanup();
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('CI keeps parent and teacher token checks plus parent DNA and chosen design gates', () => {
  const workflow = fs.readFileSync(path.join(repoRoot, '.github/workflows/ci.yml'), 'utf8');
  for (const command of [
    'cd shared-design-tokens && npm ci && npm run build',
    'node scripts/build-theme-css.mjs',
    'node scripts/check-tokens.mjs parent',
    'node scripts/check-tokens.mjs teacher',
    'npm run check-tokens:test',
    'npm run design:pr',
    'npm run design:pr:test',
    'npm run design:parent-dna:test',
    'node --test scripts/design-evidence.test.mjs scripts/design-final-gate.test.mjs scripts/design-semantic-gate.test.mjs scripts/teacher-dna-sync.test.mjs',
    'node --test scripts/design-sync.test.mjs docs/design-previews/2026-11-13-parent-dna-opendesign/_shared/lib/cdp.test.mjs',
    'node docs/design-previews/2026-11-13-parent-dna-opendesign/_shared/check-variants.mjs --chosen',
  ]) {
    assert.ok(workflow.includes(command), `CI missing gate: ${command}`);
  }
  for (const command of ['npm run design:evidence:check', 'npm run design:parent-dna:final:check', 'npm run design:teacher-dna:final:check']) {
    assert.ok(!workflow.includes(command), `A01 CI must not enable strict real gate yet: ${command}`);
  }
  const designSyncJob = workflow.split('  design-sync:')[1]?.split('\n  product-prd:')[0] || '';
  const tokenInstall = designSyncJob.indexOf('cd shared-design-tokens && npm ci && npm run build');
  const evidenceTest = designSyncJob.indexOf('node --test scripts/design-evidence.test.mjs');
  assert.ok(tokenInstall >= 0 && evidenceTest > tokenInstall, 'design-sync job must install shared-design-tokens before real prebuild evidence tests');
  const miniprogramJob = workflow.split('  miniprogram:')[1]?.split('\n  design-sync:')[0] || '';
  assert.ok(miniprogramJob.includes('node ../scripts/design-build-session.mjs --surface ${{ matrix.app }}'), 'miniprogram CI must run real uni builds through attested build sessions');
});
