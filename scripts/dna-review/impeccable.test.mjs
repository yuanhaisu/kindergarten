// Detector severity gate: advisory never blocks, warning blocks only for the
// spec's clipping/overflow categories, and detector exit 2 alone is not FAIL.
import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyImpeccableRun } from './impeccable-rules.mjs';

const finding = (antipattern, severity, extra = {}) => ({
  antipattern,
  severity,
  category: severity,
  snippet: antipattern,
  line: 1,
  file: 'index.html',
  ...extra,
});

test('advisory findings never block and keep exit 2 non-fatal', () => {
  const result = classifyImpeccableRun({
    exit: 2,
    findings: [finding('em-dash-overuse', 'advisory'), finding('design-system-colors', 'warning')],
  });
  assert.deepEqual(result.blocking, []);
  assert.equal(result.ok, true);
  assert.equal(result.exit_2_without_blocking, true);
  assert.equal(result.advisory.length, 1);
  assert.equal(result.warnings.length, 1);
});

test('overflow and clipping warnings are blocking per spec #133', () => {
  const result = classifyImpeccableRun({
    exit: 2,
    findings: [finding('text-overflow', 'warning'), finding('cramped-padding', 'warning')],
  });
  assert.equal(result.blocking.length, 1);
  assert.match(result.blocking[0].antipattern, /overflow/);
  assert.equal(result.warnings.length, 1);
});

test('error severity is blocking even without an overflow rule id', () => {
  const result = classifyImpeccableRun({ exit: 2, findings: [finding('broken-contrast', 'error')] });
  assert.equal(result.blocking.length, 1);
  assert.equal(result.ok, false);
});

test('a clean detector run is ok regardless of advisory-only exit zero', () => {
  const result = classifyImpeccableRun({ exit: 0, findings: [] });
  assert.equal(result.ok, true);
  assert.equal(result.exit_2_without_blocking, false);
});
