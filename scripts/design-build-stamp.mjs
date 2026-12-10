#!/usr/bin/env node
/** Stamp one accepted target's current fingerprints into design-build.json. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stampBuildTarget } from './design-evidence.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function valueFlag(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : '';
}

async function main() {
  const surface = valueFlag('--surface');
  const targetId = valueFlag('--target');
  if (!['parent', 'teacher'].includes(surface) || !targetId) throw new Error('用法: design:build:stamp -- --surface <parent|teacher> --target <targetId>');
  if (surface === 'parent') {
    const parentDna = await import('./parent-dna-sync.mjs');
    const entries = await parentDna.buildEntries();
    const state = entries.states[targetId];
    const page = entries.pages[targetId];
    const entry = state || page;
    if (!entry) throw new Error(`未知 parent target: ${targetId}`);
    const current = parentDna.pageEvidenceFingerprints(entry.route, { targetId, designSha256: entry.designSha, allowUnstamped: true });
    stampBuildTarget(repoRoot, surface, targetId, current);
  } else {
    const teacherDna = await import('./teacher-dna-sync.mjs');
    const entries = await teacherDna.buildEntries();
    const entry = entries.v1[targetId] || entries.baseline[targetId];
    if (!entry) throw new Error(`未知 teacher target: ${targetId}`);
    const current = teacherDna.faceEvidenceFingerprints(entry.route, { targetId, designSha256: entry.designSha256, allowUnstamped: true });
    stampBuildTarget(repoRoot, surface, targetId, current);
  }
  console.log(`[design-build] 已 stamp ${surface}:${targetId}`);
}

main().catch((error) => {
  console.error(`[design-build] ${error.message}`);
  process.exitCode = 1;
});
