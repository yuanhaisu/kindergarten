import test from 'node:test'
import assert from 'node:assert/strict'
import { checkBox } from './teacher-interactions.mjs'

const viewport = { width: 390, height: 753, safeBottom: 34 }

test('成长成功页底栏留出手势区，控件压入安全区一像素就失败', () => {
  const button = { left: 14, top: 662, width: 362, height: 49 }
  assert.equal(checkBox(button, viewport).bottom, 42)
  assert.equal(checkBox({ ...button, top: 670 }, viewport).bottom, 34)
  assert.throws(() => checkBox({ ...button, top: 671 }, viewport), /安全区/)
})

test('滚动后按视口坐标核对末卡，拒绝重复扣减滚动距离及横向溢出', () => {
  const card = { left: 15, top: 454.4375, width: 360, height: 191 }
  assert.equal(checkBox(card, viewport).bottom, 107.5625)
  assert.throws(() => checkBox({ ...card, top: card.top - 1047 }, viewport))
  assert.throws(() => checkBox({ ...card, width: 376 }, viewport))
  assert.throws(() => checkBox({ ...card, height: 0 }, viewport))
})
