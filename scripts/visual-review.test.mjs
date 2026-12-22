import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { validateTargetEvidence, verifyEvidenceFiles } from './design-evidence.mjs';
import { createSyntheticTarget } from './fixtures/design-evidence-fixture.mjs';

const sha256 = body => createHash('sha256').update(body).digest('hex');
const at = minutes => new Date(Date.now() + minutes * 60000).toISOString();

function createEvidenceFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'session-review-'));
  const hash = 'a'.repeat(64);
  const target = createSyntheticTarget({
    artifactRoot: root,
    target: { targetType: 'page', targetId: 'fixture-page', surface: 'parent', tier: 'v1',
      route: 'pages/index/index', source: 'parent/src/pages/index/index.vue', designRef: 'docs/design-previews/parent/fixture-page' },
    current: { designSha256: hash, codeSha256: hash, depsSha: hash, supportSha256: hash,
      sharedSha256: hash, tokenSha256: hash, buildSha256: hash,
      policySha256: sha256(fs.readFileSync(new URL('../docs/design-evidence/semantic-policy.json', import.meta.url))) },
  });
  return { root, target, context: { allowSyntheticFixture: true } };
}

test('legacy records reject unexpected sources, blocking findings and failed raw results', t => {
  const { root, target, context } = createEvidenceFixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const original = target.mcpVision;
  const file = path.join(root, original.uri);
  const raw = JSON.parse(fs.readFileSync(file));
  for (const change of [{ source: 'unknown' }, { blocking: ['遮挡'] }]) {
    const invalid = { ...target, mcpVision: { ...original, ...change } };
    assert.ok(validateTargetEvidence(invalid, context).length);
    assert.ok(verifyEvidenceFiles(invalid, root, context).length);
  }
  for (const change of [{ source: 'unknown' }, { blocking: ['遮挡'] },
    ...[{ verdict: 'fail' }, { parse_ok: false }, { blocking: ['遮挡'] }].map(delta => ({
      result: { verdict: 'pass', parse_ok: true, blocking: [], ...delta },
    }))]) {
    const body = JSON.stringify({ ...raw, ...change });
    fs.writeFileSync(file, body);
    target.mcpVision = { ...original, sha256: sha256(body) };
    assert.ok(verifyEvidenceFiles(target, root, context).length);
  }
});

test('current-session visual review requires one source and the exact build, shot and original verdict', (t) => {
  const { root, target, context } = createEvidenceFixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { uri, sha256: oldHash, ...base } = target.mcpVision;
  const raw = { ...base, state: 'default', source: 'current-session', model: 'Codex',
    targetId: target.targetId, buildSha256: target.build.sha256, blocking: [], summary: '标题、按钮与底栏无遮挡' };
  delete target.mcpVision;
  const write = value => {
    const body = JSON.stringify(value);
    fs.writeFileSync(path.join(root, uri), body);
    return sha256(body);
  };
  target.visualReview = { ...raw, uri, sha256: write(raw) };
  assert.deepEqual(validateTargetEvidence(target, context), []);
  assert.deepEqual(verifyEvidenceFiles(target, root, context), []);
  assert.equal(Object.hasOwn(target, 'mcpVision'), false);
  for (const change of [{ source: 'other' }, { targetId: 'other' }, { buildSha256: '0'.repeat(64) },
    { state: 'other' }, { summary: ' ' }, { verdict: 'FAIL' }, { blocking: ['遮挡'] },
    { generatedAt: at(-90) }, { screenshotSha256: '0'.repeat(64) }]) {
    assert.ok(validateTargetEvidence({ ...target, visualReview: { ...target.visualReview, ...change } }, context).length);
  }
  assert.ok(validateTargetEvidence({ ...target, mcpVision: { ...base, uri, sha256: oldHash } }, context).length);
  for (const change of [{ summary: 'different' }, { blocking: ['遮挡'] }, { source: 'external' },
    { targetId: 'other' }, { buildSha256: '0'.repeat(64) }, { model: 'other' }, { verdict: 'FAIL' }]) {
    target.visualReview.sha256 = write({ ...raw, ...change });
    assert.ok(verifyEvidenceFiles(target, root, context).length, JSON.stringify(change));
  }
});
