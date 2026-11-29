// Self-tests for the verdict validator. Run:
//   node --test scripts/dna-review/verdict.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateVerdict } from './validate-verdict.mjs';

const good = () => ({
  slice_id: 'teacher-dna-01',
  verdict: 'PASS',
  score: 90,
  scope_check: { manifest_mismatch: false, unrelated_changes: [] },
  evidence: {
    screenshots: { files: ['.claude/runs/x/empty.png'], recaptured: true },
    dom: { checks: 20, console_errors: 0, overflow: false },
    mcp_vision: { model: 'deepseek-v4-flash-vision-exp', verdict: 'pass', blocking: [] },
    impeccable: { detect: 'findings', blocking: [] },
    interactions: [{ action: 'publish -> published', ok: true }],
  },
  findings: [],
  review_path: '.claude/runs/x/review.md',
  next_action: 'done',
});

test('a complete PASS verdict validates', () => {
  const result = validateVerdict(good());
  assert.deepEqual(result.errors, []);
  assert.equal(result.valid, true);
});

test('unknown verdict is rejected', () => {
  const v = good();
  v.verdict = 'MAYBE';
  assert.match(validateVerdict(v).errors.join(' '), /verdict/);
});

test('PASS with a P1 finding is rejected', () => {
  const v = good();
  v.findings.push({ severity: 'P1', issue: 'canvas too dark', evidence: 'computed rgb(236, 230, 215)' });
  assert.match(validateVerdict(v).errors.join(' '), /P1/);
});

test('PASS with a failing vision verdict is rejected', () => {
  const v = good();
  v.evidence.mcp_vision.verdict = 'fail';
  assert.match(validateVerdict(v).errors.join(' '), /mcp_vision/);
});

test('PASS with console errors or overflow is rejected', () => {
  const v = good();
  v.evidence.dom.console_errors = 1;
  v.evidence.dom.overflow = true;
  const errors = validateVerdict(v).errors.join(' ');
  assert.match(errors, /console_errors/);
  assert.match(errors, /overflow/);
});

test('missing evidence sections are named', () => {
  const v = good();
  delete v.evidence.mcp_vision;
  delete v.evidence.impeccable;
  const errors = validateVerdict(v).errors.join(' ');
  assert.match(errors, /mcp_vision/);
  assert.match(errors, /impeccable/);
});

test('BLOCKED verdict requires the blocked vision state or an explicit reason', () => {
  const v = good();
  v.verdict = 'BLOCKED';
  assert.match(validateVerdict(v).errors.join(' '), /BLOCKED/);
  v.evidence.mcp_vision.verdict = 'blocked';
  assert.deepEqual(validateVerdict(v).errors, []);
});

test('interaction entries require action and boolean ok', () => {
  const v = good();
  v.evidence.interactions.push({ action: 42, ok: 'yes' });
  const errors = validateVerdict(v).errors.join(' ');
  assert.match(errors, /interactions/);
});
