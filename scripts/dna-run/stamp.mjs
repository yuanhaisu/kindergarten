// Collect entries once per build. Each write still verifies the build session.
import { ensureBuildManifest, stampBuildTarget, validateGuardContract } from '../design-evidence.mjs';
import { root, read } from './core.mjs';
import assert from 'node:assert/strict';

const surface = process.argv[2];
if (!['parent', 'teacher'].includes(surface)) throw Error('用法: node scripts/dna-run/stamp.mjs parent|teacher');
const session = ensureBuildManifest(root, surface);
const dna = await import('../' + surface + '-dna-sync.mjs');
const entries = await dna.buildEntries();
const jobs = new Map();

if (surface === 'parent') {
  const contract = read('docs/design-evidence/guard-design-contract.json');
  assert.deepEqual(validateGuardContract(contract, root), []);
  for (const {targetId, source} of contract.guards) {
    jobs.set(targetId, () => dna.guardEvidenceFingerprints({
      targetId, source, designSha256: contract.designSha256, allowUnstamped: true,
    }));
  }
  for (const [targetId, entry] of Object.entries({...entries.pages, ...entries.states})) {
    if (entry.status === 'hidden') continue;
    assert.ok(entry.route && entry.designSha, targetId);
    jobs.set(targetId, () => dna.pageEvidenceFingerprints(entry.route, {
      targetId, designSha256: entry.designSha, allowUnstamped: true,
    }));
  }
} else {
  for (const [targetId, entry] of Object.entries({...entries.v1, ...entries.baseline})) {
    assert.ok(entry.route && entry.designSha256, targetId);
    jobs.set(targetId, () => dna.faceEvidenceFingerprints(entry.route, {
      targetId, designSha256: entry.designSha256, allowUnstamped: true,
      requireSemanticPolicy: entry.tier !== 'baseline',
    }));
  }
}

const file = surface + '/dist/build/mp-weixin/design-build.json';
for (const [targetId, compute] of jobs) {
  const current = compute();
  const manifest = read(file);
  assert.equal(manifest.sha256, session.sha256);
  assert.equal(manifest.createdAt, session.createdAt);
  const old = manifest.targets[targetId];
  const fields = ['codeSha256', 'depsSha', 'designSha256', 'supportSha256', 'sharedSha256', 'tokenSha256'];
  if (old && fields.every(key => old[key] === current[key])) continue;
  stampBuildTarget(root, surface, targetId, current);
  console.log('stamp', surface, targetId);
}
const result = ensureBuildManifest(root, surface);
assert.equal(result.createdAt, session.createdAt);
assert.ok(jobs.size && [...jobs.keys()].every(key => result.targets[key]));
console.log(surface, jobs.size, '项构建指纹已核对');
