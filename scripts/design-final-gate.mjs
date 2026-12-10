#!/usr/bin/env node
/**
 * Strict design final gates.
 *
 * The pure validators are exercised with synthetic fixtures in CI. The CLI is
 * intentionally not enabled as a real blocking CI gate until #325/#326 have
 * produced genuine evidence.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  sha256File,
  validateGateCheckpoint,
  validateTargetEvidence,
  verifyEvidenceFiles,
} from './design-evidence.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function indexTargets(targets, errors) {
  const map = new Map();
  for (const target of targets || []) {
    const key = `${target?.targetType}:${target?.targetId}`;
    if (map.has(key)) errors.push(`重复 evidence target: ${key}`);
    map.set(key, target);
  }
  return map;
}

function validateTarget(target, expected, context, label, errors) {
  if (!target) {
    errors.push(`${label}: 缺少 evidence target`);
    return;
  }
  const current = context.currentForTarget ? context.currentForTarget(target) : context.current;
  errors.push(...validateTargetEvidence(target, { ...context, expected, current }).map((error) => `${label}: ${error}`));
  if (context.evidenceRoot) errors.push(...verifyEvidenceFiles(target, context.evidenceRoot).map((error) => `${label}: ${error}`));
}

function sameKeys(actual, expected, label, errors) {
  const a = Object.keys(actual || {}).sort();
  const e = [...expected].sort();
  if (JSON.stringify(a) !== JSON.stringify(e)) errors.push(`${label} 清单不一致`);
}

export function validateParentFinal({ inventory, lock, targets, context = {} }) {
  const errors = [];
  if (context.checkpointDocument) errors.push(...validateGateCheckpoint(context.checkpointDocument, { now: context.now }));
  if (!Array.isArray(inventory?.pages) || inventory.pages.length !== 29) errors.push('parent v1 页面必须恰好 29 个');
  if (!Array.isArray(inventory?.hidden) || inventory.hidden.length !== 4) errors.push('parent hidden 页面必须恰好 4 个');
  if (!Array.isArray(inventory?.states) || inventory.states.length !== 13) errors.push('parent 契约状态必须恰好 13 个');
  if (JSON.stringify(inventory?.expected) !== JSON.stringify({ pages: 29, hidden: 4, states: 13 })) errors.push('parent inventory expected 数量契约漂移');
  if (!lock?.pages || !lock?.states) return [...errors, 'parent lock 缺少 pages/states'];

  const hidden = new Set(inventory.hidden || []);
  sameKeys(lock.pages, [...(inventory.pages || []), ...(inventory.hidden || [])], 'parent pages', errors);
  sameKeys(lock.states, (inventory.states || []).map((state) => state.key), 'parent states', errors);

  for (const slug of inventory.pages || []) {
    const page = lock.pages[slug];
    if (!page) continue;
    if (page.status !== 'accepted') errors.push(`${slug}: 必须 accepted，当前 ${page.status}`);
    if (!page.route || !page.source) errors.push(`${slug}: accepted 必须有真实 route/source`);
    if (!page.codeSha256 || !page.depsSha) errors.push(`${slug}: accepted 必须有非空 code/deps 指纹`);
    if (page.evidence?.targetType !== 'page' || page.evidence?.targetId !== slug) errors.push(`${slug}: 缺少绑定的 page evidence`);
  }
  for (const slug of hidden) {
    const page = lock.pages[slug];
    if (page && page.status !== 'hidden') errors.push(`${slug}: hidden 页必须保持 hidden`);
  }
  for (const state of inventory.states || []) {
    const saved = lock.states[state.key];
    if (!saved) continue;
    if (saved.status !== 'accepted') errors.push(`${state.key}: 必须 accepted，当前 ${saved.status}`);
    if (saved.evidence?.targetType !== 'state' || saved.evidence?.targetId !== state.key) errors.push(`${state.key}: 缺少绑定的 state evidence`);
  }
  for (const page of Object.values(lock.pages)) {
    if (!['accepted', 'hidden'].includes(page.status)) errors.push(`${page.slug}: 禁止 pending/carry-over`);
  }
  for (const state of Object.values(lock.states)) {
    if (state.status !== 'accepted') errors.push(`${state.key}: 禁止 pending/carry-over`);
  }

  const unavailable = lock.pages['32-unavailable'];
  if (!unavailable || !unavailable.route || !unavailable.source || !unavailable.codeSha256 || !unavailable.depsSha) {
    errors.push('32-unavailable: route/source/code/deps 必须全部非空');
  }

  const targetMap = indexTargets(targets, errors);
  const expected = new Map();
  for (const slug of inventory.pages || []) {
    const page = lock.pages[slug];
    expected.set(`page:${slug}`, { targetType: 'page', targetId: slug, surface: 'parent', tier: 'v1', route: page?.route, source: page?.source, query: null });
  }
  for (const state of inventory.states || []) {
    expected.set(`state:${state.key}`, {
      targetType: 'state',
      targetId: state.key,
      surface: 'parent',
      tier: 'v1',
      route: state.route,
      source: `parent/src/${state.route}.vue`,
      query: state.query,
    });
  }
  for (const slug of hidden) {
    expected.set(`hidden-guard:${slug}:hidden-guard`, { targetType: 'hidden-guard', targetId: `${slug}:hidden-guard`, surface: 'parent', tier: 'guard', route: lock.pages[slug]?.route });
  }
  expected.set('signup-guard:07-notice-detail:signup-guard', { targetType: 'signup-guard', targetId: '07-notice-detail:signup-guard', surface: 'parent', tier: 'guard', route: lock.pages['07-notice-detail']?.route });
  for (const key of expected.keys()) if (!targetMap.has(key)) errors.push(`${key}: 缺少 final evidence`);
  for (const key of targetMap.keys()) if (!expected.has(key)) errors.push(`${key}: 不属于 parent final 验收清单`);
  for (const [key, expectation] of expected) validateTarget(targetMap.get(key), expectation, context, key, errors);

  const unavailableTarget = targetMap.get('page:32-unavailable');
  if (unavailableTarget) {
    const states = new Set((unavailableTarget.screenshots || []).map((shot) => shot.state));
    if (!states.has('default') || !states.has('return-home')) errors.push('32-unavailable: 必须包含 default 与 return-home 截图证据');
  }
  for (const state of inventory.states || []) {
    const target = targetMap.get(`state:${state.key}`);
    if (target && !(target.screenshots || []).some((shot) => shot.state === state.state)) errors.push(`${state.key}: 缺少对应状态截图`);
  }
  return errors;
}

export function validateTeacherFinal({ inventory, lock, targets, context = {} }) {
  const errors = [];
  if (context.checkpointDocument) errors.push(...validateGateCheckpoint(context.checkpointDocument, { now: context.now }));
  const v1Faces = inventory?.v1Faces || [];
  const baselineFaces = inventory?.baselineFaces || [];
  const noDnaRoutes = inventory?.noDnaRoutes || [];
  const v1Routes = new Set(v1Faces.map((item) => item.route));
  const baselineRoutes = new Set(baselineFaces.map((item) => item.route));
  const allRoutes = [...v1Routes, ...baselineRoutes, ...noDnaRoutes];
  if (v1Faces.length !== 8 || v1Routes.size !== 6) errors.push('teacher v1 必须为 6 routes / 8 design faces');
  if (baselineFaces.length !== 7 || baselineRoutes.size !== 5) errors.push('teacher baseline 必须为 5 routes / 7 design faces');
  if (noDnaRoutes.length !== 14) errors.push('teacher NO_DNA 必须为 14 routes');
  if (allRoutes.length !== 25 || new Set(allRoutes).size !== 25) errors.push('teacher 生产 route 必须恰好 25 条且不重叠');
  if (!lock?.v1 || !lock?.baseline || !lock?.noDna) return [...errors, 'teacher lock 缺少 v1/baseline/noDna'];

  sameKeys(lock.v1, v1Faces.map((item) => item.face), 'teacher v1 faces', errors);
  sameKeys(lock.baseline, baselineFaces.map((item) => item.face), 'teacher baseline faces', errors);
  sameKeys(lock.noDna, noDnaRoutes, 'teacher NO_DNA routes', errors);
  for (const face of v1Faces) {
    const saved = lock.v1[face.face];
    if (!saved) continue;
    if (saved.status !== 'accepted') errors.push(`${face.face}: v1 必须 accepted`);
    if (!saved.codeSha256 || !saved.depsSha) errors.push(`${face.face}: v1 accepted 缺少 code/deps`);
    if (saved.evidence?.targetType !== 'design-surface' || saved.evidence?.targetId !== face.face) errors.push(`${face.face}: 缺少绑定的 design-surface evidence`);
  }
  for (const face of baselineFaces) {
    const saved = lock.baseline[face.face];
    if (!saved) continue;
    if (saved.status !== 'functional-pass') errors.push(`${face.face}: baseline 只能 functional-pass，不得 accepted/ALIGNED`);
    if (saved.evidence?.targetType !== 'design-surface' || saved.evidence?.targetId !== face.face) errors.push(`${face.face}: functional-pass 缺少 evidence`);
  }
  for (const route of noDnaRoutes) {
    const saved = lock.noDna[route];
    if (saved && saved.status !== 'follow-up') errors.push(`${route}: NO_DNA 不得进入 DNA accepted/count`);
  }

  const targetMap = indexTargets(targets, errors);
  const expected = new Map();
  for (const face of v1Faces) expected.set(`design-surface:${face.face}`, { targetType: 'design-surface', targetId: face.face, surface: 'teacher', tier: 'v1', route: face.route, source: `teacher/src/${face.route}.vue`, query: null });
  for (const face of baselineFaces) expected.set(`design-surface:${face.face}`, { targetType: 'design-surface', targetId: face.face, surface: 'teacher', tier: 'baseline', route: face.route, source: `teacher/src/${face.route}.vue`, query: null });
  for (const key of expected.keys()) if (!targetMap.has(key)) errors.push(`${key}: 缺少 final evidence`);
  for (const key of targetMap.keys()) if (!expected.has(key)) errors.push(`${key}: 不属于 teacher final 验收清单`);
  for (const [key, expectation] of expected) validateTarget(targetMap.get(key), expectation, context, key, errors);
  return errors;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function loadTarget(ref, checkpoint, evidenceRoot) {
  if (!ref?.manifest) return { error: '缺少 evidence manifest 引用' };
  const file = path.resolve(repoRoot, ref.manifest);
  const relative = path.relative(repoRoot, file);
  if (relative.startsWith('..') || path.isAbsolute(relative)) return { error: `evidence manifest 路径逃逸 repo: ${ref.manifest}` };
  if (!fs.existsSync(file)) return { error: `evidence manifest 不存在: ${ref.manifest}` };
  if (sha256File(file) !== ref.sha256) return { error: `evidence manifest hash 不匹配: ${ref.manifest}` };
  const manifest = readJson(file);
  if (manifest.schemaVersion !== 1) return { error: `evidence manifest schemaVersion 不支持: ${ref.manifest}` };
  if (manifest.checkpoint?.uri !== checkpoint.uri || manifest.checkpoint?.sha256 !== checkpoint.sha256) return { error: `evidence checkpoint 不匹配: ${ref.manifest}` };
  const matches = (manifest.targets || []).filter((target) => target.targetType === ref.targetType && target.targetId === ref.targetId);
  if (matches.length !== 1) return { error: `evidence target 不唯一: ${ref.targetType}:${ref.targetId}` };
  return { target: matches[0] };
}

function checkpointContext() {
  const file = path.join(repoRoot, 'docs/design-evidence/gate-checkpoint.json');
  const document = readJson(file);
  const errors = validateGateCheckpoint(document);
  if (errors.length) throw new Error(`Gate checkpoint 无效:\n- ${errors.join('\n- ')}`);
  return { document, ref: { uri: 'docs/design-evidence/gate-checkpoint.json', sha256: sha256File(file) } };
}

function evidenceRoot() {
  return path.resolve(repoRoot, process.env.DESIGN_EVIDENCE_ROOT || 'docs/design-evidence/artifacts');
}

async function parentContext() {
  const parentDna = await import('./parent-dna-sync.mjs');
  const entries = await parentDna.buildEntries();
  const lock = parentDna.loadLock();
  const checkpoint = checkpointContext();
  const root = evidenceRoot();
  const currentForTarget = (target) => {
    const base = parentDna.pageEvidenceFingerprints(target.route);
    let designSha256 = target.designSha256;
    if (target.targetType === 'page') designSha256 = entries.pages[target.targetId]?.designSha || designSha256;
    if (target.targetType === 'state') designSha256 = entries.states[target.targetId]?.designSha || designSha256;
    return { ...base, designSha256 };
  };
  return { entries, lock, checkpoint, context: { now: new Date().toISOString(), evidenceRoot: root, checkpoint: checkpoint.ref, checkpointDocument: checkpoint.document, currentForTarget } };
}

async function teacherContext() {
  const teacherDna = await import('./teacher-dna-sync.mjs');
  const entries = await teacherDna.buildEntries();
  const lock = teacherDna.loadLock();
  const checkpoint = checkpointContext();
  const root = evidenceRoot();
  const currentForTarget = (target) => {
    const entry = entries.v1[target.targetId] || entries.baseline[target.targetId];
    return { ...teacherDna.faceEvidenceFingerprints(target.route), designSha256: entry?.designSha256 || target.designSha256 };
  };
  return { entries, lock, checkpoint, context: { now: new Date().toISOString(), evidenceRoot: root, checkpoint: checkpoint.ref, checkpointDocument: checkpoint.document, currentForTarget } };
}

function collectLockTargets(lock, groups, checkpoint, root) {
  const targets = [];
  const errors = [];
  for (const group of groups) {
    for (const item of Object.values(lock?.[group] || {})) {
      if (!['accepted', 'functional-pass'].includes(item.status)) continue;
      if (!item.evidence) {
        errors.push(`${item.face || item.slug || item.key || item.route}: 缺少 evidence 引用`);
        continue;
      }
      const loaded = loadTarget(item.evidence, checkpoint, root);
      if (loaded.error) errors.push(`${item.face || item.slug || item.key || item.route}: ${loaded.error}`);
      else targets.push(loaded.target);
    }
  }
  return { targets, errors };
}

async function runParentFinal() {
  const { entries, lock, checkpoint, context } = await parentContext();
  const hidden = Object.values(entries.pages).filter((page) => page.status === 'hidden').map((page) => page.slug);
  const inventory = {
    expected: entries.inventory.expected,
    pages: Object.keys(entries.pages).filter((slug) => !hidden.includes(slug)),
    hidden,
    states: Object.values(entries.states),
  };
  const collected = collectLockTargets(lock, ['pages', 'states'], checkpoint.ref, context.evidenceRoot);
  const guardFile = path.join(repoRoot, 'docs/design-evidence/guard-evidence.json');
  if (fs.existsSync(guardFile)) {
    const guardManifest = readJson(guardFile);
    if (guardManifest.checkpoint?.sha256 !== checkpoint.ref.sha256) collected.errors.push('guard evidence checkpoint 不匹配');
    collected.targets.push(...(guardManifest.targets || []));
  }
  const errors = [...collected.errors, ...validateParentFinal({ inventory, lock, targets: collected.targets, context })];
  if (errors.length) throw new Error(`Parent final gate 失败:\n- ${errors.join('\n- ')}`);
  console.log('[design-final] parent 29/4/13/0 通过');
}

async function runTeacherFinal() {
  const { entries, lock, checkpoint, context } = await teacherContext();
  const inventory = {
    expected: entries.expected,
    v1Faces: Object.values(entries.v1).map(({ face, route }) => ({ face, route })),
    baselineFaces: Object.values(entries.baseline).map(({ face, route }) => ({ face, route })),
    noDnaRoutes: Object.values(entries.noDna).map(({ route }) => route),
  };
  const collected = collectLockTargets(lock, ['v1', 'baseline'], checkpoint.ref, context.evidenceRoot);
  const errors = [...collected.errors, ...validateTeacherFinal({ inventory, lock, targets: collected.targets, context })];
  if (errors.length) throw new Error(`Teacher final gate 失败:\n- ${errors.join('\n- ')}`);
  console.log('[design-final] teacher 6/8 + 5/7 + 14 分层通过');
}

async function runEvidenceCheck() {
  const { entries, lock, checkpoint, context } = await parentContext();
  const collected = collectLockTargets(lock, ['pages', 'states'], checkpoint.ref, context.evidenceRoot);
  const errors = [...collected.errors];
  for (const target of collected.targets) {
    const expected = target.targetType === 'page'
      ? { targetType: 'page', targetId: target.targetId, surface: 'parent', tier: 'v1', route: target.route, source: target.source, query: null }
      : { targetType: 'state', targetId: target.targetId, surface: 'parent', tier: 'v1', route: target.route, source: target.source, query: target.query };
    validateTarget(target, expected, context, `${target.targetType}:${target.targetId}`, errors);
  }
  const accepted = [...Object.values(lock?.pages || {}), ...Object.values(lock?.states || {})].filter((item) => item.status === 'accepted');
  const teacher = await teacherContext();
  const teacherCollected = collectLockTargets(teacher.lock, ['v1', 'baseline'], teacher.checkpoint.ref, teacher.context.evidenceRoot);
  errors.push(...teacherCollected.errors);
  for (const target of teacherCollected.targets) {
    const expected = { targetType: 'design-surface', targetId: target.targetId, surface: 'teacher', tier: target.tier, route: target.route, source: target.source, query: null };
    validateTarget(target, expected, teacher.context, `design-surface:${target.targetId}`, errors);
  }
  const teacherAccepted = [...Object.values(teacher.lock?.v1 || {}), ...Object.values(teacher.lock?.baseline || {})].filter((item) => ['accepted', 'functional-pass'].includes(item.status));
  if (accepted.length === 0 && teacherAccepted.length === 0) errors.push('没有 accepted target 可供 evidence 校验');
  if (errors.length) throw new Error(`Evidence check 失败:\n- ${errors.join('\n- ')}`);
  console.log(`[design-evidence] accepted evidence 通过：parent ${accepted.length} / teacher ${teacherAccepted.length} 个目标`);
}

async function main() {
  const command = process.argv[2] || 'parent';
  try {
    if (command === 'parent') await runParentFinal();
    else if (command === 'teacher') await runTeacherFinal();
    else if (command === 'evidence') await runEvidenceCheck();
    else throw new Error(`未知命令: ${command}`);
  } catch (error) {
    console.error(`[design-final] ${error.message}`);
    process.exitCode = 1;
  }
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (invokedDirectly) main();
