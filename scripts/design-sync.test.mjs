import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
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

const entries = buildManifest();
const routeOf = (entry) => entry.path.replace(`${entry.surface}/src/`, '').replace(/\.vue$/, '');

test('manifest matches the committed pages.json', () => {
  const committed = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  assert.deepEqual(committed, entries);
  assert.equal(fs.readFileSync(MANIFEST, 'utf8').replace(/\r\n/g, '\n'), manifestText(entries));
});

test('every page has a lock entry with current source and dependency hashes', () => {
  const lock = loadLock();
  for (const entry of entries) {
    const saved = lock.pages[`${entry.surface}/${entry.slug}`];
    assert.ok(saved, `missing lock entry: ${entry.surface}/${entry.slug}`);
    assert.equal(saved.source, entry.path);
    assert.equal(saved.sha256, sha256File(path.join(repoRoot, entry.path)));
    assert.equal(saved.depsSha, depsSha(entry));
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
