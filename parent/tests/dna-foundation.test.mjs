import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const tokens = JSON.parse(fs.readFileSync(path.join(repoRoot, 'shared-design-tokens/tokens.json'), 'utf8'));

function tokenAt(...keys) {
  return keys.reduce((node, key) => node?.[key], tokens);
}

test('DNA v1 tokens are additive and match the frozen B contract', () => {
  const expected = {
    boneCool: '#F2EDDE',
    skeleton: '#E4E2D6',
    pineSoft: '#3D5141',
    pineInk: '#0D2014',
    inkBone: '#55616F',
    inkCard: '#5E6B7A',
    inkBlue: '#8A94A3',
    sage: '#8DA386',
    sagePale: '#E5EFE9',
    marigold: '#DDB14A',
    terracottaText: '#A64E2E',
    orangeSoft: 'rgba(249, 115, 22, 0.12)',
    orangeText: '#A2480A',
    dangerSoft: 'rgba(168, 50, 58, 0.09)',
    blueSoft: 'rgba(138, 148, 163, 0.14)',
  };

  for (const [name, value] of Object.entries(expected)) {
    assert.equal(tokenAt('shared', 'color', 'identity', 'dna', name)?.value, value, `dna.${name}`);
  }

  assert.deepEqual(tokenAt('shared', 'typography', 'fontFamily', 'serif')?.value, [
    'Instrument Serif', 'Noto Serif SC', 'Songti SC', 'STSong', 'SimSun', 'Georgia', 'serif',
  ]);
  assert.equal(tokenAt('shared', 'typography', 'fontSize', 'h1')?.value, 30);
  assert.equal(tokenAt('shared', 'typography', 'fontSize', 'h2')?.value, 21);
  assert.equal(tokenAt('shared', 'typography', 'fontSize', 'caption')?.value, 11.5);
  assert.equal(tokenAt('shared', 'borderRadius', 'dnaCard')?.value, 20);
  assert.equal(tokenAt('shared', 'borderRadius', 'dnaLg')?.value, 26);
  assert.equal(tokenAt('shared', 'component', 'input', 'height')?.value, 44);
  assert.equal(tokenAt('shared', 'shadow', 'float')?.value, '0 10px 30px -14px rgba(23, 50, 32, 0.35)');
  assert.equal(tokenAt('shared', 'animation', 'duration', 'sheetOut')?.value, '200ms');
});

test('legacy parent brand, gradient and background tokens remain unchanged', () => {
  assert.equal(tokenAt('parent', 'color', 'brand', 'primary')?.value, '#F97316');
  assert.equal(tokenAt('parent', 'color', 'brand', 'primaryLight')?.value, '#FB923C');
  assert.equal(tokenAt('parent', 'color', 'brand', 'primaryDark')?.value, '#C2410C');
  assert.equal(tokenAt('parent', 'color', 'brand', 'primaryBg')?.value, '#FFF7ED');
  assert.equal(tokenAt('parent', 'color', 'brand', 'tint')?.value, '#FFEDD5');
  assert.equal(tokenAt('parent', 'gradient', 'brand')?.value, 'linear-gradient(135deg, #EA580C 0%, #C2410C 100%)');
  assert.equal(tokenAt('parent', 'gradient', 'brandSoft')?.value, 'linear-gradient(135deg, #FFF7ED 0%, #FFEDD5 100%)');
  assert.equal(tokenAt('parent', 'gradient', 'page')?.value, 'linear-gradient(180deg, #F7F3EA 0%, #FFFAF0 100%)');
  assert.equal(tokenAt('parent', 'color', 'bg', 'page')?.value, '#F7F3EA');
  assert.equal(tokenAt('parent', 'color', 'bg', 'card')?.value, '#FFFAF0');
});
