#!/usr/bin/env node
/**
 * 将 package-lock.json 中已知镜像的 tarball URL 规范化为官方 registry。
 * 只改 resolved，不改版本或 integrity；CI 安装在独立 checkout 中执行。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const defaultFiles = [
  'package-lock.json',
  'shared-design-tokens/package-lock.json',
  'website/package-lock.json',
  'admin/package-lock.json',
  'teacher/package-lock.json',
  'parent/package-lock.json',
]
const files = process.argv.length > 2 ? process.argv.slice(2) : defaultFiles
const rules = [
  [/^https:\/\/mirrors\.cloud\.tencent\.com\/npm\//, 'https://registry.npmjs.org/'],
  [/^https:\/\/registry\.npmmirror\.com\//, 'https://registry.npmjs.org/'],
]

let failed = false
for (const file of files) {
  const filePath = resolve(repoRoot, file)
  try {
    const lock = JSON.parse(readFileSync(filePath, 'utf8'))
    if (!lock.packages || typeof lock.packages !== 'object') {
      throw new Error('missing packages object')
    }

    let changed = 0
    for (const pkg of Object.values(lock.packages)) {
      if (typeof pkg.resolved !== 'string') continue
      const normalized = rules.reduce((url, [pattern, replacement]) => url.replace(pattern, replacement), pkg.resolved)
      if (normalized !== pkg.resolved) {
        pkg.resolved = normalized
        changed += 1
      }
    }

    if (changed > 0) {
      writeFileSync(filePath, `${JSON.stringify(lock, null, 2)}\n`)
    }
    console.log(`[normalize-npm-lockfiles] ${file}: ${changed} URL(s) changed`)
  } catch (error) {
    console.error(`[normalize-npm-lockfiles] ERROR ${file}: ${error.message}`)
    failed = true
  }
}

if (failed) process.exitCode = 1
