// PR-only evidence. Never import this module from design-sync.mjs or the release gates.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BATCH, depsSha, loadLock, sha256File, unboundModules } from './design-sync.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const record = path.join(root, 'docs/design/history/teacher-dmp-review-1229.json');
const lockDigest = '37e7f7df2dfea25b4532899e0a5800f35fb92719c6eaf00b529ab704c9df1ec7';
const reviewDigest = 'e975d704c7828a7210cdb6f1ceca9df6437b7016449fd236b9386aefe9bfc04e';

function fingerprint(file) {
  const absolute = path.join(root, file);
  assert.ok(fs.lstatSync(absolute).isFile(), file);
  return sha256File(absolute);
}

export function loadReviewInputs(entries) {
  const digest = sha256File(record);
  assert.equal(digest, reviewDigest, '本次逐页复核记录已改变');
  const review = JSON.parse(fs.readFileSync(record, 'utf8'));
  const support = Object.fromEntries(Object.keys(review.support).map(name => [name, fingerprint(name)]));
  const current = {};
  for (const entry of entries) {
    const key = `${entry.surface}/${entry.slug}`;
    assert.ok(!Object.hasOwn(current, key), key);
    current[key] = { sha256: fingerprint(entry.path), depsSha: depsSha(entry) };
    if (Object.hasOwn(review.pages, key)) {
      for (const file of unboundModules(entry)) {
        assert.ok(Object.hasOwn(support, file), `${key} 新增依赖尚未复核 ${file}`);
      }
    }
  }
  return {
    lock: loadLock(), lockDigest: sha256File(path.join(BATCH, 'design.lock.json')),
    review, reviewDigest: digest, current, support,
  };
}

function keys(value) {
  return Object.keys(value).sort();
}

export function verifyReview(data) {
  const { lock, review, current, support } = data;
  assert.equal(data.lockDigest, lockDigest, '常规锁与留存版本不一致');
  assert.equal(data.reviewDigest, reviewDigest, '复核记录与已核对版本不一致');
  assert.equal(review.lock, lockDigest);
  assert.equal(review.status, 'candidate');
  assert.deepEqual(keys(current), keys(lock.pages), '常规页面清单有变化');
  assert.deepEqual(support, review.support, '专属包公共代码有变化');
  const changed = [];
  for (const [key, saved] of Object.entries(lock.pages)) {
    const before = { sha256: saved.sha256, depsSha: saved.depsSha };
    const next = current[key];
    if (next.sha256 !== before.sha256 || next.depsSha !== before.depsSha) changed.push(key);
    if (!Object.hasOwn(review.pages, key)) {
      assert.deepEqual(next, before, `${key} 未登记的变更`);
      continue;
    }
    const row = review.pages[key];
    assert.match(key, /^teacher\//);
    assert.equal(saved.status, 'accepted', key);
    assert.equal(row.source, saved.source, key);
    assert.deepEqual(row.before, before, `${key} 原始指纹不符`);
    assert.deepEqual(next, row.current, `${key} 超出本次复核范围`);
    assert.ok(row.reason?.trim(), key);
    assert.match(row.evidence, /^teacher\/tests\/[a-z0-9-]+\.test\.mjs$/);
    assert.ok(fs.statSync(path.join(root, row.evidence)).isFile(), key);
  }
  assert.deepEqual(changed.sort(), keys(review.pages), '实际差异与逐页复核清单不一致');
}
