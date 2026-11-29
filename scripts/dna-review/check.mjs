#!/usr/bin/env node
// Generic page checker for the teacher DNA prototypes.
//
// Usage:
//   node scripts/dna-review/check.mjs --config scripts/dna-review/pages/01.json
//   node scripts/dna-review/check.mjs <index.html> --state default --state ready \
//     --canvas "rgb(244, 240, 231)" --title --primary "#publish" \
//     --out .claude/runs/teacher-dna/t01b/shots --slug 01-growth-create \
//     --json .claude/runs/teacher-dna/t01b/01.json
//
// Exit codes: 0 = all blocking checks pass and no console errors; 1 = defects;
// 2 = usage/environment error. Warnings never fail the command.
import fs from 'node:fs';
import path from 'node:path';
import { runPage } from './lib.mjs';

function parseArgs(argv) {
  const args = { states: [], primary: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      if (args.file) throw new Error(`unexpected argument: ${arg}`);
      args.file = arg;
      continue;
    }
    const key = arg.slice(2);
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`missing value for ${arg}`);
      return v;
    };
    switch (key) {
      case 'config': args.config = next(); break;
      case 'state': args.states.push({ name: next() }); break;
      case 'canvas': args.canvas = next(); break;
      case 'title': args.title = true; break;
      case 'primary': args.primary.push(next()); break;
      case 'out': args.out = next(); break;
      case 'slug': args.slug = next(); break;
      case 'json': args.json = next(); break;
      case 'width': args.width = Number(next()); break;
      case 'height': args.height = Number(next()); break;
      case 'help': args.help = true; break;
      default: throw new Error(`unknown flag: ${arg}`);
    }
  }
  return args;
}

function loadConfig(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function usage() {
  console.log(`Usage: node scripts/dna-review/check.mjs --config <page.json>
       node scripts/dna-review/check.mjs <index.html> [--state name]... [--canvas "rgb(...)"]
         [--title] [--primary selector]... [--out dir] [--slug name] [--json out.json]`);
}

let args;
try {
  args = parseArgs(process.argv.slice(2));
} catch (error) {
  console.error(`check: ${error.message}`);
  usage();
  process.exit(2);
}
if (args.help) {
  usage();
  process.exit(0);
}

let config;
try {
  if (args.config) {
    const raw = loadConfig(args.config);
    config = {
      checks: { canvas: raw.canvas ?? 'rgb(244, 240, 231)', title: raw.title ?? true, primary: raw.primary ?? [] },
      ...raw,
      file: raw.file ? path.resolve(path.dirname(path.resolve(args.config)), raw.file) : undefined,
    };
  } else {
    config = {
      file: args.file,
      states: args.states,
      checks: {
        canvas: args.canvas ?? null,
        title: args.title ?? false,
        primary: args.primary,
      },
      out: args.out,
      slug: args.slug,
      json: args.json,
      width: args.width,
      height: args.height,
    };
  }
} catch (error) {
  console.error(`check: cannot load config: ${error.message}`);
  process.exit(2);
}

if (!config.file) {
  console.error('check: no page file given');
  usage();
  process.exit(2);
}
if (!config.states || config.states.length === 0) config.states = [{ name: 'default' }];
if (!config.checks.canvas && config.checks.canvas !== undefined) config.checks.canvas = null;

const startedAt = new Date().toISOString();
let result;
try {
  result = await runPage({
    file: config.file,
    states: config.states,
    outDir: config.out,
    slug: config.slug,
    checks: config.checks,
    width: config.width,
    height: config.height,
  });
} catch (error) {
  console.error(`check: harness error: ${error.stack || error.message}`);
  process.exit(2);
}

const blocking = [];
const warnings = [];
for (const state of result.states) {
  for (const problem of state.problems) {
    const entry = { state: state.name, rule: problem.rule, severity: problem.severity, detail: problem.detail };
    if (problem.severity === 'blocking') blocking.push(entry);
    else warnings.push(entry);
  }
}
const consoleErrors = result.consoleErrors;
const report = {
  kind: 'dna-review.page-check',
  version: 1,
  file: result.file,
  slug: config.slug || null,
  started_at: startedAt,
  finished_at: new Date().toISOString(),
  viewport: { width: config.width ?? 390, height: config.height ?? 844 },
  states: result.states,
  console_errors: consoleErrors,
  blocking,
  warnings,
  ok: blocking.length === 0 && consoleErrors.length === 0,
};

if (config.json) {
  fs.mkdirSync(path.dirname(path.resolve(config.json)), { recursive: true });
  fs.writeFileSync(config.json, `${JSON.stringify(report, null, 2)}\n`);
}

for (const state of result.states) {
  console.log(`\n[${state.name}] ${state.screenshot ? path.relative(process.cwd(), state.screenshot) : '(no screenshot)'}`);
  for (const problem of state.problems) {
    console.log(`  ${problem.severity === 'blocking' ? 'FAIL' : 'WARN'} ${problem.rule}: ${problem.detail}`);
  }
}
if (consoleErrors.length) {
  console.log('\nconsole errors:');
  for (const line of consoleErrors) console.log(`  ${line}`);
}
console.log(
  `\n${report.ok ? 'PASS' : 'FAIL'}: ${blocking.length} blocking, ${warnings.length} warnings, ${consoleErrors.length} console errors`,
);
process.exit(report.ok ? 0 : 1);
