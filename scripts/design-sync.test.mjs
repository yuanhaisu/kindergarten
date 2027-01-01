import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadReviewInputs, verifyReview } from './design-sync-review.mjs';
import { fileURLToPath } from 'node:url';
import {
  BATCH,
  buildManifest,
  manifestText,
  sha256File,
  prototypeTitle,
  codeTabbarRoutes,
  loadLock,
  loadPreviewLock,
  prototypeAssetsSha,
  previewIsStale,
  staleReasons,
  pendingLockEntry,
  reopenLockEntries,
  depsSha,
} from './design-sync.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(repoRoot, 'scripts/design-sync.mjs');
const MANIFEST = path.join(BATCH, '_shared/pages.json');
const GALLERY = path.join(BATCH, 'index.html');
const CALENDAR_REVISION = path.join(repoRoot, 'docs/design/history/a12-1217/revisions-0101-doctor-calendar.json');
const calendarPage = 'teacher/21-doctor-calendar';

const entries = buildManifest();
const routeOf = (entry) => entry.path.replace(`${entry.surface}/src/`, '').replace(/\.vue$/, '');

test('manifest matches the committed pages.json', () => {
  const committed = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  assert.deepEqual(committed, entries);
  assert.equal(fs.readFileSync(MANIFEST, 'utf8').replace(/\r\n/g, '\n'), manifestText(entries));
});

test('every page has a lock entry with current source and dependency hashes', () => {
  const inputs = loadReviewInputs(entries);
  verifyReview(inputs);
  const { lock } = inputs;
  for (const entry of entries) {
    const saved = lock.pages[`${entry.surface}/${entry.slug}`];
    assert.ok(saved, `missing lock entry: ${entry.surface}/${entry.slug}`);
    assert.equal(saved.source, entry.path);
    // verifyReview checks source and dependency hashes for every entry, including rollbacks.
    assert.equal(saved.title, entry.title);
    assert.equal(saved.tabbar, entry.tabbar);
    if (saved.status === 'pending') {
      assert.equal(saved.reviewedAt, null);
      assert.ok(saved.reason);
    } else {
      assert.ok(saved.reviewedAt);
    }
  }
});

test('prototype:false entries stay out of the manifest and explain why', () => {
  const config = JSON.parse(fs.readFileSync(path.join(BATCH, 'design.config.json'), 'utf8'));
  const skipped = [];
  for (const [surface, meta] of Object.entries(config)) {
    for (const [route, item] of Object.entries(meta)) {
      if (item.prototype !== false) continue;
      assert.ok(item.why, `prototype:false missing why: ${surface}/${route}`);
      skipped.push({ surface, route });
    }
  }
  assert.ok(skipped.length > 0);
  for (const { surface, route } of skipped) {
    assert.ok(!entries.some((entry) => entry.surface === surface && entry.path === `${surface}/src/${route}.vue`));
  }
});

test('B-taken parent prototypes are not double-listed in the legacy gallery', () => {
  const config = JSON.parse(fs.readFileSync(path.join(BATCH, 'design.config.json'), 'utf8'));
  assert.match(config.parent['pages/index/index'].why, /parent-dna\.lock\.json/);
  const html = fs.readFileSync(GALLERY, 'utf8');
  const readme = fs.readFileSync(path.join(BATCH, 'README.md'), 'utf8');
  assert.doesNotMatch(html, /parent\/01-home\//);
  assert.doesNotMatch(readme, /parent\/01-home\//);
  assert.match(html, /parent\/30-kindergartens\//);
  assert.match(readme, /parent\/30-kindergartens\//);
});

test('legacy teacher DNA exploration assets are explicitly non-production', () => {
  const readme = fs.readFileSync(path.join(BATCH, 'README.md'), 'utf8');
  assert.match(readme, /teacher-dna\.css[\s\S]*teacher-dna\.js[\s\S]*不是生产 design token[\s\S]*禁止用于生产验收/);
});

test('prototype navigation titles match pages.json', () => {
  for (const entry of entries) {
    assert.equal(prototypeTitle(entry), entry.title, `${entry.surface}/${entry.slug}`);
  }
});

test('tabBar ownership is derived from code', () => {
  for (const entry of entries) {
    assert.equal(entry.tabbar, codeTabbarRoutes(entry.surface).has(routeOf(entry)));
  }
});

test('gallery links every page', () => {
  const html = fs.readFileSync(GALLERY, 'utf8');
  for (const entry of entries) {
    assert.ok(html.includes(`${entry.surface}/${entry.slug}/`), `gallery missing ${entry.surface}/${entry.slug}`);
  }
});

test('preview screenshots match the current prototype assets', () => {
  const preview = loadPreviewLock();
  for (const entry of entries) {
    const saved = preview.pages[`${entry.surface}/${entry.slug}`];
    assert.ok(saved, `missing preview baseline: ${entry.surface}/${entry.slug}`);
    assert.equal(saved.assetsSha, prototypeAssetsSha(entry), `stale screenshot: ${entry.surface}/${entry.slug}`);
  }
});

test('staleReasons accepts the current state and rejects every drift kind', () => {
  const entry = entries[0];
  const current = {
    source: entry.path,
    sha256: sha256File(path.join(repoRoot, entry.path)),
    depsSha: depsSha(entry),
    title: entry.title,
    tabbar: entry.tabbar,
    reviewedAt: '2026-11-06',
  };
  assert.deepEqual(staleReasons(entry, current), []);
  assert.ok(staleReasons(entry, { ...current, sha256: 'x' }).includes('页面源码变了'));
  assert.ok(staleReasons(entry, { ...current, depsSha: 'x' }).includes('依赖的 utils 变了'));
  assert.ok(staleReasons(entry, { ...current, title: 'x' }).some((reason) => reason.startsWith('导航标题变了')));
  assert.ok(staleReasons(entry, { ...current, tabbar: !entry.tabbar }).includes('tabBar 归属变了'));
  assert.ok(staleReasons(entry, { ...current, reviewedAt: null }).includes('新页面未复核'));
  assert.deepEqual(staleReasons(entry, null), ['未登记']);
});

test('reopen marks changed pages pending with current baselines and no stale acceptance', () => {
  const entry = entries.find((item) => item.surface === 'teacher' && item.slug === '04-growth-index');
  const key = `${entry.surface}/${entry.slug}`;
  const lock = { pages: {} };
  const selected = reopenLockEntries(lock, [entry], [key], '#321 runtime evidence pending');
  assert.deepEqual(selected, [entry]);
  const pending = lock.pages[key];
  assert.equal(pending.status, 'pending');
  assert.equal(pending.reviewedAt, null);
  assert.equal(pending.reason, '#321 runtime evidence pending');
  assert.equal(pending.source, entry.path);
  assert.equal(pending.sha256, sha256File(path.join(repoRoot, entry.path)));
  assert.equal(pending.depsSha, depsSha(entry));
  assert.deepEqual(staleReasons(entry, pending), []);
  assert.ok(staleReasons(entry, { ...pending, sha256: 'stale' }).includes('页面源码变了'));
  assert.ok(staleReasons(entry, { ...pending, reason: '' }).includes('缺少 pending 原因'));
  assert.equal(pendingLockEntry(entry, 'fixture').status, 'pending');
});

test('accept requires an explicit reason', () => {
  const result = spawnSync(process.execPath, [SCRIPT, 'accept', 'parent/01-home'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /--reason/);
});

test('previewIsStale detects both asset and image drift', () => {
  const entry = entries[0];
  const key = `${entry.surface}/${entry.slug}`;
  const previewFile = path.join(BATCH, entry.surface, entry.slug, 'preview.png');
  const current = {
    assetsSha: prototypeAssetsSha(entry),
    previewSha: crypto.createHash('sha256').update(fs.readFileSync(previewFile)).digest('hex'),
  };
  assert.equal(previewIsStale(entry, { pages: { [key]: current } }), false);
  assert.equal(previewIsStale(entry, { pages: { [key]: { ...current, assetsSha: 'x' } } }), true);
  assert.equal(previewIsStale(entry, { pages: { [key]: { ...current, previewSha: 'x' } } }), true);
});

function createDesignSyncFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'design-sync-reopen-'));
  const batch = path.join(root, 'docs/design-previews/2026-10-25-full-redesign');
  const script = path.join(root, 'scripts/design-sync.mjs');
  const lockFile = path.join(batch, 'design.lock.json');
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
  fs.copyFileSync(SCRIPT, script);
  fs.copyFileSync(path.join(repoRoot, 'scripts/design-policy-input.mjs'), path.join(root, 'scripts/design-policy-input.mjs'));
  fs.copyFileSync(path.join(repoRoot, 'scripts/build-theme-css.mjs'), path.join(root, 'scripts/build-theme-css.mjs'));
  fs.mkdirSync(path.join(batch, '_shared'), { recursive: true });
  fs.writeFileSync(path.join(batch, 'design.config.json'), `${JSON.stringify({
    teacher: {
      'pages/growth/index': { n: 1, slug: '04-growth-index', tabbar: false },
      'pages/growth/detail': { n: 2, slug: '06-growth-detail', tabbar: false },
    },
    parent: {},
  }, null, 2)}\n`);
  fs.mkdirSync(path.join(root, 'teacher/src/components'), { recursive: true });
  fs.mkdirSync(path.join(root, 'parent/src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'teacher/src/pages.json'), `${JSON.stringify({ pages: [
    { path: 'pages/growth/index', style: { navigationBarTitleText: '成长记录' } },
    { path: 'pages/growth/detail', style: { navigationBarTitleText: '成长详情' } },
  ] }, null, 2)}\n`);
  fs.writeFileSync(path.join(root, 'parent/src/pages.json'), `${JSON.stringify({ pages: [] }, null, 2)}\n`);
  fs.writeFileSync(path.join(root, 'teacher/src/components/BottomNav.vue'), '<template><view /></template>\n');
  for (const route of ['pages/growth/index', 'pages/growth/detail']) {
    const file = path.join(root, `teacher/src/${route}.vue`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '<template><view /></template>\n');
  }
  fs.mkdirSync(path.join(root, 'shared-ui'), { recursive: true });
  fs.writeFileSync(path.join(root, 'shared-ui/Shared.vue'), '<template><view>shared v1</view></template>\n');
  fs.writeFileSync(lockFile, `${JSON.stringify({ version: 1, pages: {} }, null, 2)}\n`);
  return {
    root,
    lockFile,
    run(...args) {
      return spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8' });
    },
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

test('accept refuses shared baseline refresh while accepted pages exist', () => {
  const fixture = createDesignSyncFixture();
  try {
    assert.equal(fixture.run('accept', '--shared', '--reason', 'shared baseline').status, 0);
    assert.equal(fixture.run('accept', 'teacher/04-growth-index', '--reason', 'accepted one').status, 0);
    assert.equal(fixture.run('accept', 'teacher/06-growth-detail', '--reason', 'accepted two').status, 0);
    const beforeDrift = fs.readFileSync(fixture.lockFile, 'utf8');
    const rejectedWithoutDrift = fixture.run('accept', '--shared', '--reason', 'no shared drift');
    assert.equal(rejectedWithoutDrift.status, 1, rejectedWithoutDrift.stdout + rejectedWithoutDrift.stderr);
    assert.match(rejectedWithoutDrift.stderr, /--reopen-affected/);
    assert.equal(fs.readFileSync(fixture.lockFile, 'utf8'), beforeDrift, '存在 accepted 页时即使无 drift 也不得刷新基线');

    fs.appendFileSync(path.join(fixture.root, 'shared-ui/Shared.vue'), '<!-- shared v2 -->\n');
    const before = fs.readFileSync(fixture.lockFile, 'utf8');

    const rejected = fixture.run('accept', '--shared', '--reason', 'shared drift');
    assert.equal(rejected.status, 1, rejected.stdout + rejected.stderr);
    assert.match(rejected.stderr, /--reopen-affected/);
    assert.equal(fs.readFileSync(fixture.lockFile, 'utf8'), before, '拒绝时不得刷新全局基线或改写锁');
  } finally {
    fixture.cleanup();
  }
});

test('accept --all --shared refuses shared drift without force and leaves the lock unchanged', () => {
  const fixture = createDesignSyncFixture();
  try {
    assert.equal(fixture.run('accept', '--shared', '--reason', 'shared baseline').status, 0);
    assert.equal(fixture.run('accept', 'teacher/04-growth-index', '--reason', 'accepted one').status, 0);
    assert.equal(fixture.run('accept', 'teacher/06-growth-detail', '--reason', 'accepted two').status, 0);
    fs.appendFileSync(path.join(fixture.root, 'shared-ui/Shared.vue'), '<!-- shared v2 -->\n');
    const before = fs.readFileSync(fixture.lockFile, 'utf8');
    const beforeLock = JSON.parse(before);
    assert.ok(beforeLock.supportHash);
    assert.equal(beforeLock.pages['teacher/04-growth-index'].status, 'accepted');
    assert.equal(beforeLock.pages['teacher/06-growth-detail'].status, 'accepted');

    const rejected = fixture.run('accept', '--all', '--shared', '--reason', 'bulk accept despite shared drift');
    assert.equal(rejected.status, 1, rejected.stdout + rejected.stderr);
    assert.match(rejected.stderr, /--force/);
    assert.match(rejected.stderr, /reopen/);
    assert.equal(fs.readFileSync(fixture.lockFile, 'utf8'), before, '拒绝时不得刷新 supportHash、接受页面或改写锁');
  } finally {
    fixture.cleanup();
  }
});

test('accept --shared --reopen-affected reopens accepted pages before refreshing the baseline', () => {
  const fixture = createDesignSyncFixture();
  try {
    assert.equal(fixture.run('accept', '--shared', '--reason', 'shared baseline').status, 0);
    assert.equal(fixture.run('accept', 'teacher/04-growth-index', '--reason', 'accepted one').status, 0);
    assert.equal(fixture.run('accept', 'teacher/06-growth-detail', '--reason', 'accepted two').status, 0);
    const beforeLock = JSON.parse(fs.readFileSync(fixture.lockFile, 'utf8'));
    delete beforeLock.pages['teacher/06-growth-detail'].status;
    fs.writeFileSync(fixture.lockFile, `${JSON.stringify(beforeLock, null, 2)}\n`);
    fs.appendFileSync(path.join(fixture.root, 'shared-ui/Shared.vue'), '<!-- shared v2 -->\n');

    const accepted = fixture.run(
      'accept',
      '--shared',
      '--reopen-affected',
      '--reason',
      'shared drift affects explicit and legacy accepted pages',
    );
    assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);
    const lock = JSON.parse(fs.readFileSync(fixture.lockFile, 'utf8'));
    for (const key of ['teacher/04-growth-index', 'teacher/06-growth-detail']) {
      assert.equal(lock.pages[key].status, 'pending');
      assert.equal(lock.pages[key].reviewedAt, null, `${key} 重开后不得保留 accepted 复核时间`);
      assert.equal(lock.pages[key].reason, 'shared drift affects explicit and legacy accepted pages');
    }
    assert.notEqual(lock.supportHash, beforeLock.supportHash);
  } finally {
    fixture.cleanup();
  }
});

test('reopen refuses shared drift when only one accepted page is selected', () => {
  const fixture = createDesignSyncFixture();
  try {
    assert.equal(fixture.run('reopen', 'teacher/04-growth-index', '--reason', 'baseline').status, 0);
    assert.equal(fixture.run('accept', '--shared', '--reason', 'shared baseline').status, 0);
    assert.equal(fixture.run('accept', 'teacher/04-growth-index', '--reason', 'accepted one').status, 0);
    assert.equal(fixture.run('accept', 'teacher/06-growth-detail', '--reason', 'accepted two').status, 0);
    fs.appendFileSync(path.join(fixture.root, 'shared-ui/Shared.vue'), '<!-- shared v2 -->\n');
    const before = fs.readFileSync(fixture.lockFile, 'utf8');
    const beforeLock = JSON.parse(before);
    assert.equal(beforeLock.pages['teacher/04-growth-index'].status, 'accepted');
    assert.equal(beforeLock.pages['teacher/06-growth-detail'].status, 'accepted');
    assert.ok(beforeLock.supportHash, JSON.stringify(beforeLock));

    const rejected = fixture.run('reopen', 'teacher/04-growth-index', '--reason', 'only one page');
    assert.equal(rejected.status, 1, rejected.stdout + rejected.stderr);
    assert.match(rejected.stderr, /--shared|reopen-affected/);
    assert.equal(fs.readFileSync(fixture.lockFile, 'utf8'), before, '拒绝时不得刷新全局基线或改写锁');

    const accepted = fixture.run(
      'reopen',
      'teacher/04-growth-index',
      '--shared',
      '--reopen-affected',
      '--reason',
      'shared drift affects every accepted page',
    );
    assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);
    const lock = JSON.parse(fs.readFileSync(fixture.lockFile, 'utf8'));
    assert.equal(lock.pages['teacher/04-growth-index'].status, 'pending');
    assert.equal(lock.pages['teacher/06-growth-detail'].status, 'pending');
    assert.notEqual(lock.supportHash, JSON.parse(before).supportHash);
  } finally {
    fixture.cleanup();
  }
});

test('reopen treats legacy reviewed entries as accepted during shared drift', () => {
  const fixture = createDesignSyncFixture();
  try {
    assert.equal(fixture.run('reopen', 'teacher/04-growth-index', '--reason', 'baseline').status, 0);
    assert.equal(fixture.run('accept', '--shared', '--reason', 'shared baseline').status, 0);
    assert.equal(fixture.run('accept', 'teacher/04-growth-index', '--reason', 'accepted one').status, 0);
    assert.equal(fixture.run('accept', 'teacher/06-growth-detail', '--reason', 'accepted two').status, 0);
    const beforeLock = JSON.parse(fs.readFileSync(fixture.lockFile, 'utf8'));
    delete beforeLock.pages['teacher/06-growth-detail'].status;
    fs.writeFileSync(fixture.lockFile, `${JSON.stringify(beforeLock, null, 2)}\n`);
    fs.appendFileSync(path.join(fixture.root, 'shared-ui/Shared.vue'), '<!-- shared v2 -->\n');
    const before = fs.readFileSync(fixture.lockFile, 'utf8');

    const rejected = fixture.run('reopen', 'teacher/04-growth-index', '--reason', 'only explicit accepted page');
    assert.equal(rejected.status, 1, rejected.stdout + rejected.stderr);
    assert.match(rejected.stderr, /--shared|reopen-affected/);
    assert.equal(fs.readFileSync(fixture.lockFile, 'utf8'), before, 'legacy accepted 也参与部分重开拦截');

    const accepted = fixture.run(
      'reopen',
      '--shared',
      '--reopen-affected',
      '--reason',
      'shared drift affects explicit and legacy accepted pages',
    );
    assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);
    const lock = JSON.parse(fs.readFileSync(fixture.lockFile, 'utf8'));
    for (const key of ['teacher/04-growth-index', 'teacher/06-growth-detail']) {
      assert.equal(lock.pages[key].status, 'pending');
      assert.equal(lock.pages[key].reviewedAt, null, `${key} 重开后不得保留 accepted 复核时间`);
      assert.equal(lock.pages[key].reason, 'shared drift affects explicit and legacy accepted pages');
    }
  } finally {
    fixture.cleanup();
  }
});

test('dedicated review also covers compiler guards and complementary page tests', async (t) => {
  const source = loadReviewInputs(entries);
  const growth = ['teacher/04-growth-index', 'teacher/05-growth-create', 'teacher/16-album-index'];
  const notice = 'teacher/23-notice-index';
  await t.test('notice index links editing, receipts and signed previews', () => {
    assert.deepEqual(source.supplement?.pages[notice], [
      'teacher/tests/notice-lifecycle.test.mjs', 'teacher/tests/dedicated-preview.test.mjs',
    ]);
    assert.equal(source.review.pages[notice].evidence, 'teacher/tests/notice-receipts.test.mjs');
  });
  for (const key of growth) {
    await t.test(key + ' includes the real cache next to the page harness', () => {
      assert.ok(source.supplement?.pages[key]?.includes('teacher/tests/dedicated-http.test.mjs'));
    });
  }
  for (const command of ['build:mp-weixin', 'build:mp-weixin:test', 'build:mp-weixin:prod']) {
    await t.test(command + ' cannot silently drop the compiled check', () => {
      const data = structuredClone(source);
      assert.ok(data.compiler?.commands[command]?.includes('node ../scripts/check-wechat-async.mjs && '));
      data.compiler.commands[command] = data.compiler.commands[command].replace('node ../scripts/check-wechat-async.mjs && ', '');
      assert.throws(() => verifyReview(data), assert.AssertionError);
    });
  }
  for (const [name, edit] of [
    ['replaced post-compile guard', d => { d.compiler.guard = '0'.repeat(64); }],
    ['removed direct dependency', d => { delete d.compiler.declared['@babel/core']; }],
    ['changed lock root', d => { d.compiler.locked['@babel/plugin-transform-block-scoping'] = '^7'; }],
    ['different resolved compiler', d => { d.compiler.resolved['@babel/core'] = '0.0.0'; }],
    ['replaced supplement', d => { d.supplementDigest = '0'.repeat(64); }],
    ['different primary record', d => { d.supplement.reviewDigest = '0'.repeat(64); }],
    ['supplement promoted', d => { d.supplement.status = 'accepted'; }],
    ['unrelated evidence', d => { d.supplement.pages[notice] = ['teacher/tests/notice-receipts.test.mjs']; }],
  ]) {
    await t.test(name, () => {
      const data = structuredClone(source);
      assert.ok(data.supplement && data.compiler);
      edit(data);
      assert.throws(() => verifyReview(data), assert.AssertionError);
    });
  }
});

// 常规页面仍精确对照旧锁。只有逐页复核的本轮专属候选同时核对新、旧两组指纹。
// 候选仅供 PR 自测使用，不能替代 design:check 或 design:release。
test('dedicated review uses the reviewed mainline calendar and keeps the original 15-page candidate', () => {
  const data = loadReviewInputs(entries);
  assert.equal(Object.keys(data.review.pages).length, 15);
  assert.ok(!Object.hasOwn(data.review.pages, calendarPage));
  verifyReview(data);
});

test('dedicated review requires the exact mainline lock and its A12 revision', async (t) => {
  const lockPath = path.join(BATCH, 'design.lock.json');
  const readFileSync = fs.readFileSync;
  const { previousEntry } = JSON.parse(readFileSync(CALENDAR_REVISION, 'utf8'));
  for (const [description, edit] of [
    ['only the calendar entry rolled back', lock => { lock.pages[calendarPage] = previousEntry; }],
    ['missing calendar entry', lock => { delete lock.pages[calendarPage]; }],
    ['another page changed', lock => { lock.pages['teacher/16-album-index'].status = 'pending'; }],
    ['shared fingerprint changed', lock => { lock.supportHash = '0'.repeat(64); }],
  ]) {
    await t.test(description, t => {
      t.mock.method(fs, 'readFileSync', (file, options) => {
        const contents = readFileSync(file, options);
        if (file !== lockPath) return contents;
        const lock = JSON.parse(contents);
        edit(lock);
        return JSON.stringify(lock, null, 2) + '\n';
      });
      assert.throws(() => verifyReview(loadReviewInputs(entries)), /当前常规锁与主线园级事件记录不一致/);
    });
  }

  await t.test('missing A12 revision', t => {
    t.mock.method(fs, 'readFileSync', (file, options) => {
      if (file === CALENDAR_REVISION) throw Object.assign(new Error(file), { code: 'ENOENT' });
      return readFileSync(file, options);
    });
    assert.throws(() => verifyReview(loadReviewInputs(entries)), { code: 'ENOENT', message: CALENDAR_REVISION });
  });

  await t.test('changed A12 revision even though its lock fingerprints remain unchanged', t => {
    t.mock.method(fs, 'readFileSync', (file, options) => {
      const contents = readFileSync(file, options);
      if (file !== CALENDAR_REVISION) return contents;
      const revision = JSON.parse(contents);
      revision.previous = '0'.repeat(64);
      return JSON.stringify(revision, null, 2) + '\n';
    });
    assert.throws(() => verifyReview(loadReviewInputs(entries)), /园级事件常规锁复核记录已改变/);
  });
});

test('dedicated review binds the old lock, the exact candidate and no other drift', async (t) => {
  const source = loadReviewInputs(entries);
  const first = 'teacher/01-workbench';
  const indirect = 'teacher/04-growth-index';
  const other = 'parent/30-kindergartens';
  const { previousEntry } = JSON.parse(fs.readFileSync(CALENDAR_REVISION, 'utf8'));
  const changed = '0'.repeat(64);
  assert.equal(Object.keys(source.review.pages).length, 15);
  verifyReview(source);
  for (const [description, edit] of [
    ['rewritten old lock', data => { data.lockDigest = changed; }],
    ['rewritten candidate record', data => { data.reviewDigest = changed; }],
    ['wrong previous dependencies', data => { data.lock.pages[first].depsSha = changed; }],
    ['candidate silently promoted', data => { data.review.status = 'accepted'; }],
    ['source modified again', data => { data.current[first].sha256 = changed; }],
    ['source silently rolled back', data => { data.current[first].sha256 = data.lock.pages[first].sha256; }],
    ['dependency-only page modified', data => { data.current[indirect].depsSha = changed; }],
    ['dependency-only page silently rolled back', data => { data.current[indirect].depsSha = data.lock.pages[indirect].depsSha; }],
    ['mainline calendar source silently rolled back', data => { data.current[calendarPage].sha256 = previousEntry.sha256; }],
    ['mainline calendar dependencies silently rolled back', data => { data.current[calendarPage].depsSha = previousEntry.depsSha; }],
    ['mainline calendar missing from the manifest', data => { delete data.current[calendarPage]; }],
    ['unreviewed parent change', data => { data.current[other].sha256 = changed; }],
    ['unexpected new page', data => { data.current.extra = data.current[first]; }],
    ['missing candidate page', data => { delete data.current[first]; }],
    ['changed historical status', data => { data.lock.pages[first].status = 'pending'; }],
    ['wrong historical source', data => { data.lock.pages[first].source = data.lock.pages[indirect].source; }],
    ['unreviewed teacher page', data => { data.review.pages['teacher/extra'] = data.review.pages[first]; }],
    ['mainline calendar added to the dedicated review', data => { data.review.pages[calendarPage] = data.review.pages[first]; }],
    ['missing review row', data => { delete data.review.pages[first]; }],
    ['review without evidence', data => { data.review.pages[first].evidence = ''; }],
    ['changed session utility', data => { data.support['teacher/src/utils/dedicatedSession.mjs'] = changed; }],
    ['changed build guard', data => { data.support['scripts/dedicated-miniapps/page-guard.mjs'] = changed; }],
    ['changed consent page', data => { data.support['teacher/src/pages/auth/consent.vue'] = changed; }],
  ]) {
    await t.test(description, () => {
      const data = structuredClone(source);
      edit(data);
      assert.throws(() => verifyReview(data), assert.AssertionError);
    });
  }
  // The legacy release check must still report these exact files as stale.
  const lock = loadLock();
  const stale = entries.filter(entry => staleReasons(entry, lock.pages[`${entry.surface}/${entry.slug}`]).length);
  assert.deepEqual(stale.map(entry => `${entry.surface}/${entry.slug}`).sort(), Object.keys(source.review.pages).sort());
});

test('dedicated consent review accepts the consent support change outside the regular gallery', () => {
  const source = loadReviewInputs(entries);
  const file = 'teacher/src/pages/auth/consent.vue';
  assert.ok(!entries.some(entry => entry.path === file));
  assert.ok(Object.hasOwn(source.review.support, file));
  verifyReview(source);
});

test('dedicated notice review accepts only the recorded follow-up to the earlier page review', () => {
  const source = loadReviewInputs(entries);
  const key = 'teacher/23-notice-index';
  verifyReview(source);
  assert.deepEqual(Object.keys(source.noticeReview.pages), [key]);
  assert.deepEqual(Object.keys(source.noticeReview.inputs), ['teacher/tests/notice-lifecycle.test.mjs']);
  assert.equal(source.noticeReview.pages[key].source, 'teacher/src/pages/notice/index.vue');
  assert.deepEqual(source.noticeReview.pages[key].before, source.review.pages[key].current);
  assert.ok(staleReasons(entries.find(entry => entry.path === source.noticeReview.pages[key].source),
    source.lock.pages[key]).length > 0);
});

test('dedicated notice review rejects an incomplete or broadened follow-up', async (t) => {
  const source = loadReviewInputs(entries);
  const key = 'teacher/23-notice-index';
  const other = 'teacher/01-workbench';
  const testFile = 'teacher/tests/notice-lifecycle.test.mjs';
  const unreviewedModule = 'teacher/src/utils/new-notice-helper.mjs';
  const changed = '0'.repeat(64);
  for (const [description, edit, expected] of [
    ['missing follow-up record', d => { delete d.noticeReview; }, /缺少通知详情复核记录/],
    ['rewritten follow-up record', d => { d.noticeDigest = changed; }, /通知详情复核记录已改变/],
    ['missing earlier consent record digest', d => { delete d.consentDigest; }, /协议页复核记录已改变/],
    ['detached from the previous review', d => { d.noticeReview.consentDigest = changed; }, /前序复核摘要不符/],
    ['detached from the page review', d => { d.noticeReview.reviewDigest = changed; }, /逐页复核摘要不符/],
    ['detached from the preview review', d => { d.noticeReview.previewDigest = changed; }, /图片复核摘要不符/],
    ['follow-up silently promoted', d => { d.noticeReview.status = 'accepted'; }, /通知详情复核仍是候选/],
    ['wrong fix commit', d => { d.noticeReview.sourceCommit = d.noticeReview.baselineCommit; }, /修复提交不符/],
    ['wrong baseline commit', d => { d.noticeReview.baselineCommit = d.noticeReview.sourceCommit; }, /基线提交不符/],
    ['missing notice page in the follow-up', d => { delete d.noticeReview.pages[key]; }, /通知详情复核页面范围/],
    ['another page added to the follow-up', d => { d.noticeReview.pages[other] = d.noticeReview.pages[key]; }, /通知详情复核页面范围/],
    ['wrong notice source', d => { d.noticeReview.pages[key].source = d.review.pages[other].source; }, /通知详情页面来源不符/],
    ['wrong earlier source fingerprint', d => { d.noticeReview.pages[key].before.sha256 = changed; }, /通知详情上次候选指纹不符/],
    ['wrong earlier dependency fingerprint', d => { d.noticeReview.pages[key].before.depsSha = changed; }, /通知详情上次候选指纹不符/],
    ['notice source rolled back', d => { d.current[key].sha256 = d.review.pages[key].current.sha256; }, /超出本次复核范围/],
    ['notice dependencies rolled back', d => { d.current[key].depsSha = d.review.pages[key].current.depsSha; }, /超出本次复核范围/],
    ['notice source edited again', d => { d.current[key].sha256 = changed; }, /超出本次复核范围/],
    ['notice dependencies edited again', d => { d.current[key].depsSha = changed; }, /超出本次复核范围/],
    ['additional module resolved', d => { d.noticeModules.push(unreviewedModule); }, /通知详情额外依赖清单/],
    ['record and input both omit the module list', d => {
      delete d.noticeReview.pages[key].modules;
      delete d.noticeModules;
    }, /缺少通知详情额外依赖清单/],
    ['record and input both name an unreviewed module', d => {
      d.noticeReview.pages[key].modules.push(unreviewedModule);
      d.noticeModules.push(unreviewedModule);
    }, /通知详情额外依赖尚未复核/],
    ['pinned module edited', d => { d.support[d.noticeModules[0]] = changed; }, /专属包公共代码有变化/],
    ['missing test entry in the record', d => { delete d.noticeReview.inputs[testFile]; }, /通知详情测试输入范围/],
    ['test input edited', d => { d.noticeReview.inputs[testFile] = changed; }, /通知详情测试输入有变化/],
    ['test input deleted', d => { delete d.noticeReview.inputs[testFile]; }, /通知详情测试输入范围有变化/],
    ['extra test input added', d => { d.noticeReview.inputs['teacher/tests/other.test.mjs'] = changed; }, /通知详情测试输入范围有变化/],
    ['another teacher page changed', d => { d.current[other].sha256 = changed; }, /超出本次复核范围/],
  ]) {
    await t.test(description, () => {
      const copy = structuredClone(source);
      edit(copy);
      assert.throws(() => verifyReview(copy), { name: 'AssertionError', message: expected });
    });
  }
});

test('dedicated notice review loads only the pinned record and source path', async (t) => {
  const record = path.join(repoRoot, 'docs/design/history/teacher-dmp-notice-review-1231.json');
  const existsSync = fs.existsSync;
  const readFileSync = fs.readFileSync;
  await t.test('the on-disk record is missing', t => {
    t.mock.method(fs, 'existsSync', file => file !== record && existsSync(file));
    assert.throws(() => loadReviewInputs(entries), /通知详情复核记录已改变/);
  });
  await t.test('the on-disk record is rewritten', t => {
    t.mock.method(fs, 'readFileSync', (file, options) => {
      const contents = readFileSync(file, options);
      return file === record ? contents.replace('"candidate"', '"accepted"') : contents;
    });
    assert.throws(() => loadReviewInputs(entries), /通知详情复核记录已改变/);
  });
  await t.test('the gallery entry now points at a different teacher page', () => {
    const altered = entries.map(entry => entry.surface === 'teacher' && entry.slug === '23-notice-index'
      ? { ...entry, path: 'teacher/src/pages/auth/consent.vue' }
      : entry);
    assert.throws(() => loadReviewInputs(altered), /通知详情清单来源不符/);
  });
});

test('dedicated consent review rejects changes beyond the reviewed page and its test inputs', async (t) => {
  const source = loadReviewInputs(entries);
  const file = 'teacher/src/pages/auth/consent.vue';
  const dedicatedTest = 'teacher/tests/dedicated-consent-page.test.mjs';
  const sharedTest = 'teacher/tests/shared-consent-page.test.mjs';
  const helper = 'teacher/tests/helpers/consent-page.mjs';
  const changed = '0'.repeat(64);
  assert.deepEqual(Object.keys(source.consentReview.support), [file]);
  assert.deepEqual(Object.keys(source.consentReview.inputs).sort(), [dedicatedTest, helper, sharedTest]);
  for (const [description, edit, expected] of [
    ['rewritten consent record', d => { d.consentDigest = changed; }, /协议页复核记录已改变/],
    ['consent candidate promoted', d => { d.consentReview.status = 'accepted'; }, /协议页复核仍是候选/],
    ['lost previous review binding', d => { d.consentReview.previewDigest = changed; }, /图片复核摘要不符/],
    ['extra supported file in review', d => { d.consentReview.support['teacher/src/utils/auth.js'] =
      d.consentReview.support[file]; }, /协议页依赖范围/],
    ['wrong previous consent fingerprint', d => { d.consentReview.support[file].before = changed; }, /原协议页指纹不符/],
    ['consent page rolled back', d => { d.support[file] = d.review.support[file]; }, /专属包公共代码有变化/],
    ['consent page changed again', d => { d.support[file] = changed; }, /专属包公共代码有变化/],
    ['extra support file detected', d => { d.support['teacher/src/pages/auth/other.vue'] = changed; }, /专属包公共代码有变化/],
    ['additional test in the record', d => { d.consentReview.inputs['teacher/tests/other.test.mjs'] = changed; }, /协议页测试输入范围/],
    ['missing test helper', d => { delete d.consentInputs[helper]; }, /协议页测试输入有变化/],
    ['additional test input detected', d => { d.consentInputs['teacher/tests/other.test.mjs'] = changed; }, /协议页测试输入有变化/],
    ['dedicated comparison edited', d => { d.consentInputs[dedicatedTest] = changed; }, /协议页测试输入有变化/],
    ['shared comparison edited', d => { d.consentInputs[sharedTest] = changed; }, /协议页测试输入有变化/],
    ['test helper edited', d => { d.consentInputs[helper] = changed; }, /协议页测试输入有变化/],
  ]) {
    await t.test(description, () => {
      const copy = structuredClone(source);
      edit(copy);
      assert.throws(() => verifyReview(copy), expected);
    });
  }
});

test('dedicated private image review pins only the reviewed guards, component and interactions', async (t) => {
  const source = loadReviewInputs(entries);
  const files = ['page-guard', 'page-session'].map(name => 'scripts/dedicated-miniapps/' + name + '.mjs');
  const changed = '0'.repeat(64);
  assert.deepEqual(Object.keys(source.previewReview.support).sort(), files);
  assert.deepEqual(Object.keys(source.previewReview.pages).sort(), ['teacher/10-tasks-detail', 'teacher/23-notice-index']);
  verifyReview(source);
  for (const [description, edit, expected] of [
    ['rewritten preview record', d => { d.previewDigest = changed; }, /图片复核记录已改变/],
    ['preview signed off by mistake', d => { d.previewReview.status = 'accepted'; }, /图片复核仍是候选/],
    ['lost prior binding', d => { d.previewReview.upgradeDigest = changed; }, /发行复核摘要不符/],
    ['missing teacher notice', d => { delete d.previewReview.pages['teacher/23-notice-index']; }, /图片涉及的老师端页面/],
    ['extra teacher page', d => { d.previewReview.pages['teacher/01-workbench'] = '新页面'; }, /图片涉及的老师端页面/],
    ['missing page transformation', d => { delete d.previewReview.support[files[0]]; }, /页面保护范围/],
    ['other compiler change', d => { d.previewReview.support['scripts/dedicated-miniapps/compile.mjs'] =
      d.previewReview.support[files[0]]; }, /页面保护范围/],
    ['different guard origin', d => { d.previewReview.support[files[0]].before = changed; }, /原页面保护指纹不符/],
    ['different guard source', d => { d.support[files[1]] = changed; }, /专属包公共代码有变化/],
    ['preview removed', d => { delete d.previewInputs['scripts/dedicated-miniapps/DmpImagePreview.vue']; }, /图片预览输入有变化/],
    ['new viewer code', d => { d.previewInputs['scripts/dedicated-miniapps/DmpImagePreview.vue'] = changed; }, /图片预览输入有变化/],
    ['session test drift', d => { d.previewInputs['scripts/dedicated-miniapps/page-session.test.mjs'] = changed; }, /图片预览输入有变化/],
    ['extra input', d => { d.previewInputs['scripts/dedicated-miniapps/other.mjs'] = changed; }, /图片预览输入有变化/],
  ]) {
    await t.test(description, () => {
      const copy = structuredClone(source);
      edit(copy);
      assert.throws(() => verifyReview(copy), expected);
    });
  }
});

test('dedicated upgrade review pins only the four issuance tools after a rollback', async (t) => {
  const source = loadReviewInputs(entries);
  const paths = ['cli', 'compiled-upgrade', 'issuance', 'rollback'].map(name => 'scripts/dedicated-miniapps/' + name + '.mjs');
  assert.deepEqual(Object.keys(source.upgradeReview.support).sort(), paths);
  verifyReview(source);
  const changed = '0'.repeat(64);
  for (const [description, edit, expected] of [
    ['rewritten upgrade record', d => { d.upgradeDigest = changed; }, /升级复核记录已改变/],
    ['silently promoted', d => { d.upgradeReview.status = 'accepted'; }, /升级复核仍是候选/],
    ['detached from the page review', d => { d.upgradeReview.reviewDigest = changed; }, /逐页记录摘要/],
    ['detached from forwarding', d => { d.upgradeReview.shareReviewDigest = changed; }, /转发记录摘要/],
    ['missing rollback evidence', d => { delete d.upgradeReview.support[paths[3]]; }, /发行工具范围/],
    ['extra guard change', d => { d.upgradeReview.support['scripts/dedicated-miniapps/page-guard.mjs'] =
      d.upgradeReview.support[paths[0]]; }, /发行工具范围/],
    ['different previous code', d => { d.upgradeReview.support[paths[1]].before = changed; }, /上次候选指纹/],
    ['wrong upgrade test', d => { d.upgradeTestDigest = changed; }, /发行回归用例/],
    ['new tool change', d => { d.support[paths[2]] = changed; }, /专属包公共代码有变化/],
    ['silent CLI rollback', d => { d.support[paths[0]] = d.review.support[paths[0]]; }, /专属包公共代码有变化/],
  ]) {
    await t.test(description, () => {
      const copy = structuredClone(source);
      edit(copy);
      assert.throws(() => verifyReview(copy), expected);
    });
  }
});

test('dedicated task forwarding review binds both pages and only their sharing dependencies', async (t) => {
  const source = loadReviewInputs(entries);
  const detail = 'teacher/10-tasks-detail';
  const create = 'teacher/10a-tasks-create';
  const other = 'teacher/09-tasks-index';
  const share = 'teacher/src/utils/dedicatedShare.mjs';
  const poster = 'teacher/src/utils/task-share.mjs';
  const changed = '0'.repeat(64);

  verifyReview(source);
  assert.deepEqual(Object.keys(source.shareReview.pages).sort(), [detail, create]);
  assert.deepEqual(Object.keys(source.shareReview.support).sort(), [share, poster]);

  for (const [name, edit, message] of [
    ['rewritten share review', d => { d.shareReviewDigest = changed; }, /任务转发复核记录已改变/],
    ['promoted share review', d => { d.shareReview.status = 'accepted'; }, /仍是候选/],
    ['wrong primary record', d => { d.shareReview.reviewDigest = changed; }, /逐页记录摘要/],
    ['wrong supplement record', d => { d.shareReview.supplementDigest = changed; }, /补充记录摘要/],
    ['missing create review', d => { delete d.shareReview.pages[create]; }, /复核页面范围/],
    ['unreviewed page added', d => { d.shareReview.pages[other] = d.shareReview.pages[detail]; }, /复核页面范围/],
    ['wrong source mapping', d => { d.shareReview.pages[detail].source = d.shareReview.pages[create].source; }, /页面来源不符/],
    ['wrong previous page fingerprint', d => { d.shareReview.pages[create].before.sha256 = changed; }, /上次候选指纹不符/],
    ['detail source rolled back', d => { d.current[detail].sha256 = d.review.pages[detail].current.sha256; }, /超出本次复核范围/],
    ['create dependencies rolled back', d => { d.current[create].depsSha = d.review.pages[create].current.depsSha; }, /超出本次复核范围/],
    ['detail dependencies edited', d => { d.current[detail].depsSha = changed; }, /超出本次复核范围/],
    ['create source edited', d => { d.current[create].sha256 = changed; }, /超出本次复核范围/],
    ['missing page evidence', d => { d.shareReview.pages[create].evidence = []; }, /缺少转发回归用例/],
    ['wrong previous utility fingerprint', d => { d.shareReview.support[poster].before = changed; }, /上次候选指纹不符/],
    ['sharing utility rolled back', d => { d.support[share] = d.review.support[share]; }, /专属包公共代码有变化/],
    ['poster utility edited', d => { d.support[poster] = changed; }, /专属包公共代码有变化/],
    ['another page uses sharing', d => { d.shareConsumers[share].push(other); }, /依赖页面范围有变化/],
    ['detail no longer uses the poster utility', d => { d.shareConsumers[poster] = [create]; }, /依赖页面范围有变化/],
  ]) {
    await t.test(name, () => {
      const data = structuredClone(source);
      edit(data);
      assert.throws(() => verifyReview(data), { name: 'AssertionError', message });
    });
  }
});

test('dedicated notice creation review follows the existing detail review', () => {
  const source = loadReviewInputs(entries);
  const key = 'teacher/03-notice-create';
  const file = 'teacher/src/pages/notice/create.vue';
  const testFile = 'teacher/tests/dedicated-notice-return.test.mjs';
  verifyReview(source);
  assert.ok(source.noticeCreateReview, 'missing notice creation follow-up');
  assert.deepEqual(Object.keys(source.noticeCreateReview.pages), [key]);
  assert.deepEqual(Object.keys(source.noticeCreateReview.inputs), [testFile]);
  assert.equal(source.noticeCreateReview.noticeDigest, source.noticeDigest);
  assert.equal(source.noticeCreateReview.pages[key].source, file);
  assert.deepEqual(source.noticeCreateReview.pages[key].before, source.review.pages[key].current);
  assert.equal(source.noticeReview.inputs[source.noticePickerReview.lifecycleTest.file], source.noticePickerReview.lifecycleTest.before);
  assert.ok(staleReasons(entries.find(entry => entry.path === file), source.lock.pages[key]).length > 0);
});

test('dedicated notice creation review rejects rollbacks and changes outside the follow-up', async (t) => {
  const source = loadReviewInputs(entries);
  const key = 'teacher/03-notice-create';
  const detail = 'teacher/23-notice-index';
  const other = 'parent/30-kindergartens';
  const testFile = 'teacher/tests/dedicated-notice-return.test.mjs';
  const originalTest = 'teacher/tests/notice-lifecycle.test.mjs';
  const addedModule = 'teacher/src/utils/new-notice-creation-helper.mjs';
  const changed = '0'.repeat(64);
  for (const [description, edit, expected] of [
    ['missing follow-up', d => { delete d.noticeCreateReview; }, /缺少通知新建复核记录/],
    ['rewritten follow-up', d => { d.noticeCreateDigest = changed; }, /通知新建复核记录已改变/],
    ['lost page review link', d => { d.noticeCreateReview.reviewDigest = changed; }, /通知新建逐页复核摘要不符/],
    ['lost preceding detail review link', d => { d.noticeCreateReview.noticeDigest = changed; }, /通知新建前序通知详情复核摘要不符/],
    ['follow-up promoted', d => { d.noticeCreateReview.status = 'accepted'; }, /通知新建复核仍是候选/],
    ['wrong fix commit', d => { d.noticeCreateReview.sourceCommit = d.noticeCreateReview.baselineCommit; }, /通知新建修复提交不符/],
    ['wrong baseline commit', d => { d.noticeCreateReview.baselineCommit = d.noticeCreateReview.sourceCommit; }, /通知新建基线提交不符/],
    ['missing creation page', d => { delete d.noticeCreateReview.pages[key]; }, /通知新建复核页面范围/],
    ['extra page in the follow-up', d => { d.noticeCreateReview.pages[detail] = d.noticeCreateReview.pages[key]; }, /通知新建复核页面范围/],
    ['wrong page source', d => { d.noticeCreateReview.pages[key].source = d.noticeReview.pages[detail].source; }, /通知新建页面来源不符/],
    ['wrong previous source', d => { d.noticeCreateReview.pages[key].before.sha256 = changed; }, /通知新建上次候选指纹不符/],
    ['wrong previous dependency fingerprint', d => { d.noticeCreateReview.pages[key].before.depsSha = changed; }, /通知新建上次候选指纹不符/],
    ['creation source rollback', d => { d.current[key].sha256 = d.review.pages[key].current.sha256; }, /超出本次复核范围/],
    ['creation fingerprint rollback', d => { d.current[key].depsSha = d.review.pages[key].current.depsSha; }, /超出本次复核范围/],
    ['creation source changed again', d => { d.current[key].sha256 = changed; }, /超出本次复核范围/],
    ['creation fingerprint changed again', d => { d.current[key].depsSha = changed; }, /超出本次复核范围/],
    ['added resolution', d => { d.noticeCreateModules.push(addedModule); }, /通知新建额外依赖清单/],
    ['unreviewed module in both inputs', d => {
      d.noticeCreateModules.push(addedModule);
      d.noticeCreateReview.pages[key].modules.push(addedModule);
    }, /通知新建额外依赖尚未复核/],
    ['new page test rollback', d => { delete d.noticeCreateInputs[testFile]; }, /通知新建测试输入有变化/],
    ['new page test changed', d => { d.noticeCreateInputs[testFile] = changed; }, /通知新建测试输入有变化/],
    ['extra test in the follow-up', d => { d.noticeCreateReview.inputs[originalTest] = changed; }, /通知新建测试输入范围/],
    ['historical notice test changed', d => { d.noticeReview.inputs[originalTest] = changed; }, /通知详情测试输入有变化/],
    ['detail rollback', d => { d.current[detail] = d.review.pages[detail].current; }, /超出本次复核范围/],
    ['unrelated page changed', d => { d.current[other].sha256 = changed; }, /未登记的变更/],
  ]) {
    await t.test(description, () => {
      const data = structuredClone(source);
      edit(data);
      assert.throws(() => verifyReview(data), { name: 'AssertionError', message: expected });
    });
  }
});

test('dedicated notice creation review loads the pinned record and source path', async (t) => {
  const record = path.join(repoRoot, 'docs/design/history/teacher-dmp-notice-create-review-1231.json');
  const existsSync = fs.existsSync;
  const readFileSync = fs.readFileSync;
  await t.test('the on-disk record is missing', t => {
    t.mock.method(fs, 'existsSync', file => file !== record && existsSync(file));
    assert.throws(() => loadReviewInputs(entries), /通知新建复核记录已改变/);
  });
  await t.test('the on-disk record is rewritten', t => {
    t.mock.method(fs, 'readFileSync', (file, options) => {
      const contents = readFileSync(file, options);
      return file === record ? contents.replace('"candidate"', '"accepted"') : contents;
    });
    assert.throws(() => loadReviewInputs(entries), /通知新建复核记录已改变/);
  });
  await t.test('the gallery entry points at a different teacher page', () => {
    const altered = entries.map(entry => entry.surface === 'teacher' && entry.slug === '03-notice-create'
      ? { ...entry, path: 'teacher/src/pages/notice/index.vue' }
      : entry);
    assert.throws(() => loadReviewInputs(altered), /通知新建清单来源不符/);
  });
});

test('dedicated notice picker requires the pinned review and both comparison snapshots', async (t) => {
  const history = path.join(repoRoot, 'docs/design/history');
  const existsSync = fs.existsSync;
  const readFileSync = fs.readFileSync;
  for (const [description, file, expected] of [
    ['picker review', 'teacher-dmp-notice-picker-review-0101.json', /通知选图复核记录已改变/],
    ['previous comparison', 'teacher-dmp-notice-create-return-1231.json', /通知选图对比快照有变化/],
    ['picker comparison', 'teacher-dmp-notice-picker-0101.json', /通知选图对比快照有变化/],
  ]) {
    const target = path.join(history, file);
    await t.test(`missing ${description}`, t => {
      t.mock.method(fs, 'existsSync', name => name !== target && existsSync(name));
      assert.throws(() => verifyReview(loadReviewInputs(entries)), expected);
    });
    await t.test(`rewritten ${description}`, t => {
      t.mock.method(fs, 'readFileSync', (name, options) => {
        const contents = readFileSync(name, options);
        return name === target ? contents.replace(/^[{]/, '{ "changed": true,') : contents;
      });
      assert.throws(() => verifyReview(loadReviewInputs(entries)), expected);
    });
  }
});

test('dedicated notice picker binds its page version to the preceding review and both snapshots', () => {
  const data = loadReviewInputs(entries);
  const key = 'teacher/03-notice-create';
  const source = 'teacher/src/pages/notice/create.vue';
  const newTest = 'teacher/tests/dedicated-notice-attachments.test.mjs';
  const priorTest = 'teacher/tests/dedicated-notice-return.test.mjs';
  verifyReview(data);
  const { noticePickerReview: candidate, noticeCreateReview: prior } = data;
  assert.equal(candidate.noticeCreateDigest, data.noticeCreateDigest);
  assert.deepEqual(Object.keys(candidate.pages), [key]);
  assert.deepEqual(Object.keys(candidate.inputs), [newTest]);
  assert.deepEqual(Object.keys(prior.inputs), [priorTest]);
  assert.equal(candidate.lifecycleTest.before, data.noticeReview.inputs[candidate.lifecycleTest.file]);
  assert.equal(candidate.lifecycleTest.current, data.noticeTargetsReview.inputs[candidate.lifecycleTest.file].before);
  assert.notEqual(candidate.lifecycleTest.current, candidate.lifecycleTest.before);
  assert.equal(candidate.pages[key].source, source);
  assert.deepEqual(candidate.pages[key].before, prior.pages[key].current);
  assert.deepEqual(candidate.pages[key].current, data.noticeTargetsReview.pages[key].before);
  for (const [version, { file }] of Object.entries(candidate.snapshots)) {
    const snapshot = JSON.parse(fs.readFileSync(path.join(repoRoot, file), 'utf8'));
    assert.equal(snapshot.pages[source], candidate.pages[key][version].sha256);
  }
});

test('dedicated notice picker rejects returning to either earlier version', async (t) => {
  const source = loadReviewInputs(entries);
  const key = 'teacher/03-notice-create';
  for (const [label, version] of [
    ['the return fix', source.noticeCreateReview.pages[key].current],
    ['the initial page review', source.review.pages[key].current],
  ]) {
    for (const field of ['sha256', 'depsSha']) {
      await t.test(`${label} ${field}`, () => {
        const data = structuredClone(source);
        data.current[key][field] = version[field];
        assert.throws(() => verifyReview(data), /超出本次复核范围/);
      });
    }
  }
});

test('dedicated notice picker rejects missing coverage or changes outside the review', async (t) => {
  const source = loadReviewInputs(entries);
  const page = 'teacher/03-notice-create';
  const other = 'parent/30-kindergartens';
  const originalTest = 'teacher/tests/dedicated-notice-return.test.mjs';
  const newTest = 'teacher/tests/dedicated-notice-attachments.test.mjs';
  const newModule = 'teacher/src/utils/new-notice-attachments-helper.mjs';
  const changed = '0'.repeat(64);
  for (const [label, edit, expected] of [
    ['missing review', d => { delete d.noticePickerReview; }, /缺少通知选图复核记录/],
    ['snapshot redirected', d => {
      d.noticePickerReview.snapshots.current.file = d.noticePickerReview.snapshots.before.file;
    }, /通知选图对比快照有变化/],
    ['disconnected from the return review', d => {
      d.noticePickerReview.noticeCreateDigest = changed;
    }, /通知选图前序通知新建复核摘要不符/],
    ['wrong previous fingerprint', d => {
      d.noticePickerReview.pages[page].before.depsSha = changed;
    }, /通知选图上次候选指纹不符/],
    ['another page marked reviewed', d => {
      d.noticePickerReview.pages[other] = d.noticePickerReview.pages[page];
    }, /通知选图复核页面范围有变化/],
    ['candidate promoted', d => {
      d.noticePickerReview.status = 'approved';
    }, /通知选图复核仍是候选/],
    ['wrong fix commit', d => {
      d.noticePickerReview.sourceCommit = d.noticePickerReview.baselineCommit;
    }, /通知选图修复提交不符/],
    ['wrong baseline commit', d => {
      d.noticePickerReview.baselineCommit = d.noticePickerReview.sourceCommit;
    }, /通知选图基线提交不符/],
    ['page edited again', d => { d.current[page].sha256 = changed; }, /超出本次复核范围/],
    ['dependency edited again', d => { d.current[page].depsSha = changed; }, /超出本次复核范围/],
    ['new unreviewed module', d => {
      d.noticePickerReview.pages[page].modules.push(newModule);
    }, /通知选图额外依赖清单有变化/],
    ['test removed', d => { delete d.noticePickerReview.inputs[newTest]; }, /通知选图测试输入范围有变化/],
    ['test changed', d => { d.noticePickerReview.inputs[newTest] = changed; }, /通知选图测试输入有变化/],
    ['updated lifecycle test changed again', d => {
      d.noticePickerReview.lifecycleTest.current = changed;
    }, /通知选图关联的通知生命周期测试有变化/],
    ['old lifecycle assertions detached', d => {
      d.noticePickerReview.lifecycleTest.before = changed;
    }, /通知选图关联的历史通知生命周期测试指纹不符/],
    ['superseded test changed', d => {
      d.noticeCreateInputs[originalTest] = changed;
    }, /通知新建测试输入有变化/],
    ['another page edited', d => { d.current[other].sha256 = changed; }, /未登记的变更/],
  ]) {
    await t.test(label, () => {
      const data = structuredClone(source);
      edit(data);
      assert.throws(() => verifyReview(data), { name: 'AssertionError', message: expected });
    });
  }
});

test('dedicated notice picker rejects restoring the lifecycle test without the editor page stubs', () => {
  const data = loadReviewInputs(entries);
  const file = 'teacher/tests/notice-lifecycle.test.mjs';
  data.noticeTargetsInputs[file] = restoredPickerTest(data, file)
    .replace(/^( +)const editorPage = \{ route: "pages\/notice\/create" \}\n\1globalThis\.getCurrentPages = \(\) => \[editorPage\]\n/gm, '');
  assert.throws(() => verifyReview(data), /通知接收范围测试输入有变化/);
});

test('dedicated teacher login review rejects a change to the shared App entry', t => {
  const target = path.join(repoRoot, 'teacher/src/App.vue');
  const readFile = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (name, ...options) => {
    const result = readFile(name, ...options);
    return name === target ? result + '\n<!-- changed entry -->\n' : result;
  });
  assert.throws(() => verifyReview(loadReviewInputs(entries)), /登录入口公共代码有变化/);
});

test('dedicated teacher login review binds the original page to the recovery version', () => {
  const data = loadReviewInputs(entries);
  const page = 'teacher/02-login';
  verifyReview(data);
  assert.ok(data.loginReview, 'missing teacher login recovery review');
  assert.equal(data.loginReview.baselineCommit, '35f1cf02c24d85607a07eea0552d3091e64410b5');
  assert.equal(data.loginReview.sourceCommit, '6adb84b36564d5bf2db2149d81aceb714301d58c');
  assert.equal(data.loginReview.reviewDigest, data.reviewDigest);
  assert.deepEqual(Object.keys(data.loginReview.pages), [page]);
  assert.deepEqual(data.loginReview.pages[page].before, data.review.pages[page].current);
  assert.deepEqual(data.loginReview.pages[page].current, data.current[page]);
});

test('dedicated teacher login review rejects missing or altered evidence files', async t => {
  const readFile = fs.readFileSync;
  const exists = fs.existsSync;
  for (const [file, expected] of [
    ['docs/design/history/teacher-dmp-login-recovery-review-0101.json', /老师登录复核记录已改变/],
    ['docs/design/history/teacher-dmp-login-recovery-0101.json', /老师登录当前比较点已改变/],
    ['teacher/tests/dedicated-invite-conflict.test.mjs', /老师登录测试输入有变化/],
    ['teacher/tests/dedicated-root.test.mjs', /老师登录测试输入有变化/],
    ['teacher/tests/dedicated-shared.test.mjs', /老师登录测试输入有变化/],
  ]) {
    const target = path.join(repoRoot, file);
    await t.test(`missing ${file}`, t => {
      t.mock.method(fs, 'existsSync', name => name !== target && exists(name));
      assert.throws(() => verifyReview(loadReviewInputs(entries)), expected);
    });
    await t.test(`altered ${file}`, t => {
      t.mock.method(fs, 'readFileSync', (name, ...options) => {
        const result = readFile(name, ...options);
        return name === target ? result + '\n' : result;
      });
      assert.throws(() => verifyReview(loadReviewInputs(entries)), expected);
    });
  }
});

test('dedicated teacher login review rejects rollback and edits outside its candidate', async t => {
  const original = loadReviewInputs(entries);
  const page = 'teacher/02-login';
  const gate = 'teacher/src/utils/dedicatedGate.mjs';
  const login = 'teacher/src/utils/login.js';
  const changed = '0'.repeat(64);
  for (const [label, edit, expected] of [
    ['missing review', d => { delete d.loginReview; }, /缺少老师登录复核记录/],
    ['candidate promoted', d => { d.loginReview.status = 'approved'; }, /老师登录复核仍是候选/],
    ['old review detached', d => { d.loginReview.reviewDigest = changed; }, /老师登录前序复核摘要不符/],
    ['baseline snapshot detached', d => { d.loginReview.snapshots.baselineSha256 = changed; }, /老师登录基线比较摘要不符/],
    ['historical snapshot changed', d => { d.loginReview.snapshots.priorCandidate.sha256 = changed; }, /老师登录历史比较点已改变/],
    ['wrong source commit', d => { d.loginReview.sourceCommit = d.loginReview.baselineCommit; }, /老师登录修复提交不符/],
    ['wrong base commit', d => { d.loginReview.baselineCommit = d.loginReview.sourceCommit; }, /老师登录基线提交不符/],
    ['source reverted', d => { d.current[page].sha256 = d.review.pages[page].current.sha256; }, /超出本次复核范围/],
    ['dependencies reverted', d => { d.current[page].depsSha = d.review.pages[page].current.depsSha; }, /超出本次复核范围/],
    ['new dependency', d => { d.loginModules.push('teacher/src/utils/new-login.mjs'); }, /老师登录额外依赖清单有变化/],
    ['gate reverted', d => { d.support[gate] = d.review.support[gate]; }, /专属包公共代码有变化/],
    ['login helper reverted', d => { d.support[login] = d.review.support[login]; }, /专属包公共代码有变化/],
    ['consent touched', d => { d.support['teacher/src/pages/auth/consent.vue'] = changed; }, /专属包公共代码有变化/],
    ['calendar touched', d => { d.current['teacher/21-doctor-calendar'].sha256 = changed; }, /未登记的变更/],
  ]) {
    await t.test(label, () => {
      const data = structuredClone(original);
      edit(data);
      assert.throws(() => verifyReview(data), { name: 'AssertionError', message: expected });
    });
  }
});

const noticeTargetsPage = 'teacher/03-notice-create';
const noticeTargetsSource = 'teacher/src/pages/notice/create.vue';
const noticeTargetsLifecycleTest = 'teacher/tests/notice-lifecycle.test.mjs';
const noticeTargetsAttachmentsTest = 'teacher/tests/dedicated-notice-attachments.test.mjs';
const noticeTargetsHistory = 'docs/design/history/teacher-dmp-notice-targets-review-0102.json';
const noticeTargetsSnapshot = 'docs/design/history/teacher-dmp-notice-targets-0102.json';

function restoredPickerTest(data, file) {
  const lines = data.noticeTargetsInputs[file].split('\n');
  for (const { start, remove, oldLines } of [...data.noticeTargetsReview.inputs[file].reverse].reverse()) {
    lines.splice(start, remove, ...oldLines);
  }
  return lines.join('\n');
}

test('dedicated notice targets bind the picker review, login comparison and exact current inputs', () => {
  const data = loadReviewInputs(entries);
  verifyReview(data);
  const candidate = data.noticeTargetsReview;
  assert.ok(candidate, 'missing teacher notice targets review');
  const page = candidate.pages[noticeTargetsPage];
  assert.equal(candidate.noticePickerDigest, data.noticePickerDigest);
  assert.equal(candidate.loginReviewDigest, data.loginReviewDigest);
  assert.deepEqual(candidate.snapshots.before, data.loginSnapshot);
  assert.equal(candidate.snapshots.current.file, noticeTargetsSnapshot);
  assert.equal(page.source, noticeTargetsSource);
  assert.deepEqual(page.before, data.noticePickerReview.pages[noticeTargetsPage].current);
  assert.deepEqual(page.current, data.current[noticeTargetsPage]);
  assert.deepEqual(page.modules, data.noticePickerReview.pages[noticeTargetsPage].modules);
  assert.equal(candidate.inputs[noticeTargetsLifecycleTest].before, data.noticePickerReview.lifecycleTest.current);
  assert.equal(candidate.inputs[noticeTargetsAttachmentsTest].before, data.noticePickerReview.inputs[noticeTargetsAttachmentsTest]);
  for (const [file, input] of Object.entries(candidate.inputs)) {
    assert.notEqual(input.before, input.current);
    assert.equal(input.current, sha256File(path.join(repoRoot, file)));
  }
});

test('dedicated notice targets reject missing or changed evidence files', async t => {
  const readFile = fs.readFileSync;
  const exists = fs.existsSync;
  for (const [file, expected] of [
    [noticeTargetsHistory, /通知接收范围复核记录已改变/],
    [noticeTargetsSnapshot, /通知接收范围当前比较点已改变/],
    [noticeTargetsLifecycleTest, /通知接收范围测试输入有变化/],
    [noticeTargetsAttachmentsTest, /通知接收范围测试输入有变化/],
  ]) {
    const target = path.join(repoRoot, file);
    await t.test(`missing ${file}`, t => {
      t.mock.method(fs, 'existsSync', name => name !== target && exists(name));
      assert.throws(() => verifyReview(loadReviewInputs(entries)), expected);
    });
    await t.test(`changed ${file}`, t => {
      t.mock.method(fs, 'readFileSync', (name, ...options) => {
        const result = readFile(name, ...options);
        return name === target ? result + '\n' : result;
      });
      assert.throws(() => verifyReview(loadReviewInputs(entries)), expected);
    });
  }
});

test('dedicated notice targets reject rollback, mismatched links and drift outside the candidate', async t => {
  const original = loadReviewInputs(entries);
  const other = 'teacher/23-notice-index';
  const unrelatedSource = 'teacher/src/pages/notice/index.vue';
  const unreviewedModule = 'teacher/src/utils/unreviewed-target.mjs';
  const changed = '0'.repeat(64);
  for (const [label, edit, expected] of [
    ['missing candidate', d => { delete d.noticeTargetsReview; }, /缺少通知接收范围复核记录/],
    ['candidate promoted', d => { d.noticeTargetsReview.status = 'accepted'; }, /通知接收范围复核仍是候选/],
    ['picker review detached', d => { d.noticeTargetsReview.noticePickerDigest = changed; }, /通知接收范围前序通知选图复核摘要不符/],
    ['login review detached', d => { d.noticeTargetsReview.loginReviewDigest = changed; }, /通知接收范围前序登录复核摘要不符/],
    ['wrong base commit', d => { d.noticeTargetsReview.baselineCommit = changed; }, /通知接收范围基线提交不符/],
    ['wrong source commit', d => { d.noticeTargetsReview.sourceCommit = changed; }, /通知接收范围修复提交不符/],
    ['extra page reviewed', d => { d.noticeTargetsReview.pages[other] = d.noticeTargetsReview.pages[noticeTargetsPage]; }, /通知接收范围复核页面范围有变化/],
    ['wrong source path', d => { d.noticeTargetsReview.pages[noticeTargetsPage].source = unrelatedSource; }, /通知接收范围页面来源不符/],
    ['wrong historical source digest', d => { d.noticeTargetsReview.pages[noticeTargetsPage].before.sha256 = changed; }, /通知接收范围上次候选指纹不符/],
    ['wrong historical dependency digest', d => { d.noticeTargetsReview.pages[noticeTargetsPage].before.depsSha = changed; }, /通知接收范围上次候选指纹不符/],
    ['source rolled back to picker candidate', d => { d.current[noticeTargetsPage].sha256 = d.noticePickerReview.pages[noticeTargetsPage].current.sha256; }, /超出本次复核范围/],
    ['dependencies rolled back to picker candidate', d => { d.current[noticeTargetsPage].depsSha = d.noticePickerReview.pages[noticeTargetsPage].current.depsSha; }, /超出本次复核范围/],
    ['new dependencies admitted to candidate', d => { d.noticeTargetsReview.pages[noticeTargetsPage].modules.push(unreviewedModule); }, /通知接收范围额外依赖清单有变化/],
    ['current snapshot detached', d => { d.noticeTargetsReview.snapshots.current.sha256 = changed; }, /通知接收范围当前比较点已改变/],
    ['previous snapshot detached', d => { d.noticeTargetsReview.snapshots.before.file = noticeTargetsSnapshot; }, /通知接收范围前序比较点已改变/],
    ['historical snapshot has the wrong form fingerprint', d => { d.noticeTargetsSnapshotContents.before.pages[noticeTargetsSource] = changed; }, /通知接收范围前序快照页面指纹不符/],
    ['current snapshot has the wrong form fingerprint', d => { d.noticeTargetsSnapshotContents.current.pages[noticeTargetsSource] = changed; }, /通知接收范围当前快照页面指纹不符/],
    ['extra page changed in current snapshot', d => { d.noticeTargetsSnapshotContents.current.pages[unrelatedSource] = changed; }, /通知接收范围比较快照超出范围/],
    ['shared footprint changed in current snapshot', d => { d.noticeTargetsSnapshotContents.current.common = changed; }, /通知接收范围比较快照超出范围/],
    ['unreviewed page changed', d => { d.current['parent/30-kindergartens'].sha256 = changed; }, /未登记的变更/],
    ['extra test reviewed', d => { d.noticeTargetsReview.inputs['teacher/tests/other.test.mjs'] = d.noticeTargetsReview.inputs[noticeTargetsLifecycleTest]; }, /通知接收范围测试输入范围有变化/],
    ['attachments test detached from picker evidence', d => { d.noticeTargetsReview.inputs[noticeTargetsAttachmentsTest].before = changed; }, /通知接收范围还原测试指纹不符/],
    ['lifecycle test detached from picker evidence', d => { d.noticeTargetsReview.inputs[noticeTargetsLifecycleTest].before = changed; }, /通知接收范围还原测试指纹不符/],
    ['attachments test rolled back', d => { d.noticeTargetsInputs[noticeTargetsAttachmentsTest] = restoredPickerTest(d, noticeTargetsAttachmentsTest); }, /通知接收范围测试输入有变化/],
    ['lifecycle test rolled back', d => { d.noticeTargetsInputs[noticeTargetsLifecycleTest] = restoredPickerTest(d, noticeTargetsLifecycleTest); }, /通知接收范围测试输入有变化/],
  ]) {
    await t.test(label, () => {
      const data = structuredClone(original);
      edit(data);
      assert.throws(() => verifyReview(data), { name: 'AssertionError', message: expected });
    });
  }
});

test('dedicated notice targets reject changed, malformed or overlapping test replay edits', async t => {
  const original = loadReviewInputs(entries);
  for (const [label, file, edit, expected] of [
    ['missing edits', noticeTargetsLifecycleTest, input => { delete input.reverse; }, /缺少测试还原差异/],
    ['empty edits', noticeTargetsAttachmentsTest, input => { input.reverse = []; }, /缺少测试还原差异/],
    ['non-integer offset', noticeTargetsAttachmentsTest, input => { input.reverse[0].start += 0.5; }, /测试还原差异范围无效/],
    ['negative removal', noticeTargetsLifecycleTest, input => { input.reverse[0].remove = -1; }, /测试还原差异范围无效/],
    ['past end of current file', noticeTargetsAttachmentsTest, input => { input.reverse.at(-1).remove = 1e6; }, /测试还原差异范围无效/],
    ['overlapping edits', noticeTargetsAttachmentsTest, input => { input.reverse[1].start = input.reverse[0].start + 1; }, /测试还原差异范围无效/],
    ['embedded newlines', noticeTargetsLifecycleTest, input => { input.reverse[1].oldLines[0] += '\n'; }, /测试还原差异原行无效/],
    ['edited lifecycle assertions', noticeTargetsLifecycleTest, input => { input.reverse[1].oldLines[0] += ' '; }, /还原测试指纹不符/],
    ['edited attachments assertions', noticeTargetsAttachmentsTest, input => { input.reverse[0].oldLines[0] += ' '; }, /还原测试指纹不符/],
  ]) {
    await t.test(label, () => {
      const data = structuredClone(original);
      edit(data.noticeTargetsReview.inputs[file]);
      assert.throws(() => verifyReview(data), { name: 'AssertionError', message: expected });
    });
  }
});
