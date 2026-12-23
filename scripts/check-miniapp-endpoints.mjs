import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export function checkEndpoints(config, target) {
  if (!['production', 'test'].includes(target)) throw new Error('Unknown build target')
  const prefix = target === 'test' ? 'test-' : ''
  const baseURL = `https://${prefix}api.nurtureplanet.cn/api/v1`
  const expected = { env: target, baseURL, uploadURL: baseURL + '/common/upload',
    siteURL: `https://${prefix}www.nurtureplanet.cn` }
  for (const [key, value] of Object.entries(expected)) {
    if (config?.[key] !== value) throw new Error(`Unexpected ${target} miniapp config: ${key}`)
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  // The DNA test build injects the staging environment into the default build.
  const mode = process.argv[2]
  const target = mode === 'auto' ? (process.env.VITE_ENV || 'production') : mode
  const { config } = createRequire(import.meta.url)(resolve('dist/build/mp-weixin/config/env.js'))
  checkEndpoints(config, target)
  console.log('[miniapp] verified ' + target + ' endpoints')
}
