import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { root, roles } from './config.mjs'
import { protectPage } from './page-guard.mjs'

for (const role of roles) {
  test(role + ' 专属业务页统一处理身份失效，包括非栈顶页面。登录、同意和协议页仍可访问', () => {
    const src = join(root, role, 'src')
    const config = JSON.parse(readFileSync(join(src, 'pages.json'), 'utf8'))
    for (const { path } of config.pages) {
      if (['pages/kindergartens/index', 'pages/auth/bind'].includes(path)) continue
      const name = role === 'parent' && path === 'pages/profile/index' ? 'pages/profile/dedicated' : path
      const raw = readFileSync(join(src, name + '.vue'), 'utf8')
      const output = protectPage(raw, path, role)
      if (['pages/auth/login', 'pages/auth/consent', 'pages/auth/policy'].includes(path)) {
        assert.equal(output, raw)
      } else {
        assert.match(output, /v-if="dmpPageActive"/, path)
        assert.match(output, /当前身份已失效，请重新登录/, path)
        assert.match(output, /onUnloadDmp\(dmpPage\.stop\)/, path)
        assert.throws(() => protectPage(output, path, role))
      }
    }
  })
}

test('出现不支持的页面结构或新认证入口时禁止静默遗漏', () => {
  assert.throws(() => protectPage('<template>old</template>', 'pages/notice/index', 'teacher'))
  assert.throws(() => protectPage('<script setup></script><template>new</template>', 'pages/auth/new', 'parent'))
})

test('专属预览仅使用双端均可解析的设计变量', () => {
  const source = readFileSync(new URL('./DmpImagePreview.vue', import.meta.url), 'utf8')
  const style = source.split('<style lang="scss" scoped>')[1].split('</style>')[0]
  const names = new Set(style.match(/\$[a-z][\w-]*/g))
  assert.ok(names.size)
  for (const role of roles) {
    const variables = readFileSync(join(root, 'shared-design-tokens/build/scss', 'tokens-' + role + '.scss'), 'utf8')
    for (const name of names) assert.ok(variables.includes(name + ':'), role + ' 不存在 ' + name)
  }
})

test('专属任务、班级墙和通知共用页内预览，新增原生调用须复核', () => {
  const overlay = readFileSync(new URL('./DmpImagePreview.vue', import.meta.url), 'utf8')
  assert.doesNotMatch(overlay, /v-if="src"/)
  assert.match(overlay, /:src="src"/)
  assert.match(overlay, /movable-view/)
  assert.match(overlay, /关闭预览/)
  for (const [role, page] of [['parent', 'tasks/detail'], ['parent', 'tasks/wall'], ['teacher', 'tasks/detail'], ['teacher', 'notice/index']]) {
    const path = 'pages/' + page
    const raw = readFileSync(join(root, role, 'src', path + '.vue'), 'utf8')
    const output = protectPage(raw, path, role)
    assert.match(raw, /uni\.previewImage\(/)
    assert.doesNotMatch(output, /(?:uni|wx)\.previewImage\(/)
    if (role === 'teacher') {
      assert.match(output, /const dmpPreview = dmpPage\.beginPreview\(\)/)
      assert.match(output, /dmpPreview\(\{ urls/)
      assert.throws(() => protectPage(raw.replace('async function preview', 'async function changed'), path, role), /老师图片核验流程需复核/)
    } else assert.match(output, /dmpPage\.preview\(/)
    assert.match(output, /onHideDmp\(dmpPage\.hide\)/)
    assert.match(output, /<DmpImagePreview v-if="dmpPhoto" :src="dmpPhoto" @close="dmpPage.closePhoto" \/>/)
    assert.throws(() => protectPage(raw.replace('uni.previewImage(', 'wx.previewImage('), path, role), /预览入口需复核/)
    assert.throws(() => protectPage(raw + '\nwx.previewMedia({})', path, role), /预览入口需复核/)
  }
})

test('家长专属详情在当前表单成功落地后确认范围，提交、草稿和历史缩略图均绑定本次渲染', () => {
  const path = 'pages/tasks/detail'
  const raw = readFileSync(join(root, 'parent/src', path + '.vue'), 'utf8')
  const protect = text => protectPage(text, path, 'parent')
  const output = protect(raw)
  assert.equal(output.match(/:data-dmp-epoch="dmpEpoch"/g)?.length, 3)
  for (const name of ['currentCheckin.media_url', 'formMediaPreview', 'row.media_url']) {
    const arg = name === 'currentCheckin.media_url' ? 'currentCheckin && ' + name : name
    assert.ok(output.includes('@click="previewImage(' + arg + ', $event)"'))
    assert.throws(() => protect(raw.replace('@click="previewImage(' + name + ')"', '')), /家长任务预览/)
  }
  assert.match(output, /dmpPage\.preview\(\{ urls: \[url\], current: url \}, event\)/)
  assert.match(output, /preserveForm: preserveCurrentForm\s+\}\)\)\s+if \(.*\) dmpPage\.confirmDetail\(scoped\.sid\)/)
  assert.equal(output.match(/dmpPage\.confirmDetail\(/g)?.length, 1)
  assert.equal(output.match(/dmpPage\.clearDetail\(\)\s+detail\.value = \{\}/g)?.length, raw.match(/detail\.value = \{\}/g).length)
  for (const anchor of ['preserveForm: preserveCurrentForm', 'detail.value = {}', 'function previewImage(url)', 'scoped.key !== taskSelectionKey()']) {
    assert.throws(() => protect(raw.replace(anchor, 'changed')), /家长任务预览/)
  }
  const wall = 'pages/tasks/wall'
  const oldWall = readFileSync(join(root, 'parent/src', wall + '.vue'), 'utf8')
  assert.doesNotMatch(protectPage(oldWall, wall, 'parent'), /dmpEpoch|confirmDetail/)
})

test('专属任务只在换孩时重置详情、草稿与历史，清理后不能回写旧缩略图', () => {
  const path = 'pages/tasks/detail'
  const raw = readFileSync(join(root, 'parent/src', path + '.vue'), 'utf8')
  const output = protectPage(raw, path, 'parent')
  assert.match(output, /epoch: dmpEpoch, reset: dmpResetTask/)
  const body = output.match(/function dmpResetTask\(\) \{[\s\S]+?\n\}/)?.[0]
  assert.ok(body)
  const calls = []
  const state = {
    invalidateChildRequests: () => { calls.push('cancel'); throw new Error('平台取消提示异常') },
    clearForm: () => calls.push('clear'),
    currentSid: { value: 1 }, detail: { value: { current_checkin: { media_url: 'old' } } },
    history: { value: [{ media_url: 'old' }] }, historyTotal: { value: 1 },
    childLabel: { value: '原孩子' }
  }
  const reset = new Function(...Object.keys(state), 'let loadSeq = 1; ' + body +
    '\ntry { dmpResetTask() } catch (err) { if (err.message !== "平台取消提示异常") throw err } return loadSeq')
  assert.equal(reset(...Object.values(state)), 2)
  assert.deepEqual(calls, ['clear', 'cancel'])
  assert.deepEqual(state.detail.value, {})
  assert.deepEqual(state.history.value, [])
  assert.equal(state.historyTotal.value, 0)
  assert.equal(state.currentSid.value, 0)
  assert.equal(state.childLabel.value, '当前孩子')
})

test('提交缩略图旧点击在换到无提交孩子或撤权后执行，不读取空记录', () => {
  const path = 'pages/tasks/detail'
  const raw = readFileSync(join(root, 'parent/src', path + '.vue'), 'utf8')
  const output = protectPage(raw, path, 'parent')
  const handler = output.match(/class="submission-image"[\s\S]*?@click="([^"]+)"/)[1]
  const events = []
  const tap = new Function('currentCheckin', '$event', 'previewImage', handler)
  const event = { currentTarget: { dataset: { dmpEpoch: 'v2' } } }
  const preview = (url, detail) => { if (url) events.push([url, detail]) }
  tap(null, event, preview)
  tap(undefined, event, preview)
  assert.deepEqual(events, [])
  tap({ media_url: 'current' }, event, preview)
  assert.deepEqual(events, [['current', event]])
})
