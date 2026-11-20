// Dependency-free validator for the verdict.json contract in spec #133.
// It enforces the evidence structure and the PASS invariants the reviewer
// protocol depends on; it is intentionally stricter than JSON Schema alone.
//
// CLI: node scripts/dna-review/validate-verdict.mjs <verdict.json> [...]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VERDICTS = new Set(['PASS', 'FAIL', 'BLOCKED']);
const NEXT_ACTIONS = new Set(['done', 'fix']);
const SEVERITIES = new Set(['P1', 'P2']);

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isInt = (value) => Number.isInteger(value);
const isString = (value) => typeof value === 'string';

export function validateVerdict(value) {
  const errors = [];
  const fail = (message) => errors.push(message);

  if (!isObject(value)) return { valid: false, errors: ['verdict must be an object'] };

  if (!isString(value.slice_id) || !value.slice_id) fail('slice_id is required');
  if (!VERDICTS.has(value.verdict)) fail(`verdict must be PASS|FAIL|BLOCKED, got ${JSON.stringify(value.verdict)}`);
  if (!isInt(value.score) || value.score < 0 || value.score > 100) fail('score must be an integer 0..100');
  if (!isString(value.review_path) || !value.review_path) fail('review_path is required');
  if (!NEXT_ACTIONS.has(value.next_action)) fail('next_action must be done|fix');

  if (!isObject(value.scope_check)) {
    fail('scope_check is required');
  } else {
    if ('unrelated_changes' in value.scope_check && !Array.isArray(value.scope_check.unrelated_changes)) {
      fail('scope_check.unrelated_changes must be an array');
    }
    if ('manifest_mismatch' in value.scope_check && typeof value.scope_check.manifest_mismatch !== 'boolean') {
      fail('scope_check.manifest_mismatch must be boolean');
    }
  }

  const evidence = value.evidence;
  if (!isObject(evidence)) {
    fail('evidence is required');
  } else {
    const screenshots = evidence.screenshots;
    if (!isObject(screenshots)) {
      fail('evidence.screenshots is required');
    } else {
      if (!Array.isArray(screenshots.files) || screenshots.files.length === 0) {
        fail('evidence.screenshots.files must be a non-empty array');
      }
      if (typeof screenshots.recaptured !== 'boolean') {
        fail('evidence.screenshots.recaptured must be boolean');
      }
    }

    const dom = evidence.dom;
    if (!isObject(dom)) {
      fail('evidence.dom is required');
    } else {
      if (!isInt(dom.checks) || dom.checks < 0) fail('evidence.dom.checks must be a non-negative integer');
      if (!isInt(dom.console_errors) || dom.console_errors < 0) fail('evidence.dom.console_errors must be a non-negative integer');
      if (typeof dom.overflow !== 'boolean') fail('evidence.dom.overflow must be boolean');
    }

    const vision = evidence.mcp_vision;
    if (!isObject(vision)) {
      fail('evidence.mcp_vision is required (tool failure means BLOCKED, never PASS)');
    } else {
      if (!isString(vision.model) || !vision.model) fail('evidence.mcp_vision.model is required');
      if (!new Set(['pass', 'fail', 'blocked']).has(vision.verdict)) {
        fail('evidence.mcp_vision.verdict must be pass|fail|blocked');
      }
      if (!Array.isArray(vision.blocking)) fail('evidence.mcp_vision.blocking must be an array');
    }

    const impeccable = evidence.impeccable;
    if (!isObject(impeccable)) {
      fail('evidence.impeccable is required');
    } else {
      if (!new Set(['pass', 'findings']).has(impeccable.detect)) {
        fail('evidence.impeccable.detect must be pass|findings');
      }
      if (!Array.isArray(impeccable.blocking)) fail('evidence.impeccable.blocking must be an array');
    }

    if (!Array.isArray(evidence.interactions)) {
      fail('evidence.interactions must be an array');
    } else {
      evidence.interactions.forEach((item, index) => {
        if (!isObject(item) || !isString(item.action) || typeof item.ok !== 'boolean') {
          fail(`evidence.interactions[${index}] must be {action: string, ok: boolean}`);
        }
      });
    }
  }

  if (!Array.isArray(value.findings)) {
    fail('findings must be an array');
  } else {
    value.findings.forEach((finding, index) => {
      if (!isObject(finding) || !SEVERITIES.has(finding.severity)) {
        fail(`findings[${index}].severity must be P1|P2`);
      } else {
        if (!isString(finding.issue) || !finding.issue) fail(`findings[${index}].issue is required`);
        if (!isString(finding.evidence) || !finding.evidence) fail(`findings[${index}].evidence is required`);
      }
    });
  }

  // PASS invariants: every hard gate must be green and no P1 may stand.
  if (value.verdict === 'PASS') {
    if (isObject(evidence)) {
      if (isObject(evidence.mcp_vision) && evidence.mcp_vision.verdict !== 'pass') {
        fail('PASS requires evidence.mcp_vision.verdict === "pass"');
      }
      if (isObject(evidence.impeccable) && !Array.isArray(evidence.impeccable.blocking)) {
        // already reported above
      } else if (isObject(evidence.impeccable) && evidence.impeccable.blocking.length > 0) {
        fail('PASS requires no blocking impeccable findings');
      }
      if (isObject(evidence.dom)) {
        if (evidence.dom.console_errors !== 0) fail('PASS requires evidence.dom.console_errors === 0');
        if (evidence.dom.overflow !== false) fail('PASS requires evidence.dom.overflow === false');
      }
    }
    if (Array.isArray(value.findings) && value.findings.some((f) => isObject(f) && f.severity === 'P1')) {
      fail('PASS cannot carry a P1 finding');
    }
  }

  // BLOCKED is only for environment/tool failures; name the blocked gate.
  if (value.verdict === 'BLOCKED') {
    const blockedVision = isObject(evidence) && isObject(evidence.mcp_vision) && evidence.mcp_vision.verdict === 'blocked';
    const reason = isString(value.blocked_reason) && value.blocked_reason.length > 0;
    if (!blockedVision && !reason) {
      fail('BLOCKED requires evidence.mcp_vision.verdict === "blocked" or a blocked_reason');
    }
  }

  return { valid: errors.length === 0, errors };
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  const files = process.argv.slice(2);
  if (files.length === 0) {
    console.error('usage: node scripts/dna-review/validate-verdict.mjs <verdict.json> [...]');
    process.exit(2);
  }
  let failed = 0;
  for (const file of files) {
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
      console.error(`${file}: cannot read JSON: ${error.message}`);
      failed += 1;
      continue;
    }
    const result = validateVerdict(parsed);
    if (result.valid) {
      console.log(`${file}: valid (${parsed.verdict})`);
    } else {
      failed += 1;
      console.error(`${file}: invalid`);
      for (const error of result.errors) console.error(`  - ${error}`);
    }
  }
  process.exit(failed === 0 ? 0 : 1);
}
