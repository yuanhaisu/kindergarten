#!/usr/bin/env node
/** Stamp one accepted target's current fingerprints into design-build.json. */
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { stampBuildTarget, sha256File, ensureBuildManifest, validateGuardContract } from './design-evidence.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const allowSyntheticFixture = process.env.NODE_ENV === 'test' && process.argv.includes('--test-only-synthetic-fixture');

function valueFlag(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : '';
}

async function main() {
  const surface = valueFlag('--surface');
  const targetId = valueFlag('--target');
  const routeOverride = valueFlag('--route');
  const sourceOverride = valueFlag('--source');
  if (!['parent', 'teacher'].includes(surface) || !targetId) throw new Error('用法: design:build:stamp -- --surface <parent|teacher> --target <targetId>');
  ensureBuildManifest(repoRoot, surface, { allowSyntheticFixture });
  if (surface === 'parent') {
    const parentDna = await import('./parent-dna-sync.mjs');
    const guardContract = JSON.parse(fs.readFileSync(path.join(repoRoot, 'docs/design-evidence/guard-design-contract.json'), 'utf8'));
    const guardErrors = validateGuardContract(guardContract, repoRoot);
    if (guardErrors.length) throw new Error(`guard design contract 无效: ${guardErrors.join('；')}`);
    const guard = guardContract.guards.find((item) => item.targetId === targetId);
    if (guard) {
      const current = parentDna.guardEvidenceFingerprints({ targetId: guard.targetId, source: guard.source, designSha256: guardContract.designSha256, allowUnstamped: true, allowSyntheticFixture });
      stampBuildTarget(repoRoot, surface, guard.targetId, current, { allowSyntheticFixture });
      console.log(`[design-build] 已 stamp ${surface}:${guard.targetId}`);
      return;
    }
    const baseTargetId = targetId.startsWith('32-unavailable:') ? '32-unavailable' : targetId;
    if (targetId.startsWith('32-unavailable:') && !['32-unavailable:default', '32-unavailable:return-home'].includes(targetId)) throw new Error(`未知 32 截图状态: ${targetId}`);
    const entries = await parentDna.buildEntries();
    const state = entries.states[baseTargetId];
    const page = entries.pages[baseTargetId];
    const entry = state || page;
    if (!entry) throw new Error(`未知 parent target: ${targetId}`);
    let route = entry.route;
    if (baseTargetId === '32-unavailable' && (routeOverride || sourceOverride)) {
      parentDna.validateRouteSource(baseTargetId, routeOverride, sourceOverride);
      route = routeOverride;
    }
    if (!route) throw new Error(`pending target 缺少真实 route，请提供 --route/--source: ${targetId}`);
    const current = parentDna.pageEvidenceFingerprints(route, { targetId: baseTargetId, designSha256: entry.designSha, allowUnstamped: true, allowSyntheticFixture });
    stampBuildTarget(repoRoot, surface, baseTargetId, current, { allowSyntheticFixture });
    console.log(`[design-build] 已 stamp ${surface}:${baseTargetId}`);
  } else {
    const teacherDna = await import('./teacher-dna-sync.mjs');
    const entries = await teacherDna.buildEntries();
    const entry = entries.v1[targetId] || entries.baseline[targetId];
    if (!entry) throw new Error(`未知 teacher target: ${targetId}`);
    const current = teacherDna.faceEvidenceFingerprints(entry.route, { targetId, designSha256: entry.designSha256, allowUnstamped: true, requireSemanticPolicy: entry.tier !== 'baseline', allowSyntheticFixture });
    stampBuildTarget(repoRoot, surface, targetId, current, { allowSyntheticFixture });
  }
  console.log(`[design-build] 已 stamp ${surface}:${targetId}`);
}

main().catch((error) => {
  console.error(`[design-build] ${error.message}`);
  process.exitCode = 1;
});
