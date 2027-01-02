#!/usr/bin/env node
import { resolve } from 'node:path'
import { BuildError, check, inspectBrand, preflight } from './config.mjs'
import { build, verify } from './store.mjs'
import { checkRollback } from './rollback.mjs'
import { checkPublication, checkUpgrade } from './issuance.mjs'

function main([command, ...args]) {
  const options = {}
  const keys = ['registry', 'environment', 'garden']
  if (command !== 'brand') keys.push('teacher', 'parent')
  if (['build', 'verify'].includes(command)) keys.push('store')
  if (command === 'rollback-check') keys.push('store', 'role', 'target', 'evidence')
  if (['publication-check', 'upgrade-check'].includes(command)) keys.push('store', 'fingerprint', 'evidence')
  const optional = command === 'upgrade-check' ? ['previous', 'previous-teacher', 'previous-parent'] : []
  if (command === 'verify') optional.push('fingerprint')
  while (args.length) {
    const arg = args.shift()
    const value = args.shift()
    const key = arg.slice(2)
    check(arg.startsWith('--') && value && (keys.includes(key) || optional.includes(key)) &&
      !Object.hasOwn(options, key), '参数无效或重复')
    options[key] = value
  }
  check(keys.every(k => options[k]) && /^[1-9][0-9]*$/.test(options.garden), '缺少必要参数或园所无效')
  options.garden = Number(options.garden)
  options.registry = resolve(options.registry)
  if (options.store) options.store = resolve(options.store)
  if (command === 'brand') return inspectBrand(options)
  if (command === 'preflight') {
    const { image, ...metadata } = preflight(options)
    return metadata
  }
  if (command === 'build') return build(options)
  if (command === 'verify') return verify(options)
  if (command === 'rollback-check') return checkRollback(options)
  if (command === 'publication-check') return checkPublication(options)
  if (command === 'upgrade-check') return checkUpgrade(options)
  throw new BuildError('命令无效')
}

try {
  console.log(JSON.stringify(main(process.argv.slice(2)), null, 2))
} catch (error) {
  console.error('[dedicated-miniapps] ' + (error instanceof BuildError ? error.message : '文件、依赖或配置无效'))
  process.exitCode = 1
}
