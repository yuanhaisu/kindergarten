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
  sha256EvidenceFile,
  sha256Text,
  defaultEvidenceRoot,
  latestGitTimestamp,
  validateGateCheckpoint,
  validateGuardContract,
  validateManifestHeader,
  validateTargetEvidence,
  verifyEvidenceFiles,
  stableChangedAt,
} from './design-evidence.mjs';
import { validateInventoryEntries } from './teacher-dna-sync.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export { validateGuardContract };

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
    return null;
  }
  const baseCurrent = context.currentForTarget ? context.currentForTarget(target, expected) : context.current;
  const current = baseCurrent ? { ...baseCurrent, surface: expected.surface } : baseCurrent;
  errors.push(...validateTargetEvidence(target, { ...context, expected, current }).map((error) => `${label}: ${error}`));
  if (context.evidenceRoot) errors.push(...verifyEvidenceFiles(target, context.evidenceRoot).map((error) => `${label}: ${error}`));
  if (context.repoRoot) {
    const root = context.repoRoot;
    const pagesFile = path.join(root, expected.surface, 'src/pages.json');
    try {
      const pages = JSON.parse(fs.readFileSync(pagesFile, 'utf8'));
      const routes = new Set((pages.pages || []).map((page) => page.path));
      for (const group of pages.subPackages || pages.subpackages || []) {
        const prefix = String(group.root || '').replace(/\/$/, '');
        for (const page of group.pages || []) routes.add(prefix ? `${prefix}/${page.path}` : page.path);
      }
      if (!routes.has(expected.route)) errors.push(`${label}: route 不在生产 pages.json: ${expected.route}`);
      const source = path.resolve(root, expected.source);
      const relative = path.relative(root, source);
      if (relative.startsWith('..') || path.isAbsolute(relative) || !fs.existsSync(source)) errors.push(`${label}: source 不存在或逃逸 repo: ${expected.source}`);
      else {
        const real = fs.realpathSync(source);
        const realRelative = path.relative(fs.realpathSync(root), real);
        if (realRelative.startsWith('..') || path.isAbsolute(realRelative)) errors.push(`${label}: source symlink 逃逸 repo: ${expected.source}`);
      }
    } catch (error) {
      errors.push(`${label}: 无法核验生产 route/source: ${error.message}`);
    }
  }
  return current;
}

function compareLockFingerprints(saved, current, label, errors, designField) {
  if (!saved || !current) return;
  const pairs = [
    [designField, current.designSha256, 'design'],
    ['codeSha256', current.codeSha256, 'code'],
    ['depsSha', current.depsSha, 'deps'],
    ['supportSha256', current.supportSha256, 'support'],
    ['sharedSha256', current.sharedSha256, 'shared'],
    ['tokenSha256', current.tokenSha256, 'token'],
  ];
  for (const [field, value, name] of pairs) {
    if (value !== undefined && saved[field] !== value) errors.push(`${label}: lock ${name} 指纹与当前值不匹配`);
  }
}

function validateUniqueTeacherEvidence(targets, errors) {
  const seen = new Map();
  for (const target of targets || []) {
    if (target?.targetType !== 'design-surface') continue;
    const entries = [
      ...(target.screenshots || []).flatMap((shot) => [['screenshot.uri', shot.uri], ['screenshot.sha256', shot.sha256]]),
      ...(target.interactions || []).flatMap((item) => [['interaction.evidenceUri', item?.evidenceUri], ['interaction.sha256', item?.sha256]]),
      ['reviewer.uri', target.reviewer?.uri],
      ['reviewer.sha256', target.reviewer?.sha256],
      ['mcpVision.uri', (target.visualReview ?? target.mcpVision)?.uri],
      ['mcpVision.sha256', (target.visualReview ?? target.mcpVision)?.sha256],
      ['semanticGate.uri', target.semanticGate?.uri],
      ['semanticGate.sha256', target.semanticGate?.sha256],
      ['semanticGate.referenceImage.uri', target.semanticGate?.referenceImage?.uri],
      ['semanticGate.referenceImage.sha256', target.semanticGate?.referenceImage?.sha256],
      ...(target.reviews || []).flatMap((review) => [
        ['review.reviewer.uri', review?.reviewer?.uri],
        ['review.reviewer.sha256', review?.reviewer?.sha256],
        ['review.mcpVision.uri', (review?.visualReview ?? review?.mcpVision)?.uri],
        ['review.mcpVision.sha256', (review?.visualReview ?? review?.mcpVision)?.sha256],
        ['review.semanticGate.uri', review?.semanticGate?.uri],
        ['review.semanticGate.sha256', review?.semanticGate?.sha256],
        ['review.semanticGate.referenceImage.uri', review?.semanticGate?.referenceImage?.uri],
        ['review.semanticGate.referenceImage.sha256', review?.semanticGate?.referenceImage?.sha256],
      ]),
    ];
    for (const [field, value] of entries) {
      if (typeof value !== 'string' || !value) continue;
      const kind = /(?:^|\.)(?:uri|evidenceUri)$/.test(field) ? 'uri' : 'sha256';
      const key = `${kind}:${value}`;
      const owner = seen.get(key);
      if (owner && owner !== target.targetId) errors.push(`${target.targetId}: ${field} 跨 design-face 复用 ${owner} 的证据`);
      else seen.set(key, target.targetId);
    }
  }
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
  if (inventory?.inventorySha256 && lock?.inventory?.sha256 !== inventory.inventorySha256) errors.push('parent inventory hash 与 lock 不匹配');
  if (!inventory?.pageMeta || typeof inventory.pageMeta !== 'object') errors.push('parent inventory 缺少 pageMeta route/source');
  if (!lock?.pages || !lock?.states) return [...errors, 'parent lock 缺少 pages/states'];

  const hidden = new Set(inventory.hidden || []);
  sameKeys(lock.pages, [...(inventory.pages || []), ...(inventory.hidden || [])], 'parent pages', errors);
  sameKeys(lock.states, (inventory.states || []).map((state) => state.key), 'parent states', errors);

  for (const slug of inventory.pages || []) {
    const page = lock.pages[slug];
    if (!page) continue;
    if (page.status !== 'accepted') errors.push(`${slug}: 必须 accepted，当前 ${page.status}`);
    if (!page.route || !page.source) errors.push(`${slug}: accepted 必须有真实 route/source`);
    const meta = inventory.pageMeta?.[slug];
    if (meta && (page.route !== meta.route || page.source !== meta.source)) errors.push(`${slug}: lock route/source 与 production inventory 不匹配`);
    if (!page.codeSha256 || !page.depsSha) errors.push(`${slug}: accepted 必须有非空 code/deps 指纹`);
    if (page.evidence?.targetType !== 'page' || page.evidence?.targetId !== slug) errors.push(`${slug}: 缺少绑定的 page evidence`);
  }
  for (const slug of hidden) {
    const page = lock.pages[slug];
    if (page && page.status !== 'hidden') errors.push(`${slug}: hidden 页必须保持 hidden`);
    const meta = inventory.pageMeta?.[slug];
    if (page && meta && (page.route !== meta.route || page.source !== meta.source)) errors.push(`${slug}: hidden lock route/source 与 production inventory 不匹配`);
  }
  for (const state of inventory.states || []) {
    const saved = lock.states[state.key];
    if (!saved) continue;
    if (saved.status !== 'accepted') errors.push(`${state.key}: 必须 accepted，当前 ${saved.status}`);
    if (typeof state.file !== 'string' || !state.file.trim() || typeof saved.file !== 'string' || !saved.file.trim()) errors.push(`${state.key}: state.file 必须是非空映射`);
    const source = state.source || `parent/src/${state.route}.vue`;
    if (saved.route !== state.route || saved.source !== source || saved.query !== state.query || saved.file !== state.file) errors.push(`${state.key}: lock route/source/query/file 与 production inventory 不匹配`);
    if (saved.evidence?.targetType !== 'state' || saved.evidence?.targetId !== state.key) errors.push(`${state.key}: 缺少绑定的 state evidence`);
    if (!saved.codeSha256 || !saved.depsSha) errors.push(`${state.key}: accepted 缺少 code/deps 指纹`);
    if (!saved.evidence?.manifest || !saved.evidence?.sha256) errors.push(`${state.key}: accepted state evidence 引用不完整`);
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
    const meta = inventory.pageMeta?.[slug];
    expected.set(`page:${slug}`, { targetType: 'page', targetId: slug, surface: 'parent', tier: 'v1', route: meta?.route, source: meta?.source, query: null, designRef: `docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/${slug}` });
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
      designRef: `docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/${state.slug}`,
    });
  }
  const guardDefs = context.guardContract?.guards || [
    ...[...hidden].map((slug) => ({ targetId: `${slug}:hidden-guard`, targetType: 'hidden-guard', route: inventory.pageMeta?.[slug]?.route, source: 'parent/src/App.vue', query: null })),
    { targetId: '07-notice-detail:signup-guard', targetType: 'signup-guard', route: inventory.pageMeta?.['07-notice-detail']?.route, source: 'parent/src/App.vue', query: 'variant=signup' },
  ];
  if (guardDefs.length !== 5) errors.push('guard design contract 必须包含 4 hidden + 1 signup');
  const inventoryGuardDefs = [
    ...[...hidden].map((slug) => ({ targetId: `${slug}:hidden-guard`, targetType: 'hidden-guard', route: inventory.pageMeta?.[slug]?.route, source: 'parent/src/App.vue', query: null })),
    { targetId: '07-notice-detail:signup-guard', targetType: 'signup-guard', route: inventory.pageMeta?.['07-notice-detail']?.route, source: 'parent/src/App.vue', query: 'variant=signup' },
  ];
  for (const guard of guardDefs) {
    const expectedGuard = inventoryGuardDefs.find((item) => item.targetId === guard.targetId);
    if (!expectedGuard) errors.push(`guard target 不在 inventory: ${guard.targetId}`);
    else for (const field of ['targetType', 'route', 'source', 'query']) {
      if (guard[field] !== expectedGuard[field]) errors.push(`guard contract ${field} 与 inventory 不匹配: ${guard.targetId}`);
    }
  }
  for (const guard of guardDefs) {
    expected.set(`${guard.targetType}:${guard.targetId}`, {
      targetType: guard.targetType,
      targetId: guard.targetId,
      surface: 'parent',
      tier: 'guard',
      route: guard.route,
      source: guard.source,
      query: guard.query,
      designRef: context.guardContract?.designRef || 'synthetic/guard-policy',
      designSha256: context.guardContract?.designSha256 || '0'.repeat(64),
    });
  }
  for (const key of expected.keys()) if (!targetMap.has(key)) errors.push(`${key}: 缺少 final evidence`);
  for (const key of targetMap.keys()) if (!expected.has(key)) errors.push(`${key}: 不属于 parent final 验收清单`);
  for (const [key, expectation] of expected) {
    const current = validateTarget(targetMap.get(key), expectation, context, key, errors);
    if (key.startsWith('page:')) compareLockFingerprints(lock.pages[expectation.targetId], current, key, errors, 'designSha');
    if (key.startsWith('state:')) compareLockFingerprints(lock.states[expectation.targetId], current, key, errors, 'designSha');
  }

  const unavailableTarget = targetMap.get('page:32-unavailable');
  if (unavailableTarget) {
    const states = (unavailableTarget.screenshots || []).map((shot) => shot.state);
    if (new Set(states).size !== states.length) errors.push('32-unavailable: 截图状态不得重复');
    if (!states.includes('default') || !states.includes('return-home')) errors.push('32-unavailable: 必须包含 default 与 return-home 截图证据');
    const reviews = unavailableTarget.reviews || [];
    const reviewStates = reviews.map((review) => review.state);
    if (!reviewStates.includes('default') || !reviewStates.includes('return-home')) errors.push('32-unavailable: default 与 return-home 必须逐图绑定 reviewer/vision');
    for (const review of reviews) {
      const shot = (unavailableTarget.screenshots || []).find((item) => item.state === review.state);
      const visual = review.visualReview ?? review.mcpVision;
      if (!shot || shot.sha256 !== review.screenshotSha256 || visual?.screenshotSha256 !== shot.sha256) errors.push(`32-unavailable: ${review.state} reviewer/vision 截图 hash 不匹配`);
      if (!review.semanticGate || review.semanticGate.referenceImage?.screenshotSha256 !== shot?.sha256) errors.push(`32-unavailable: ${review.state} 缺少独立 semantic 截图绑定`);
    }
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
  if (inventory?.inventorySha256 && lock?.inventorySha256 !== inventory.inventorySha256) errors.push('teacher inventory hash 与 lock 不匹配');
  if (context.inventoryContract?.inventorySha256 && inventory?.inventorySha256 !== context.inventoryContract.inventorySha256) errors.push('teacher inventory hash 与批准契约不匹配');
  if (context.inventoryContract) errors.push(...validateInventoryEntries({ v1Faces, baselineFaces, noDnaRoutes, expected: inventory?.expected }, context.inventoryContract));
  if (!lock?.v1 || !lock?.baseline || !lock?.noDna) return [...errors, 'teacher lock 缺少 v1/baseline/noDna'];

  sameKeys(lock.v1, v1Faces.map((item) => item.face), 'teacher v1 faces', errors);
  sameKeys(lock.baseline, baselineFaces.map((item) => item.face), 'teacher baseline faces', errors);
  sameKeys(lock.noDna, noDnaRoutes, 'teacher NO_DNA routes', errors);
  for (const face of v1Faces) {
    const saved = lock.v1[face.face];
    if (!saved) continue;
    if (saved.status !== 'accepted') errors.push(`${face.face}: v1 必须 accepted`);
    if (saved.route !== face.route || saved.source !== `teacher/src/${face.route}.vue`) errors.push(`${face.face}: lock route/source 与 production inventory 不匹配`);
    if (!saved.codeSha256 || !saved.depsSha) errors.push(`${face.face}: v1 accepted 缺少 code/deps`);
    if (saved.evidence?.targetType !== 'design-surface' || saved.evidence?.targetId !== face.face) errors.push(`${face.face}: 缺少绑定的 design-surface evidence`);
  }
  for (const face of baselineFaces) {
    const saved = lock.baseline[face.face];
    if (!saved) continue;
    if (saved.status !== 'functional-pass') errors.push(`${face.face}: baseline 只能 functional-pass，不得 accepted/ALIGNED`);
    if (saved.route !== face.route || saved.source !== `teacher/src/${face.route}.vue`) errors.push(`${face.face}: baseline lock route/source 与 production inventory 不匹配`);
    if (saved.evidence?.targetType !== 'design-surface' || saved.evidence?.targetId !== face.face) errors.push(`${face.face}: functional-pass 缺少 evidence`);
  }
  for (const route of noDnaRoutes) {
    const saved = lock.noDna[route];
    if (saved && saved.status !== 'follow-up') errors.push(`${route}: NO_DNA 不得进入 DNA accepted/count`);
    if (saved && (saved.route !== route || saved.source !== `teacher/src/${route}.vue` || saved.tier !== 'no-dna')) errors.push(`${route}: NO_DNA lock route/source/tier 与 production inventory 不匹配`);
  }

  const targetMap = indexTargets(targets, errors);
  validateUniqueTeacherEvidence(targets, errors);
  const expected = new Map();
  for (const face of v1Faces) expected.set(`design-surface:${face.face}`, { targetType: 'design-surface', targetId: face.face, surface: 'teacher', tier: 'v1', route: face.route, source: `teacher/src/${face.route}.vue`, query: null, designRef: `docs/design-previews/2026-11-19-teacher-dna-validation/${face.designDir}` });
  for (const face of baselineFaces) expected.set(`design-surface:${face.face}`, { targetType: 'design-surface', targetId: face.face, surface: 'teacher', tier: 'baseline', route: face.route, source: `teacher/src/${face.route}.vue`, query: null, designRef: `docs/design-previews/2026-11-19-teacher-dna-validation/${face.designDir}` });
  for (const key of expected.keys()) if (!targetMap.has(key)) errors.push(`${key}: 缺少 final evidence`);
  for (const key of targetMap.keys()) if (!expected.has(key)) errors.push(`${key}: 不属于 teacher final 验收清单`);
  for (const [key, expectation] of expected) {
    const current = validateTarget(targetMap.get(key), expectation, context, key, errors);
    compareLockFingerprints(lock.v1[expectation.targetId] || lock.baseline[expectation.targetId], current, key, errors, 'designSha256');
  }
  return errors;
}

export function validateParentEvidenceCheck({ entries, lock, targets, context = {} }) {
  const errors = [];
  const targetMap = indexTargets(targets, errors);
  const expected = new Map();
  for (const [slug, saved] of Object.entries(lock?.pages || {})) {
    if (saved.status !== 'accepted') continue;
    const entry = entries?.pages?.[slug];
    if (!entry) {
      errors.push(`${slug}: production inventory 缺少 accepted page`);
      continue;
    }
    if (saved.route !== entry.route || saved.source !== entry.source) errors.push(`${slug}: lock route/source 与 production inventory 不匹配`);
    expected.set(`page:${slug}`, { targetType: 'page', targetId: slug, surface: 'parent', tier: 'v1', route: entry.route, source: entry.source, query: null, designRef: `docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/${slug}` });
  }
  for (const [key, saved] of Object.entries(lock?.states || {})) {
    if (saved.status !== 'accepted') continue;
    const entry = entries?.states?.[key];
    if (!entry) {
      errors.push(`${key}: production inventory 缺少 accepted state`);
      continue;
    }
    const source = `parent/src/${entry.route}.vue`;
    if (typeof saved.file !== 'string' || !saved.file.trim() || typeof entry.file !== 'string' || !entry.file.trim()) errors.push(`${key}: lock/inventory state.file 必须是非空映射`);
    if (saved.route !== entry.route || saved.source !== source || saved.query !== entry.query || saved.file !== entry.file) errors.push(`${key}: lock route/source/query/file 与 production inventory 不匹配`);
    if (!saved.codeSha256 || !saved.depsSha) errors.push(`${key}: accepted 缺少 code/deps 指纹`);
    if (saved.evidence?.targetType !== 'state' || saved.evidence?.targetId !== key || !saved.evidence?.manifest || !saved.evidence?.sha256) errors.push(`${key}: 缺少完整 state evidence 绑定`);
    expected.set(`state:${key}`, { targetType: 'state', targetId: key, surface: 'parent', tier: 'v1', route: entry.route, source, query: entry.query, designRef: `docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/${entry.slug}` });
  }
  for (const key of expected.keys()) if (!targetMap.has(key)) errors.push(`${key}: 缺少 accepted evidence`);
  for (const key of targetMap.keys()) if (!expected.has(key)) errors.push(`${key}: 不属于 accepted evidence 清单`);
  for (const [key, expectation] of expected) {
    const current = validateTarget(targetMap.get(key), expectation, context, key, errors);
    compareLockFingerprints(lock.pages[expectation.targetId] || lock.states[expectation.targetId], current, key, errors, 'designSha');
  }
  return errors;
}

export function validateTeacherEvidenceCheck({ entries, lock, targets, context = {} }) {
  const errors = [];
  const targetMap = indexTargets(targets, errors);
  validateUniqueTeacherEvidence(targets, errors);
  const expected = new Map();
  for (const group of ['v1', 'baseline']) {
    for (const [face, saved] of Object.entries(lock?.[group] || {})) {
      const allowed = group === 'v1' ? ['pending', 'accepted'] : ['functional-pending', 'functional-pass'];
      if (!allowed.includes(saved.status)) errors.push(`${face}: ${group} 状态必须为规范值 ${allowed.join('/')}`);
      if (group === 'v1' && saved.status !== 'accepted') continue;
      if (group === 'baseline' && saved.status !== 'functional-pass') continue;
      const entry = entries?.[group]?.[face];
      if (!entry) {
        errors.push(`${face}: production inventory 缺少 ${group} target`);
        continue;
      }
      if (saved.route !== entry.route || saved.source !== entry.source) errors.push(`${face}: lock route/source 与 production inventory 不匹配`);
      expected.set(`design-surface:${face}`, { targetType: 'design-surface', targetId: face, surface: 'teacher', tier: group === 'v1' ? 'v1' : 'baseline', route: entry.route, source: entry.source, query: null, designRef: `docs/design-previews/2026-11-19-teacher-dna-validation/${entry.designDir}` });
    }
  }
  for (const [route, saved] of Object.entries(lock?.noDna || {})) {
    if (saved.status !== 'follow-up') errors.push(`${route}: NO_DNA 不得 accepted/ALIGNED，只能 follow-up`);
    const entry = entries?.noDna?.[route];
    if (!entry || saved.route !== entry.route || saved.source !== entry.source || saved.tier !== entry.tier) errors.push(`${route}: NO_DNA lock route/source/tier 与 production inventory 不匹配`);
  }
  for (const key of expected.keys()) if (!targetMap.has(key)) errors.push(`${key}: 缺少 accepted evidence`);
  for (const key of targetMap.keys()) if (!expected.has(key)) errors.push(`${key}: 不属于 accepted evidence 清单`);
  for (const [key, expectation] of expected) {
    const current = validateTarget(targetMap.get(key), expectation, context, key, errors);
    compareLockFingerprints(lock.v1[expectation.targetId] || lock.baseline[expectation.targetId], current, key, errors, 'designSha256');
  }
  return errors;
}

export function validateGuardManifest(manifest, checkpoint, context = {}) {
  const errors = validateManifestHeader(manifest, checkpoint, context);
  if (!Array.isArray(manifest?.targets) || manifest.targets.length === 0) errors.push('guard evidence targets 不得为空');
  const keys = (manifest?.targets || []).map((target) => `${target?.targetType}:${target?.targetId}`);
  if (new Set(keys).size !== keys.length) errors.push('guard evidence target 重复');
  if (context.guardContract) {
    const expectedKeys = (context.guardContract.guards || []).map((guard) => `${guard.targetType}:${guard.targetId}`).sort();
    if (JSON.stringify([...keys].sort()) !== JSON.stringify(expectedKeys)) errors.push('guard evidence 必须完整覆盖批准契约目标集合');
    for (const target of manifest?.targets || []) {
      const guard = context.guardContract.guards?.find((item) => item.targetId === target.targetId);
      if (!guard) {
        errors.push(`guard target 不在批准契约: ${target.targetId}`);
        continue;
      }
      for (const field of ['targetType', 'surface', 'tier', 'route', 'source', 'query']) {
        if (target[field] !== guard[field]) errors.push(`guard target ${field} 与批准契约不匹配: ${target.targetId}`);
      }
      if (target.designRef !== context.guardContract.designRef || target.designSha256 !== context.guardContract.designSha256) errors.push(`guard design 绑定与批准契约不匹配: ${target.targetId}`);
    }
  }
  for (const [index, target] of (manifest?.targets || []).entries()) {
    const guard = context.guardContract?.guards?.find((item) => item.targetId === target?.targetId);
    const expected = {
      targetType: guard?.targetType || target?.targetType,
      targetId: guard?.targetId || target?.targetId,
      surface: 'parent',
      tier: 'guard',
      route: guard?.route ?? target?.route,
      source: guard?.source ?? target?.source,
      query: guard?.query ?? target?.query,
      designRef: context.guardContract?.designRef || target?.designRef,
      designSha256: context.guardContract?.designSha256 || target?.designSha256,
    };
    errors.push(...validateTargetEvidence(target, { ...context, expected, current: context.current }).map((error) => `guard targets[${index}]: ${error}`));
  }
  if (!/^[a-f0-9]{64}$/.test(manifest?.manifestSha256 || '')) errors.push('guard evidence 缺少 manifestSha256');
  else {
    const { manifestSha256, ...payload } = manifest;
    if (sha256Text(JSON.stringify(payload)) !== manifestSha256) errors.push('guard evidence manifestSha256 不匹配');
  }
  const manifestGenerated = Date.parse(manifest?.generatedAt);
  const checkpointVerified = Date.parse(context.checkpointDocument?.verifiedAt);
  for (const [index, target] of (manifest?.targets || []).entries()) {
    const targetGenerated = Date.parse(target?.generatedAt);
    if (Number.isFinite(manifestGenerated) && Number.isFinite(targetGenerated) && targetGenerated > manifestGenerated) errors.push(`guard targets[${index}].generatedAt 晚于 manifest.generatedAt`);
    if (Number.isFinite(checkpointVerified) && Number.isFinite(targetGenerated) && targetGenerated < checkpointVerified) errors.push(`guard targets[${index}].generatedAt 早于 checkpoint verifiedAt`);
  }
  return errors;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function resolveRepoFile(root, relative, label) {
  const file = path.resolve(root, relative);
  const relativeFile = path.relative(root, file);
  if (relativeFile.startsWith('..') || path.isAbsolute(relativeFile)) throw new Error(`${label} 路径逃逸 repo: ${relative}`);
  if (!fs.existsSync(file)) throw new Error(`${label} 不存在: ${relative}`);
  const real = fs.realpathSync(file);
  const realRelative = path.relative(fs.realpathSync(root), real);
  if (realRelative.startsWith('..') || path.isAbsolute(realRelative)) throw new Error(`${label} symlink 逃逸 repo: ${relative}`);
  return real;
}

function loadTarget(ref, checkpoint, checkpointDocument, evidenceRoot) {
  if (!ref?.manifest) return { error: '缺少 evidence manifest 引用' };
  const file = path.resolve(repoRoot, ref.manifest);
  const relative = path.relative(repoRoot, file);
  if (relative.startsWith('..') || path.isAbsolute(relative)) return { error: `evidence manifest 路径逃逸 repo: ${ref.manifest}` };
  if (fs.existsSync(file)) {
    const real = fs.realpathSync(file);
    const realRelative = path.relative(fs.realpathSync(repoRoot), real);
    if (realRelative.startsWith('..') || path.isAbsolute(realRelative)) return { error: `evidence manifest symlink 逃逸 repo: ${ref.manifest}` };
  }
  if (!fs.existsSync(file)) return { error: `evidence manifest 不存在: ${ref.manifest}` };
  if (sha256EvidenceFile(file) !== ref.sha256) return { error: `evidence manifest hash 不匹配: ${ref.manifest}` };
  const manifest = readJson(file);
  const headerErrors = validateManifestHeader(manifest, checkpoint, { checkpointDocument });
  if (headerErrors.length) return { error: `evidence manifest header 无效: ${headerErrors.join('；')}` };
  if (!Array.isArray(manifest.targets) || manifest.targets.length === 0) return { error: `evidence manifest targets 为空: ${ref.manifest}` };
  const generated = Date.parse(manifest.generatedAt);
  const now = Date.now();
  if (!Number.isFinite(generated) || generated > now + 5 * 60 * 1000 || generated < now - 30 * 24 * 60 * 60 * 1000) return { error: `evidence manifest generatedAt 陈旧或非法: ${ref.manifest}` };
  const keys = manifest.targets.map((target) => `${target?.targetType}:${target?.targetId}`);
  if (new Set(keys).size !== keys.length) return { error: `evidence manifest target 重复: ${ref.manifest}` };
  const matches = (manifest.targets || []).filter((target) => target.targetType === ref.targetType && target.targetId === ref.targetId);
  if (matches.length !== 1) return { error: `evidence target 不唯一: ${ref.targetType}:${ref.targetId}` };
  for (const field of ['surface', 'tier', 'route', 'source', 'query']) {
    if (ref[field] !== undefined && matches[0][field] !== ref[field]) return { error: `evidence target ${field} 与 lock 不匹配: ${ref.targetType}:${ref.targetId}` };
  }
  const targetGenerated = Date.parse(matches[0].generatedAt);
  const checkpointVerified = Date.parse(checkpointDocument?.verifiedAt);
  if (Number.isFinite(targetGenerated) && targetGenerated > generated) return { error: `evidence target.generatedAt 晚于 manifest: ${ref.targetType}:${ref.targetId}` };
  if (Number.isFinite(targetGenerated) && Number.isFinite(checkpointVerified) && targetGenerated < checkpointVerified) return { error: `evidence target.generatedAt 早于 checkpoint: ${ref.targetType}:${ref.targetId}` };
  return { target: matches[0] };
}

function checkpointContext() {
  const relative = 'docs/design-evidence/gate-checkpoint.json';
  const file = resolveRepoFile(repoRoot, relative, 'gate checkpoint');
  const document = readJson(file);
  const errors = validateGateCheckpoint(document);
  if (errors.length) throw new Error(`Gate checkpoint 无效:\n- ${errors.join('\n- ')}`);
  return { document, ref: { uri: 'docs/design-evidence/gate-checkpoint.json', sha256: sha256File(file) } };
}

function evidenceRoot() {
  return path.resolve(repoRoot, process.env.DESIGN_EVIDENCE_ROOT || defaultEvidenceRoot(repoRoot));
}

async function parentContext() {
  const parentDna = await import('./parent-dna-sync.mjs');
  const entries = await parentDna.buildEntries();
  const lock = parentDna.loadLock();
  const checkpoint = checkpointContext();
  const root = evidenceRoot();
  const guardContract = readJson(path.join(repoRoot, 'docs/design-evidence/guard-design-contract.json'));
  const guardContractErrors = validateGuardContract(guardContract, repoRoot);
  if (guardContractErrors.length) throw new Error(`guard design contract 无效: ${guardContractErrors.join('；')}`);
  const currentForTarget = (target, expected) => {
    const slug = expected.targetType === 'page' ? expected.targetId : expected.targetType === 'state' ? expected.targetId.split(':')[0] : null;
    const entry = expected.targetType === 'page' ? entries.pages[expected.targetId] : expected.targetType === 'state' ? entries.states[expected.targetId] : null;
    const designSha256 = entry?.designSha || target.designSha256;
    const designChangedAt = slug
      ? latestGitTimestamp(repoRoot, [path.join(repoRoot, 'docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen', slug), path.join(repoRoot, 'docs/design-previews/2026-11-13-parent-dna-opendesign/_shared/fonts.css'), path.join(repoRoot, 'docs/design-previews/2026-11-13-parent-dna-opendesign/_shared/demo-fixtures.js'), path.join(repoRoot, 'docs/design-previews/2026-11-13-parent-dna-opendesign/_shared/demo-state.js'), path.join(repoRoot, 'docs/design-previews/2026-11-13-parent-dna-opendesign/_shared/nav.js')])
      : latestGitTimestamp(repoRoot, [path.join(repoRoot, expected.source), path.join(repoRoot, 'docs/design-evidence/guard-policy.json')]);
    if (expected.tier === 'guard') {
      const current = parentDna.guardEvidenceFingerprints({ targetId: expected.targetId, source: expected.source, designSha256 });
      return {
        ...current,
        sourceChangedAt: stableChangedAt(current.sourceChangedAt, current.buildCreatedAt),
        designChangedAt: stableChangedAt(designChangedAt, current.buildCreatedAt),
      };
    }
    const base = parentDna.pageEvidenceFingerprints(expected.route, { targetId: expected.targetId, designSha256 });
    return {
      ...base,
      designSha256,
      sourceChangedAt: stableChangedAt(base.sourceChangedAt, base.buildCreatedAt),
      designChangedAt: stableChangedAt(designChangedAt, base.buildCreatedAt),
    };
  };
  return { entries, lock, checkpoint, context: { now: new Date().toISOString(), repoRoot, evidenceRoot: root, checkpoint: checkpoint.ref, checkpointDocument: checkpoint.document, guardContract, currentForTarget } };
}

async function teacherContext() {
  const teacherDna = await import('./teacher-dna-sync.mjs');
  const entries = await teacherDna.buildEntries();
  const lock = teacherDna.loadLock();
  const checkpoint = checkpointContext();
  const root = evidenceRoot();
  const inventoryContract = readJson(teacherDna.contractFile);
  const currentForTarget = (target, expected) => {
    const entry = entries.v1[expected.targetId] || entries.baseline[expected.targetId];
    const current = teacherDna.faceEvidenceFingerprints(expected.route, { targetId: expected.targetId, designSha256: entry?.designSha256 || target.designSha256, requireSemanticPolicy: expected.tier !== 'baseline' });
    const designChangedAt = latestGitTimestamp(repoRoot, [path.join(repoRoot, 'docs/design-previews/2026-11-19-teacher-dna-validation', entry?.designDir || ''), path.join(repoRoot, 'docs/design-previews/2026-11-19-teacher-dna-validation/_shared/fonts.css'), path.join(repoRoot, 'docs/design-previews/2026-11-19-teacher-dna-validation/_shared/teacher-dna.css'), path.join(repoRoot, 'docs/design-previews/2026-11-19-teacher-dna-validation/_shared/teacher-dna.js')]);
    return {
      ...current,
      sourceChangedAt: stableChangedAt(current.sourceChangedAt, current.buildCreatedAt),
      designChangedAt: stableChangedAt(designChangedAt, current.buildCreatedAt),
    };
  };
  return { entries, lock, checkpoint, context: { now: new Date().toISOString(), repoRoot, evidenceRoot: root, checkpoint: checkpoint.ref, checkpointDocument: checkpoint.document, inventoryContract, currentForTarget } };
}

function collectLockTargets(lock, groups, checkpoint, checkpointDocument, root) {
  const targets = [];
  const errors = [];
  for (const group of groups) {
    for (const item of Object.values(lock?.[group] || {})) {
      if (!['accepted', 'functional-pass'].includes(item.status)) continue;
      if (!item.evidence) {
        errors.push(`${item.face || item.slug || item.key || item.route}: 缺少 evidence 引用`);
        continue;
      }
      const loaded = loadTarget(item.evidence, checkpoint, checkpointDocument, root);
      if (loaded.error) errors.push(`${item.face || item.slug || item.key || item.route}: ${loaded.error}`);
      else targets.push(loaded.target);
    }
  }
  return { targets, errors };
}

export async function parentFinalInputs() {
  const { entries, lock, checkpoint, context } = await parentContext();
  const hidden = Object.values(entries.pages).filter((page) => page.status === 'hidden').map((page) => page.slug);
  const inventory = {
    inventorySha256: entries.inventory.sha256,
    expected: entries.inventory.expected,
    pages: Object.keys(entries.pages).filter((slug) => !hidden.includes(slug)),
    hidden,
    pageMeta: entries.pages,
    states: Object.values(entries.states),
  };
  const collected = collectLockTargets(lock, ['pages', 'states'], checkpoint.ref, checkpoint.document, context.evidenceRoot);
  try {
    const guardFile = resolveRepoFile(repoRoot, 'docs/design-evidence/guard-evidence.json', 'guard evidence');
    const guardManifest = readJson(guardFile);
    const guardErrors = validateGuardManifest(guardManifest, checkpoint.ref, { now: context.now, checkpointDocument: checkpoint.document, guardContract: context.guardContract });
    if (guardErrors.length) collected.errors.push(`guard evidence 无效: ${guardErrors.join('；')}`);
    else collected.targets.push(...(guardManifest.targets || []));
  } catch (error) {
    collected.errors.push(`guard evidence 无法读取: ${error.message}`);
  }
  return { inventory, lock, targets: collected.targets, context, errors: collected.errors };
}

async function runParentFinal() {
  const inputs = await parentFinalInputs();
  const errors = [...inputs.errors, ...validateParentFinal(inputs)];
  if (errors.length) throw new Error(`Parent final gate 失败:\n- ${errors.join('\n- ')}`);
  console.log('[design-final] parent 29/4/13/0 通过');
}

export async function teacherFinalInputs() {
  const { entries, lock, checkpoint, context } = await teacherContext();
  const inventory = {
    inventorySha256: entries.inventorySha256,
    expected: entries.expected,
    v1Faces: Object.values(entries.v1).map(({ face, route, designDir }) => ({ face, route, designDir })),
    baselineFaces: Object.values(entries.baseline).map(({ face, route, designDir }) => ({ face, route, designDir })),
    noDnaRoutes: Object.values(entries.noDna).map(({ route }) => route),
  };
  const collected = collectLockTargets(lock, ['v1', 'baseline'], checkpoint.ref, checkpoint.document, context.evidenceRoot);
  return { inventory, lock, targets: collected.targets, context, errors: collected.errors };
}

async function runTeacherFinal() {
  const inputs = await teacherFinalInputs();
  const errors = [...inputs.errors, ...validateTeacherFinal(inputs)];
  if (errors.length) throw new Error(`Teacher final gate 失败:\n- ${errors.join('\n- ')}`);
  console.log('[design-final] teacher 6/8 + 5/7 + 14 分层通过');
}

async function runEvidenceCheck() {
  const { entries, lock, checkpoint, context } = await parentContext();
  const collected = collectLockTargets(lock, ['pages', 'states'], checkpoint.ref, checkpoint.document, context.evidenceRoot);
  const errors = [
    ...collected.errors,
    ...validateParentEvidenceCheck({ entries, lock, targets: collected.targets, context }),
  ];
  const accepted = [...Object.values(lock?.pages || {}), ...Object.values(lock?.states || {})].filter((item) => item.status === 'accepted');
  const teacher = await teacherContext();
  const teacherCollected = collectLockTargets(teacher.lock, ['v1', 'baseline'], teacher.checkpoint.ref, teacher.context.evidenceRoot);
  errors.push(...teacherCollected.errors);
  errors.push(...validateTeacherEvidenceCheck({ entries: teacher.entries, lock: teacher.lock, targets: teacherCollected.targets, context: teacher.context }));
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
