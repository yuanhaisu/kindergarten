import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkEndpoints } from './check-miniapp-endpoints.mjs'

const prod = { env: 'production', baseURL: 'https://api.nurtureplanet.cn/api/v1',
  uploadURL: 'https://api.nurtureplanet.cn/api/v1/common/upload', siteURL: 'https://www.nurtureplanet.cn' }
const staging = Object.fromEntries(Object.entries(prod).map(([k,v]) =>
  [k,k === 'env' ? 'test' : v.replace('https://','https://test-')]))

test('official and test builds require their own complete configuration', () => {
  checkEndpoints(prod, 'production')
  checkEndpoints(staging, 'test')
  assert.throws(() => checkEndpoints(staging, 'production'))
  assert.throws(() => checkEndpoints(prod, 'test'))
  assert.throws(() => checkEndpoints(prod, 'development'))
})
test('reject missing, placeholder, mixed, insecure and lookalike endpoints', () => {
  for (const key of ['baseURL','uploadURL','siteURL']) {
    for (const bad of [undefined, 'https://api.xxx.com', staging[key], prod[key].replace('https:', 'http:'),
      prod[key].replace('.cn', '.cn.invalid'), prod[key] + '/wrong']) {
      assert.throws(() => checkEndpoints({...prod,[key]:bad}, 'production'))
    }
  }
})
