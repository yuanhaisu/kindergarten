import test from 'node:test';
import assert from 'node:assert/strict';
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

test('parent DNA lock checks the committed B inventory and code mapping', () => {
  const result = spawnSync(process.execPath, [script, 'check'], { cwd: repoRoot, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /29 v1 \/ 4 hidden \/ 13 states/);
  assert.match(result.stdout, /parent-dna/);
});

test('Phase 0 registers Wave 1 as pending and carry-over pages keep a reviewed baseline', async () => {
  const entries = await buildEntries();
  const lock = loadLock();
  assert.equal(Object.keys(entries.pages).length, 33);
  assert.equal(Object.keys(entries.states).length, 13);

  for (const slug of WAVE1_SLUGS) {
    assert.equal(lock.pages[slug].status, 'pending', slug);
    assert.equal(lock.pages[slug].wave, 1, slug);
  }
  for (const slug of CARRY_OVER_SLUGS) {
    assert.ok(['carry-over', 'accepted'].includes(lock.pages[slug].status), slug);
    assert.equal(lock.pages[slug].wave, 0, slug);
    assert.ok(lock.pages[slug].codeSha256, slug);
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
