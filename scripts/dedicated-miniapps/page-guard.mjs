import { constants, copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { check, roles } from './config.mjs'

// 仅替换隔离构建副本。保持原页面和页面生命周期，业务内容整体受同一身份限制。
// 不能靠登录页 reLaunch 成功来遮挡旧页面，栈下的页面也要单独订阅和清理。
const publicPaths = new Set(['pages/auth/login', 'pages/auth/consent', 'pages/auth/policy'])
const script = /^<script setup(?: lang="ts")?>\s*$/gm
const template = /^<template>\s*$/gm
const end = /^<\/template>\s*$/gm

// 只在临时的专属包副本里替换已核对的单图调用。新页面或调用方式变更必须先复核。
// 共享包的原生预览、业务页现有的鉴权和签名复核都保持原样。
const imageCalls = new Map([
  ['parent/pages/tasks/detail', 1],
  ['parent/pages/tasks/wall', 1],
  ['teacher/pages/tasks/detail', 2],
  ['teacher/pages/notice/index', 1]
])

export function protectPage(raw, path, role) {
  check(roles.includes(role), '未知业务端')
  const key = role + '/' + path
  const photos = imageCalls.get(key) ?? 0
  const calls = raw.match(/\b(?:uni|wx)\s*\.\s*preview(?:Image|Media)\b/g) ?? []
  check(calls.length === photos && raw.split('uni.previewImage(').length === photos + 1, '专属图片预览入口需复核 ' + key)
  if (publicPaths.has(path)) return raw
  check(!path.startsWith('pages/auth/') && !raw.includes('dmpPageActive') &&
    [script, template, end].every(pattern => raw.match(pattern)?.length === 1),
    '业务页会话保护需复核')
  const parent = role === 'parent'
  const component = parent ? 'dna/DnaStateBlock' : 'components/StateBlock'
  const retry = parent
    ? 'state="error" title="当前身份已失效，请重新登录" action-text="重新登录" @action="dmpRetryLogin"'
    : 'error="当前身份已失效，请重新登录" @retry="dmpRetryLogin"'
  const imageImports = photos ? `
import { onShow as onShowDmp, onHide as onHideDmp } from '@dcloudio/uni-app'
import DmpImagePreview from '@/components/DmpImagePreview.vue'
const dmpPhoto = dmpRef('')
` : ''
  const imageOptions = photos ? ', dmpPhoto' + (key === 'teacher/pages/tasks/detail' ? ', () => taskId.value' : '') : ''
  const imageHooks = photos ? 'onShowDmp(dmpPage.show)\nonHideDmp(dmpPage.hide)\n' : ''
  const overlay = photos ? '    <DmpImagePreview v-if="dmpPhoto" :src="dmpPhoto" @close="dmpPage.closePhoto" />\n' : ''
  return raw.replaceAll('uni.previewImage(', 'dmpPage.preview(').replace(script, opening => opening + `
import { getCurrentInstance as dmpInstance, ref as dmpRef } from 'vue'
import { onUnload as onUnloadDmp } from '@dcloudio/uni-app'
import { ${role}Session as dmpSession } from '@/utils/dedicatedSession.mjs'
import { bindPage as bindDmpPage } from '@/utils/page-session.mjs'
import DmpSessionPrompt from '@/${component}.vue'

${imageImports}const dmpOwner = dmpInstance()
const dmpPageActive = dmpRef(true)
const dmpPage = bindDmpPage(dmpSession, dmpPageActive, () => dmpOwner?.proxy?.$scope, uni${imageOptions})
${imageHooks}const dmpRetryLogin = dmpPage.retry
onUnloadDmp(dmpPage.stop)
`)
    .replace(template, '<template>\n  <block v-if="dmpPageActive">')
    .replace(end, `${overlay}  </block>\n  <DmpSessionPrompt v-else ${retry} />\n</template>\n`)
}

export function protectBusinessPages(src, config, role) {
  check(!config.subPackages?.length && !config.subpackages?.length,
    '新增分包需核对业务页会话保护')
  copyFileSync(join(import.meta.dirname, 'page-session.mjs'), join(src, 'utils/page-session.mjs'), constants.COPYFILE_EXCL)
  const view = 'DmpImagePreview.vue'
  copyFileSync(join(import.meta.dirname, view), join(src, 'components', view), constants.COPYFILE_EXCL)
  for (const { path } of config.pages) {
    check(/^pages\/[a-z0-9-]+\/[a-z0-9-]+$/.test(path), '业务页路径需核对')
    const file = join(src, path + '.vue')
    const raw = readFileSync(file, 'utf8')
    const output = protectPage(raw, path, role)
    if (raw !== output) writeFileSync(file, output)
  }
}
