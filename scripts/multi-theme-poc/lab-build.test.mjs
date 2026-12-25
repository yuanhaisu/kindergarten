import test from 'node:test'
import assert from 'node:assert/strict'
import { digest, verifyBinding } from './lab-build.mjs'

test('TC-MT-0010 运行标记、源码、构建产物各自独立校验', () => {
  const input = digest({ 'pages/probe/index.vue':'A', 'marker.js':'m' })
  const build = digest({ 'pages/probe/index.js':'B' })
  const reference = { marker:'lab-test', input, build }
  verifyBinding(reference, {...reference}, 'lab-test')
  for (const change of [
    { input:digest({ 'pages/probe/index.vue':'C', 'marker.js':'m' }) },
    { input:digest({ 'pages/probe/renamed.vue':'A', 'marker.js':'m' }) },
    { build:digest({ 'pages/probe/index.js':'C' }) },
    { build:digest({ 'pages/probe/index.js':'B', 'extra.wxss':'new' }) },
    { marker:'previous' }
  ]) assert.throws(() => verifyBinding(reference,{ ...reference, ...change },'lab-test'), /mismatch/)
  assert.throws(() => verifyBinding(reference, reference,'other'), /runtime marker mismatch/)
  assert.throws(() => verifyBinding(reference, reference,''), /runtime marker mismatch/)
})
