#!/usr/bin/env node
// 在压缩之后检查真正交给微信二次编译的 JS。降级 async 时，块级声明可能
// 提升到整个函数，覆盖同名的外部模块或页面状态。
import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export function checkAsyncScope(babel, code, file) {
  if (!/\basync\b/.test(code)) return
  const ast = babel.parseSync(code, { babelrc: false, configFile: false, sourceType: 'unambiguous' })
  babel.traverse(ast, {
    VariableDeclaration(path) {
      if (path.node.kind === 'var') return
      const fn = path.getFunctionParent()
      if (fn?.node.async && path.scope !== fn.scope) {
        throw new Error(`微信异步函数仍含未降级的块级声明 ${file}:${path.node.loc.start.line}`)
      }
    }
  })
}

export function checkCompiledDirectory(root) {
  const babel = createRequire(resolve('package.json'))('@babel/core')
  const files = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.js'))
  if (!files.length) throw new Error('微信编译目录中没有 JS 文件')
  for (const entry of files) {
    const path = join(entry.parentPath, entry.name)
    checkAsyncScope(babel, readFileSync(path, 'utf8'), path)
  }
  return files.length
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const count = checkCompiledDirectory(resolve(process.argv[2] || 'dist/build/mp-weixin'))
  console.log(`微信异步作用域检查通过，共 ${count} 个 JS 文件`)
}
