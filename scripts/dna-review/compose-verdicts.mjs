#!/usr/bin/env node
// Compose per-page verdict.json + review.md from baseline evidence.
//
// This does not replace the reviewer: it packages the re-captured screenshots,
// DOM/contrast/design-system results, mcp-vision claims and impeccable findings
// into the schema from spec #133, then validates every verdict it writes.
//
// Severity gate (spec #133):
// - Only measured blocking defects fail a page: overflow/clipping, contrast
//   below 4.5:1 (3:1 large), broken unlabeled images, hit targets <44px,
//   indistinguishable states, new hues/card shadows.
// - mcp-vision claims are evidence, not verdicts: contrast/overflow claims are
//   adjudicated against the DOM scan; unmeasurable claims stay P2.
// - impeccable exit 2 and advisory/warnings never fail a page by themselves.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateVerdict } from './validate-verdict.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const args = process.argv.slice(2);
const getFlag = (name, fallback = null) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const DIR = path.resolve(getFlag('--dir', path.join(ROOT, '.claude/runs/teacher-dna/t01b/baseline')));

const readJson = (file, fallback = null) => {
  if (!fs.existsSync(file)) return fallback;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
};

const baseline = readJson(path.join(DIR, 'baseline.json'));
const vision = readJson(path.join(DIR, 'vision.json'));
const visionRetry = readJson(path.join(DIR, 'vision-retry.json'));
const impeccable = readJson(path.join(DIR, 'impeccable.json'), { results: [] });

if (!baseline) throw new Error(`missing baseline.json in ${DIR}`);
if (!vision) throw new Error(`missing vision.json in ${DIR}`);

// Retried vision runs supersede the truncated first attempt for the same state.
const mergedVision = new Map();
for (const result of vision.results || []) mergedVision.set(`${result.page}|${result.state}`, result);
for (const result of visionRetry?.results || []) mergedVision.set(`${result.page}|${result.state}`, result);
const visionByPage = new Map();
for (const result of mergedVision.values()) {
  if (!visionByPage.has(result.page)) visionByPage.set(result.page, []);
  visionByPage.get(result.page).push(result);
}
const impeccableByPage = new Map((impeccable.results || []).map((result) => [result.page, result]));

function readPriorArt(pageName) {
  const log = path.join(DIR, 'prior', `${pageName}.log`);
  if (!fs.existsSync(log)) return null;
  const text = fs.readFileSync(log, 'utf8');
  const passed = (text.match(/^PASS /gm) || []).length;
  const failed = (text.match(/^FAIL /gm) || []).length;
  return { log: path.relative(ROOT, log).replace(/\\/g, '/'), passed, failed };
}

const genericChecksPerState = (state) => {
  // canvas + page title + overflow + outside-viewport + tiny-text + card-shadow,
  // plus one hit-area probe per primary selector, plus measured text contrast.
  return 6
    + (state.info?.targets ? Object.keys(state.info.targets).length : 0)
    + (state.contrast?.checked || 0)
    + (state.design_system ? 1 : 0);
};

// A vision blocking claim is only a verdict input when the DOM can measure it.
function adjudicateClaim(claim, stateData) {
  if (/对比度|contrast/i.test(claim)) {
    const contrast = stateData?.contrast;
    if (!contrast) return { status: 'unreviewed', evidence: 'no DOM contrast scan for this state' };
    const blocking = (contrast.violations || []).filter((violation) => violation.severity === 'blocking');
    if (blocking.length === 0) {
      const min = contrast.lowest?.[0];
      const placeholders = (contrast.placeholders || [])
        .map((entry) => `placeholder ${entry.ratio}:1`)
        .join(', ');
      return {
        status: 'rejected',
        evidence: `DOM WCAG scan: ${contrast.checked} text elements, 0 below threshold; lowest ${min?.ratio}:1 (${min?.cls || min?.tag})${placeholders ? `; ${placeholders}` : ''}`,
        measurement: { checked: contrast.checked, min_ratio: min?.ratio },
      };
    }
    const worst = blocking[0];
    return {
      status: 'confirmed',
      severity: 'P1',
      evidence: `DOM WCAG scan: ${blocking.length} text elements below threshold; ${worst.cls || worst.tag} ${worst.ratio}:1 < ${worst.threshold}:1`,
    };
  }
  if (/裁切|溢出|overflow|clip|越界/i.test(claim)) {
    const overflow = (stateData?.problems || []).some(
      (problem) => problem.rule === 'horizontal-overflow' && problem.severity === 'blocking',
    );
    const outside = (stateData?.problems || []).find((problem) => problem.rule === 'element-outside-viewport');
    if (!overflow && !outside) {
      return {
        status: 'rejected',
        evidence: `DOM overflow scan: scrollWidth ${stateData?.info?.scrollWidth ?? 'n/a'}px, no element outside the 390px viewport`,
      };
    }
    return {
      status: 'confirmed',
      severity: 'P1',
      evidence: overflow ? 'horizontal overflow detected' : outside.detail,
    };
  }
  return {
    status: 'unreviewed',
    evidence: 'not measurable by the DOM harness; carried as a P2 suggestion, not a gate',
  };
}

function dedupeDesignWarnings(page) {
  const seen = new Set();
  const kept = [];
  for (const warning of page.design_system?.warnings || []) {
    const key = `${warning.rule}|${warning.value}|${warning.source?.file}:${warning.source?.line}|${warning.element?.cls}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(warning);
  }
  return kept;
}

function buildReview(page, verdict, visionResults, impeccableResult, adjudication, designWarnings) {
  const lines = [];
  lines.push(`# ${page.page} baseline review`);
  lines.push(`- verdict: **${verdict.verdict}** (score ${verdict.score})`);
  lines.push(`- captured: ${baseline.generated_at}`);
  lines.push(`- viewport: 390×844 @ dsf 1`);
  lines.push(`- source: \`${page.file}\``);
  lines.push('');
  lines.push('## States');
  for (const state of page.states) {
    const blocking = state.problems.filter((problem) => problem.severity === 'blocking');
    const min = state.contrast?.lowest?.[0]?.ratio;
    lines.push(
      `- \`${state.name}\` — canvas ${state.info?.canvas ?? 'n/a'}, title ${state.info?.title?.size ?? 'n/a'}, ${blocking.length} blocking, contrast checked ${state.contrast?.checked ?? 0} (min ${min ?? 'n/a'}:1), shot \`${path.basename(state.screenshot || '')}\` (\`${page.state_hashes[state.name] || 'n/a'}\`)`,
    );
  }
  lines.push('');
  lines.push('## Design system');
  if (!page.design_system?.resolved) {
    lines.push('- UNRESOLVED: no page/batch DNA declaration; repo-root DESIGN.md was not used.');
  } else {
    lines.push(`- reference: \`${page.design_system.path}\` (${page.design_system.source})`);
    lines.push(`- blocking: ${page.design_system.blocking.length}; warnings: ${designWarnings.length}`);
    for (const finding of page.design_system.blocking) {
      lines.push(`- P1 ${finding.rule}: ${finding.value} — ${finding.source?.file}:${finding.source?.line}`);
    }
    for (const finding of designWarnings) {
      lines.push(`- P2 ${finding.rule}: ${finding.element?.cls || finding.element?.tag} ${finding.value} — ${finding.source?.file}:${finding.source?.line}${finding.state ? ` (${finding.state})` : ''}`);
    }
  }
  lines.push('');
  lines.push('## Interactions');
  for (const item of page.interactions) {
    lines.push(`- ${item.ok ? 'PASS' : 'FAIL'} ${item.action}${item.detail ? ` — ${item.detail}` : ''}`);
  }
  lines.push('');
  const priorArt = readPriorArt(page.page);
  lines.push('## Prior-art exhaustive check');
  if (!priorArt) {
    lines.push('- not available for this page');
  } else {
    lines.push(`- ${priorArt.log}: ${priorArt.passed} passed, ${priorArt.failed} failed`);
  }
  lines.push('');
  lines.push('## mcp-vision');
  if (visionResults.length === 0) {
    lines.push('- BLOCKED: no vision result for this page.');
  } else {
    for (const result of visionResults) {
      lines.push(`- \`${result.state}\`: ${result.verdict} (parse ${result.parse_ok}); blocking ${JSON.stringify(result.blocking || [])}`);
      if (result.summary) lines.push(`  - ${result.summary}`);
      for (const suggestion of result.suggestions || []) lines.push(`  - suggestion: ${suggestion}`);
    }
  }
  if (adjudication.length) {
    lines.push('');
    lines.push('### Claim adjudication');
    for (const item of adjudication) {
      lines.push(`- [${item.status}] \`${item.state}\`: ${item.claim} — ${item.evidence}`);
    }
  }
  lines.push('');
  lines.push('## impeccable');
  if (!impeccableResult) {
    lines.push('- not run');
  } else {
    lines.push(`- detect exit ${impeccableResult.exit}; ${impeccableResult.advisory?.length || 0} advisory, ${impeccableResult.warnings?.length || 0} warning, ${impeccableResult.blocking?.length || 0} blocking`);
    lines.push(`- design-system context: not loaded (--no-design-system); the declared DNA reference is the authority`);
    lines.push(`- severity gate: advisory never blocks; warnings block only for clipping/overflow per spec #133; exit 2 alone is not FAIL${impeccableResult.exit_2_without_blocking ? ' (this run: exit 2 with 0 blocking)' : ''}`);
    for (const finding of impeccableResult.advisory || []) lines.push(`- advisory ${finding.antipattern}: ${finding.snippet}`);
    for (const finding of impeccableResult.warnings || []) {
      const adjudicated = finding.antipattern === 'overused-font' ? ' (adjudicated non-blocking: pinned DNA font)' : '';
      lines.push(`- warning ${finding.antipattern}: ${finding.snippet}${adjudicated}`);
    }
    for (const finding of impeccableResult.blocking || []) lines.push(`- BLOCKING ${finding.antipattern}: ${finding.snippet}`);
    if (!(impeccableResult.findings || []).length) lines.push('- no findings');
  }
  lines.push('');
  lines.push('## Findings');
  if (verdict.findings.length === 0) {
    lines.push('- none');
  } else {
    for (const finding of verdict.findings) {
      lines.push(`- ${finding.severity}: ${finding.issue} (${finding.evidence})`);
    }
  }
  lines.push('');
  return `${lines.join('\n')}\n`;
}

let failed = false;
const written = [];
for (const page of baseline.pages) {
  const visionResults = visionByPage.get(page.page) || [];
  const impeccableResult = impeccableByPage.get(page.page);
  const designWarnings = dedupeDesignWarnings(page);

  const visionBlocked = vision.blocked === true || visionResults.length === 0;
  const visionGap = visionResults.some((result) => result.parse_ok === false || result.verdict === 'unknown');
  const blocked = visionBlocked || visionGap;

  const findings = [];
  for (const problem of page.blocking) {
    findings.push({
      severity: 'P1',
      file: page.file,
      issue: `${problem.rule} (${problem.state})`,
      evidence: problem.detail,
      suggestion: 'Fix the blocking defect without redesigning the page.',
    });
  }
  for (const error of page.console_errors) {
    findings.push({ severity: 'P1', file: page.file, issue: 'console error', evidence: error });
  }
  for (const item of page.interactions.filter((entry) => !entry.ok)) {
    findings.push({ severity: 'P1', file: page.file, issue: `interaction failed: ${item.action}`, evidence: item.detail || 'probe returned false' });
  }
  if (page.interaction_error) {
    findings.push({ severity: 'P1', file: page.file, issue: 'interaction probe error', evidence: page.interaction_error });
  }
  for (const finding of page.design_system?.blocking || []) {
    findings.push({
      severity: 'P1',
      file: finding.source?.file || page.file,
      issue: `design-system new hue: ${finding.value}`,
      evidence: `${finding.element?.cls || finding.element?.tag} at ${finding.source?.file}:${finding.source?.line} (${finding.state})`,
    });
  }
  for (const warning of designWarnings) {
    findings.push({
      severity: 'P2',
      file: warning.source?.file || page.file,
      issue: `design-system ${warning.rule}: ${warning.value}`,
      evidence: `${warning.element?.cls || warning.element?.tag} at ${warning.source?.file}:${warning.source?.line}`,
    });
  }

  const adjudication = [];
  for (const result of visionResults) {
    const stateData = page.states.find((state) => state.name === result.state);
    for (const claim of result.blocking || []) {
      const outcome = adjudicateClaim(claim, stateData);
      adjudication.push({ state: result.state, claim, ...outcome });
      if (outcome.status === 'confirmed') {
        findings.push({
          severity: outcome.severity || 'P1',
          file: page.file,
          issue: `mcp-vision claim confirmed: ${claim}`,
          evidence: `${outcome.evidence} (${result.state})`,
        });
      } else if (outcome.status === 'unreviewed') {
        findings.push({
          severity: 'P2',
          file: page.file,
          issue: `mcp-vision claim unverified: ${claim}`,
          evidence: `${outcome.evidence} (${result.state})`,
        });
      }
    }
    for (const suggestion of result.suggestions || []) {
      findings.push({
        severity: 'P2',
        file: page.file,
        issue: suggestion,
        evidence: `mcp-vision ${result.state} (${result.model})`,
      });
    }
  }

  for (const finding of impeccableResult?.blocking || []) {
    findings.push({ severity: 'P1', file: page.file, issue: `impeccable blocking ${finding.antipattern}`, evidence: finding.snippet });
  }
  for (const finding of impeccableResult?.warnings || []) {
    if (finding.antipattern === 'overused-font') continue; // pinned DNA fonts: adjudicated non-blocking
    findings.push({
      severity: 'P2',
      file: page.file,
      issue: `impeccable ${finding.antipattern}: ${finding.snippet}`,
      evidence: `impeccable detect (${finding.severity})`,
    });
  }

  const priorArt = readPriorArt(page.page);
  if (priorArt?.failed) {
    findings.push({
      severity: 'P1',
      file: page.file,
      issue: `prior-art check failures: ${priorArt.failed}`,
      evidence: priorArt.log,
    });
  }

  const p1 = findings.filter((finding) => finding.severity === 'P1');
  const p2 = findings.filter((finding) => finding.severity === 'P2');
  const verdictName = blocked ? 'BLOCKED' : p1.length ? 'FAIL' : 'PASS';
  const score = verdictName === 'BLOCKED'
    ? 0
    : verdictName === 'FAIL'
      ? Math.max(40, 80 - p1.length * 10 - p2.length * 2)
      : Math.max(80, 100 - p2.length * 2);

  const checks =
    page.interactions.length +
    page.states.reduce((sum, state) => sum + genericChecksPerState(state), 0) +
    (priorArt ? priorArt.passed + priorArt.failed : 0);
  const confirmedClaims = adjudication.filter((item) => item.status === 'confirmed');
  const verdict = {
    slice_id: `teacher-dna-${page.page.slice(0, 2)}`,
    verdict: verdictName,
    score,
    scope_check: { manifest_mismatch: false, unrelated_changes: [] },
    evidence: {
      screenshots: {
        files: page.states.map((state) => path.relative(ROOT, state.screenshot).replace(/\\/g, '/')),
        recaptured: true,
      },
      dom: {
        checks,
        console_errors: page.console_errors.length,
        overflow: page.blocking.some((problem) => problem.rule === 'horizontal-overflow'),
      },
      contrast: {
        threshold: { body: 4.5, large: 3 },
        states: page.states.map((state) => ({
          state: state.name,
          checked: state.contrast?.checked ?? 0,
          violations: (state.contrast?.violations || []).length,
          min_ratio: state.contrast?.lowest?.[0]?.ratio ?? null,
          skipped_gradient: state.contrast?.skipped_gradient ?? 0,
        })),
      },
      design_system: {
        resolved: Boolean(page.design_system?.resolved),
        ref: page.design_system?.path || null,
        source: page.design_system?.source || 'unresolved',
        blocking: (page.design_system?.blocking || []).map(
          (finding) => `${finding.rule} ${finding.value} @ ${finding.source?.file}:${finding.source?.line}`,
        ),
        warnings: designWarnings.map(
          (finding) => `${finding.rule} ${finding.value} @ ${finding.source?.file}:${finding.source?.line}`,
        ),
      },
      mcp_vision: {
        model: vision.model || 'unknown',
        verdict: blocked ? 'blocked' : confirmedClaims.length ? 'fail' : 'pass',
        blocking: confirmedClaims.map((item) => `${item.state}: ${item.claim}`),
        states: visionResults.map((result) => `${result.state}:${result.verdict}${result.parse_ok ? '' : '(unparsed)'}`),
        adjudication: adjudication.map(({ state, claim, status, evidence }) => ({ state, claim, status, evidence })),
      },
      impeccable: {
        detect: (impeccableResult?.findings || []).length ? 'findings' : 'pass',
        exit: impeccableResult?.exit ?? null,
        exit_2_without_blocking: Boolean(impeccableResult?.exit_2_without_blocking),
        severity_gate: 'advisory non-blocking; warnings block only for overflow/clipping per spec #133',
        advisory: (impeccableResult?.advisory || []).map((finding) => finding.antipattern),
        warnings: (impeccableResult?.warnings || []).map((finding) => finding.antipattern),
        blocking: (impeccableResult?.blocking || []).map((finding) => `${finding.antipattern}: ${finding.snippet}`),
        adjudicated_non_blocking: (impeccableResult?.warnings || [])
          .filter((finding) => finding.antipattern === 'overused-font')
          .map((finding) => `${finding.antipattern}: ${finding.snippet} (pinned DNA font)`),
      },
      interactions: page.interactions,
    },
    findings,
    review_path: '',
    next_action: verdictName === 'PASS' ? 'done' : 'fix',
  };
  if (blocked) {
    verdict.blocked_reason = visionBlocked
      ? 'mcp-vision unavailable or no results for this page'
      : `mcp-vision output unusable for: ${visionResults.filter((result) => result.parse_ok === false || result.verdict === 'unknown').map((result) => result.state).join(', ')}`;
  }

  const pageDir = path.join(DIR, 'verdicts', page.page);
  fs.mkdirSync(pageDir, { recursive: true });
  verdict.review_path = path.relative(ROOT, path.join(pageDir, 'review.md')).replace(/\\/g, '/');
  fs.writeFileSync(path.join(pageDir, 'review.md'), buildReview(page, verdict, visionResults, impeccableResult, adjudication, designWarnings));

  const validation = validateVerdict(verdict);
  if (!validation.valid) {
    failed = true;
    console.error(`${page.page}: verdict invalid`);
    for (const error of validation.errors) console.error(`  - ${error}`);
  }
  fs.writeFileSync(path.join(pageDir, 'verdict.json'), `${JSON.stringify(verdict, null, 2)}\n`);
  written.push(path.join(pageDir, 'verdict.json'));
  console.log(`${page.page}: ${verdictName} (score ${score}, P1 ${p1.length}, P2 ${p2.length})`);
}

console.log(`\n${written.length} verdicts written under ${path.relative(process.cwd(), DIR)}`);
process.exit(failed ? 1 : 0);
