import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createReview, impacts, verifyBinding } from './design-pr.mjs';
import { releaseFailures } from './design-release.mjs';
import * as parent from './parent-dna-sync.mjs';
import * as legacy from './design-sync.mjs';

const lock = parent.loadLock();
const pages = (await parent.buildEntries()).pages;
const home = pages['01-home'];
const saved = lock.pages['01-home'];

test('PR 仅提示有效旧指纹的实现差异，原严格检查仍报告漂移', () => {
  const old = { ...saved, codeSha256: '1'.repeat(64), depsSha: '2'.repeat(64) };
  const drift = [];
  assert.deepEqual(parent.stalePageReasons(home, old, drift), []);
  assert.equal(drift.length, 2);
  assert.deepEqual(parent.stalePageReasons(home, old), drift);
  for (const patch of [{ route: 'wrong' }, { source: 'wrong' }, { designSha: 'wrong' },
    { depsSha: 'invalid' }, { codeSha256: null }, { status: 'fake' }]) {
    assert.ok(parent.stalePageReasons(home, { ...old, ...patch }, []).length);
  }
});

test('常规 25 页同样区分依赖漂移、路由变化与损坏指纹', () => {
  const entry = legacy.buildManifest()[0];
  const base = legacy.loadLock().pages[entry.surface + '/' + entry.slug];
  const stale = { ...base, sha256: '1'.repeat(64), depsSha: '2'.repeat(64) };
  assert.deepEqual(legacy.staleReasons(entry, stale, []), []);
  assert.equal(legacy.staleReasons(entry, stale).length, 2);
  assert.ok(legacy.staleReasons(entry, { ...stale, source: 'wrong' }, []).length);
  assert.ok(legacy.staleReasons(entry, { ...stale, depsSha: 'bad' }, []).length);
});

test('无法用伪造或错绑的历史清单换取 PR 通过', () => {
  const check = createReview(() => {});
  const run = evidence => check.evidence('parent', 'page', home.slug, { ...saved, evidence }, home, lock);
  run(saved.evidence);
  for (const patch of [{ sha256: '0'.repeat(64) }, { targetId: 'wrong' },
    { manifest: 'docs/design-evidence/parent/../other.json' }, { manifest: 'docs/design-evidence/parent/missing.json' }]) {
    assert.throws(() => run({ ...saved.evidence, ...patch }));
  }
  const original = JSON.parse(fs.readFileSync(saved.evidence.manifest, 'utf8'));
  const target = original.targets.find(t => t.targetId === home.slug);
  for (const targets of [[], [target, target], [{ ...target, route: 'wrong' }],
    [{ ...target, codeSha256: '0'.repeat(64) }], [{ ...target, screenshots: [] }]]) {
    assert.throws(() => verifyBinding('parent', 'page', home.slug, saved, home, lock, { targets }));
  }
});

test('增量范围区分页面、独立状态、共享组件和纯文档', () => {
  const rows = [
    { app: 'parent', id: 'home', source: home.source },
    { app: 'parent', id: 'empty', source: home.source },
    { app: 'teacher', id: 'list', source: 'teacher/src/pages/list/index.vue' },
  ];
  assert.deepEqual(impacts(['docs/notes.md'], rows), []);
  assert.deepEqual(impacts([home.source], rows), ['parent/empty', 'parent/home']);
  assert.deepEqual(impacts(['parent/src/utils/http.js'], rows), ['parent/*']);
  assert.deepEqual(impacts(['shared-ui/component.vue'], rows), ['parent/*', 'teacher/*']);
});

test('发布时必须实跑两端严格检查，任一失败或进程未启动均阻断', () => {
  const calls = [];
  assert.deepEqual(releaseFailures(args => { calls.push(args); return 0; }), []);
  assert.deepEqual(calls.filter(([file]) => file === 'scripts/design-final-gate.mjs').map(a => a[1]), ['teacher', 'parent']);
  for (const step of calls) {
    for (const result of [null, 1]) {
      assert.deepEqual(releaseFailures(args => args.join(' ') === step.join(' ') ? result : 0), [step.join(' ')]);
    }
  }
});
