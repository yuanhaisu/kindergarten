// Offline PR review checks historical bindings. Only the final gates verify raw files and current builds.
import fs from 'node:fs';
import { policyInputFor } from './design-policy-input.mjs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import * as legacy from './design-sync.mjs';
import * as parent from './parent-dna-sync.mjs';
import * as teacher from './teacher-dna-sync.mjs';
import { sha256EvidenceFile, validateEvidenceManifest, validateGateCheckpoint } from './design-evidence.mjs';
import { catalog, validateRegistry } from './design-baseline.mjs';

const hash = /^[a-f0-9]{64}$/;
const checkpoint = 'docs/design-evidence/gate-checkpoint.json';
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));

export function verifyBinding(surface, type, id, saved, current, lock, manifest) {
  const ref = saved.evidence;
  const matches = manifest.targets.filter(t => t.surface === surface && t.targetId === id && t.targetType === type);
  assert.equal(matches.length, 1, id + ' 必须唯一绑定证据');
  const [target] = matches;
  assert.ok(saved.reviewedAt && saved.reason?.trim(), id + ' 缺复核记录');
  const identity = {
    surface, targetType: type, targetId: id, source: current.source, route: current.route,
    tier: surface === 'teacher' ? current.tier : 'v1', query: current.query ?? null,
    designSha256: current.designSha256 ?? current.designSha,
  };
  for (const [field, value] of Object.entries(identity)) {
    assert.equal(ref[field] ?? null, value, id + ' 引用 ' + field);
    assert.equal(target[field] ?? null, value, id + ' 证据 ' + field);
  }
  assert.equal(ref.designRef, target.designRef, id + ' 设计来源');
  assert.equal(saved.source, current.source, id + ' 源码映射');
  assert.equal(saved.route, current.route, id + ' 路由');
  for (const key of ['support', 'shared', 'token']) {
    assert.equal(saved[key + 'Sha256'], lock[key]?.sha256, id + ' 底座 ' + key);
  }
  for (const field of ['codeSha256', 'depsSha', 'supportSha256', 'sharedSha256', 'tokenSha256']) {
    assert.ok(hash.test(saved[field]) && saved[field] === target[field], id + ' 历史指纹 ' + field);
  }
  assert.ok(hash.test(target.build?.sha256) && target.screenshots?.length, id + ' 缺构建或截图记录');
}

export function createReview(warn) {
  const cache = new Map();
  const root = fs.realpathSync('.');
  assert.equal(fs.realpathSync(checkpoint), path.join(root, checkpoint), '检查点不能穿越链接');
  const checkpointDocument = read(checkpoint);
  assert.deepEqual(validateGateCheckpoint(checkpointDocument), [], '检查点内容非法');
  return {
    warn,
    evidence(surface, type, id, saved, current, lock) {
      const ref = saved.evidence;
      const file = ref?.manifest;
      assert.ok(typeof file === 'string' && file.startsWith('docs/design-evidence/' + surface + '/') &&
        /^[\w./-]+\.json$/.test(file) && !file.includes('..') &&
        fs.realpathSync(file) === path.join(root, file),
        id + ' 清单路径非法');
      if (!cache.has(file)) {
        const manifest = read(file);
        assert.equal(manifest.checkpoint.uri, checkpoint, '证据检查点路径');
        assert.equal(manifest.checkpoint.sha256, sha256EvidenceFile(checkpoint), '证据检查点指纹');
        // Validate the archived batch at its issue date. Current age belongs to the release check.
        assert.ok(Date.parse(manifest.generatedAt) <= Date.now() + 300000, file + ' 清单时间在未来');
        const errors = validateEvidenceManifest(manifest, {
          checkpoint: manifest.checkpoint, checkpointDocument, now: manifest.generatedAt,
        });
        assert.equal(errors.length, 0, file + ' ' + errors.slice(0, 3).join('；'));
        if (Date.now() - Date.parse(manifest.generatedAt) > 30 * 86400000) warn(file, '历史清单超过 30 天');
        cache.set(file, { manifest, digest: sha256EvidenceFile(file) });
      }
      const { manifest, digest } = cache.get(file);
      assert.equal(ref.sha256, digest, id + ' 清单指纹');
      verifyBinding(surface, type, id, saved, current, lock, manifest);
      if (type === 'page') return; // parent.stalePageReasons already reports both deltas
      const source = current.source;
      const code = legacy.sha256File(source);
      assert.ok(code, id + ' 源码缺失');
      if (saved.codeSha256 !== code) warn(surface + '/' + id, '页面源码变了');
      if (saved.depsSha !== legacy.depsSha({ surface, path: source })) warn(surface + '/' + id, '页面依赖变了');
    },
  };
}

export function impacts(paths, rows) {
  const affected = new Set();
  for (const file of paths) {
    for (const row of rows) {
      const app = row.app.endsWith('-admin') ? 'admin' : row.app;
      if (file === policyInputFor(row.source) || file === row.source || file === row.manifest) affected.add(row.app + '/' + row.id);
      else if (file.startsWith(app + (app === 'admin' ? '/pages/' : '/src/pages/')) &&
        !file.endsWith('.vue') && file.startsWith(path.posix.dirname(row.source) + '/')) {
        affected.add(row.app + '/' + row.id);
      } else if (/^shared-(ui|design-tokens)\//.test(file) ||
        (file.startsWith(app + '/') && !file.startsWith(app + '/tests/') &&
         !file.startsWith(app + (app === 'admin' ? '/pages/' : '/src/pages/')))) {
        affected.add(row.app + '/*');
      }
    }
  }
  return [...affected].sort();
}

async function run() {
  const rows = catalog();
  validateRegistry(read('docs/design/baseline-registry.json'), rows);
  const base = process.env.DESIGN_BASE_SHA || 'HEAD';
  assert.ok(base === 'HEAD' || /^[a-f0-9]{40}$/.test(base), '非法比较版本');
  const range = process.env.DESIGN_BASE_SHA ? [base, 'HEAD'] : [base];
  const paths = execFileSync('git', ['diff', '--no-renames', '--name-only', '-z', ...range, '--'], { encoding: 'utf8' }).split('\0');
  if (!process.env.DESIGN_BASE_SHA) {
    paths.push(...execFileSync('git', ['ls-files', '-z', '--others', '--exclude-standard'], { encoding: 'utf8' }).split('\0'));
  }
  const changed = impacts(paths, rows);
  const notes = [];
  for (const { app, id, status } of rows) {
    if (['pending', 'functional-pending', 'carry-over'].includes(status)) notes.push(app + '/' + id + ' · 待复核');
  }
  const review = createReview((id, reason) => notes.push(id + ' · ' + reason));
  legacy.commandCheck(review);
  const [p, t] = await Promise.all([parent.buildEntries(), teacher.buildEntries()]);
  parent.commandCheck(p, review);
  teacher.commandCheck(t, '', review);
  const lines = ['### 设计增量复核', '本次改动范围（* 表示共享影响）', ...changed.map(id => '- ' + id),
    '与历史验收版本的差异（含存量）', ...notes.map(n => '- ' + n),
    '历史差异用于安排复核，不等于本次新增缺陷。候选记录不授予发布资格。发布前须验证当前构建和原始证据。'];
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
  if (notes.length) console.warn('::warning::' + notes.length + ' 项历史指纹差异，详见设计增量复核');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await run();
}
