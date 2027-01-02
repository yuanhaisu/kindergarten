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

// 只有家长任务页在换孩后复用同一实例并重新拉取详情。原生事件包装器也会复用，
// 不能只检查回调执行时的 URL（两位孩子的图片可能同址）。绑定实际渲染的代次。
function bindParentTask(raw) {
  const once = (before, after) => {
    check(raw.split(before).length === 2, '家长任务预览入口需复核')
    raw = raw.replace(before, () => after)
  }
  for (const url of ['currentCheckin.media_url', 'formMediaPreview', 'row.media_url']) {
    // 过期的原生回调可能在提交已撤下后才执行。读取地址在校验代次之前，不能解引用空值。
    const value = url === 'currentCheckin.media_url' ? 'currentCheckin && ' + url : url
    once('@click="previewImage(' + url + ')"',
      ':data-dmp-epoch="dmpEpoch" @click="previewImage(' + value + ', $event)"')
  }
  once('function previewImage(url)', 'function previewImage(url, event)')
  once('uni.previewImage({ urls: [url], current: url })', 'dmpPage.preview({ urls: [url], current: url }, event)')
  const ready = /preserveForm: preserveCurrentForm\r?\n    \}\)\)(?=\r?\n    if \(isRecord\.value\))/
  const clear = /^( +)detail\.value = \{\}\r?$/gm
  check(raw.includes('if (scoped && scoped.key !== taskSelectionKey())') &&
    raw.match(clear)?.length === 6 && ready.test(raw), '家长任务预览范围需复核')
  return raw.replace(clear, '$1dmpPage.clearDetail()\n$&')
    .replace(ready, '$&\n    if (active() && scoped.key === taskSelectionKey() && Number(taskData.id) === taskId.value) dmpPage.confirmDetail(scoped.sid)\n    else dmpPage.clearDetail()')
}

function bindPreviews(raw, key, count) {
  if (!count) return raw
  if (key === 'parent/pages/tasks/detail') return bindParentTask(raw)
  if (key.startsWith('parent/')) return raw.replaceAll('uni.previewImage(', 'dmpPage.preview(')
  if (key === 'teacher/pages/notice/index') {
    // 详情是同一路由内的弹层，关闭它不会触发页面的 onHide。
    const dismiss = 'function dismissDetail() {'
    check(raw.split(dismiss).length === 2, '通知详情关闭入口需复核')
    raw = raw.replace(dismiss, dismiss + '\n  dmpPage.closePhoto()')
  }
  const header = key === 'teacher/pages/tasks/detail'
    ? 'async function previewMedia(row) {' : 'async function previewAttachment(file) {'
  const start = raw.indexOf(header)
  const end = raw.indexOf('\n}', start)
  check(start >= 0 && end > start && raw.lastIndexOf(header) === start &&
    raw.slice(start, end).split('uni.previewImage(').length === count + 1, '老师图片核验流程需复核 ' + key)
  return raw.replace(header, header + '\n  const dmpPreview = dmpPage.beginPreview()')
    .replaceAll('uni.previewImage(', 'dmpPreview(')
}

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
  const parentTask = key === 'parent/pages/tasks/detail'
  const resetTask = parentTask ? `
const dmpEpoch = dmpRef('')
function dmpResetTask() {
  loadSeq += 1
  currentSid.value = 0
  childLabel.value = "当前孩子"
  detail.value = {}
  history.value = []
  historyTotal.value = 0
  clearForm()
  invalidateChildRequests()
}` : ''
  const imageImports = photos ? `
import { onShow as onShowDmp, onHide as onHideDmp } from '@dcloudio/uni-app'
import DmpImagePreview from '@/components/DmpImagePreview.vue'
const dmpPhoto = dmpRef('')${resetTask}
` : ''
  const imageOptions = parentTask ? ', dmpPhoto, undefined, { epoch: dmpEpoch, reset: dmpResetTask }'
    : photos ? ', dmpPhoto' + (key === 'teacher/pages/tasks/detail' ? ', () => taskId.value' : '') : ''
  const imageHooks = photos ? 'onShowDmp(dmpPage.show)\nonHideDmp(dmpPage.hide)\n' : ''
  const overlay = photos ? '    <DmpImagePreview v-if="dmpPhoto" :src="dmpPhoto" @close="dmpPage.closePhoto" />\n' : ''
  return bindPreviews(raw, key, photos).replace(script, opening => opening + `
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
