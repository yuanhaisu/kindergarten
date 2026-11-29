#!/usr/bin/env node
// impeccable detect runner for the teacher DNA baseline pages.
//
// The detector is a generic mechanical scan, not the DNA authority: it runs
// with --no-design-system so the stale repo-root DESIGN.md (orange/Noto) is
// never used as the reference for these prototypes. Severity is decided by
// impeccable-rules.mjs: advisory never blocks, warnings block only for the
// clipping/overflow categories spec #133 lists, and exit 2 is not a page FAIL.
//
// Usage: node scripts/dna-review/impeccable.mjs [--out <dir>] [--only 01,03]
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { classifyImpeccableRun } from './impeccable-rules.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const BATCH = 'docs/design-previews/2026-11-19-teacher-dna-validation/teacher';
const BIN = path.join(ROOT, '.claude/skills/impeccable/scripts/impeccable.cmd');

const args = process.argv.slice(2);
const getFlag = (name, fallback = null) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const OUT = path.resolve(getFlag('--out', path.join(ROOT, '.claude/runs/teacher-dna/t01b/baseline')));
const ONLY = getFlag('--only') ? new Set(getFlag('--only').split(',')) : null;

const PAGES = ['01-growth-create', '02-home-feed', '03-notice-create', '04-checkin', '05-pickup'];

function runDetect(target) {
  return new Promise((resolve) => {
    const child = spawn(BIN, ['detect', '--json', '--no-design-system', '--viewport', '390x844', target], {
      cwd: ROOT,
      shell: true,
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', (error) => resolve({ exit: -1, stdout, stderr: `${stderr}\n${error.message}`, findings: [] }));
    child.on('exit', (code) => {
      let findings = null;
      try {
        const start = stdout.indexOf('[');
        const end = stdout.lastIndexOf(']');
        findings = start >= 0 && end > start ? JSON.parse(stdout.slice(start, end + 1)) : null;
      } catch {
        findings = null;
      }
      resolve({ exit: code, stdout, stderr, findings });
    });
  });
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const results = [];
  for (const page of PAGES) {
    if (ONLY && !ONLY.has(page.slice(0, 2))) continue;
    const target = path.join(ROOT, BATCH, page);
    console.log(`impeccable: ${page} ...`);
    const run = await runDetect(target);
    const raw = run.findings || [];
    const findings = raw.map((item) => ({
      antipattern: item.antipattern,
      severity: item.severity,
      category: item.category,
      snippet: item.snippet,
      line: item.line,
      file: item.file,
    }));
    const scanValid = (run.exit === 0 || run.exit === 2) && run.findings !== null;
    const gate = classifyImpeccableRun({ exit: run.exit, findings });
    results.push({
      page,
      target: path.relative(ROOT, target).replace(/\\/g, '/'),
      exit: run.exit,
      scanned: scanValid,
      scan_error: scanValid ? null : (run.stderr.trim().slice(0, 1000) || `detector exit ${run.exit}`),
      advisory: gate.advisory,
      warnings: gate.warnings,
      blocking: gate.blocking,
      findings,
      exit_2_without_blocking: gate.exit_2_without_blocking,
      stderr: run.stderr.trim().slice(0, 2000),
    });
    console.log(
      `  findings: ${findings.length} (${gate.advisory.length} advisory, ${gate.warnings.length} warning), blocking: ${gate.blocking.length}`,
    );
  }

  const scanErrors = results.filter((r) => !r.scanned);
  const report = {
    kind: 'dna-review.impeccable',
    version: 2,
    generated_at: new Date().toISOString(),
    command: '.claude/skills/impeccable/scripts/impeccable.cmd detect --json --no-design-system --viewport 390x844 <page-dir>',
    design_system_loaded: false,
    ok: scanErrors.length === 0 && results.every((r) => r.blocking.length === 0),
    scan_errors: scanErrors.map((r) => ({ page: r.page, exit: r.exit, scan_error: r.scan_error })),
    results,
  };
  fs.writeFileSync(path.join(OUT, 'impeccable.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(`impeccable: ${report.ok ? 'PASS' : 'FINDINGS'} -> ${path.join(OUT, 'impeccable.json')}`);
  process.exit(report.ok ? 0 : 1);
}

main().catch((error) => {
  console.error(`impeccable: ${error.stack || error.message}`);
  process.exit(2);
});
