#!/usr/bin/env node
/**
 * Teacher production DNA lock (#290 / #303).
 *
 * Only the eight approved v1 design faces can become DNA accepted. Baseline
 * faces are functional-only and NO_DNA routes are follow-up records; neither can
 * inflate the DNA completion count.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { depsSha } from './design-sync.mjs';
import { collectDesignSources } from './design-source-graph.mjs';
import {
  buildEvidence,
  defaultEvidenceRoot,
  directoryFingerprint,
  sharedFingerprint,
  tokenFingerprint,
  latestGitTimestamp,
  stableChangedAt,
  semanticPolicyFingerprint,
  sha256File,
  sha256EvidenceFile,
  sha256Text,
  validateBuildTarget,
  validateEvidenceReference,
} from './design-evidence.mjs';
import inventory from '../docs/design-previews/2026-11-19-teacher-dna-validation/_shared/production-inventory.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const designRoot = path.join(repoRoot, 'docs/design-previews/2026-11-19-teacher-dna-validation');
const inventoryFile = path.join(designRoot, '_shared/production-inventory.mjs');
const contractFile = path.join(designRoot, '_shared/production-inventory.contract.json');
const lockFile = path.join(designRoot, 'teacher-dna.lock.json');
const checkpointFile = path.join(repoRoot, 'docs/design-evidence/gate-checkpoint.json');
const testOnlySyntheticFixture = process.env.NODE_ENV === 'test' && process.argv.includes('--test-only-synthetic-fixture');
const SHARED_DESIGN_FILES = ['_shared/fonts.css', '_shared/teacher-dna.css', '_shared/teacher-dna.js'];
const TEXT_EXTENSIONS = new Set(['.vue', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '.css', '.scss', '.html', '.md', '.txt', '.csv', '.conf', '.ini', '.yaml', '.yml', '.xml', '.svg']);

function fail(message, code = 1) {
  console.error(`[teacher-dna] ${message}`);
  process.exit(code);
}

function rel(file) {
  return path.relative(repoRoot, file).split(path.sep).join('/');
}

function resolveRepoSource(source) {
  if (typeof source !== 'string' || !source.trim()) fail('source 必须是非空路径');
  const full = path.resolve(repoRoot, source);
  const relative = path.relative(repoRoot, full);
  if (relative.startsWith('..') || path.isAbsolute(relative)) fail(`source 不得位于 repo 外: ${source}`);
  if (!fs.existsSync(full)) fail(`source 不存在: ${source}`);
  const real = fs.realpathSync(full);
  const realRelative = path.relative(fs.realpathSync(repoRoot), real);
  if (realRelative.startsWith('..') || path.isAbsolute(realRelative)) fail(`source symlink 逃逸 repo: ${source}`);
  if (!fs.statSync(real).isFile()) fail(`source 不是普通文件: ${source}`);
  return real;
}

function resolveRepoManifest(file, label = 'evidence manifest') {
  const full = path.resolve(repoRoot, file);
  const relative = path.relative(repoRoot, full);
  if (relative.startsWith('..') || path.isAbsolute(relative)) fail(`${label} 不得位于 repo 外: ${file}`);
  let cursor = full;
  while (true) {
    try {
      fs.lstatSync(cursor);
      break;
    } catch (error) {
      if (error.code !== 'ENOENT') fail(`${label} 路径不可读: ${file}`);
      const parent = path.dirname(cursor);
      if (parent === cursor) fail(`${label} 路径不存在: ${file}`);
      cursor = parent;
    }
  }
  let realAncestor;
  try {
    realAncestor = fs.realpathSync(cursor);
  } catch (error) {
    fail(`${label} symlink 不可解析: ${file}`);
  }
  const realRelative = path.relative(fs.realpathSync(repoRoot), realAncestor);
  if (realRelative.startsWith('..') || path.isAbsolute(realRelative)) fail(`${label} symlink 逃逸 repo: ${file}`);
  return full;
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    fail(`无法读取 ${rel(file)}: ${error.message}`, 2);
  }
}

function writeJson(file, value) {
  fs.writeFileSync(resolveRepoManifest(rel(file), 'DNA lock'), `${JSON.stringify(value, null, 2)}\n`);
}

function sortObject(value) {
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)));
}

function sourceFor(route) {
  return `teacher/src/${route}.vue`;
}

function hashPaths(files) {
  const hash = crypto.createHash('sha256');
  for (const file of [...new Set(files)].sort()) {
    if (!fs.existsSync(file)) throw new Error(`必需文件缺失: ${rel(file)}`);
    hash.update(rel(file));
    hash.update('\0');
    let content = fs.readFileSync(file);
    if (TEXT_EXTENSIONS.has(path.extname(file).toLowerCase())) {
      let text = content.toString('utf8').replace(/\r\n/g, '\n');
      if (file.endsWith('.scss')) text = text.replace(/^\/\/ Generated on .*$/m, '// Generated on <stable>');
      content = Buffer.from(text);
    }
    hash.update(content);
    hash.update('\n');
  }
  return hash.digest('hex');
}

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walkFiles(full));
    else if (entry.isFile()) files.push(full);
  }
  return files;
}

export function validateInventoryShape(value = inventory) {
  const errors = [];
  const v1Routes = new Set(value.v1Faces.map((item) => item.route));
  const baselineRoutes = new Set(value.baselineFaces.map((item) => item.route));
  const allRoutes = [...v1Routes, ...baselineRoutes, ...value.noDnaRoutes];
  if (value.v1Faces.length !== value.expected.v1Faces) errors.push('v1 design-face 数量漂移');
  if (v1Routes.size !== value.expected.v1Routes) errors.push('v1 route 数量漂移');
  if (value.baselineFaces.length !== value.expected.baselineFaces) errors.push('baseline design-face 数量漂移');
  if (baselineRoutes.size !== value.expected.baselineRoutes) errors.push('baseline route 数量漂移');
  if (value.noDnaRoutes.length !== value.expected.noDnaRoutes) errors.push('NO_DNA route 数量漂移');
  if (allRoutes.length !== value.expected.routes || new Set(allRoutes).size !== value.expected.routes) errors.push('生产 route 必须恰好 25 条且不重叠');
  return errors;
}

export function validateInventoryEntries(value, contract) {
  const errors = [];
  if (!contract || contract.schemaVersion !== 1) return ['production inventory contract schemaVersion 不支持'];
  if (JSON.stringify(value.expected) !== JSON.stringify(contract.expected)) errors.push('production inventory expected 与批准契约不匹配');
  for (const field of ['v1Faces', 'baselineFaces']) {
    const actual = [...(value[field] || [])].sort((a, b) => String(a.face).localeCompare(String(b.face)));
    const approved = [...(contract[field] || [])].sort((a, b) => String(a.face).localeCompare(String(b.face)));
    if (JSON.stringify(actual) !== JSON.stringify(approved)) errors.push(`production inventory ${field} 身份/route/source/tier/design-face 集合与批准契约不匹配`);
  }
  const actualNoDna = [...(value.noDnaRoutes || [])].sort();
  const approvedNoDna = [...(contract.noDnaRoutes || [])].sort();
  if (JSON.stringify(actualNoDna) !== JSON.stringify(approvedNoDna)) errors.push('production inventory noDnaRoutes 身份/route/source/tier/design-face 集合与批准契约不匹配');
  return errors;
}

export function validateInventoryContract(value = inventory, contract = readJson(contractFile), inventorySha256 = sha256File(inventoryFile)) {
  const errors = validateInventoryEntries(value, contract);
  if (inventorySha256 !== contract.inventorySha256) errors.push('production inventory 文件 hash 与批准契约不匹配');
  return errors;
}

export function loadInventory() {
  const errors = [...validateInventoryShape(inventory), ...validateInventoryContract()];
  if (errors.length) fail(`生产 inventory 无效: ${errors.join('；')}`);
  return inventory;
}

function designSha(face) {
  const dir = path.join(designRoot, face.designDir);
  let linked;
  try {
    linked = collectDesignSources({ repoRoot, designRoot, entryFile: path.join(dir, 'index.html') });
  } catch (error) {
    fail(error.message);
  }
  const shared = SHARED_DESIGN_FILES.map((file) => sha256File(path.join(designRoot, file)));
  return sha256Text(`${directoryFingerprint(repoRoot, dir)}:${hashPaths(linked)}:${shared.join(':')}`);
}

function supportFingerprint() {
  const required = [
    path.join(repoRoot, 'teacher/src/pages.json'),
    path.join(repoRoot, 'teacher/src/App.vue'),
    path.join(repoRoot, 'teacher/src/components/BottomNav.vue'),
  ];
  for (const file of required) if (!fs.existsSync(file)) fail(`老师 DNA 底座必需文件缺失: ${rel(file)}`);
  return hashPaths([
    ...required,
    ...walkFiles(path.join(repoRoot, 'teacher/src/static/icons/dna')),
  ]);
}

export function faceEvidenceFingerprints(route, { targetId, designSha256, allowUnstamped = false, requireSemanticPolicy = true, allowSyntheticFixture = false } = {}) {
  if (!targetId) throw new Error('faceEvidenceFingerprints 必须提供 targetId');
  const source = sourceFor(route);
  const absolute = resolveRepoSource(source);
  const build = buildEvidence(repoRoot, 'teacher', { allowSyntheticFixture });
  const current = {
    codeSha256: sha256File(absolute),
    depsSha: depsSha({ surface: 'teacher', path: source }),
    designSha256,
    supportSha256: supportFingerprint(),
    sharedSha256: sharedFingerprint(repoRoot, 'teacher'),
    tokenSha256: tokenFingerprint(repoRoot, 'teacher'),
  };
  if (!allowUnstamped) validateBuildTarget(build, targetId, current);
  return {
    ...current,
    policySha256: requireSemanticPolicy ? semanticPolicyFingerprint(repoRoot, 'teacher') : null,
    surface: 'teacher',
    sourceChangedAt: stableChangedAt(latestGitTimestamp(repoRoot, [absolute], { allowSyntheticFixture }), build.createdAt),
    buildSha256: build.sha256,
    buildCommit: build.commit,
    buildTree: build.tree,
    buildDirty: build.dirty,
    buildSourceSha256: build.sourceSha256,
    buildDesignSourceSha256: build.designSourceSha256,
    buildCreatedAt: build.createdAt,
    commit: build.commit,
  };
}

export async function buildEntries() {
  loadInventory();
  const v1 = {};
  for (const face of inventory.v1Faces) {
    const source = sourceFor(face.route);
    resolveRepoSource(source);
    v1[face.face] = {
      face: face.face,
      route: face.route,
      source,
      designDir: face.designDir,
      tier: 'v1',
      status: 'pending',
      designSha256: designSha(face),
      codeSha256: null,
      depsSha: null,
      reviewedAt: null,
      reason: '',
    };
  }
  const baseline = {};
  for (const face of inventory.baselineFaces) {
    const source = sourceFor(face.route);
    resolveRepoSource(source);
    baseline[face.face] = {
      face: face.face,
      route: face.route,
      source,
      designDir: face.designDir,
      tier: 'baseline',
      status: 'functional-pending',
      designSha256: designSha(face),
      reviewedAt: null,
      reason: '',
    };
  }
  const noDna = {};
  for (const route of inventory.noDnaRoutes) {
    const source = sourceFor(route);
    resolveRepoSource(source);
    noDna[route] = { route, source, tier: 'no-dna', status: 'follow-up' };
  }
  return {
    inventorySha256: sha256File(inventoryFile),
    expected: inventory.expected,
    v1: sortObject(v1),
    baseline: sortObject(baseline),
    noDna: sortObject(noDna),
  };
}

export function loadLock() {
  if (!fs.existsSync(lockFile)) return null;
  return readJson(resolveRepoManifest(rel(lockFile), 'DNA lock'));
}

function commandSync(entries) {
  const previous = loadLock();
  const currentSupport = supportFingerprint();
  const currentShared = sharedFingerprint(repoRoot, 'teacher');
  const currentToken = tokenFingerprint(repoRoot, 'teacher');
  const baseChanged = previous && (previous.support?.sha256 !== currentSupport || previous.shared?.sha256 !== currentShared || previous.token?.sha256 !== currentToken);
  const v1 = {};
  for (const [face, current] of Object.entries(entries.v1)) {
    const saved = previous?.v1?.[face];
    const reopened = saved && (saved.designSha256 !== current.designSha256 || baseChanged) && saved.status === 'accepted';
    const metadata = { face: current.face, route: current.route, source: current.source, designDir: current.designDir, tier: current.tier, designSha256: current.designSha256 };
    v1[face] = saved ? {
      ...saved,
      ...metadata,
      status: reopened ? 'pending' : saved.status,
      ...(reopened ? { codeSha256: null, depsSha: null, supportSha256: null, sharedSha256: null, tokenSha256: null, reviewedAt: null, reason: '设计源或共享底座变化，需重新验收' } : {}),
    } : current;
    if (reopened) delete v1[face].evidence;
  }
  const baseline = {};
  for (const [face, current] of Object.entries(entries.baseline)) {
    const saved = previous?.baseline?.[face];
    const reopened = saved && (saved.designSha256 !== current.designSha256 || baseChanged) && saved.status === 'functional-pass';
    const metadata = { face: current.face, route: current.route, source: current.source, designDir: current.designDir, tier: current.tier, designSha256: current.designSha256 };
    baseline[face] = saved ? {
      ...saved,
      ...metadata,
      status: reopened ? 'functional-pending' : saved.status,
      ...(reopened ? { codeSha256: null, depsSha: null, supportSha256: null, sharedSha256: null, tokenSha256: null, reviewedAt: null, reason: '设计源或共享底座变化，需重新功能验收' } : {}),
    } : current;
    if (reopened) delete baseline[face].evidence;
  }
  const noDna = {};
  for (const [route, current] of Object.entries(entries.noDna)) {
    noDna[route] = previous?.noDna?.[route] ? { ...previous.noDna[route], ...current } : current;
  }
  writeJson(lockFile, {
    version: 1,
    hashVersion: 2,
    baseline: 'teacher DNA v1 production inventory',
    inventorySha256: entries.inventorySha256,
    expected: entries.expected,
    support: { sha256: currentSupport },
    shared: { sha256: currentShared },
    token: { sha256: currentToken },
    v1: sortObject(v1),
    baseline: sortObject(baseline),
    noDna: sortObject(noDna),
  });
  console.log('[teacher-dna] 已同步 6 v1 routes / 8 faces + 5 baseline routes / 7 faces + 14 NO_DNA routes');
}

function savedEvidenceErrors(saved, current, evidenceRoot) {
  const errors = [];
  if (!saved.reviewedAt || !saved.reason) errors.push('缺少复核日期或理由');
  if (!saved.evidence || saved.evidence.targetType !== 'design-surface' || saved.evidence.targetId !== current.face || !saved.evidence.manifest || !saved.evidence.sha256) {
    errors.push('缺少完整 design-surface evidence 绑定');
  }
  if (!saved.codeSha256 || !saved.depsSha) errors.push('缺少 code/deps 指纹');
  if (errors.length) return errors;
  try {
    const fingerprints = faceEvidenceFingerprints(current.route, { targetId: current.face, designSha256: current.designSha256, requireSemanticPolicy: current.tier !== 'baseline', allowSyntheticFixture: testOnlySyntheticFixture });
    for (const field of ['codeSha256', 'depsSha', 'supportSha256', 'sharedSha256', 'tokenSha256']) {
      if (saved[field] !== fingerprints[field]) errors.push(`${field} 与当前基线不匹配`);
    }
    const target = {
      targetType: 'design-surface',
      targetId: current.face,
      surface: 'teacher',
      tier: current.tier,
      route: current.route,
      source: current.source,
      query: null,
      designRef: rel(path.join(designRoot, current.designDir)),
      designSha256: current.designSha256,
    };
    const root = path.resolve(repoRoot, evidenceRoot || process.env.DESIGN_EVIDENCE_ROOT || defaultEvidenceRoot(repoRoot));
    errors.push(...validateEvidenceReference({ repoRoot, ref: saved.evidence, target, current: fingerprints, evidenceRoot: root, checkpointFile: rel(checkpointFile), allowSyntheticFixture: testOnlySyntheticFixture }));
  } catch (error) {
    errors.push(`evidence 校验无法运行: ${error.message}`);
  }
  return errors;
}

export function commandCheck(entries, evidenceRoot = '', review) {
  const lock = loadLock();
  if (!lock) fail('缺少 teacher-dna.lock.json → 运行 npm run design:teacher-dna:sync');
  const errors = [];
  if (lock.version !== 1) errors.push('lock version 不支持');
  if (lock.hashVersion !== 2) errors.push('lock hashVersion 不支持 → 运行 design:teacher-dna:sync');
  if (lock.inventorySha256 !== entries.inventorySha256) errors.push('生产 inventory 变了 → 运行 design:teacher-dna:sync');
  if (lock.support?.sha256 !== supportFingerprint()) {
    if (review && /^[a-f0-9]{64}$/.test(lock.support?.sha256)) review.warn('teacher/*', '底座变化，复核全端');
    else errors.push('老师 DNA 底座变了 → 运行 design:teacher-dna:sync');
  }
  if (lock.shared?.sha256 !== sharedFingerprint(repoRoot, 'teacher')) {
    if (review && /^[a-f0-9]{64}$/.test(lock.shared?.sha256)) review.warn('teacher/*', '共享组件变化，复核全端');
    else errors.push('老师共享组件变了 → 运行 design:teacher-dna:sync');
  }
  if (lock.token?.sha256 !== tokenFingerprint(repoRoot, 'teacher')) errors.push('老师主题/token 变了 → 运行 design:teacher-dna:sync');
  for (const group of ['v1', 'baseline', 'noDna']) {
    const expectedKeys = Object.keys(entries[group]).sort();
    const savedKeys = Object.keys(lock[group] || {}).sort();
    if (JSON.stringify(expectedKeys) !== JSON.stringify(savedKeys)) errors.push(`${group} 清单不一致`);
  }
  for (const [face, current] of Object.entries(entries.v1)) {
    const saved = lock.v1?.[face];
    if (!saved) continue;
    if (saved.designSha256 !== current.designSha256) errors.push(`${face}: 设计源变了`);
    if (saved.route !== current.route || saved.source !== current.source) errors.push(`${face}: route/source 映射变了`);
    if (!['pending', 'accepted'].includes(saved.status)) errors.push(`${face}: 非法 DNA 状态 ${saved.status}`);
    if (saved.status === 'accepted') {
      if (review) review.evidence('teacher', 'design-surface', face, saved, current, lock);
      else for (const error of savedEvidenceErrors(saved, current, evidenceRoot)) errors.push(`${face}: ${error}`);
    }
  }
  for (const [face, current] of Object.entries(entries.baseline)) {
    const saved = lock.baseline?.[face];
    if (!saved) continue;
    if (saved.designSha256 !== current.designSha256) errors.push(`${face}: baseline 设计源变了`);
    if (!['functional-pending', 'functional-pass'].includes(saved.status)) errors.push(`${face}: baseline 不得 accepted/ALIGNED`);
    if (saved.status === 'functional-pass') {
      if (review) review.evidence('teacher', 'design-surface', face, saved, current, lock);
      else for (const error of savedEvidenceErrors(saved, current, evidenceRoot)) errors.push(`${face}: ${error}`);
    }
  }
  for (const [route, current] of Object.entries(entries.noDna)) {
    const saved = lock.noDna?.[route];
    if (!saved) continue;
    if (saved.status !== 'follow-up') errors.push(`${route}: NO_DNA 不得进入 DNA accepted/count`);
    if (saved.route !== current.route || saved.source !== current.source || saved.tier !== current.tier) errors.push(`${route}: NO_DNA route/source/tier 与 production inventory 不匹配`);
  }
  if (errors.length) fail(`检查失败:\n- ${errors.join('\n- ')}`);
  console.log(review ? '[teacher-dna] 历史绑定与页面映射检查通过' : '[teacher-dna] 通过：6 v1 routes / 8 faces；5 baseline routes / 7 faces；14 NO_DNA routes');
}

function loadAcceptanceEvidence(target, current, evidenceFile, evidenceRoot) {
  if (!evidenceFile) fail('accept 需要 --evidence "<evidence manifest>"');
  const file = resolveRepoManifest(evidenceFile);
  const root = path.resolve(repoRoot, evidenceRoot || process.env.DESIGN_EVIDENCE_ROOT || defaultEvidenceRoot(repoRoot));
  const ref = {
    manifest: rel(file),
    sha256: sha256EvidenceFile(file),
    targetType: target.targetType,
    targetId: target.targetId,
    surface: target.surface,
    tier: target.tier,
    route: target.route,
    source: target.source,
    query: target.query,
    ...(target.designRef ? { designRef: target.designRef } : {}),
    ...(target.designSha256 ? { designSha256: target.designSha256 } : {}),
  };
  const errors = validateEvidenceReference({ repoRoot, ref, target, current, evidenceRoot: root, checkpointFile: rel(checkpointFile), allowSyntheticFixture: testOnlySyntheticFixture });
  if (errors.length) fail(`evidence 校验失败:\n- ${errors.join('\n- ')}`);
  return ref;
}

function commandAccept(entries, options) {
  const { reason, evidenceFile, evidenceRoot, functional, targets } = options;
  if (!reason) fail('accept 需要 --reason "<实现 commit / 变更单 / 差异原因>"');
  if (!targets.length) fail('用法: design:teacher-dna:accept -- <design-face> [--functional] --evidence "..." --reason "..."');
  const lock = loadLock();
  if (!lock) fail('缺少 teacher-dna.lock.json → 先运行 design:teacher-dna:sync');
  if (lock.support?.sha256 !== supportFingerprint() || lock.shared?.sha256 !== sharedFingerprint(repoRoot, 'teacher') || lock.token?.sha256 !== tokenFingerprint(repoRoot, 'teacher')) {
    fail('老师 DNA 底座/共享组件/token 已变化；先运行 design:teacher-dna:sync 重开受影响目标');
  }
  for (const target of targets) {
    const v1 = entries.v1[target];
    const baseline = entries.baseline[target];
    const entry = v1 || baseline;
    if (!entry) fail(`未知或不可 accept 的老师设计面: ${target}（NO_DNA 不计 DNA）`);
    if (v1 && functional) fail(`${target}: v1 DNA accept 不能使用 --functional`);
    if (baseline && !functional) fail(`${target}: baseline 只能使用 --functional，不得 accepted/ALIGNED`);
    if (!evidenceFile) fail('accept 需要 --evidence "<evidence manifest>"');
    const current = {
      ...faceEvidenceFingerprints(entry.route, { targetId: entry.face, designSha256: entry.designSha256, requireSemanticPolicy: entry.tier !== 'baseline', allowSyntheticFixture: testOnlySyntheticFixture }),
      designChangedAt: latestGitTimestamp(repoRoot, [path.join(designRoot, entry.designDir), ...SHARED_DESIGN_FILES.map((file) => path.join(designRoot, file))], { allowSyntheticFixture: testOnlySyntheticFixture }),
    };
    const evidenceRef = loadAcceptanceEvidence({
      targetType: 'design-surface',
      targetId: entry.face,
      surface: 'teacher',
      tier: entry.tier,
      route: entry.route,
      source: entry.source,
      query: null,
      designRef: `${rel(path.join(designRoot, entry.designDir))}`,
      designSha256: entry.designSha256,
    }, current, evidenceFile, evidenceRoot);
    if (v1) {
      lock.v1[target] = { ...lock.v1[target], ...entry, status: 'accepted', codeSha256: current.codeSha256, depsSha: current.depsSha, supportSha256: current.supportSha256, sharedSha256: current.sharedSha256, tokenSha256: current.tokenSha256, reviewedAt: new Date().toISOString().slice(0, 10), reason, evidence: evidenceRef };
    } else {
      lock.baseline[target] = { ...lock.baseline[target], ...entry, status: 'functional-pass', codeSha256: current.codeSha256, depsSha: current.depsSha, supportSha256: current.supportSha256, sharedSha256: current.sharedSha256, tokenSha256: current.tokenSha256, reviewedAt: new Date().toISOString().slice(0, 10), reason, evidence: evidenceRef };
    }
  }
  writeJson(lockFile, lock);
  console.log(`[teacher-dna] 已登记 ${targets.length} 个设计面；理由：${reason}`);
}

function reopenTargets(lock, entries, targets, reason) {
  if (!reason.trim()) throw new Error('reopen 需要 --reason');
  if (reason.length > 200) throw new Error('--reason 最多 200 字');
  if (!targets.length) throw new Error('用法: design:teacher-dna:reopen -- <design-face> --reason "..."');
  const selected = [];
  for (const target of targets) {
    const v1 = entries.v1[target];
    const baseline = entries.baseline[target];
    const entry = v1 || baseline;
    if (!entry) throw new Error(`未知或不可 reopen 的老师设计面: ${target}（NO_DNA 不计 DNA）`);
    const group = v1 ? 'v1' : 'baseline';
    const current = {
      codeSha256: sha256File(resolveRepoSource(entry.source)),
      depsSha: depsSha({ surface: 'teacher', path: entry.source }),
      supportSha256: supportFingerprint(),
      sharedSha256: sharedFingerprint(repoRoot, 'teacher'),
      tokenSha256: tokenFingerprint(repoRoot, 'teacher'),
    };
    lock[group][target] = {
      ...lock[group][target],
      ...entry,
      status: v1 ? 'pending' : 'functional-pending',
      ...current,
      reviewedAt: null,
      reason,
    };
    delete lock[group][target].evidence;
    selected.push({ target, group, entry });
  }
  return selected;
}

function commandReopen(entries, targets, reason, { shared = false, reopenAffected = false } = {}) {
  const lock = loadLock();
  if (!lock) fail('缺少 teacher-dna.lock.json → 先运行 design:teacher-dna:sync');
  if (reopenAffected && !shared) fail('--reopen-affected 只能与 --shared 一起使用');
  const support = supportFingerprint();
  const sharedHash = sharedFingerprint(repoRoot, 'teacher');
  const tokenHash = tokenFingerprint(repoRoot, 'teacher');
  const driftChanged = lock.support?.sha256 !== support || lock.shared?.sha256 !== sharedHash || lock.token?.sha256 !== tokenHash;
  const acceptedTargets = [
    ...Object.entries(lock.v1 || {}).filter(([, face]) => face.status === 'accepted').map(([face]) => face),
    ...Object.entries(lock.baseline || {}).filter(([, face]) => face.status === 'functional-pass').map(([face]) => face),
  ];
  const targeted = new Set(targets);
  const allAcceptedTargeted = acceptedTargets.every((face) => targeted.has(face));
  if (driftChanged && !shared && !allAcceptedTargeted) {
    fail('老师 DNA 底座/共享组件/token 已变化；只 reopen 部分设计面会绕过其他 accepted/functional-pass 的重新验收。\n' +
      '  请显式运行 design:teacher-dna:reopen -- --shared --reopen-affected --reason "..."，或重开全部受影响设计面。');
  }
  if (shared && acceptedTargets.length && !reopenAffected) {
    fail('--shared 会影响已 accepted/functional-pass 设计面；必须同时显式 --reopen-affected。');
  }
  const reopenTargetsList = shared && reopenAffected
    ? [...new Set([...targets, ...acceptedTargets])]
    : targets;
  let selected;
  try {
    selected = reopenTargets(lock, entries, reopenTargetsList, reason);
  } catch (error) {
    fail(error.message);
  }
  // 只有显式 shared 或已完整重开全部 accepted 目标时，才能推进全局基线。
  if (shared || (driftChanged && allAcceptedTargeted)) {
    lock.support = { sha256: support };
    lock.shared = { sha256: sharedHash };
    lock.token = { sha256: tokenHash };
  }
  writeJson(lockFile, lock);
  console.log(`[teacher-dna] 已将 ${selected.length} 个设计面标记为 pending，理由：${reason}`);
  for (const item of selected) console.log(`  - ${item.target} (${item.group})`);
}

async function main() {
  const argv = process.argv.slice(2);
  const command = argv[0] || 'check';
  if (!['sync', 'check', 'accept', 'reopen'].includes(command)) fail(`未知命令: ${command}`, 2);
  const valueFlag = (name) => {
    const index = argv.indexOf(name);
    return index >= 0 ? String(argv[index + 1] || '').trim() : '';
  };
  const evidenceRoot = valueFlag('--evidence-root');
  const entries = await buildEntries();
  if (command === 'sync') return commandSync(entries);
  if (command === 'check') return commandCheck(entries, evidenceRoot);
  const targets = [];
  for (let index = 1; index < argv.length; index += 1) {
    if (['--reason', '--evidence', '--evidence-root'].includes(argv[index])) {
      index += 1;
      continue;
    }
    if (!argv[index].startsWith('--')) targets.push(argv[index]);
  }
  if (command === 'reopen') {
    return commandReopen(entries, targets, valueFlag('--reason'), {
      shared: argv.includes('--shared'),
      reopenAffected: argv.includes('--reopen-affected'),
    });
  }
  commandAccept(entries, {
    reason: valueFlag('--reason'),
    evidenceFile: valueFlag('--evidence'),
    evidenceRoot: valueFlag('--evidence-root'),
    functional: argv.includes('--functional'),
    targets,
  });
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (invokedDirectly) main().catch((error) => fail(error.message, 2));

export { inventory, inventoryFile, contractFile, lockFile, checkpointFile, designSha, supportFingerprint, reopenTargets };
