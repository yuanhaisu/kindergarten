import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const iconRoot = path.join(repoRoot, 'parent/src/static/icons/dna');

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
