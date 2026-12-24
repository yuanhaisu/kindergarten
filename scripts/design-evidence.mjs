#!/usr/bin/env node
/**
 * Unified design acceptance evidence.
 *
 * Metadata may be committed; screenshots, reviewer output, raw vision output and
 * interaction logs stay under DESIGN_EVIDENCE_ROOT. Validation is deliberately
 * conservative: a target is acceptable only when every declared fingerprint and
 * every referenced artifact still matches the current repository/build.
 */
import fs from 'node:fs';
import { policyBuildInputs } from './design-policy-input.mjs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { isDeepStrictEqual } from 'node:util';
import { bindVisualReviews, checkVisualFile } from './visual-review.mjs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { evaluateResolvedStyles } from './design-semantic-gate.mjs';
import { collectDesignSources } from './design-source-graph.mjs';
import { requiredScreenshotStates } from './design-state-matrix.mjs';

const evidenceRepoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const EVIDENCE_SCHEMA_VERSION = 1;
export const TARGET_TYPES = new Set(['page', 'state', 'design-surface', 'hidden-guard', 'signup-guard']);
export const SURFACES = new Set(['parent', 'teacher']);
export const TIERS = new Set(['v1', 'baseline', 'no-dna', 'legacy-exception', 'guard']);
const HASH_RE = /^[a-f0-9]{64}$/;
const DEFAULT_MAX_AGE_DAYS = 30;

const TEXT_EXTENSIONS = new Set(['.vue', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '.css', '.scss', '.html', '.md', '.txt', '.csv', '.conf', '.ini', '.yaml', '.yml', '.xml', '.svg']);

function canonicalContent(file, content) {
  if (!TEXT_EXTENSIONS.has(path.extname(file).toLowerCase())) return content;
  let text = content.toString('utf8').replace(/\r\n/g, '\n');
  if (file.endsWith('.scss')) text = text.replace(/^\/\/ Generated on .*$/m, '// Generated on <stable>');
  return Buffer.from(text);
}

function sha256Buffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function sha256Text(value) {
  return sha256Buffer(Buffer.from(String(value).replace(/\r\n/g, '\n')));
}

export function sha256File(file) {
  return sha256Buffer(canonicalContent(file, fs.readFileSync(file)));
}

export function sha256EvidenceFile(file) {
  return sha256Buffer(canonicalContent(file, fs.readFileSync(file)));
}

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walkFiles(full));
    else if (entry.isFile()) files.push(full);
  }
  return files.sort();
}

function matchingObjectEnd(raw, open) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = open; index < raw.length; index += 1) {
    const char = raw[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function findObjectProperty(raw, objectStart, key) {
  const pattern = new RegExp(`"${key}"\\s*:\\s*\\{`, 'g');
  pattern.lastIndex = objectStart;
  const match = pattern.exec(raw);
  if (!match) return null;
  return {
    keyStart: match.index,
    valueStart: match.index + match[0].lastIndexOf('{'),
  };
}

// parent 的 token/DNA 指纹不应随 teacher 专属 identity 覆盖变化。
// 保留原始 JSON 文本（仅移除 teacher.color.identity 属性），确保未引入该覆盖时
// 与历史指纹逐字节一致；teacher 仍使用完整 token 源。
export function tokenSourceContent(repoRoot, surface) {
  const file = path.join(repoRoot, 'shared-design-tokens/tokens.json');
  const raw = fs.readFileSync(file, 'utf8');
  if (surface !== 'parent') return raw;
  const teacher = findObjectProperty(raw, 0, 'teacher');
  if (!teacher) return raw;
  const color = findObjectProperty(raw, teacher.valueStart, 'color');
  if (!color) return raw;
  const identity = findObjectProperty(raw, color.valueStart, 'identity');
  if (!identity) return raw;
  const close = matchingObjectEnd(raw, identity.valueStart);
  if (close < 0) throw new Error('tokens.json teacher.color.identity 对象未闭合');
  const lineStart = raw.lastIndexOf('\n', identity.keyStart) + 1;
  let end = close + 1;
  if (raw[end] === ',') end += 1;
  else {
    const before = raw.slice(0, lineStart);
    const comma = before.lastIndexOf(',');
    if (comma >= 0) return raw.slice(0, comma) + raw.slice(end);
  }
  if (raw[end] === '\r') end += 1;
  if (raw[end] === '\n') end += 1;
  return raw.slice(0, lineStart) + raw.slice(end);
}

function hashFiles(repoRoot, files, contentOverrides = new Map()) {
  const hash = crypto.createHash('sha256');
  for (const file of [...new Set(files)].sort()) {
    const relative = path.relative(repoRoot, file).split(path.sep).join('/');
    if (!fs.existsSync(file)) throw new Error(`必需文件缺失: ${relative}`);
    const raw = contentOverrides.has(file)
      ? Buffer.from(contentOverrides.get(file))
      : fs.readFileSync(file);
    let content = canonicalContent(file, raw);
    hash.update(relative);
    hash.update('\0');
    hash.update(content);
    hash.update('\n');
  }
  return hash.digest('hex');
}

export function sharedFingerprint(repoRoot, surface) {
  const sharedRoot = path.join(repoRoot, 'shared-ui');
  const componentsRoot = path.join(repoRoot, surface, 'src/components');
  for (const [label, dir] of [['shared-ui', sharedRoot], [`${surface}/src/components`, componentsRoot]]) {
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory() || walkFiles(dir).length === 0) throw new Error(`必需共享目录缺失或为空: ${label}`);
  }
  const files = [
    ...walkFiles(sharedRoot),
    ...walkFiles(componentsRoot),
  ];
  return hashFiles(repoRoot, files);
}

export function tokenFingerprint(repoRoot, surface) {
  const tokenFile = path.join(repoRoot, 'shared-design-tokens/tokens.json');
  const files = [
    tokenFile,
    path.join(repoRoot, 'shared-design-tokens/build/css/themes.css'),
    path.join(repoRoot, `shared-design-tokens/build/css/tokens-${surface}.css`),
    path.join(repoRoot, `shared-design-tokens/build/scss/tokens-${surface}.scss`),
  ];
  return hashFiles(repoRoot, files, new Map([[tokenFile, tokenSourceContent(repoRoot, surface)]]));
}

function buildRoot(repoRoot, surface) {
  if (process.env.DESIGN_BUILD_ROOT) return path.resolve(repoRoot, process.env.DESIGN_BUILD_ROOT);
  const production = path.join(repoRoot, surface, 'dist/build/mp-weixin');
  if (fs.existsSync(production)) return production;
  return path.join(repoRoot, surface, 'dist/dev/mp-weixin');
}

export function buildFingerprint(repoRoot, surface) {
  const root = buildRoot(repoRoot, surface);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error(`构建产物目录缺失: ${surface}/dist/dev/mp-weixin`);
  const files = walkFiles(root).filter((file) => !['design-build.json', 'design-build-session.json'].includes(path.basename(file)));
  if (files.length === 0) throw new Error(`构建产物目录为空: ${surface}/dist/dev/mp-weixin`);
  return hashFiles(root, files);
}

function gitStatusEntries(repoRoot, pathspec = []) {
  const args = ['status', '--porcelain=v1', '-z', '--untracked-files=all'];
  if (pathspec.length) args.push('--', ...pathspec);
  const output = execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 10 * 1024 * 1024 });
  const records = output.split('\0');
  const entries = [];
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    if (!record) continue;
    entries.push({ status: record.slice(0, 2), file: record.slice(3) });
    if (record.slice(0, 2).includes('R') || record.slice(0, 2).includes('C')) index += 1;
  }
  return entries;
}

function canonicalOnlyWorktreeChange(repoRoot, entry) {
  if (entry.status !== ' M') return false;
  const full = path.resolve(repoRoot, entry.file);
  if (!TEXT_EXTENSIONS.has(path.extname(full).toLowerCase()) || !fs.existsSync(full)) return false;
  const head = execFileSync('git', ['show', `HEAD:${entry.file}`], { cwd: repoRoot, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 10 * 1024 * 1024 });
  return canonicalContent(full, fs.readFileSync(full)).equals(canonicalContent(full, head));
}

function semanticDirtyEntries(repoRoot, pathspec = []) {
  return gitStatusEntries(repoRoot, pathspec).filter((entry) => !canonicalOnlyWorktreeChange(repoRoot, entry));
}

function hasSemanticDirty(repoRoot, pathspec = []) {
  return semanticDirtyEntries(repoRoot, pathspec).length > 0;
}

function gitState(repoRoot, { allowSyntheticFixture = false } = {}) {
  if (!fs.existsSync(path.join(repoRoot, '.git'))) {
    if (allowSyntheticFixture) return null;
    throw new Error('git 仓库状态不可用，拒绝生成 evidence 基线');
  }
  try {
    const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    const tree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    const dirty = hasSemanticDirty(repoRoot);
    return { commit, tree, dirty };
  } catch (error) {
    throw new Error(`git 状态读取失败: ${error.message}`);
  }
}

export { gitState };

export function sourceFingerprint(repoRoot, surface) {
  const srcRoot = path.join(repoRoot, surface, 'src');
  const sharedRoot = path.join(repoRoot, 'shared-ui');
  if (!fs.existsSync(srcRoot) || !fs.statSync(srcRoot).isDirectory() || walkFiles(srcRoot).length === 0) throw new Error(`源码目录缺失或为空: ${surface}/src`);
  if (!fs.existsSync(sharedRoot) || !fs.statSync(sharedRoot).isDirectory() || walkFiles(sharedRoot).length === 0) throw new Error('共享源码目录缺失或为空: shared-ui');
  const tokenFile = path.join(repoRoot, 'shared-design-tokens/tokens.json');
  const files = [
    ...walkFiles(srcRoot),
    ...policyBuildInputs(repoRoot, surface),
    ...walkFiles(sharedRoot),
    ...fs.readdirSync(path.join(repoRoot, surface)).filter((name) => /^(package(?:-lock)?\.json|vite\.config\.|tsconfig\.json|uni\.config\.|\.env(?:\.|$))/.test(name)).map((name) => path.join(repoRoot, surface, name)),
    tokenFile,
    path.join(repoRoot, 'shared-design-tokens/build/css/themes.css'),
    path.join(repoRoot, `shared-design-tokens/build/css/tokens-${surface}.css`),
    path.join(repoRoot, `shared-design-tokens/build/scss/tokens-${surface}.scss`),
  ];
  return hashFiles(repoRoot, files, new Map([[tokenFile, tokenSourceContent(repoRoot, surface)]]));
}

export function designFingerprint(repoRoot, surface) {
  const root = path.join(repoRoot, surface === 'parent'
    ? 'docs/design-previews/2026-11-13-parent-dna-opendesign'
    : 'docs/design-previews/2026-11-19-teacher-dna-validation');
  const pageRoot = path.join(root, surface === 'parent' ? 'parent-chosen' : 'teacher');
  const shared = surface === 'parent'
    ? ['_shared/fonts.css', '_shared/demo-fixtures.js', '_shared/demo-state.js', '_shared/nav.js']
    : ['_shared/fonts.css', '_shared/teacher-dna.css', '_shared/teacher-dna.js'];
  if (!fs.existsSync(pageRoot) || !fs.statSync(pageRoot).isDirectory() || walkFiles(pageRoot).length === 0) throw new Error(`设计源码目录缺失或为空: ${path.relative(repoRoot, pageRoot)}`);
  const policyFiles = surface === 'parent'
    ? [path.join(repoRoot, 'docs/design-evidence/semantic-policy.json'), path.join(repoRoot, 'docs/design-evidence/guard-policy.json')]
    : [path.join(repoRoot, 'docs/design-evidence/semantic-policy-teacher.json')];
  const requiredPolicyFiles = surface === 'parent' ? policyFiles : policyFiles.filter((file) => fs.existsSync(file));
  const linkedSources = walkFiles(pageRoot)
    .filter((file) => path.basename(file) === 'index.html')
    .flatMap((file) => collectDesignSources({ repoRoot, designRoot: root, entryFile: file }));
  return hashFiles(repoRoot, [...walkFiles(pageRoot), ...shared.map((file) => path.join(root, file)), ...linkedSources, ...requiredPolicyFiles]);
}

function buildBaselineFiles(repoRoot, surface) {
  const designRoot = path.join(repoRoot, surface === 'parent' ? 'docs/design-previews/2026-11-13-parent-dna-opendesign' : 'docs/design-previews/2026-11-19-teacher-dna-validation');
  const pageRoot = path.join(designRoot, surface === 'parent' ? 'parent-chosen' : 'teacher');
  const policyFiles = surface === 'parent'
    ? [path.join(repoRoot, 'docs/design-evidence/semantic-policy.json'), path.join(repoRoot, 'docs/design-evidence/guard-policy.json')]
    : [path.join(repoRoot, 'docs/design-evidence/semantic-policy-teacher.json')];
  return [
    path.join(repoRoot, surface, 'src'),
    ...policyBuildInputs(repoRoot, surface),
    path.join(repoRoot, surface, 'package.json'),
    path.join(repoRoot, surface, 'package-lock.json'),
    ...fs.readdirSync(path.join(repoRoot, surface)).filter((name) => /^(vite\.config\.|tsconfig\.json|uni\.config\.|\.env(?:\.|$))/.test(name)).map((name) => path.join(repoRoot, surface, name)),
    pageRoot,
    ...policyFiles,
  ].filter((file) => fs.existsSync(file));
}

function preservedStaticCopy(repoRoot, surface, buildRoot, file) {
  const relative = path.relative(buildRoot, file).split(path.sep).join('/');
  if (!relative.startsWith('static/') && !relative.startsWith('custom-tab-bar/')) return false;
  const source = path.join(repoRoot, surface, 'src', ...relative.split('/'));
  if (!fs.existsSync(source)) return false;
  try {
    const realSource = fs.realpathSync(source);
    const realRelative = path.relative(fs.realpathSync(repoRoot), realSource);
    if (realRelative.startsWith('..') || path.isAbsolute(realRelative)) return false;
    return fs.readFileSync(file).equals(fs.readFileSync(realSource));
  } catch {
    return false;
  }
}

export function validateBuildStart(repoRoot, surface, startedAt, completedAt, { contentBound = false, allowSyntheticFixture = false } = {}) {
  const started = parseTime(startedAt);
  const completed = parseTime(completedAt);
  if (started === null || completed === null || completed < started || completed > Date.now() + 5 * 60 * 1000) throw new Error(`build session 时间无效: ${surface}`);
  const root = buildRoot(repoRoot, surface);
  const files = walkFiles(root).filter((file) => !['design-build.json', 'design-build-session.json'].includes(path.basename(file)));
  if (files.length === 0) throw new Error(`构建产物目录为空: ${surface}`);
  for (const file of files) {
    const mtime = fs.statSync(file).mtimeMs;
    if (mtime > completed + 5 * 60 * 1000) throw new Error(`build session dist 文件时间非法，旧产物不得复用: ${surface}`);
    if (mtime < started - 2000 && !preservedStaticCopy(repoRoot, surface, root, file)) throw new Error(`build session dist 文件早于 build start 或静态副本内容不匹配，旧产物不得复用: ${surface}`);
  }
  const git = gitState(repoRoot, { allowSyntheticFixture });
  // Session source/design hashes already bind content. A later commit of identical dirty content must not invalidate the build.
  if (git && !contentBound) {
    const baseline = latestGitTimestamp(repoRoot, buildBaselineFiles(repoRoot, surface), { allowSyntheticFixture });
    if (baseline && started < Date.parse(baseline)) throw new Error(`build session start 早于当前 source/design/policy，旧产物不得复用: ${surface}`);
  }
}

export function validateBuildSession(repoRoot, surface, { allowSyntheticFixture = false } = {}) {
  const file = path.join(buildRoot(repoRoot, surface), 'design-build-session.json');
  if (!fs.existsSync(file)) throw new Error(`旧 dist 缺少 build session，必须重建后再 stamp: ${surface}`);
  const session = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (session.schemaVersion !== 1 || session.surface !== surface) throw new Error(`build session schema/surface 不匹配: ${surface}`);
  if (session.attestation === 'synthetic-fixture') {
    if (!allowSyntheticFixture) throw new Error(`synthetic build session 不得进入生产 evidence: ${surface}`);
  } else if (session.attestation === 'build-command') {
    if (session.command !== 'npm run build:mp-weixin') throw new Error(`build session 构建命令无效: ${surface}`);
    for (const field of ['preSourceSha256', 'postSourceSha256', 'preDesignSha256', 'postDesignSha256']) {
      if (!isHash(session[field])) throw new Error(`build session ${field} 无效: ${surface}`);
    }
    for (const field of ['preCommit', 'commit', 'preTree', 'tree']) {
      if (typeof session[field] !== 'string' || !session[field].trim()) throw new Error(`build session ${field} 无效: ${surface}`);
    }
    if (typeof session.preDirty !== 'boolean' || typeof session.dirty !== 'boolean') throw new Error(`build session dirty 无效: ${surface}`);
    for (const [pre, post] of [['preSourceSha256', 'postSourceSha256'], ['preDesignSha256', 'postDesignSha256'], ['preCommit', 'commit'], ['preTree', 'tree'], ['preDirty', 'dirty']]) {
      if (session[pre] === undefined || session[pre] !== session[post]) throw new Error(`build session 构建前后 ${pre}/${post} 不一致: ${surface}`);
    }
  } else {
    throw new Error(`build session 缺少受信构建 attestation: ${surface}`);
  }
  if (session.sourceSha256 !== sourceFingerprint(repoRoot, surface)) throw new Error(`build session source 指纹与当前内容不匹配: ${surface}`);
  if (session.designSha256 !== designFingerprint(repoRoot, surface)) throw new Error(`build session design 指纹与当前内容不匹配: ${surface}`);
  if (!isHash(session.distSha256) || session.distSha256 !== buildFingerprint(repoRoot, surface)) throw new Error(`build session dist 指纹与当前产物不匹配: ${surface}`);
  validateBuildStart(repoRoot, surface, session.startedAt, session.completedAt, { contentBound: true, allowSyntheticFixture });
  // HEAD/tree/dirty are build-time provenance; later accept metadata and commits must not invalidate unchanged content.
  return session;
}

function validateManifestProvenance(manifest, session, surface) {
  for (const field of ['commit', 'tree', 'dirty']) {
    if (manifest[field] !== session[field]) throw new Error(`构建证据 manifest ${field} 与 trusted build session 不一致: ${surface}`);
  }
}

export function buildEvidence(repoRoot, surface, { allowSyntheticFixture = false } = {}) {
  const session = validateBuildSession(repoRoot, surface, { allowSyntheticFixture });
  const root = buildRoot(repoRoot, surface);
  const sha256 = buildFingerprint(repoRoot, surface);
  const manifestFile = path.join(root, 'design-build.json');
  if (!fs.existsSync(manifestFile)) throw new Error(`缺少构建证据 manifest: ${surface}/dist/dev/mp-weixin/design-build.json`);
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  validateManifestProvenance(manifest, session, surface);
  if (manifest.sha256 !== sha256) throw new Error(`构建证据 manifest hash 不匹配: ${surface}`);
  if (typeof manifest.commit !== 'string' || !manifest.commit.trim()) throw new Error(`构建证据 manifest commit 无效: ${surface}`);
  if (typeof manifest.tree !== 'string' || !manifest.tree.trim()) throw new Error(`构建证据 manifest tree 无效: ${surface}`);
  if (typeof manifest.dirty !== 'boolean') throw new Error(`构建证据 manifest dirty 无效: ${surface}`);
  if (!isHash(manifest.sourceSha256)) throw new Error(`构建证据 manifest sourceSha256 无效: ${surface}`);
  if (!isHash(manifest.designSourceSha256)) throw new Error(`构建证据 manifest designSourceSha256 无效: ${surface}`);
  if (!isObject(manifest.targets)) throw new Error(`构建证据 manifest targets 无效: ${surface}`);
  const buildCreated = parseTime(manifest.createdAt);
  if (buildCreated === null) throw new Error(`构建证据 manifest createdAt 无效: ${surface}`);
  if (manifest.createdAt !== session.completedAt) throw new Error(`构建证据 manifest 与 build session 时间不匹配: ${surface}`);
  if (manifest.sourceSha256 !== sourceFingerprint(repoRoot, surface)) throw new Error(`构建证据与当前 source/shared/token 内容不匹配: ${surface}`);
  if (manifest.designSourceSha256 !== designFingerprint(repoRoot, surface)) throw new Error(`构建证据与当前 design 内容不匹配: ${surface}`);
  return { ...manifest, sha256 };
}

export function ensureBuildManifest(repoRoot, surface, { allowSyntheticFixture = false } = {}) {
  const session = validateBuildSession(repoRoot, surface, { allowSyntheticFixture });
  const file = path.join(buildRoot(repoRoot, surface), 'design-build.json');
  if (fs.existsSync(file)) {
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    validateManifestProvenance(manifest, session, surface);
    return manifest;
  }
  const manifest = {
    sha256: buildFingerprint(repoRoot, surface),
    commit: session.commit,
    tree: session.tree,
    dirty: session.dirty,
    sourceSha256: session.sourceSha256,
    designSourceSha256: session.designSha256,
    createdAt: session.completedAt,
    targets: {},
  };
  fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

export function stampBuildTarget(repoRoot, surface, targetId, fingerprints, { allowSyntheticFixture = false } = {}) {
  const file = path.join(buildRoot(repoRoot, surface), 'design-build.json');
  const manifest = ensureBuildManifest(repoRoot, surface, { allowSyntheticFixture });
  manifest.targets = manifest.targets || {};
  manifest.targets[targetId] = {
    codeSha256: fingerprints.codeSha256,
    depsSha: fingerprints.depsSha,
    designSha256: fingerprints.designSha256,
    supportSha256: fingerprints.supportSha256,
    sharedSha256: fingerprints.sharedSha256,
    tokenSha256: fingerprints.tokenSha256,
  };
  fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
}

export function validateBuildTarget(build, targetId, current) {
  const stamped = build.targets?.[targetId];
  if (!stamped) throw new Error(`构建证据缺少 target 指纹: ${targetId}`);
  for (const field of ['codeSha256', 'depsSha', 'designSha256', 'supportSha256', 'sharedSha256', 'tokenSha256']) {
    if (stamped[field] !== current[field]) throw new Error(`构建证据 target ${field} 与当前值不匹配: ${targetId}`);
  }
}


export function semanticPolicyFingerprint(repoRoot, surface) {
  const file = path.join(repoRoot, `docs/design-evidence/semantic-policy${surface === 'teacher' ? '-teacher' : ''}.json`);
  if (!fs.existsSync(file)) throw new Error(`缺少 ${surface} semantic policy: ${path.relative(repoRoot, file)}`);
  const policy = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (policy.surface !== surface) throw new Error(`${surface} semantic policy surface 不匹配`);
  return sha256File(file);
}

export function latestGitTimestamp(repoRoot, files, { allowSyntheticFixture = false } = {}) {
  const existing = files.filter((file) => fs.existsSync(file));
  if (!existing.length) throw new Error('时间基线文件缺失，拒绝生成 evidence 基线');
  if (!fs.existsSync(path.join(repoRoot, '.git'))) {
    if (allowSyntheticFixture) return null;
    throw new Error('git 时间基线不可用，拒绝生成 evidence 基线');
  }
  const expanded = existing.flatMap((file) => fs.statSync(file).isDirectory() ? walkFiles(file) : [file]);
  if (!expanded.length) throw new Error('时间基线目录为空，拒绝生成 evidence 基线');
  const relative = existing.map((file) => path.relative(repoRoot, file).split(path.sep).join('/'));
  try {
    const value = execFileSync('git', ['log', '-1', '--format=%cI', '--', ...relative], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    const gitTime = parseTime(value);
    const dirtyEntries = semanticDirtyEntries(repoRoot, relative);
    if (dirtyEntries.length) {
      // Prebuild may rewrite generated timestamps; only semantic dirty files advance the baseline.
      const dirtyFiles = dirtyEntries.map((entry) => path.resolve(repoRoot, entry.file)).filter((file) => fs.existsSync(file));
      const latest = dirtyFiles.length ? Math.max(...dirtyFiles.map((file) => fs.statSync(file).mtimeMs)) : gitTime || 0;
      return new Date(Math.max(gitTime || 0, latest)).toISOString();
    }
    return gitTime === null ? null : value;
  } catch (error) {
    throw new Error(`git 时间读取失败: ${error.message}`);
  }
}

export function directoryFingerprint(repoRoot, dir) {
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error(`设计目录缺失: ${path.relative(repoRoot, dir)}`);
  const files = walkFiles(dir);
  if (files.length === 0) throw new Error(`设计目录为空: ${path.relative(repoRoot, dir)}`);
  return hashFiles(repoRoot, files);
}

export function defaultEvidenceRoot(repoRoot = evidenceRepoRoot) {
  return path.join(repoRoot, 'node_modules/.cache/design-evidence');
}

function isHash(value) {
  return typeof value === 'string' && HASH_RE.test(value);
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parseTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(value)) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

export function stableChangedAt(value, buildCreatedAt) {
  const changed = parseTime(value);
  const built = parseTime(buildCreatedAt);
  return changed !== null && built !== null && changed > built ? buildCreatedAt : value;
}

function timeErrors(value, label, errors) {
  const time = parseTime(value);
  if (time === null) errors.push(`${label} 不是有效 ISO 时间`);
  return time;
}

function requireString(value, label, errors) {
  if (typeof value !== 'string' || !value.trim()) errors.push(`${label} 必须是非空字符串`);
}

function requireHash(value, label, errors) {
  if (!isHash(value)) errors.push(`${label} 必须是 SHA256`);
}

function compareCurrent(evidenceValue, currentValue, label, errors) {
  if (currentValue !== undefined && evidenceValue !== currentValue) {
    errors.push(`${label} 与当前值不匹配`);
  }
}

function expectedTargetErrors(target, expected, errors) {
  if (!expected) return;
  for (const field of ['targetType', 'targetId', 'surface', 'tier', 'route', 'source', 'query', 'designRef', 'designSha256']) {
    if (expected[field] !== undefined && target[field] !== expected[field]) {
      errors.push(`目标 ${field} 与验收目标不匹配`);
    }
  }
}

export function validateTargetEvidence(target, context = {}) {
  const errors = [];
  if (!isObject(target)) return ['evidence target 必须是对象'];
  target = bindVisualReviews(target, errors);
  expectedTargetErrors(target, context.expected, errors);

  if (!TARGET_TYPES.has(target.targetType)) errors.push(`非法 targetType: ${target.targetType}`);
  if (!SURFACES.has(target.surface)) errors.push(`非法 surface: ${target.surface}`);
  if (!TIERS.has(target.tier)) errors.push(`非法 tier: ${target.tier}`);
  const guardTarget = target.targetType === 'hidden-guard' || target.targetType === 'signup-guard';
  if (guardTarget) {
    if (target.surface !== 'parent' || target.tier !== 'guard') errors.push('guard target 必须为 parent/guard');
    if (target.targetType === 'signup-guard' && (typeof target.query !== 'string' || !target.query.trim())) errors.push('signup-guard 必须绑定非空 query');
  }
  requireString(target.targetId, 'targetId', errors);
  requireString(target.route, 'route', errors);
  requireString(target.source, 'source', errors);
  requireString(target.designRef, 'designRef', errors);
  if (target.targetType === 'state') requireString(target.query, 'state query', errors);
  else if (target.query != null && typeof target.query !== 'string') errors.push('query 必须是字符串或 null');

  for (const field of ['designSha256', 'codeSha256', 'depsSha', 'supportSha256', 'sharedSha256', 'tokenSha256']) {
    requireHash(target[field], field, errors);
  }

  if (!isObject(target.build)) {
    errors.push('build 必须是对象');
  } else {
    requireString(target.build.commit, 'build.commit', errors);
    requireString(target.build.tree, 'build.tree', errors);
    requireHash(target.build.sourceSha256, 'build.sourceSha256', errors);
    requireHash(target.build.designSourceSha256, 'build.designSourceSha256', errors);
    if (typeof target.build.dirty !== 'boolean') errors.push('build.dirty 必须是 boolean');
    requireHash(target.build.sha256, 'build.sha256', errors);
    timeErrors(target.build.createdAt, 'build.createdAt', errors);
  }

  if (!Array.isArray(target.screenshots) || target.screenshots.length === 0) {
    errors.push('screenshots 至少需要一项');
  } else {
    if (['page', 'design-surface'].includes(target.targetType) && !target.screenshots.some((shot) => shot?.state === 'default')) {
      errors.push('page/design-surface 必须包含 default 截图证据');
    }
    if (['page', 'design-surface'].includes(target.targetType)) {
      const states = target.screenshots.map((shot) => shot?.state);
      const uris = target.screenshots.map((shot) => shot?.uri);
      const hashes = target.screenshots.map((shot) => shot?.sha256);
      if (new Set(states).size !== states.length) errors.push('截图 state 不得重复');
      if (new Set(uris).size !== uris.length) errors.push('截图 URI 不得复用');
      if (new Set(hashes).size !== hashes.length) errors.push('截图 hash 不得复用');
    }
    for (const state of requiredScreenshotStates(target) || []) {
      if (!target.screenshots.some((shot) => shot?.state === state)) errors.push(`${target.targetType} ${target.targetId} 缺少关键状态截图 ${state}`);
    }
    for (const [index, shot] of target.screenshots.entries()) {
      const label = `screenshots[${index}]`;
      if (!isObject(shot)) {
        errors.push(`${label} 必须是对象`);
        continue;
      }
      requireString(shot.state, `${label}.state`, errors);
      requireString(shot.uri, `${label}.uri`, errors);
      requireHash(shot.sha256, `${label}.sha256`, errors);
      if (shot.width !== 390 || shot.height !== 844) errors.push(`${label} 尺寸必须为 390×844`);
      timeErrors(shot.capturedAt, `${label}.capturedAt`, errors);
    }
  }

  let stateName = null;
  if (target.targetType === 'state') {
    const match = typeof target.targetId === 'string' ? target.targetId.match(/^([^:]+):(.+)$/) : null;
    if (!match) errors.push('state targetId 必须为 <slug>:<state>');
    else stateName = match[2];
  }
  const stateShot = stateName && Array.isArray(target.screenshots) ? target.screenshots.find((shot) => shot.state === stateName) : null;
  if (stateName && !stateShot) errors.push(`state ${stateName} 缺少对应状态截图`);
  const primaryShot = stateShot || (Array.isArray(target.screenshots) ? target.screenshots.find((shot) => shot?.state === 'default') || target.screenshots[0] : null);
  const multiScreenshot = Array.isArray(target.screenshots) && target.screenshots.length > 1;
  if (multiScreenshot && !Array.isArray(target.reviews)) errors.push('多状态 target 必须提供逐截图 reviews');

  if (!isObject(target.reviewer)) {
    errors.push('reviewer 必须是对象');
  } else {
    if (target.reviewer.verdict !== 'PASS') errors.push('reviewer verdict 必须为 PASS');
    requireString(target.reviewer.uri, 'reviewer.uri', errors);
    requireHash(target.reviewer.sha256, 'reviewer.sha256', errors);
    requireHash(target.reviewer.screenshotSha256, 'reviewer.screenshotSha256', errors);
    if (!primaryShot || target.reviewer.screenshotSha256 !== primaryShot.sha256) errors.push('reviewer 未绑定 default/主状态截图 hash');
    timeErrors(target.reviewer.reviewedAt, 'reviewer.reviewedAt', errors);
    if (target.reviewer.consoleErrors !== 0) errors.push('reviewer consoleErrors 必须为 0');
    if (target.reviewer.overflow !== false) errors.push('reviewer overflow 必须为 false');
    if (!Array.isArray(target.reviewer.findings)) errors.push('reviewer.findings 必须是数组');
    else if (target.reviewer.findings.some((finding) => ['P0', 'P1'].includes(String(finding?.severity || '').toUpperCase()))) {
      errors.push('reviewer PASS 不得携带 P0/P1 finding');
    }
  }

  if (!isObject(target.mcpVision)) {
    errors.push('mcpVision 必须是对象');
  } else {
    if (target.mcpVision.verdict !== 'PASS') errors.push('mcpVision verdict 必须为 PASS');
    requireString(target.mcpVision.uri, 'mcpVision.uri', errors);
    requireHash(target.mcpVision.sha256, 'mcpVision.sha256', errors);
    requireString(target.mcpVision.model, 'mcpVision.model', errors);
    timeErrors(target.mcpVision.generatedAt, 'mcpVision.generatedAt', errors);
    requireHash(target.mcpVision.screenshotSha256, 'mcpVision.screenshotSha256', errors);
    if (!primaryShot || target.mcpVision.screenshotSha256 !== primaryShot.sha256) {
      errors.push('mcpVision 未绑定 default/主状态截图 hash');
    }
  }

  if (target.targetId === '32-unavailable' && Array.isArray(target.screenshots)) {
    const states = target.screenshots.map((shot) => shot.state);
    const uris = target.screenshots.map((shot) => shot.uri);
    const hashes = target.screenshots.map((shot) => shot.sha256);
    if (states.length !== 2 || new Set(states).size !== 2 || !states.includes('default') || !states.includes('return-home')) errors.push('32-unavailable 截图必须恰好覆盖 default 与 return-home');
    if (new Set(uris).size !== uris.length) errors.push('32-unavailable 截图 URI 不得跨状态复用');
    if (new Set(hashes).size !== hashes.length) errors.push('32-unavailable 截图 hash 不得跨状态复用');
  }

  if (target.reviews !== undefined) {
    if (!Array.isArray(target.reviews) || target.reviews.length === 0) errors.push('reviews 必须是非空数组');
    else {
      const uniquePaths = ['state', 'screenshotSha256', 'reviewer.uri', 'reviewer.sha256', 'mcpVision.uri', 'mcpVision.sha256', 'semanticGate.uri', 'semanticGate.sha256', 'semanticGate.referenceImage.uri', 'semanticGate.referenceImage.sha256'];
      const seen = Object.fromEntries(uniquePaths.map((key) => [key, new Set()]));
      const valueAt = (value, key) => key.split('.').reduce((current, segment) => current?.[segment], value);
      const enforceUniqueReviews = multiScreenshot || target.targetId === '32-unavailable';
      if (target.targetId === '32-unavailable') {
        const reviewStates = target.reviews.map((review) => review?.state);
        if (reviewStates.length !== 2 || new Set(reviewStates).size !== 2 || !reviewStates.includes('default') || !reviewStates.includes('return-home')) errors.push('32-unavailable reviews 必须恰好覆盖 default 与 return-home');
      }
      if (multiScreenshot) {
        for (const shot of target.screenshots) {
          if (!target.reviews.some((review) => review?.state === shot.state && review?.screenshotSha256 === shot.sha256)) errors.push(`reviews 缺少截图 ${shot.state} 的逐图验收`);
        }
        const reviewStates = target.reviews.map((review) => review?.state);
        const reviewHashes = target.reviews.map((review) => review?.screenshotSha256);
        if (new Set(reviewStates).size !== reviewStates.length) errors.push('reviews state 不得重复');
        if (new Set(reviewHashes).size !== reviewHashes.length) errors.push('reviews screenshot hash 不得复用');
      }
      for (const [index, review] of target.reviews.entries()) {
        const label = `reviews[${index}]`;
        if (!isObject(review)) {
          errors.push(`${label} 必须是对象`);
          continue;
        }
        if (enforceUniqueReviews) {
          for (const key of uniquePaths) {
            const value = valueAt(review, key);
            if (value === undefined || value === null) continue;
            const normalized = String(value);
            if (seen[key].has(normalized)) errors.push(`reviews ${key} 不得跨状态复用`);
            seen[key].add(normalized);
          }
        }
        requireString(review.state, `${label}.state`, errors);
        requireHash(review.screenshotSha256, `${label}.screenshotSha256`, errors);
        if (Array.isArray(target.screenshots) && !target.screenshots.some((shot) => shot.state === review.state && shot.sha256 === review.screenshotSha256)) errors.push(`${label} 未绑定对应状态截图`);
        if (!isObject(review.reviewer) || review.reviewer.verdict !== 'PASS') errors.push(`${label}.reviewer 必须为 PASS`);
        else {
          requireString(review.reviewer.uri, `${label}.reviewer.uri`, errors);
          requireHash(review.reviewer.sha256, `${label}.reviewer.sha256`, errors);
          timeErrors(review.reviewer.reviewedAt, `${label}.reviewer.reviewedAt`, errors);
          if (review.reviewer.state !== review.state) errors.push(`${label}.reviewer state 不匹配`);
          if (review.reviewer.screenshotSha256 !== review.screenshotSha256) errors.push(`${label}.reviewer 未绑定对应截图`);
          if (review.reviewer.consoleErrors !== 0) errors.push(`${label}.reviewer consoleErrors 必须为 0`);
          if (review.reviewer.overflow !== false) errors.push(`${label}.reviewer overflow 必须为 false`);
          if (!Array.isArray(review.reviewer.findings)) errors.push(`${label}.reviewer findings 必须是数组`);
          else if (review.reviewer.findings.some((finding) => ['P0', 'P1'].includes(String(finding?.severity || '').toUpperCase()))) errors.push(`${label}.reviewer PASS 不得携带 P0/P1 finding`);
        }
        if (!isObject(review.mcpVision) || review.mcpVision.verdict !== 'PASS') errors.push(`${label}.mcpVision 必须为 PASS`);
        else {
          requireString(review.mcpVision.uri, `${label}.mcpVision.uri`, errors);
          requireHash(review.mcpVision.sha256, `${label}.mcpVision.sha256`, errors);
          requireString(review.mcpVision.model, `${label}.mcpVision.model`, errors);
          timeErrors(review.mcpVision.generatedAt, `${label}.mcpVision.generatedAt`, errors);
          if (review.mcpVision.screenshotSha256 !== review.screenshotSha256) errors.push(`${label}.mcpVision 截图 hash 不匹配`);
        }
        const reviewSemanticRequired = target.targetId === '32-unavailable' || (!(target.surface === 'teacher' && target.tier === 'baseline') && !guardTarget);
        if (reviewSemanticRequired) {
          if (!isObject(review.semanticGate) || review.semanticGate.verdict !== 'PASS') errors.push(`${label}.semanticGate 必须为 PASS`);
          else {
            requireHash(review.semanticGate.policySha256, `${label}.semanticGate.policySha256`, errors);
            requireString(review.semanticGate.uri, `${label}.semanticGate.uri`, errors);
            requireHash(review.semanticGate.sha256, `${label}.semanticGate.sha256`, errors);
            timeErrors(review.semanticGate.measuredAt, `${label}.semanticGate.measuredAt`, errors);
            if (!Array.isArray(review.semanticGate.elements) || review.semanticGate.elements.length === 0) errors.push(`${label}.semanticGate.elements 不得为空`);
            const reference = review.semanticGate.referenceImage;
            if (!isObject(reference)) errors.push(`${label}.semanticGate.referenceImage 必须是对象`);
            else {
              requireString(reference.designRef, `${label}.semanticGate.referenceImage.designRef`, errors);
              requireHash(reference.designSha256, `${label}.semanticGate.referenceImage.designSha256`, errors);
              requireHash(reference.screenshotSha256, `${label}.semanticGate.referenceImage.screenshotSha256`, errors);
              requireString(reference.uri, `${label}.semanticGate.referenceImage.uri`, errors);
              requireHash(reference.sha256, `${label}.semanticGate.referenceImage.sha256`, errors);
              if (reference.width !== 390 || reference.height !== 844) errors.push(`${label}.semanticGate.referenceImage 尺寸必须为 390×844`);
              if (reference.screenshotSha256 !== review.screenshotSha256) errors.push(`${label}.semanticGate 未绑定该状态截图`);
              if (reference.designSha256 !== target.designSha256) errors.push(`${label}.semanticGate 未绑定目标 design 指纹`);
              if (reference.designRef !== target.designRef) errors.push(`${label}.semanticGate 未绑定目标 designRef`);
              if ((target.screenshots || []).some((shot) => shot.uri === reference.uri)) errors.push(`${label}.semanticGate referenceImage 必须与截图不同源`);
            }
          }
        }
      }
    }
  }

  if (target.targetId === '32-unavailable' && !Array.isArray(target.reviews)) errors.push('32-unavailable 必须提供逐状态 reviews');

  if (!target.semanticGate) {
    if (!(target.surface === 'teacher' && target.tier === 'baseline') && !guardTarget) errors.push('缺少 semanticGate');
  } else {
    if (target.semanticGate.verdict !== 'PASS') errors.push('semanticGate verdict 必须为 PASS');
    requireHash(target.semanticGate.policySha256, 'semanticGate.policySha256', errors);
    requireString(target.semanticGate.uri, 'semanticGate.uri', errors);
    requireHash(target.semanticGate.sha256, 'semanticGate.sha256', errors);
    timeErrors(target.semanticGate.measuredAt, 'semanticGate.measuredAt', errors);
    if (!Array.isArray(target.semanticGate.elements) || target.semanticGate.elements.length === 0) errors.push('semanticGate.elements 至少需要一项');
    if (!isObject(target.semanticGate.referenceImage)) errors.push('semanticGate.referenceImage 必须是对象');
    else {
      requireString(target.semanticGate.referenceImage.designSha256, 'semanticGate.referenceImage.designSha256', errors);
      requireString(target.semanticGate.referenceImage.designRef, 'semanticGate.referenceImage.designRef', errors);
      if (target.semanticGate.referenceImage.designRef !== target.designRef) errors.push('semanticGate reference designRef 与 target 不匹配');
      requireHash(target.semanticGate.referenceImage.designSha256, 'semanticGate.referenceImage.designSha256', errors);
      requireHash(target.semanticGate.referenceImage.screenshotSha256, 'semanticGate.referenceImage.screenshotSha256', errors);
      requireString(target.semanticGate.referenceImage.uri, 'semanticGate.referenceImage.uri', errors);
      requireHash(target.semanticGate.referenceImage.sha256, 'semanticGate.referenceImage.sha256', errors);
      if (target.semanticGate.referenceImage.width !== 390 || target.semanticGate.referenceImage.height !== 844) errors.push('semanticGate.referenceImage 尺寸必须为 390×844');
      if (target.semanticGate.referenceImage.designSha256 !== target.designSha256) errors.push('semanticGate reference designSha256 与 target 不匹配');
      if (!primaryShot || target.semanticGate.referenceImage.screenshotSha256 !== primaryShot.sha256) errors.push('semanticGate reference screenshotSha256 与 default/主状态截图不匹配');
      if (Array.isArray(target.screenshots) && target.screenshots.some((shot) => shot.uri === target.semanticGate.referenceImage.uri)) errors.push('semanticGate referenceImage 必须与截图不同源');
    }
  }

  if (!Array.isArray(target.interactions) || target.interactions.length === 0) {
    errors.push('interactions 至少需要一项真实交互证据');
  } else {
    for (const [index, interaction] of target.interactions.entries()) {
      if (!isObject(interaction)) {
        errors.push(`interactions[${index}] 必须是对象`);
        continue;
      }
      requireString(interaction.action, `interactions[${index}].action`, errors);
      requireString(interaction.evidenceUri, `interactions[${index}].evidenceUri`, errors);
      requireHash(interaction.sha256, `interactions[${index}].sha256`, errors);
      if (interaction.targetId !== target.targetId) errors.push(`interactions[${index}] targetId 不匹配`);
      if (interaction.route !== target.route) errors.push(`interactions[${index}] route 不匹配`);
      if (interaction.buildSha256 !== target.build?.sha256) errors.push(`interactions[${index}] build hash 不匹配`);
      if (!(Array.isArray(target.screenshots) && target.screenshots.some((shot) => shot.sha256 === interaction.screenshotSha256))) errors.push(`interactions[${index}] 未绑定截图`);
      timeErrors(interaction.timestamp, `interactions[${index}].timestamp`, errors);
      if (interaction.ok !== true) errors.push(`interactions[${index}] 必须 ok=true`);
    }
    if (guardTarget && !target.interactions.some((interaction) => interaction?.action === 'redirect')) errors.push('guard target 必须包含 redirect 交互证据');
  }

  const generated = timeErrors(target.generatedAt, 'generatedAt', errors);
  const now = parseTime(context.now || new Date().toISOString());
  if (generated !== null && now !== null) {
    if (generated > now + 5 * 60 * 1000) errors.push('generatedAt 不得晚于当前时间');
    const maxAgeDays = Number.isFinite(context.maxAgeDays) ? context.maxAgeDays : DEFAULT_MAX_AGE_DAYS;
    if (generated < now - maxAgeDays * 24 * 60 * 60 * 1000) errors.push('evidence 已陈旧过期');
    const componentTimes = [
      ['build.createdAt', target.build?.createdAt],
      ...(Array.isArray(target.screenshots) ? target.screenshots : []).map((shot, index) => [`screenshots[${index}].capturedAt`, shot.capturedAt]),
      ['reviewer.reviewedAt', target.reviewer?.reviewedAt],
      ['mcpVision.generatedAt', target.mcpVision?.generatedAt],
      ['semanticGate.measuredAt', target.semanticGate?.measuredAt],
      ...(Array.isArray(target.reviews) ? target.reviews : []).flatMap((review, index) => [[`reviews[${index}].reviewer.reviewedAt`, review.reviewer?.reviewedAt], [`reviews[${index}].mcpVision.generatedAt`, review.mcpVision?.generatedAt], [`reviews[${index}].semanticGate.measuredAt`, review.semanticGate?.measuredAt]]),
      ...(Array.isArray(target.interactions) ? target.interactions : []).map((interaction, index) => [`interactions[${index}].timestamp`, interaction.timestamp]),
    ];
    for (const [label, value] of componentTimes) {
      const time = parseTime(value);
      if (time !== null && time < now - maxAgeDays * 24 * 60 * 60 * 1000) errors.push(`${label} 已陈旧过期`);
    }
    const buildCreated = parseTime(target.build?.createdAt);
    if (buildCreated !== null && generated < buildCreated) errors.push('evidence 不得早于其绑定 build');
    let latestScreenshot = null;
    for (const [index, shot] of (Array.isArray(target.screenshots) ? target.screenshots : []).entries()) {
      const captured = parseTime(shot.capturedAt);
      if (buildCreated !== null && captured !== null && captured < buildCreated) errors.push(`screenshots[${index}] 早于 build`);
      if (generated !== null && captured !== null && generated < captured) errors.push(`screenshots[${index}] 晚于 evidence`);
      if (captured !== null) latestScreenshot = latestScreenshot === null ? captured : Math.max(latestScreenshot, captured);
    }
    // A full copy of the primary review describes that shot only. A separate
    // group report must still postdate every capture. Per-state checks follow.
    const primaryReview = multiScreenshot && primaryShot?.state === 'default' &&
      Array.isArray(target.reviews) && target.reviews.length === target.screenshots.length &&
      target.screenshots.every(shot => target.reviews.some(review =>
        review?.state === shot.state && review?.screenshotSha256 === shot.sha256)) &&
      target.reviews.find(review => review?.state === 'default' && review.screenshotSha256 === primaryShot.sha256);
    const mirrorsPrimary = primaryReview && ['reviewer', 'mcpVision', 'semanticGate']
      .every(key => isDeepStrictEqual(target[key], primaryReview[key]));
    const boundCapture = mirrorsPrimary ? parseTime(primaryShot.capturedAt) : latestScreenshot;
    for (const [label, value] of [
      ['reviewer', target.reviewer?.reviewedAt],
      ['mcpVision', target.mcpVision?.generatedAt],
      ['semanticGate', target.semanticGate?.measuredAt],
    ]) {
      const measured = parseTime(value);
      if (generated !== null && measured !== null && generated < measured) errors.push(`${label} 晚于 evidence`);
      if (boundCapture !== null && measured !== null && measured < boundCapture) errors.push(`${label} 早于其绑定截图`);
    }
    for (const [index, review] of (Array.isArray(target.reviews) ? target.reviews : []).entries()) {
      const shot = (Array.isArray(target.screenshots) ? target.screenshots : []).find((item) => item.state === review.state && item.sha256 === review.screenshotSha256);
      const captured = parseTime(shot?.capturedAt);
      for (const [label, value] of [[`reviews[${index}].reviewer`, review.reviewer?.reviewedAt], [`reviews[${index}].mcpVision`, review.mcpVision?.generatedAt], [`reviews[${index}].semanticGate`, review.semanticGate?.measuredAt]]) {
        const measured = parseTime(value);
        if (captured !== null && measured !== null && measured < captured) errors.push(`${label} 早于其绑定截图`);
        if (generated !== null && measured !== null && measured > generated) errors.push(`${label} 晚于 evidence`);
      }
    }
    for (const [index, interaction] of (Array.isArray(target.interactions) ? target.interactions : []).entries()) {
      const timestamp = parseTime(interaction.timestamp);
      const shot = (Array.isArray(target.screenshots) ? target.screenshots : []).find((item) => item.sha256 === interaction.screenshotSha256);
      const captured = parseTime(shot?.capturedAt);
      if (generated !== null && timestamp !== null && timestamp > generated) errors.push(`interactions[${index}] 晚于 evidence`);
      if (captured !== null && timestamp !== null && timestamp < captured) errors.push(`interactions[${index}] 早于其绑定截图`);
      if (buildCreated !== null && timestamp !== null && timestamp < buildCreated) errors.push(`interactions[${index}] 早于 build`);
    }
  }

  if (context.current) {
    compareCurrent(target.surface, context.current.surface, 'surface', errors);
    for (const field of ['designSha256', 'codeSha256', 'depsSha', 'supportSha256', 'sharedSha256', 'tokenSha256']) {
      compareCurrent(target[field], context.current[field], field, errors);
    }
    compareCurrent(target.build?.sha256, context.current.buildSha256, 'build.sha256', errors);
    compareCurrent(target.build?.commit, context.current.buildCommit, 'build.commit', errors);
    compareCurrent(target.build?.tree, context.current.buildTree, 'build.tree', errors);
    compareCurrent(target.build?.dirty, context.current.buildDirty, 'build.dirty', errors);
    compareCurrent(target.build?.sourceSha256, context.current.buildSourceSha256, 'build.sourceSha256', errors);
    compareCurrent(target.build?.designSourceSha256, context.current.buildDesignSourceSha256, 'build.designSourceSha256', errors);
    compareCurrent(target.build?.createdAt, context.current.buildCreatedAt, 'build.createdAt', errors);
    if (target.semanticGate) compareCurrent(target.semanticGate.policySha256, context.current.policySha256, 'semanticGate.policySha256', errors);
  }

  if (context.current) {
    const boundTimes = [
      context.current.sourceChangedAt,
      context.current.designChangedAt,
      context.current.buildCreatedAt,
      context.current.notBefore,
    ].map(parseTime).filter((time) => time !== null);
    const notBefore = boundTimes.length ? Math.max(...boundTimes) : null;
    if (notBefore !== null) {
      const checks = [
        ['build.createdAt', target.build?.createdAt],
        ...(Array.isArray(target.screenshots) ? target.screenshots : []).map((shot, index) => [`screenshots[${index}].capturedAt`, shot.capturedAt]),
        ['reviewer.reviewedAt', target.reviewer?.reviewedAt],
        ['mcpVision.generatedAt', target.mcpVision?.generatedAt],
        ['semanticGate.measuredAt', target.semanticGate?.measuredAt],
        ['generatedAt', target.generatedAt],
        ...(Array.isArray(target.reviews) ? target.reviews : []).flatMap((review, index) => [[`reviews[${index}].reviewer.reviewedAt`, review.reviewer?.reviewedAt], [`reviews[${index}].mcpVision.generatedAt`, review.mcpVision?.generatedAt], [`reviews[${index}].semanticGate.measuredAt`, review.semanticGate?.measuredAt]]),
        ...(Array.isArray(target.interactions) ? target.interactions : []).map((interaction, index) => [`interactions[${index}].timestamp`, interaction.timestamp]),
      ];
      for (const [label, value] of checks) {
        const time = parseTime(value);
        if (time !== null && time < notBefore) errors.push(`${label} 早于当前 build/design/source 绑定基线`);
      }
    }
  }
  return errors;
}

export function validateManifestHeader(manifest, checkpoint, context = {}) {
  const errors = [];
  if (!isObject(manifest)) return ['evidence manifest 必须是对象'];
  if (manifest.schemaVersion !== EVIDENCE_SCHEMA_VERSION) errors.push(`不支持的 evidence schemaVersion: ${manifest.schemaVersion}`);
  const generated = timeErrors(manifest.generatedAt, 'manifest.generatedAt', errors);
  const now = parseTime(context.now || new Date().toISOString());
  if (generated !== null && now !== null) {
    const maxAgeDays = Number.isFinite(context.maxAgeDays) ? context.maxAgeDays : DEFAULT_MAX_AGE_DAYS;
    if (generated > now + 5 * 60 * 1000) errors.push('manifest.generatedAt 不得晚于当前时间');
    if (generated < now - maxAgeDays * 24 * 60 * 60 * 1000) errors.push('manifest.generatedAt 已陈旧过期');
  }
  const checkpointVerified = parseTime(context.checkpointDocument?.verifiedAt);
  if (generated !== null && checkpointVerified !== null && generated < checkpointVerified) errors.push('manifest.generatedAt 不得早于 checkpoint verifiedAt');
  if (!isObject(manifest.checkpoint)) errors.push('manifest.checkpoint 必须是对象');
  else {
    requireString(manifest.checkpoint.uri, 'manifest.checkpoint.uri', errors);
    requireHash(manifest.checkpoint.sha256, 'manifest.checkpoint.sha256', errors);
    if (checkpoint && (manifest.checkpoint.uri !== checkpoint.uri || manifest.checkpoint.sha256 !== checkpoint.sha256)) {
      errors.push('manifest checkpoint 与当前 Gate checkpoint 不匹配');
    }
  }
  return errors;
}

export function validateEvidenceManifest(manifest, context = {}) {
  if (!isObject(manifest)) return ['evidence manifest 必须是对象'];
  const errors = validateManifestHeader(manifest, context.checkpoint, context);
  if (!Array.isArray(manifest.targets) || manifest.targets.length === 0) errors.push('manifest.targets 至少需要一项');
  else {
    const seen = new Set();
    const manifestGenerated = parseTime(manifest.generatedAt);
    const checkpointVerified = parseTime(context.checkpointDocument?.verifiedAt);
    for (const [index, target] of manifest.targets.entries()) {
      const key = `${target?.targetType || '?'}:${target?.targetId || '?'}`;
      if (seen.has(key)) errors.push(`重复 evidence target: ${key}`);
      seen.add(key);
      const targetGenerated = parseTime(target?.generatedAt);
      if (manifestGenerated !== null && targetGenerated !== null && targetGenerated > manifestGenerated) errors.push(`targets[${index}].generatedAt 晚于 manifest.generatedAt`);
      if (checkpointVerified !== null && targetGenerated !== null && targetGenerated < checkpointVerified) errors.push(`targets[${index}].generatedAt 早于 checkpoint verifiedAt`);
      errors.push(...validateTargetEvidence(target, context).map((error) => `targets[${index}] ${error}`));
    }
  }
  return errors;
}

function repoEvidencePath(root, uri, label = 'evidence manifest') {
  if (typeof uri !== 'string' || !uri.trim()) throw new Error(`${label} URI 为空`);
  if (uri.includes('\0')) throw new Error(`${label} URI 含 NUL`);
  const normalized = uri.replace(/\\/g, '/');
  if (path.isAbsolute(uri) || path.win32.isAbsolute(uri) || normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) throw new Error(`${label} 不得为绝对路径`);
  if (normalized.split('/').includes('..')) throw new Error(`${label} 不得包含 .. 逃逸`);
  const realRoot = fs.realpathSync(root);
  const full = path.resolve(root, ...normalized.split('/'));
  const relative = path.relative(realRoot, full);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error(`${label} 路径逃逸 repo`);
  if (!fs.existsSync(full)) throw new Error(`${label} 不存在: ${uri}`);
  const real = fs.realpathSync(full);
  const realRelative = path.relative(realRoot, real);
  if (realRelative.startsWith('..') || path.isAbsolute(realRelative)) throw new Error(`${label} symlink 逃逸 repo`);
  if (!fs.statSync(real).isFile()) throw new Error(`${label} 不是普通文件`);
  return real;
}

export function validateEvidenceReference({ repoRoot = evidenceRepoRoot, ref, target, current, evidenceRoot = defaultEvidenceRoot(repoRoot), checkpointFile = 'docs/design-evidence/gate-checkpoint.json', now = new Date().toISOString(), allowSyntheticFixture = false }) {
  if (!isObject(ref)) return ['evidence 引用必须是对象'];
  if (!isObject(target)) return ['evidence 验收目标必须是对象'];
  if (!isObject(current)) return ['evidence 当前指纹必须是对象'];
  const errors = [];
  for (const field of ['manifest', 'sha256', 'targetType', 'targetId', 'surface', 'tier', 'route', 'source']) {
    if (typeof ref[field] !== 'string' || !ref[field].trim()) errors.push(`evidence 引用缺少 ${field}`);
  }
  if (!isHash(ref.sha256)) errors.push('evidence 引用 sha256 非法');
  for (const field of ['targetType', 'targetId', 'surface', 'tier', 'route', 'source', 'query']) {
    if (target[field] !== undefined && ref[field] !== target[field]) errors.push(`evidence 引用 ${field} 与验收目标不匹配`);
  }
  if (errors.length) return errors;

  let checkpointPath;
  let checkpoint;
  try {
    checkpointPath = repoEvidencePath(repoRoot, checkpointFile, 'gate checkpoint');
    checkpoint = JSON.parse(fs.readFileSync(checkpointPath, 'utf8'));
  } catch (error) {
    return [`gate checkpoint 不可读: ${error.message}`];
  }
  errors.push(...validateGateCheckpoint(checkpoint, { now }).map((error) => `gate checkpoint: ${error}`));
  if (errors.length) return errors;
  const checkpointRef = { uri: checkpointFile.replace(/\\/g, '/'), sha256: sha256File(checkpointPath) };

  let manifestPath;
  let manifest;
  try {
    manifestPath = repoEvidencePath(repoRoot, ref.manifest, 'evidence manifest');
    if (sha256EvidenceFile(manifestPath) !== ref.sha256) errors.push(`evidence manifest hash 不匹配: ${ref.manifest}`);
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    return [...errors, `evidence manifest 不可读: ${error.message}`];
  }
  errors.push(...validateManifestHeader(manifest, checkpointRef, { now, checkpointDocument: checkpoint }).map((error) => `evidence manifest: ${error}`));
  const matches = (Array.isArray(manifest?.targets) ? manifest.targets : []).filter((item) => item?.targetType === ref.targetType && item?.targetId === ref.targetId);
  if (matches.length !== 1) {
    errors.push(`evidence manifest 必须恰好包含一个目标 ${ref.targetType}:${ref.targetId}`);
    return errors;
  }
  const match = matches[0];
  for (const field of ['targetType', 'targetId', 'surface', 'tier', 'route', 'source', 'query', 'designRef', 'designSha256']) {
    if (target[field] !== undefined && match[field] !== target[field]) errors.push(`evidence target ${field} 与验收目标不匹配`);
  }
  const targetGenerated = Date.parse(match.generatedAt);
  const manifestGenerated = Date.parse(manifest.generatedAt);
  const checkpointVerified = Date.parse(checkpoint.verifiedAt);
  if (Number.isFinite(targetGenerated) && Number.isFinite(manifestGenerated) && targetGenerated > manifestGenerated) errors.push('evidence target.generatedAt 晚于 manifest.generatedAt');
  if (Number.isFinite(targetGenerated) && Number.isFinite(checkpointVerified) && targetGenerated < checkpointVerified) errors.push('evidence target.generatedAt 早于 checkpoint verifiedAt');
  errors.push(...validateTargetEvidence(match, { expected: target, current, checkpoint: checkpointRef, evidenceRoot, now }).map((error) => `evidence target: ${error}`));
  errors.push(...verifyEvidenceFiles(match, evidenceRoot, { allowSyntheticFixture }).map((error) => `evidence 文件: ${error}`));
  return errors;
}

function evidencePath(root, uri) {
  if (typeof uri !== 'string' || !uri.trim()) throw new Error('证据 URI 为空');
  if (uri.includes('\0')) throw new Error('证据 URI 含 NUL');
  const normalized = uri.replace(/\\/g, '/');
  if (path.isAbsolute(uri) || path.win32.isAbsolute(uri) || normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error('证据 URI 不得为绝对路径');
  }
  if (normalized.split('/').includes('..')) throw new Error('证据 URI 不得包含 .. 逃逸');
  const realRoot = fs.realpathSync(root);
  const full = path.resolve(root, ...normalized.split('/'));
  const relative = path.relative(realRoot, full);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('证据路径逃逸 evidence root');
  let cursor = realRoot;
  for (const segment of normalized.split('/')) {
    cursor = path.join(cursor, segment);
    if (!fs.existsSync(cursor)) break;
    const stat = fs.lstatSync(cursor);
    if (stat.isSymbolicLink()) {
      const real = fs.realpathSync(cursor);
      const linkRelative = path.relative(realRoot, real);
      if (linkRelative.startsWith('..') || path.isAbsolute(linkRelative)) throw new Error('证据 symlink 逃逸 evidence root');
    }
  }
  if (!fs.existsSync(full)) throw new Error('证据文件不存在');
  const realFile = fs.realpathSync(full);
  const fileRelative = path.relative(realRoot, realFile);
  if (fileRelative.startsWith('..') || path.isAbsolute(fileRelative)) throw new Error('证据 symlink 逃逸 evidence root');
  return realFile;
}

function verifyFile(root, uri, expectedHash, label, errors) {
  try {
    const file = evidencePath(root, uri);
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size === 0) errors.push(`${label} 文件为空或不是普通文件`);
    const actual = sha256EvidenceFile(file);
    if (actual !== expectedHash) errors.push(`${label} hash 不匹配`);
    return file;
  } catch (error) {
    errors.push(`${label} ${error.message}`);
    return null;
  }
}

function verifyReferenceImage(target, evidenceRoot, errors) {
  const reference = target.semanticGate?.referenceImage;
  if (!reference) return;
  const file = verifyFile(evidenceRoot, reference.uri, reference.sha256, 'semanticGate.referenceImage', errors);
  if (!file) return;
  const dimensions = pngDimensions(file);
  if (!dimensions || dimensions.width !== 390 || dimensions.height !== 844 || reference.width !== 390 || reference.height !== 844) errors.push('semanticGate.referenceImage 尺寸必须为 390×844');
  const shot = (target.screenshots || []).find((item) => item.sha256 === reference.screenshotSha256);
  if (!shot) {
    errors.push('semanticGate.referenceImage 未绑定 target 截图');
    return;
  }
  // Reference provenance is bound by design/screenshot hashes; pixel identity is reviewed by reviewer/vision evidence.
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngDimensions(file) {
  const buffer = fs.readFileSync(file);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(signature)) return null;
  const idat = [];
  let offset = 8;
  let width = null;
  let height = null;
  let bitDepth = null;
  let colorType = null;
  let interlace = null;
  let sawIend = false;
  while (offset < buffer.length) {
    if (offset + 12 > buffer.length) return null;
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buffer.length) return null;
    const expectedCrc = buffer.readUInt32BE(dataEnd);
    if (crc32(buffer.subarray(offset + 4, dataEnd)) !== expectedCrc) return null;
    if (width === null) {
      if (type !== 'IHDR' || length !== 13) return null;
      width = buffer.readUInt32BE(dataStart);
      height = buffer.readUInt32BE(dataStart + 4);
      bitDepth = buffer[dataStart + 8];
      colorType = buffer[dataStart + 9];
      interlace = buffer[dataStart + 12];
      if (buffer[dataStart + 10] !== 0 || buffer[dataStart + 11] !== 0 || !width || !height) return null;
    } else if (type === 'IHDR') return null;
    if (type === 'IDAT') idat.push(buffer.subarray(dataStart, dataEnd));
    if (type === 'IEND') {
      if (length !== 0 || dataEnd + 4 !== buffer.length) return null;
      sawIend = true;
      break;
    }
    offset = dataEnd + 4;
  }
  if (!sawIend || !idat.length) return null;
  try {
    const raw = zlib.inflateSync(Buffer.concat(idat));
    if (!raw.length) return null;
    const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
    if (!channels || ![0, 1].includes(interlace)) return null;
    const passes = interlace === 0
      ? [[0, 0, 1, 1]]
      : [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
    const rowOffsets = [];
    let expectedLength = 0;
    for (const [x0, y0, dx, dy] of passes) {
      const passWidth = width > x0 ? Math.ceil((width - x0) / dx) : 0;
      const passHeight = height > y0 ? Math.ceil((height - y0) / dy) : 0;
      if (!passWidth || !passHeight) continue;
      const rowBytes = Math.ceil(passWidth * channels * bitDepth / 8);
      for (let row = 0; row < passHeight; row += 1) rowOffsets.push(expectedLength + row * (rowBytes + 1));
      expectedLength += passHeight * (rowBytes + 1);
    }
    if (raw.length !== expectedLength) return null;
    for (const offset of rowOffsets) if (raw[offset] > 4) return null;
  } catch {
    return null;
  }
  return { width, height };
}

function verifyJsonVerdict(file, label, expected, errors, { allowSyntheticFixture = false } = {}) {
  if (!file) return;
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (value.synthetic === true && !allowSyntheticFixture) errors.push(`${label} synthetic 证据不得进入生产 accept/final`);
    const kind = label.split('.').pop();
    if (value.verdict !== 'PASS') errors.push(`${label} 文件内 verdict 必须为 PASS`);
    if (kind === 'reviewer') {
      if (!Array.isArray(value.findings)) errors.push('reviewer 文件缺少 findings 数组');
      else {
        if (value.findings.some((finding) => ['P0', 'P1'].includes(String(finding?.severity || '').toUpperCase()))) errors.push('reviewer 文件包含 P0/P1 finding');
        if (JSON.stringify(value.findings) !== JSON.stringify(expected?.findings || [])) errors.push('reviewer 文件 findings 与 manifest 不一致');
      }
      if (value.consoleErrors !== 0) errors.push('reviewer 文件 consoleErrors 必须为 0');
      if (value.overflow !== false) errors.push('reviewer 文件 overflow 必须为 false');
      if (value.reviewedAt !== expected?.reviewedAt) errors.push('reviewer 文件 reviewedAt 与 manifest 不匹配');
      if (value.state !== expected?.state) errors.push('reviewer 文件 state 与 manifest 不匹配');
      if (value.screenshotSha256 !== expected?.screenshotSha256) errors.push('reviewer 文件 screenshotSha256 与 manifest 不匹配');
    }
    if (kind === 'mcpVision') {
      checkVisualFile(value, expected, errors);
      if (value.screenshotSha256 !== expected?.screenshotSha256) errors.push('mcpVision 文件 screenshotSha256 与 manifest/截图不匹配');
      if (value.generatedAt !== expected?.generatedAt) errors.push('mcpVision 文件 generatedAt 与 manifest 不匹配');
      if (value.model !== expected?.model) errors.push('mcpVision 文件 model 与 manifest 不匹配');
      if (value.state !== expected?.state) errors.push('mcpVision 文件 state 与 manifest 不匹配');
    }
    if (kind === 'semanticGate') {
      if (value.ok !== true) errors.push('semanticGate 文件真实结论 ok 必须为 true');
      if (!Array.isArray(value.findings)) errors.push('semanticGate 文件缺少 findings 数组');
      else if (value.findings.some((finding) => ['BLOCKING', 'P0', 'P1'].includes(String(finding?.severity || '').toUpperCase()))) errors.push('semanticGate 文件包含 blocking/P0/P1 finding');
      if (value.policySha256 !== expected?.policySha256) errors.push('semanticGate 文件 policySha256 与 manifest 不匹配');
      if (value.measuredAt !== expected?.measuredAt) errors.push('semanticGate 文件 measuredAt 与 manifest 不匹配');
      if (JSON.stringify(value.elements) !== JSON.stringify(expected?.elements)) errors.push('semanticGate 文件 elements/computed 与 manifest 不一致');
      if (JSON.stringify(value.referenceImage) !== JSON.stringify(expected?.referenceImage)) errors.push('semanticGate 文件 referenceImage 与 manifest 不一致');
      try {
        const surface = expected?.surface || 'parent';
        const policyFile = path.join(evidenceRepoRoot, `docs/design-evidence/semantic-policy${surface === 'teacher' ? '-teacher' : ''}.json`);
        const policy = JSON.parse(fs.readFileSync(policyFile, 'utf8'));
        const tokens = JSON.parse(fs.readFileSync(path.join(evidenceRepoRoot, 'shared-design-tokens/tokens.json'), 'utf8'));
        if (sha256File(policyFile) !== expected?.policySha256) errors.push('semanticGate 当前 policy hash 与 manifest 不匹配');
        const result = evaluateResolvedStyles({ elements: value.elements, policy, tokens, referenceImage: value.referenceImage, designSha256: value.referenceImage?.designSha256, screenshotSha256: value.referenceImage?.screenshotSha256 });
        if (!result.ok) errors.push(`semanticGate evaluator 失败: ${result.findings.map((finding) => finding.message).join('；')}`);
      } catch (error) {
        errors.push(`semanticGate evaluator 无法运行: ${error.message}`);
      }
    }
  } catch (error) {
    errors.push(`${label} 文件不是有效 JSON: ${error.message}`);
  }
}

export function verifyEvidenceFiles(target, evidenceRoot, { allowSyntheticFixture = false } = {}) {
  const errors = [];
  if (!target || typeof target !== 'object') return ['evidence target 必须是对象'];
  target = bindVisualReviews(target, errors);
  if (!evidenceRoot || !fs.existsSync(evidenceRoot)) return ['DESIGN_EVIDENCE_ROOT 不存在'];
  for (const [index, shot] of (Array.isArray(target.screenshots) ? target.screenshots : []).entries()) {
    const file = verifyFile(evidenceRoot, shot.uri, shot.sha256, `screenshots[${index}]`, errors);
    if (file) {
      const dimensions = pngDimensions(file);
      if (!dimensions || dimensions.width !== 390 || dimensions.height !== 844) errors.push(`screenshots[${index}] PNG 尺寸必须为 390×844`);
    }
  }
  const reviewerFile = verifyFile(evidenceRoot, target.reviewer?.uri, target.reviewer?.sha256, 'reviewer', errors);
  const visionFile = verifyFile(evidenceRoot, target.mcpVision?.uri, target.mcpVision?.sha256, 'mcpVision', errors);
  const semanticFile = target.semanticGate ? verifyFile(evidenceRoot, target.semanticGate?.uri, target.semanticGate?.sha256, 'semanticGate', errors) : null;
  verifyJsonVerdict(reviewerFile, 'reviewer', target.reviewer, errors, { allowSyntheticFixture });
  verifyJsonVerdict(visionFile, 'mcpVision', target.mcpVision, errors, { allowSyntheticFixture });
  if (semanticFile) verifyJsonVerdict(semanticFile, 'semanticGate', { ...target.semanticGate, surface: target.surface }, errors, { allowSyntheticFixture });
  verifyReferenceImage(target, evidenceRoot, errors);
  for (const [index, review] of (Array.isArray(target.reviews) ? target.reviews : []).entries()) {
    const reviewerFile = verifyFile(evidenceRoot, review.reviewer?.uri, review.reviewer?.sha256, `reviews[${index}].reviewer`, errors);
    const visionFile = verifyFile(evidenceRoot, review.mcpVision?.uri, review.mcpVision?.sha256, `reviews[${index}].mcpVision`, errors);
    verifyJsonVerdict(reviewerFile, `reviews[${index}].reviewer`, review.reviewer, errors, { allowSyntheticFixture });
    verifyJsonVerdict(visionFile, `reviews[${index}].mcpVision`, review.mcpVision, errors, { allowSyntheticFixture });
    if (review.semanticGate) {
      const semanticFile = verifyFile(evidenceRoot, review.semanticGate.uri, review.semanticGate.sha256, `reviews[${index}].semanticGate`, errors);
      verifyJsonVerdict(semanticFile, `reviews[${index}].semanticGate`, { ...review.semanticGate, surface: target.surface }, errors, { allowSyntheticFixture });
      const shot = (target.screenshots || []).find((item) => item.state === review.state && item.sha256 === review.screenshotSha256);
      verifyReferenceImage({ semanticGate: review.semanticGate, screenshots: shot ? [shot] : [] }, evidenceRoot, errors);
    }
  }
  for (const [index, interaction] of (Array.isArray(target.interactions) ? target.interactions : []).entries()) {
    const file = verifyFile(evidenceRoot, interaction.evidenceUri, interaction.sha256, `interactions[${index}]`, errors);
    if (file) {
      try {
        const value = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (value.synthetic === true && !allowSyntheticFixture) errors.push(`interactions[${index}] synthetic 证据不得进入生产 accept/final`);
        if (value.ok !== true) errors.push(`interactions[${index}] raw ok 必须为 true`);
        if (value.action !== interaction.action) errors.push(`interactions[${index}] raw action 与 manifest 不一致`);
        for (const field of ['targetId', 'route', 'buildSha256', 'screenshotSha256', 'timestamp']) {
          if (value[field] !== interaction[field]) errors.push(`interactions[${index}] raw ${field} 与 manifest 不一致`);
        }
      } catch (error) {
        errors.push(`interactions[${index}] raw 不是有效 JSON: ${error.message}`);
      }
    }
  }
  return errors;
}

export function validateGateCheckpoint(checkpoint, context = {}) {
  const errors = [];
  if (!isObject(checkpoint)) return ['gate checkpoint 必须是对象'];
  if (checkpoint.schemaVersion !== EVIDENCE_SCHEMA_VERSION) errors.push(`不支持的 checkpoint schemaVersion: ${checkpoint.schemaVersion}`);
  requireString(checkpoint.integrationBranch, 'integrationBranch', errors);
  const verified = timeErrors(checkpoint.verifiedAt, 'verifiedAt', errors);
  if (!isObject(checkpoint.decisionSnapshot)) errors.push('decisionSnapshot 必须是对象');
  else {
    requireString(checkpoint.decisionSnapshot.uri, 'decisionSnapshot.uri', errors);
    requireHash(checkpoint.decisionSnapshot.sha256, 'decisionSnapshot.sha256', errors);
    requireHash(checkpoint.decisionSnapshot.issueBodySha256, 'decisionSnapshot.issueBodySha256', errors);
    requireString(checkpoint.decisionSnapshot.content, 'decisionSnapshot.content', errors);
    if (typeof checkpoint.decisionSnapshot.content === 'string') {
      const contentHash = sha256Buffer(Buffer.from(checkpoint.decisionSnapshot.content));
      if (contentHash !== checkpoint.decisionSnapshot.sha256) errors.push('decisionSnapshot 内容 hash 不匹配');
      if (contentHash !== checkpoint.decisionSnapshot.issueBodySha256) errors.push('decisionSnapshot.issueBodySha256 与嵌入批准内容不匹配');
      const liveBody = context.liveIssueBody ?? context.issueBody;
      if (liveBody !== undefined && sha256Buffer(Buffer.from(String(liveBody))) !== checkpoint.decisionSnapshot.issueBodySha256) errors.push('decisionSnapshot.issueBodySha256 与 live 批准内容不匹配');
    }
  }
  if (!Array.isArray(checkpoint.gates) || checkpoint.gates.length !== 12) errors.push('checkpoint 必须包含 H01–H12 共 12 项');
  else {
    const seen = new Set();
    const seenIssues = new Set();
    for (const [index, gate] of checkpoint.gates.entries()) {
      const expectedTicket = `H${String(index + 1).padStart(2, '0')}`;
      const expectedIssue = 291 + index;
      if (!isObject(gate)) {
        errors.push(`gates[${index}] 必须是对象`);
        continue;
      }
      if (gate.ticket !== expectedTicket || gate.gate !== `G${index + 1}`) errors.push(`gates[${index}] 必须为 ${expectedTicket}/G${index + 1}`);
      if (seen.has(gate.ticket)) errors.push(`重复 gate ticket: ${gate.ticket}`);
      seen.add(gate.ticket);
      if (gate.state !== 'CLOSED') errors.push(`${gate.ticket || expectedTicket} 必须为 CLOSED`);
      if (!Number.isInteger(gate.issue) || gate.issue <= 0) errors.push(`${gate.ticket || expectedTicket} 缺少 issue 编号`);
      if (gate.issue !== expectedIssue) errors.push(`${expectedTicket} 必须映射 issue #${expectedIssue}，当前 #${gate.issue}`);
      if (seenIssues.has(gate.issue)) errors.push(`重复 gate issue: ${gate.issue}`);
      seenIssues.add(gate.issue);
      requireString(gate.url, `${gate.ticket || expectedTicket}.url`, errors);
      if (gate.url !== `https://github.com/yuanhaisu/kindergarten/issues/${gate.issue}`) errors.push(`${gate.ticket || expectedTicket} issue URL 与编号不匹配`);
      const closed = timeErrors(gate.closedAt, `${gate.ticket || expectedTicket}.closedAt`, errors);
      if (closed !== null && verified !== null && closed > verified) errors.push(`${gate.ticket || expectedTicket}.closedAt 晚于 checkpoint verifiedAt`);
      if (!Array.isArray(gate.approvalEvidence) || gate.approvalEvidence.length === 0) {
        errors.push(`${gate.ticket || expectedTicket} 缺少 approvalEvidence`);
      } else {
        for (const evidence of gate.approvalEvidence) {
          if (!isObject(evidence)) errors.push(`${gate.ticket || expectedTicket} approvalEvidence 必须是对象`);
          else {
            requireString(evidence.uri, `${gate.ticket || expectedTicket} approval uri`, errors);
            if (evidence.uri !== gate.url) errors.push(`${gate.ticket || expectedTicket} approval URI 与 gate issue 不匹配`);
            requireHash(evidence.sha256, `${gate.ticket || expectedTicket} approval sha256`, errors);
            requireString(evidence.content, `${gate.ticket || expectedTicket} approval content`, errors);
            if (typeof evidence.content === 'string') {
              if (sha256Text(evidence.content) !== evidence.sha256) errors.push(`${gate.ticket || expectedTicket} approval 内容 hash 不匹配`);
              if (!/^## Decision/m.test(evidence.content) || !/^## Approval/m.test(evidence.content)) errors.push(`${gate.ticket || expectedTicket} approval 缺少 Decision/Approval 内容`);
              if (!/- \[x\]\s*用户于\s+\d{4}-\d{2}-\d{2}\s+明确选择本决策/.test(evidence.content)) errors.push(`${gate.ticket || expectedTicket} approval 缺少用户批准标记`);
            }
          }
        }
      }
    }
  }
  const now = parseTime(context.now || new Date().toISOString());
  if (verified !== null && now !== null && verified > now) errors.push('checkpoint verifiedAt 不得晚于当前时间');
  return errors;
}

export function validateGuardContract(contract, root = evidenceRepoRoot) {
  const errors = [];
  const { contractSha256, ...payload } = contract || {};
  if (!/^[a-f0-9]{64}$/.test(contractSha256 || '') || sha256Text(JSON.stringify(payload)) !== contractSha256) errors.push('guard contract 内容 hash 不匹配');
  try {
    const designFile = evidencePath(root, contract.designRef);
    if (sha256File(designFile) !== contract.designSha256) errors.push('guard design 文件 hash 不匹配');
  } catch (error) {
    errors.push(`guard design 文件不可读: ${error.message}`);
  }
  if (!Array.isArray(contract?.guards) || contract.guards.length !== 5) errors.push('guard contract 必须包含 5 个 guard');
  const ids = (contract?.guards || []).map((guard) => guard.targetId);
  if (new Set(ids).size !== ids.length) errors.push('guard contract targetId 重复');
  const expectedIds = ['14-growth-report:hidden-guard', '23-tasks-wall:hidden-guard', '24-points:hidden-guard', '28-feedback:hidden-guard', '07-notice-detail:signup-guard'].sort();
  if (JSON.stringify([...ids].sort()) !== JSON.stringify(expectedIds)) errors.push('guard contract 必须完整覆盖 4 hidden + 1 signup 目标集合');
  return errors;
}

export function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function validateManifestFiles(manifest, context = {}) {
  const errors = validateEvidenceManifest(manifest, context);
  for (const target of manifest?.targets || []) errors.push(...verifyEvidenceFiles(target, context.evidenceRoot, { allowSyntheticFixture: context.allowSyntheticFixture === true }));
  return errors;
}

function main() {
  const argv = process.argv.slice(2);
  const valueFlag = (name, fallback) => {
    const index = argv.indexOf(name);
    return index >= 0 ? argv[index + 1] : fallback;
  };
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const checkpointRelative = valueFlag('--checkpoint', 'docs/design-evidence/gate-checkpoint.json');
  const manifestRelative = valueFlag('--manifest', 'docs/design-evidence/manifest.json');
  const evidenceRoot = path.resolve(repoRoot, process.env.DESIGN_EVIDENCE_ROOT || defaultEvidenceRoot(repoRoot));
  try {
    const checkpointFile = evidencePath(repoRoot, checkpointRelative);
    const manifestFile = evidencePath(repoRoot, manifestRelative);
    const checkpoint = readJson(checkpointFile);
    const checkpointErrors = validateGateCheckpoint(checkpoint);
    if (checkpointErrors.length) throw new Error(`Gate checkpoint 无效:\n- ${checkpointErrors.join('\n- ')}`);
    const manifest = readJson(manifestFile);
    const errors = validateManifestFiles(manifest, {
      evidenceRoot,
      checkpoint: { uri: path.relative(repoRoot, checkpointFile).split(path.sep).join('/'), sha256: sha256File(checkpointFile) },
      checkpointDocument: checkpoint,
    });
    if (errors.length) throw new Error(`Evidence 校验失败:\n- ${errors.join('\n- ')}`);
    console.log(`[design-evidence] 通过：${manifest.targets.length} 个 target`);
  } catch (error) {
    console.error(`[design-evidence] ${error.message}`);
    process.exitCode = 1;
  }
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (invokedDirectly) main();
