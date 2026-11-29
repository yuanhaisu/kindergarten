// Design-system conformance checks run against computed styles and report the
// CSS source that set the value. The phone shell's own radius is ignored.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openSession } from './lib.mjs';
import { checkDesignSystem } from './design-system.mjs';

const PAGE_CSS = `.mp-app {
  width: 390px; height: 844px;
  background: #f4f0e7;
  border-radius: 44px;
}
.page-title { font-size: 22px; font-family: "Instrument Serif", serif; }
.hue { color: #ff00ff; font-size: 13px; }
.label { font-size: 10px; color: #173220; }
`;

function makeFixture(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dna-design-'));
  fs.writeFileSync(path.join(dir, 'styles.css'), PAGE_CSS);
  const file = path.join(dir, 'index.html');
  fs.writeFileSync(
    file,
    `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
     <link rel="stylesheet" href="styles.css"></head><body>${body}</body></html>`,
  );
  return { dir, file };
}

const DESIGN = {
  colors: ['#f4f0e7', '#173220', '#ffffff'],
  fonts: ['Instrument Serif'],
  fontSizes: [14, 22],
  radii: [18],
  ignoreSelectors: ['.mp-app'],
  sources: [],
};

test('off-palette colour is blocking and points at the CSS rule', async () => {
  const { file } = makeFixture(
    `<div class="mp-app"><h1 class="page-title">工作台</h1>
     <span class="hue" id="hue">洋红</span></div>`,
  );
  const session = await openSession(file);
  try {
    await session.navigate('default');
    const result = await checkDesignSystem(session, DESIGN);
    const palette = result.findings.filter((finding) => finding.rule === 'design-system-color');
    assert.equal(palette.length, 1, JSON.stringify(result.findings));
    assert.equal(palette[0].severity, 'blocking');
    assert.match(palette[0].source.file, /styles\.css$/);
    assert.equal(palette[0].source.line, 7);
    assert.notEqual(`${palette[0].source.file}:${palette[0].source.line}`, 'index.html:0');
  } finally {
    await session.close();
  }
});

test('phone shell radius is ignored, off-scale size is a non-blocking warning', async () => {
  const { file } = makeFixture(
    `<div class="mp-app"><h1 class="page-title">工作台</h1>
     <span class="label" id="label">10px</span></div>`,
  );
  const session = await openSession(file);
  try {
    await session.navigate('default');
    const result = await checkDesignSystem(session, DESIGN);
    assert.equal(result.blocking.length, 0, JSON.stringify(result.findings));
    assert.equal(result.findings.some((finding) => finding.rule === 'design-system-radius' && /44px/.test(finding.value)), false);
    const size = result.findings.find((finding) => finding.rule === 'design-system-font-size');
    assert.ok(size, JSON.stringify(result.findings));
    assert.equal(size.severity, 'warning');
    assert.match(size.source.file, /styles\.css$/);
    assert.equal(size.source.line, 8);
  } finally {
    await session.close();
  }
});

test('a clean page reports no blocking design-system findings', async () => {
  const { file } = makeFixture(
    `<div class="mp-app"><h1 class="page-title">工作台</h1>
     <span style="font-size:14px;color:#173220">正文</span></div>`,
  );
  const session = await openSession(file);
  try {
    await session.navigate('default');
    const result = await checkDesignSystem(session, DESIGN);
    assert.deepEqual(result.blocking, []);
  } finally {
    await session.close();
  }
});
