import test from 'node:test'
import assert from 'node:assert/strict'
import { stampFirstRelease } from './policy-effective-date.mjs'

const source = "legalDraft: false, policyVersion: 'v2', policyEffectiveDate: '待定'"
test('首发日期按北京时间跨日，后续部署不能覆盖', () => {
  const before = stampFirstRelease(source, new Date('2026-12-31T15:59:59Z'))
  const after = stampFirstRelease(source, new Date('2026-12-31T16:00:00Z'))
  assert.equal(before, source.replace('待定', '2026-12-31'))
  assert.equal(after, source.replace('待定', '2027-01-01'))
  assert.throws(() => stampFirstRelease(after, new Date('2027-02-01')))
})
test('初稿、版本不符和重复日期字段不能登记', () => {
  for (const s of [source.replace('false', 'true'), source.replace('v2', 'v1'), source + source]) {
    assert.throws(() => stampFirstRelease(s, new Date()))
  }
})
