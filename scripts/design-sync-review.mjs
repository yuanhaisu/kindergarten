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
const supplementFile = path.join(root, 'docs/design/history/teacher-dmp-review-supplement-1230.json');
const supplementDigest = '54e455fed6703af045bc2599b88a4f2a6172a42a92024174a58c3441e33c8cec';

// Only the three WeChat commands and the two direct compiler dependencies
// changed here. Unrelated scripts or package updates need no page re-review.
function compilerInputs(expected) {
  const read = file => JSON.parse(fs.readFileSync(path.join(root, 'teacher', file), 'utf8'));
  const manifest = read('package.json');
  const lock = read('package-lock.json').packages;
  const select = (names, get) => Object.fromEntries(keys(names).map(name => [name, get(name)]));
  return {
    guard: fingerprint('scripts/check-wechat-async.mjs'),
    commands: select(expected.commands, name => manifest.scripts[name]),
    declared: select(expected.babel, name => manifest.devDependencies[name]),
    locked: select(expected.babel, name => lock[''].devDependencies[name]),
    resolved: select(expected.babel, name => lock['node_modules/' + name]?.version),
  };
}

function verifySupplement({ supplement, compiler, review, supplementDigest: digest }) {
  assert.equal(digest, supplementDigest, '补充复核记录已改变');
  assert.equal(supplement.status, 'candidate');
  assert.equal(supplement.reviewDigest, reviewDigest);
  const { guard, commands, babel } = supplement.compiler;
  assert.equal(compiler.guard, guard, '微信编译检查已变化');
  assert.deepEqual(compiler.commands, commands, '微信构建命令已变化');
  for (const source of ['declared', 'locked', 'resolved']) {
    assert.deepEqual(compiler[source], babel, '微信编译依赖已变化 ' + source);
  }
  for (const [key, tests] of Object.entries(supplement.pages)) {
    assert.ok(Object.hasOwn(review.pages, key), key);
    assert.ok(tests.length > 0 && new Set(tests).size === tests.length, key);
    for (const test of tests) {
      assert.notEqual(test, review.pages[key].evidence, key);
      checkTestFile(test);
    }
  }
}

function checkTestFile(file) {
  assert.match(file, /^teacher\/tests\/[a-z0-9-]+\.test\.mjs$/);
  assert.ok(fs.lstatSync(path.join(root, file)).isFile(), file);
}

function fingerprint(file) {
  const absolute = path.join(root, file);
  assert.ok(fs.lstatSync(absolute).isFile(), file);
  return sha256File(absolute);
}

export function loadReviewInputs(entries) {
  const digest = sha256File(record);
  assert.equal(digest, reviewDigest, '本次逐页复核记录已改变');
  const review = JSON.parse(fs.readFileSync(record, 'utf8'));
  const extraDigest = sha256File(supplementFile);
  assert.equal(extraDigest, supplementDigest, '本次补充复核记录已改变');
  const supplement = JSON.parse(fs.readFileSync(supplementFile, 'utf8'));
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
    supplement, supplementDigest: extraDigest, compiler: compilerInputs(supplement.compiler),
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
  verifySupplement(data);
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
    checkTestFile(row.evidence);
  }
  assert.deepEqual(changed.sort(), keys(review.pages), '实际差异与逐页复核清单不一致');
}
