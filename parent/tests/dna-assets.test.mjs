import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const iconRoot = path.join(repoRoot, 'parent/src/static/icons/dna');

test('成长、接送和我的页面弹出抽屉时，导航层级低于遮罩', () => {
  function layer(file, selector) {
    const css = fs.readFileSync(path.join(repoRoot, 'parent/src', file), 'utf8');
    const body = css.split(selector + ' {')[1]?.split('}')[0] || '';
    const value = body.match(/z-index:\s*(\d+)/);
    assert.ok(value, file);
    return Number(value[1]);
  }
  const tab = layer('custom-tab-bar/index.wxss', '.ctb');
  assert.ok(tab > 0);
  for (const page of ['growth', 'pickup', 'profile']) {
    assert.ok(tab < layer('pages/' + page + '/index.vue', '.sheet-layer'), page);
  }
});

test('DNA tab and state icons exist as static assets', () => {
  const expected = [
    'muted/icon-home.png',
    'muted/icon-growth.png',
    'muted/icon-pickup.png',
    'muted/icon-profile.png',
    'pine/icon-home.png',
    'pine/icon-growth.png',
    'pine/icon-pickup.png',
    'pine/icon-profile.png',
    'state-empty.png',
    'state-error.png',
    'state-loading.png',
    'logo-dna.svg',
    'icon-wechat.svg',
    'icon-heart.svg',
    'icon-heart-fill.svg',
    'icon-comment.svg',
    'icon-close.svg',
    'icon-medal.svg',
    'icon-chevron-left.svg',
    'icon-chevron-right.svg',
  ];

  for (const relative of expected) {
    const file = path.join(iconRoot, relative);
    assert.ok(fs.existsSync(file), `missing DNA icon: ${relative}`);
    assert.ok(fs.statSync(file).size > 0, `empty DNA icon: ${relative}`);
  }
});

test('native tab bar does not inline SVG in WXML', () => {
  const wxml = fs.readFileSync(path.join(repoRoot, 'parent/src/custom-tab-bar/index.wxml'), 'utf8');
  assert.doesNotMatch(wxml, /<svg\b/i);
  assert.match(wxml, /<image\b/);
});

test('微信原生底栏根节点能独立解析全部设计变量', () => {
  const css = fs.readFileSync(path.join(repoRoot, 'parent/dist/build/mp-weixin/app.wxss'), 'utf8');
  const bar = fs.readFileSync(path.join(repoRoot, 'parent/src/custom-tab-bar/index.wxss'), 'utf8');
  const local = css.match(/\.ctb\s*\{([^}]+)\}/)?.[1] || '';
  for (const [, name] of bar.matchAll(/var\((--[\w-]+)/g)) {
    assert.ok(local.includes(name + ':'), name);
  }
});

test('原生底栏与手势区使用同一底色，打开抽屉时一起隐藏', () => {
  const wxml = fs.readFileSync(path.join(repoRoot, 'parent/src/custom-tab-bar/index.wxml'), 'utf8');
  const app = fs.readFileSync(path.join(repoRoot, 'parent/src/App.vue'), 'utf8');
  assert.ok(wxml.includes('wx:if="{{!sheetOpen}}" class="ctb-inset"'));
  assert.ok(wxml.includes('wx:if="{{!sheetOpen}}" class="ctb"'));
  const inset = app.split('.ctb-inset {')[1].split('}')[0];
  assert.ok(inset.includes('env(safe-area-inset-bottom)'));
  assert.ok(inset.includes('background: $color-identity-dna-bone'));
  assert.ok(inset.includes('position: fixed'));
});
