import { constants, copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { check, roles } from './config.mjs'

// 仅替换隔离构建副本。保持原页面和页面生命周期，业务内容整体受同一身份限制。
// 不能靠登录页 reLaunch 成功来遮挡旧页面，栈下的页面也要单独订阅和清理。
const publicPaths = new Set(['pages/auth/login', 'pages/auth/consent', 'pages/auth/policy'])
const script = /^<script setup(?: lang="ts")?>\s*$/gm
const template = /^<template>\s*$/gm
const end = /^<\/template>\s*$/gm

export function protectPage(raw, path, role) {
  check(roles.includes(role), '未知业务端')
  if (publicPaths.has(path)) return raw
  check(!path.startsWith('pages/auth/') && !raw.includes('dmpPageActive') &&
    [script, template, end].every(pattern => raw.match(pattern)?.length === 1),
    '业务页会话保护需复核')
  const parent = role === 'parent'
  const component = parent ? 'dna/DnaStateBlock' : 'components/StateBlock'
  const retry = parent
    ? 'state="error" title="当前身份已失效，请重新登录" action-text="重新登录" @action="dmpRetryLogin"'
    : 'error="当前身份已失效，请重新登录" @retry="dmpRetryLogin"'
  return raw.replace(script, opening => opening + `
import { getCurrentInstance as dmpInstance, ref as dmpRef } from 'vue'
import { onUnload as onUnloadDmp } from '@dcloudio/uni-app'
import { ${role}Session as dmpSession } from '@/utils/dedicatedSession.mjs'
import { bindPage as bindDmpPage } from '@/utils/page-session.mjs'
import DmpSessionPrompt from '@/${component}.vue'

const dmpOwner = dmpInstance()
const dmpPageActive = dmpRef(true)
const dmpPage = bindDmpPage(dmpSession, dmpPageActive, () => dmpOwner?.proxy?.$scope, uni)
const dmpRetryLogin = dmpPage.retry
onUnloadDmp(dmpPage.stop)
`)
    .replace(template, '<template>\n  <block v-if="dmpPageActive">')
    .replace(end, `  </block>\n  <DmpSessionPrompt v-else ${retry} />\n</template>\n`)
}

export function protectBusinessPages(src, config, role) {
  check(!config.subPackages?.length && !config.subpackages?.length,
    '新增分包需核对业务页会话保护')
  copyFileSync(join(import.meta.dirname, 'page-session.mjs'), join(src, 'utils/page-session.mjs'), constants.COPYFILE_EXCL)
  for (const { path } of config.pages) {
    check(/^pages\/[a-z0-9-]+\/[a-z0-9-]+$/.test(path), '业务页路径需核对')
    const file = join(src, path + '.vue')
    const raw = readFileSync(file, 'utf8')
    const output = protectPage(raw, path, role)
    if (raw !== output) writeFileSync(file, output)
  }
}
