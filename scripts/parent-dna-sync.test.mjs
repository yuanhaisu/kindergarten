import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  WAVE1_SLUGS,
  CARRY_OVER_SLUGS,
  HIDDEN_SLUGS,
  buildEntries,
  loadLock,
  stalePageReasons,
} from './parent-dna-sync.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const script = path.join(repoRoot, 'scripts/parent-dna-sync.mjs');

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
    'scripts/design-sync.mjs',
    'scripts/build-theme-css.mjs',
    'shared-design-tokens/tokens.json',
    'shared-design-tokens/build/css/tokens-parent.css',
    'shared-design-tokens/build/scss/tokens-parent.scss',
  ]) copyFile(file);
  fs.cpSync(path.join(repoRoot, 'parent/src'), path.join(root, 'parent/src'), { recursive: true });

  const designRel = 'docs/design-previews/2026-11-13-parent-dna-opendesign';
  const entries = await buildEntries();
  for (const page of Object.values(entries.pages)) {
    for (const name of ['index.html', 'styles.css', 'app.js', 'tokens.css', 'notes.md', 'index.html.artifact.json']) {
      copyFile(`${designRel}/parent-chosen/${page.slug}/${name}`);
    }
  }
  for (const file of ['_shared/fonts.css', '_shared/demo-fixtures.js', '_shared/demo-state.js', '_shared/nav.js']) {
    copyFile(`${designRel}/${file}`);
  }
  copyFile(`${designRel}/_shared/checks-chosen/inventory.mjs`);

  const fixtureScript = path.join(root, 'scripts/parent-dna-sync.mjs');
  return {
    root,
    lockFile: path.join(root, designRel, 'parent-dna.lock.json'),
    run(...args) {
      return spawnSync(process.execPath, [fixtureScript, ...args], { cwd: root, encoding: 'utf8' });
    },
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

test('parent DNA lock checks the committed B inventory and code mapping', () => {
  const result = spawnSync(process.execPath, [script, 'check'], { cwd: repoRoot, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /29 v1 \/ 4 hidden \/ 13 states/);
  assert.match(result.stdout, /parent-dna/);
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
  for (const slug of CARRY_OVER_SLUGS) {
    const page = lock.pages[slug];
    const reopenedForDesign = page.status === 'pending' && page.reason === 'B 设计源变化，待重新复核';
    assert.ok(['carry-over', 'accepted'].includes(page.status) || reopenedForDesign, slug);
    assert.equal(page.wave, 0, slug);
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
  assert.equal(lock.pages['32-unavailable'].route, null);
  assert.equal(lock.pages['07a-notice-confirm'].route, 'pages/notice/detail');
  assert.equal(lock.pages['07a-notice-confirm'].designState, 'need_confirm');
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
  const saved = loadLock().pages['02-login'];
  const current = entries.pages['02-login'];
  assert.deepEqual(stalePageReasons(current, saved), []);
  assert.ok(stalePageReasons(current, { ...saved, designSha: 'changed' }).includes('B 设计源变了'));
  assert.ok(stalePageReasons(current, { ...saved, codeSha256: 'changed' }).includes('页面源码变了'));
});

test('accept requires an explicit reason and rejects hidden pages', () => {
  const noReason = spawnSync(process.execPath, [script, 'accept', '01-home'], { cwd: repoRoot, encoding: 'utf8' });
  assert.equal(noReason.status, 1);
  assert.match(noReason.stderr, /--reason/);

  const hidden = spawnSync(process.execPath, [script, 'accept', '14-growth-report', '--reason', 'must stay hidden'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  assert.equal(hidden.status, 1);
  assert.match(hidden.stderr, /hidden 页不能 accept/);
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
    });
    Object.assign(state, {
      status: 'accepted',
      reviewedAt: '2026-12-05',
      reason: 'fixture acceptance',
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
    assert.equal(converged.states['09-leave-create:error'].designSha, converged.pages['09-leave-create'].designSha);
    assert.equal(converged.states['09-leave-create:error'].status, 'pending');
    assert.equal(converged.states['09-leave-create:error'].reviewedAt, null);
    assert.equal(converged.states['09-leave-create:error'].reason, 'B 设计源变化，待重新复核');

    const checked = fixture.run('check');
    assert.equal(checked.status, 0, checked.stdout + checked.stderr);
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

test('CI keeps parent and teacher token checks plus parent DNA and chosen design gates', () => {
  const workflow = fs.readFileSync(path.join(repoRoot, '.github/workflows/ci.yml'), 'utf8');
  for (const command of [
    'cd shared-design-tokens && npm ci && npm run build',
    'node scripts/build-theme-css.mjs',
    'node scripts/check-tokens.mjs parent',
    'node scripts/check-tokens.mjs teacher',
    'npm run check-tokens:test',
    'npm run design:parent-dna:check',
    'npm run design:parent-dna:test',
    'node --test scripts/design-sync.test.mjs docs/design-previews/2026-11-13-parent-dna-opendesign/_shared/lib/cdp.test.mjs',
    'node docs/design-previews/2026-11-13-parent-dna-opendesign/_shared/check-variants.mjs --chosen',
  ]) {
    assert.ok(workflow.includes(command), `CI missing gate: ${command}`);
  }
});
