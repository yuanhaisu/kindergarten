import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dnaRoot = path.join(repoRoot, 'parent/src/dna');
const read = (name) => fs.readFileSync(path.join(dnaRoot, name), 'utf8');

test('parent-private DNA components exist and stay out of shared-ui', () => {
  for (const name of ['DnaPage.vue', 'DnaCard.vue', 'DnaButton.vue', 'DnaStateBlock.vue']) {
    assert.ok(fs.existsSync(path.join(dnaRoot, name)), `missing ${name}`);
  }
  assert.equal(fs.existsSync(path.join(repoRoot, 'shared-ui/DnaPage.vue')), false);
  assert.equal(fs.existsSync(path.join(repoRoot, 'parent/src/components/DnaPage.vue')), false);
});

test('DnaPage owns bone canvas, 40rpx gutter, hairline and bottom safe area', () => {
  const source = read('DnaPage.vue');
  assert.match(source, /\$color-identity-dna-bone/);
  assert.match(source, /40rpx/);
  assert.match(source, /\$color-identity-dna-hair-soft/);
  assert.match(source, /env\(safe-area-inset-bottom\)/);
  assert.match(source, /slot name="bottom"/);
});

test('DNA surfaces avoid legacy gradients and card shadows', () => {
  const card = read('DnaCard.vue');
  const button = read('DnaButton.vue');
  assert.match(card, /\$border-radius-dna-card/);
  assert.match(card, /\$color-identity-dna-hair\b/);
  assert.doesNotMatch(card, /box-shadow\s*:/);
  assert.doesNotMatch(button, /\$gradient-brand|box-shadow\s*:/);
  assert.match(button, /\$color-identity-dna-pine/);
});

test('DnaStateBlock uses static PNG state assets and ordered states', () => {
  const source = read('DnaStateBlock.vue');
  assert.match(source, /state-loading\.png/);
  assert.match(source, /state-error\.png/);
  assert.match(source, /state-empty\.png/);
  assert.doesNotMatch(source, /<svg\b|@keyframes|animation\s*:/);
  assert.match(source, /v-if="state === 'loading'"/);
  assert.match(source, /v-else-if="state === 'error'"/);
});
