import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { validateTargetEvidence } from './design-evidence.mjs';

test('primary review mirrors use their own capture only with complete per-state coverage', () => {
  const file = new URL('../docs/design-evidence/teacher/10-tasks-detail.json', import.meta.url);
  const target = JSON.parse(fs.readFileSync(file)).targets[0];
  const primary = target.reviews.find(r => r.state === 'default');
  const shot = target.screenshots.find(s => s.state === 'default');
  const other = target.screenshots.find(s => s.state !== 'default');
  shot.capturedAt = new Date(Date.parse(target.build.createdAt) + 1).toISOString();
  const context = { now: target.generatedAt };
  const check = value => validateTargetEvidence(value, context);
  const earlier = new Date(Date.parse(shot.capturedAt) - 1).toISOString();
  for (const [field, time] of [['reviewer', 'reviewedAt'], ['mcpVision', 'generatedAt'], ['semanticGate', 'measuredAt']]) {
    primary[field][time] = shot.capturedAt;
    target[field] = structuredClone(primary[field]);
  }
  assert.ok(Date.parse(other.capturedAt) > Date.parse(shot.capturedAt));
  assert.deepEqual(check(target), []);
  for (const mutate of [
    t => { t.reviewer.uri = 'other.json'; },
    t => { t.mcpVision.model += '-other'; },
    t => { t.semanticGate.elements[0].variant += '-other'; },
    t => { t.reviews.pop(); },
    t => { t.reviews[1].reviewer.reviewedAt = earlier; },
    t => { t.reviews[0].semanticGate.measuredAt = t.semanticGate.measuredAt = earlier; },
    t => { t.generatedAt = shot.capturedAt; },
  ]) {
    const broken = structuredClone(target);
    mutate(broken);
    assert.ok(check(broken).length, String(mutate));
  }
});
