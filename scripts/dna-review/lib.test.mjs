// Harness self-tests: a clean fixture must pass; each injected defect must be
// caught by the matching rule. Run with: node --test scripts/dna-review/lib.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runPage } from './lib.mjs';

const FIXTURE_CSS = `
  html, body { margin: 0; }
  .mp-app { width: 390px; height: 844px; background: #f4f0e7; }
  .page-title { font-size: 22px; font-family: "Instrument Serif", serif; }
  button { font-size: 14px; }
`;

function makeFixture(name, body, script = '') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `dna-fixture-${name}-`));
  const file = path.join(dir, 'index.html');
  fs.writeFileSync(file, `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <style>${FIXTURE_CSS}</style></head><body>${body}<script>${script}</script></body></html>`);
  return { dir, file };
}

const CLEAN_BODY = `
  <div class="mp-app">
    <h1 class="page-title">工作台</h1>
    <button id="cta" style="height:48px;width:120px">发布</button>
  </div>`;

function runOptions(file, extra = {}) {
  return {
    file,
    states: [{ name: 'default', query: '' }],
    width: 390,
    height: 844,
    checks: { canvas: 'rgb(244, 240, 231)', title: true, primary: ['#cta'] },
    ...extra,
  };
}

test('clean fixture passes with zero blocking problems', async () => {
  const { file } = makeFixture('clean', CLEAN_BODY);
  const result = await runPage(runOptions(file));
  assert.equal(result.consoleErrors.length, 0);
  const blocking = result.states[0].problems.filter((p) => p.severity === 'blocking');
  assert.deepEqual(blocking, []);
});

test('horizontal overflow is caught', async () => {
  const { file } = makeFixture(
    'overflow',
    `${CLEAN_BODY}<div id="wide" style="width:600px;height:20px">wide</div>`,
  );
  const result = await runPage(runOptions(file));
  const rules = result.states[0].problems.filter((p) => p.severity === 'blocking').map((p) => p.rule);
  assert.ok(rules.includes('horizontal-overflow'), `expected horizontal-overflow, got ${rules}`);
});

test('console.error and uncaught exceptions are caught', async () => {
  const { file } = makeFixture('console', CLEAN_BODY, "console.error('boom'); setTimeout(() => { throw new Error('uncaught-boom'); }, 0);");
  const result = await runPage(runOptions(file));
  const text = result.consoleErrors.join(' | ');
  assert.match(text, /boom/);
});

test('primary control below 44px effective hit is caught', async () => {
  const { file } = makeFixture(
    'small-target',
    `<div class="mp-app"><h1 class="page-title">工作台</h1>
     <button id="cta" style="height:30px;width:120px">发布</button></div>`,
  );
  const result = await runPage(runOptions(file));
  const rules = result.states[0].problems.filter((p) => p.severity === 'blocking').map((p) => p.rule);
  assert.ok(rules.includes('primary-target-too-small'), `expected primary-target-too-small, got ${rules}`);
});

test('canvas outside the pinned light value is caught', async () => {
  const { file } = makeFixture(
    'canvas',
    `<div class="mp-app" style="background:#ece6d7"><h1 class="page-title">工作台</h1>
     <button id="cta" style="height:48px;width:120px">发布</button></div>`,
  );
  const result = await runPage(runOptions(file));
  const rules = result.states[0].problems.filter((p) => p.severity === 'blocking').map((p) => p.rule);
  assert.ok(rules.includes('canvas-color'), `expected canvas-color, got ${rules}`);
});

test('page title below 22px or non-serif is caught', async () => {
  const { file } = makeFixture(
    'title',
    `<div class="mp-app"><h1 class="page-title" style="font-size:18px;font-family:sans-serif">工作台</h1>
     <button id="cta" style="height:48px;width:120px">发布</button></div>`,
  );
  const result = await runPage(runOptions(file));
  const rules = result.states[0].problems.filter((p) => p.severity === 'blocking').map((p) => p.rule);
  assert.ok(rules.includes('page-title-typography'), `expected page-title-typography, got ${rules}`);
});

test('text below 11px is caught', async () => {
  const { file } = makeFixture(
    'tiny-text',
    `<div class="mp-app"><h1 class="page-title">工作台</h1>
     <span id="tiny" style="font-size:9px">meta</span>
     <button id="cta" style="height:48px;width:120px">发布</button></div>`,
  );
  const result = await runPage(runOptions(file));
  const rules = result.states[0].problems.filter((p) => p.severity === 'blocking').map((p) => p.rule);
  assert.ok(rules.includes('tiny-text'), `expected tiny-text, got ${rules}`);
});

test('card shadow is caught as a blocking defect', async () => {
  const { file } = makeFixture(
    'shadow',
    `<div class="mp-app"><h1 class="page-title">工作台</h1>
     <div class="card" style="box-shadow:0 4px 10px rgba(0,0,0,.3);height:60px">卡片</div>
     <button id="cta" style="height:48px;width:120px">发布</button></div>`,
  );
  const result = await runPage(runOptions(file));
  const rules = result.states[0].problems.filter((p) => p.severity === 'blocking').map((p) => p.rule);
  assert.ok(rules.includes('card-shadow'), `expected card-shadow, got ${rules}`);
});
