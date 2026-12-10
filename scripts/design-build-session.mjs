#!/usr/bin/env node
/** Run a clean mini-program build and record its evidence session. */
import path from 'node:path';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildFingerprint, sourceFingerprint, designFingerprint, gitState, validateBuildStart } from './design-evidence.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const allowSyntheticFixture = process.env.NODE_ENV === 'test' && process.argv.includes('--test-only-synthetic-fixture');
const BUILD_COMMAND = 'npm run build:mp-weixin';

function snapshot(surface, { allowSyntheticFixture = false } = {}) {
  const git = gitState(repoRoot, { allowSyntheticFixture });
  return {
    sourceSha256: sourceFingerprint(repoRoot, surface),
    designSha256: designFingerprint(repoRoot, surface),
    commit: git?.commit || 'synthetic-fixture',
    tree: git?.tree || 'synthetic-tree',
    dirty: git?.dirty ?? false,
  };
}

function writeSession(buildRoot, session) {
  fs.mkdirSync(buildRoot, { recursive: true });
  fs.writeFileSync(path.join(buildRoot, 'design-build-session.json'), `${JSON.stringify(session, null, 2)}\n`);
}

function recordSyntheticFixture(surface, startedAt) {
  if (process.env.NODE_ENV !== 'test' || process.env.DESIGN_EVIDENCE_TEST_ONLY !== '1') throw new Error('--record-only 仅允许显式 test-only API 使用');
  if (!startedAt) throw new Error('--record-only 需要 --started-at <build 开始 ISO 时间>');
  const started = Date.parse(startedAt);
  const completedAt = new Date().toISOString();
  if (!Number.isFinite(started) || started > Date.parse(completedAt)) throw new Error('build start 时间无效或晚于当前时间');
  const production = path.join(repoRoot, surface, 'dist/build/mp-weixin');
  const development = path.join(repoRoot, surface, 'dist/dev/mp-weixin');
  if (!process.env.DESIGN_BUILD_ROOT && fs.existsSync(production) && fs.existsSync(development)) throw new Error('同时存在 production/dev 构建，请显式设置 DESIGN_BUILD_ROOT 后记录 session');
  const buildRoot = process.env.DESIGN_BUILD_ROOT
    ? path.resolve(repoRoot, process.env.DESIGN_BUILD_ROOT)
    : fs.existsSync(production) ? production : development;
  const current = snapshot(surface, { allowSyntheticFixture: true });
  const distSha256 = buildFingerprint(repoRoot, surface);
  validateBuildStart(repoRoot, surface, startedAt, completedAt, { allowSyntheticFixture: true });
  writeSession(buildRoot, {
    schemaVersion: 1,
    surface,
    attestation: 'synthetic-fixture',
    command: 'synthetic-fixture',
    startedAt: new Date(started).toISOString(),
    completedAt,
    ...current,
    preSourceSha256: current.sourceSha256,
    postSourceSha256: current.sourceSha256,
    preDesignSha256: current.designSha256,
    postDesignSha256: current.designSha256,
    preCommit: current.commit,
    preTree: current.tree,
    preDirty: current.dirty,
    distSha256,
  });
  console.log(`[design-build] synthetic fixture session 已记录：${surface}`);
}

function runBuild(surface) {
  if (process.env.DESIGN_BUILD_ROOT) {
    const production = path.join(repoRoot, surface, 'dist/build/mp-weixin');
    if (path.resolve(repoRoot, process.env.DESIGN_BUILD_ROOT) !== production) throw new Error('真实 build session 必须使用 production 输出，不支持 DESIGN_BUILD_ROOT 覆盖');
  }
  const startedAt = new Date().toISOString();
  const production = path.join(repoRoot, surface, 'dist/build/mp-weixin');
  const pre = snapshot(surface, { allowSyntheticFixture });
  // A clean output directory prevents removed pages from surviving into the attested dist.
  fs.rmSync(production, { recursive: true, force: true });
  const result = process.platform === 'win32'
    ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', BUILD_COMMAND], { cwd: path.join(repoRoot, surface), stdio: 'inherit' })
    : spawnSync('npm', ['run', 'build:mp-weixin'], { cwd: path.join(repoRoot, surface), stdio: 'inherit' });
  if (result.error) throw new Error(`无法执行 build: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`build 失败，未记录 session: ${surface}`);
  const completedAt = new Date().toISOString();
  const post = snapshot(surface, { allowSyntheticFixture });
  for (const field of ['sourceSha256', 'designSha256', 'commit', 'tree', 'dirty']) {
    if (pre[field] !== post[field]) throw new Error(`build 期间 ${field} 发生变化，未记录 session: ${surface}`);
  }
  const distSha256 = buildFingerprint(repoRoot, surface);
  validateBuildStart(repoRoot, surface, startedAt, completedAt, { allowSyntheticFixture });
  writeSession(production, {
    schemaVersion: 1,
    surface,
    attestation: 'build-command',
    command: BUILD_COMMAND,
    startedAt,
    completedAt,
    ...post,
    preSourceSha256: pre.sourceSha256,
    postSourceSha256: post.sourceSha256,
    preDesignSha256: pre.designSha256,
    postDesignSha256: post.designSha256,
    preCommit: pre.commit,
    preTree: pre.tree,
    preDirty: pre.dirty,
    distSha256,
  });
  console.log(`[design-build] build 与 session 已记录：${surface}`);
}

function main() {
  const valueFlag = (name) => {
    const index = process.argv.indexOf(name);
    return index >= 0 ? process.argv[index + 1] : '';
  };
  const surface = valueFlag('--surface');
  if (!['parent', 'teacher'].includes(surface)) throw new Error('用法: design:build:session -- --surface <parent|teacher>');
  if (process.argv.includes('--record-only')) recordSyntheticFixture(surface, valueFlag('--started-at'));
  else {
    if (valueFlag('--started-at')) throw new Error('真实 build session 由构建过程自动记录时间，不接受 --started-at');
    runBuild(surface);
  }
}

try {
  main();
} catch (error) {
  console.error(`[design-build] ${error.message}`);
  process.exitCode = 1;
}
