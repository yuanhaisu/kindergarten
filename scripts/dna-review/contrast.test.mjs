// WCAG contrast: the numbers behind "vision says low contrast" adjudication.
import test from 'node:test';
import assert from 'node:assert/strict';
import { contrastRatio, isLargeText } from './contrast.mjs';

test('black on white is the maximum ratio', () => {
  assert.equal(contrastRatio([0, 0, 0], [255, 255, 255]).toFixed(1), '21.0');
});

test('a colour against itself has ratio one', () => {
  assert.equal(contrastRatio([94, 107, 122], [94, 107, 122]), 1);
});

test('boundary greys match the WCAG reference values', () => {
  assert.equal(contrastRatio([118, 118, 118], [255, 255, 255]).toFixed(2), '4.54');
});

test('the DNA secondary text on white is the measured 5.44:1', () => {
  assert.equal(contrastRatio([94, 107, 122], [255, 255, 255]).toFixed(2), '5.44');
});

test('large text follows the 24px / 18.66px-bold rule', () => {
  assert.equal(isLargeText(24, 400), true);
  assert.equal(isLargeText(18.66, 700), true);
  assert.equal(isLargeText(18, 700), false);
  assert.equal(isLargeText(22, 400), false);
});
