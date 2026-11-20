#!/usr/bin/env node
// Baseline runner for the 2026-11-19 teacher DNA batch (01, 02 main, 03, 04, 05).
//
// It re-captures screenshots, runs the generic DOM checks on every declared
// state, and drives the page interactions. Evidence lands in a gitignored run
// directory; nothing here touches production code or the prototypes.
//
// Usage:
//   node scripts/dna-review/baseline.mjs [--out <dir>] [--only 01,05]
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { openSession, runPage } from './lib.mjs';
import { loadPageDesign } from './design-ref.mjs';
import { INTERACTIONS } from './interactions.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const BATCH = 'docs/design-previews/2026-11-19-teacher-dna-validation/teacher';

const args = process.argv.slice(2);
const outFlag = args.indexOf('--out');
const OUT = path.resolve(outFlag >= 0 ? args[outFlag + 1] : path.join(ROOT, '.claude/runs/teacher-dna/t01b/baseline'));
const onlyFlag = args.indexOf('--only');
const ONLY = onlyFlag >= 0 ? new Set(args[onlyFlag + 1].split(',')) : null;

const CANVAS = 'rgb(244, 240, 231)';
const BASE_CHECKS = { canvas: CANVAS, title: true };

const PAGES = [
  {
    id: '01-growth-create',
    page: '01-growth-create',
    states: [
      { name: 'empty', query: 'default', primary: [] },
      { name: 'ready', query: 'ready', primary: ['#publish'] },
      { name: 'published', query: 'published', primary: ['#view-record'] },
    ],
  },
  {
    id: '02-home-feed',
    page: '02-home-feed',
    states: [{ name: 'default', query: 'default', primary: ['#record-fab'] }],
  },
  {
    id: '03-notice-create',
    page: '03-notice-create',
    states: [
      { name: 'empty', query: 'default', primary: [] },
      { name: 'ready', query: 'ready', primary: ['#publish'] },
      { name: 'published', query: 'published', primary: ['#view-notice', '#write-another'] },
    ],
  },
  {
    id: '04-checkin',
    page: '04-checkin',
    states: [
      { name: 'default', query: 'default', primary: [] },
      { name: 'normal', query: 'normal', primary: ['#submit'] },
      { name: 'exceptions', query: 'exceptions', primary: ['#submit'] },
      { name: 'submitted', query: 'submitted', primary: ['#again'] },
    ],
  },
  {
    id: '05-pickup',
    page: '05-pickup',
    states: [
      { name: 'scan', query: 'default', primary: ['#scan-btn'] },
      { name: 'verified', query: 'verified', primary: ['#dock-confirm'] },
      { name: 'confirmed', query: 'confirmed', primary: ['#next-one'] },
      { name: 'unauthorized', query: 'unauthorized', primary: ['#dock-call'] },
    ],
  },
];

const VISION_SET = [
  ['01-growth-create', 'empty', '首屏空态：是否一眼看出先拍照或写一句；发布按钮是否明显不可用；层级、密度、对比度、裁切。'],
  ['01-growth-create', 'published', '发布后：成功条、再看记录/再写一条的层级；状态是否一眼可判。'],
  ['02-home-feed', 'default', '工作台首屏：今日概况、快捷入口、班级作品的层级；密度是否顺手；占位图是否像坏图。'],
  ['03-notice-create', 'empty', '发通知空态：模板、分类、表单、发布门槛的层级；是否有拥挤或裁切。'],
  ['03-notice-create', 'published', '发通知已发布：成功条与只读表单；状态是否一眼可判。'],
  ['04-checkin', 'default', '晨检点名默认态：花名册密度、进度、待检数量、提交门槛；是否有拥挤或裁切。'],
  ['04-checkin', 'submitted', '晨检已提交：成功条与后续动作；状态是否一眼可判。'],
  ['05-pickup', 'scan', '接送核验扫码态：扫码 CTA、今日待接走、手动入口的层级；是否有拥挤或裁切。'],
  ['05-pickup', 'confirmed', '接送已接走：成功信息、剩余人数、下一位动作；状态是否一眼可判。'],
];

const VISION_PROMPT =
  '你是严格的移动端设计评审。只根据截图回答，不要猜测实现。' +
  '检查：1) 首屏层级是否清楚；2) 密度/拥挤；3) 文字对比度与可读性；4) 裁切或横向溢出；' +
  '5) 占位图是否像坏图（标注“示例照片”的占位是预期，不算坏图）；6) 状态是否一眼可判；' +
  '7) 是否读得出“顺手优先”的老师工具感。' +
  '只把以下情况算 blocking：文字裁切/溢出、正文对比度低于 4.5:1、未标注的坏图、主控件看起来点不到、' +
  '两个状态无法区分、明显新增色相或卡片阴影。其余作为 suggestion。' +
  '严格输出 JSON：{"verdict":"pass"|"fail","blocking":["..."],"suggestions":["..."],"summary":"..."}。不要输出 JSON 以外的文字。';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const md5 = (file) => createHash('md5').update(fs.readFileSync(file)).digest('hex');

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const shots = path.join(OUT, 'shots');
  fs.mkdirSync(shots, { recursive: true });
  const results = [];

  for (const page of PAGES) {
    if (ONLY && !ONLY.has(page.id.slice(0, 2))) continue;
    const file = path.join(ROOT, BATCH, page.page, 'index.html');
    if (!fs.existsSync(file)) throw new Error(`missing page: ${file}`);
    console.log(`\n=== ${page.id} ===`);

    const { resolved: designRef, design } = loadPageDesign(path.dirname(file), { ignoreSelectors: ['.mp-app'] });
    if (!design) console.log(`  design reference: UNRESOLVED (no DNA declaration; not falling back to repo-root DESIGN.md)`);

    const pageResult = await runPage({
      file,
      states: page.states,
      outDir: shots,
      slug: page.id,
      checks: { ...BASE_CHECKS },
      design,
    });

    const blocking = [];
    const warnings = [];
    for (const state of pageResult.states) {
      for (const problem of state.problems) {
        const entry = { state: state.name, rule: problem.rule, severity: problem.severity, detail: problem.detail };
        if (problem.severity === 'blocking') blocking.push(entry);
        else warnings.push(entry);
      }
      for (const violation of state.contrast?.violations || []) {
        const entry = {
          state: state.name,
          rule: 'text-contrast',
          severity: violation.severity,
          detail: `${violation.cls || violation.tag} "${violation.text}" ${violation.color} on ${violation.background} = ${violation.ratio}:1 < ${violation.threshold}:1${violation.exempt ? ` (${violation.exempt})` : ''}`,
        };
        if (violation.severity === 'blocking') blocking.push(entry);
        else warnings.push(entry);
      }
    }

    const session = await openSession(file);
    let interactions = [];
    let interactionError = null;
    try {
      const probe = INTERACTIONS[page.id];
      if (!probe) throw new Error(`no interaction probe for ${page.id}`);
      interactions = await probe(session);
    } catch (error) {
      interactionError = error.message;
    } finally {
      await session.close();
    }
    await sleep(100);

    const failedInteractions = interactions.filter((item) => !item.ok);
    const consoleErrors = pageResult.consoleErrors;
    const designBlocking = [];
    const designWarnings = [];
    const designStates = [];
    for (const state of pageResult.states) {
      const designSystem = state.design_system;
      if (!designSystem) continue;
      designStates.push({
        state: state.name,
        stats: designSystem.stats,
        findings: designSystem.findings,
        unresolved: designSystem.unresolved,
      });
      for (const finding of designSystem.blocking) designBlocking.push({ state: state.name, ...finding });
      for (const finding of designSystem.warnings) designWarnings.push({ state: state.name, ...finding });
    }
    const stateHashes = Object.fromEntries(
      pageResult.states
        .filter((state) => state.screenshot)
        .map((state) => [state.name, md5(state.screenshot)]),
    );

    console.log(
      `  states: ${pageResult.states.map((s) => `${s.name}(${s.problems.filter((p) => p.severity === 'blocking').length} blocking)`).join(', ')}`,
    );
    console.log(`  interactions: ${interactions.length - failedInteractions.length}/${interactions.length} passed`);
    console.log(`  console errors: ${consoleErrors.length}`);
    console.log(`  design-system: ${designBlocking.length} blocking, ${designWarnings.length} warnings (ref: ${designRef.source})`);

    results.push({
      page: page.id,
      file: path.relative(ROOT, file).replace(/\\/g, '/'),
      viewport: { width: 390, height: 844 },
      states: pageResult.states,
      state_hashes: stateHashes,
      blocking,
      warnings,
      design_system: {
        resolved: Boolean(design),
        source: designRef.source,
        path: designRef.path ? path.relative(ROOT, designRef.path).replace(/\\/g, '/') : null,
        states: designStates,
        blocking: designBlocking,
        warnings: designWarnings,
      },
      console_errors: consoleErrors,
      interactions,
      interaction_error: interactionError,
      ok: blocking.length === 0 && consoleErrors.length === 0 && failedInteractions.length === 0 && !interactionError && designBlocking.length === 0,
    });
  }

  const visionManifest = [];
  for (const [pageId, state, focus] of VISION_SET) {
    if (ONLY && !ONLY.has(pageId.slice(0, 2))) continue;
    const found = results.find((r) => r.page === pageId);
    const shot = found?.states.find((s) => s.name === state)?.screenshot;
    if (!shot) throw new Error(`vision screenshot missing: ${pageId}/${state}`);
    visionManifest.push({
      page: pageId,
      state,
      file: path.relative(ROOT, shot).replace(/\\/g, '/'),
      prompt: `${VISION_PROMPT}\n本页关注：${focus}`,
    });
  }
  fs.writeFileSync(path.join(OUT, 'vision-manifest.json'), `${JSON.stringify(visionManifest, null, 2)}\n`);

  const report = {
    kind: 'dna-review.baseline',
    version: 1,
    generated_at: new Date().toISOString(),
    batch: BATCH,
    canvas_expected: CANVAS,
    pages: results,
    ok: results.every((r) => r.ok),
  };
  fs.writeFileSync(path.join(OUT, 'baseline.json'), `${JSON.stringify(report, null, 2)}\n`);

  console.log(`\nBaseline ${report.ok ? 'PASS' : 'FAIL'} -> ${path.relative(process.cwd(), path.join(OUT, 'baseline.json'))}`);
  if (!report.ok) {
    for (const r of results.filter((x) => !x.ok)) {
      const designBlocking = r.design_system?.blocking?.length || 0;
      const reasons = [
        r.blocking.length ? `${r.blocking.length} blocking` : '',
        designBlocking ? `${designBlocking} design-system blocking` : '',
        r.console_errors.length ? `${r.console_errors.length} console errors` : '',
        r.interactions.some((i) => !i.ok) ? `${r.interactions.filter((i) => !i.ok).length} interaction failures` : '',
        r.interaction_error ? `probe error: ${r.interaction_error}` : '',
      ].filter(Boolean);
      console.log(`  ${r.page}: ${reasons.join(', ')}`);
    }
  }
  process.exit(report.ok ? 0 : 1);
}

main().catch((error) => {
  console.error(`baseline: ${error.stack || error.message}`);
  process.exit(2);
});
