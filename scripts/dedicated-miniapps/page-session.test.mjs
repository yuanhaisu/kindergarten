import assert from 'node:assert/strict'
import test from 'node:test'
import { createTeacherSession } from '../../teacher/src/utils/dedicatedSession.mjs'
import { createTeacherLifecycle } from '../../teacher/src/utils/dedicatedLifecycle.mjs'
import { app, login } from '../../teacher/tests/helpers/dedicated.mjs'
import { createParentSession } from '../../parent/src/utils/dedicatedSession.mjs'
import { readFileSync } from 'node:fs'
import { protectPage } from './page-guard.mjs'
import { bindPage } from './page-session.mjs'

function current(role) {
  const runtime = () => ({ appId: app.app_id, envVersion: 'trial' })
  if (role === 'teacher') {
    const session = createTeacherSession(app, runtime)
    session.accept(login())
    session.consent('v2')
    return session
  }
  const session = createParentSession({ ...app, role }, {
    getStorageSync() {}, setStorageSync() {}, removeStorageSync() {}
  }, runtime)
  const data = login()
  data.user.roles[0].role = 'parent'
  session.acceptLogin(data)
  session.setConsent(true)
  session.restoreStudents([{ id: 1 }])
  return session
}

function page(session, runtime) {
  // WeChat merges the keys from setData. Returning fewer keys leaves old values.
  const native = {
    data: { r0: 1, a: '通知正文', b: ['幼儿'], c: { photo: 'old' }, d: true, e: 8 },
    setData(patch) { Object.assign(this.data, patch) }
  }
  const open = { value: true }
  const binding = bindPage(session, open, () => native, runtime)
  return { native, open, ...binding }
}

for (const role of ['teacher', 'parent']) {
  test(role + ' 断网且跳转失败时撤下当前和后台页面，旧数据不随重试恢复', () => {
    const session = current(role)
    const attempts = []
    const runtime = {
      reLaunch(options) {
        attempts.push(options.url)
        options.fail()
        options.complete()
      }
    }
    const back = page(session, runtime)
    const currentPage = page(session, runtime)
    const removed = page(session, runtime)
    removed.stop()
    currentPage.retry()
    assert.deepEqual(attempts, [])
    if (role === 'teacher') {
      const lifecycle = createTeacherLifecycle(session, runtime, async () => {}, fn => fn())
      lifecycle.network({ isConnected: false })
    } else {
      session.clear({ interrupted: true })
      session.redirectToAuth(runtime)
    }
    assert.equal(session.bound, false)
    assert.deepEqual(attempts, ['/pages/auth/login'])
    assert.equal(removed.open.value, true)
    for (const p of [back, currentPage]) {
      assert.equal(p.open.value, false)
      assert.deepEqual(p.native.data, { r0: 1, a: '', b: [], c: null, d: false, e: 0 })
    }
    currentPage.retry()
    assert.deepEqual(attempts, ['/pages/auth/login', '/pages/auth/login'])
    assert.equal(currentPage.open.value, false)
    currentPage.stop()
    currentPage.retry()
    assert.equal(attempts.length, 2)
  })
}

test('家长预览时 401 即使首次登录跳转失败也要清除照片，旧点击不能恢复', async () => {
  const session = current('parent')
  const { parentHttp } = await import('../../parent/tests/dedicated-fixture.mjs')
  const queue = []
  const attempts = []
  let native = ''
  const runtime = {
    previewImage({ urls }) { native = urls[0] },
    request(options) { queue.push(options) },
    reLaunch(options) { attempts.push(options.url); options.fail() },
    showToast() {}
  }
  const api = parentHttp({ ...app, role: 'parent' }, session, runtime)
  const active = { value: true }
  const src = { value: '' }
  const page = bindPage(session, active, () => null, runtime, src)
  const pending = api.requestWithAuth({ url: '/parent/tasks' })
  const path = 'pages/tasks/wall'
  const component = protectPage(readFileSync(new URL('../../parent/src/' + path + '.vue', import.meta.url), 'utf8'), path, 'parent')
  const handler = component.match(/function previewPhoto\(item\) \{[\s\S]*?\n\}/)[0]
  const tap = new Function('uni', 'dmpPage', handler + '\nreturn previewPhoto')(runtime, page)
  const item = { media_url: 'https://demo.invalid/task.jpg' }
  tap(item)
  assert.equal(native || src.value, item.media_url)
  queue[0].success({ statusCode: 401, data: { code: 40100 } })
  await assert.rejects(pending, { code: 40100 })
  assert.deepEqual(attempts, ['/pages/auth/login'])
  assert.equal(active.value, false)
  assert.equal(native || src.value, '', '跳转失败时不能留下可以继续查看的照片')
  tap(item)
  assert.equal(native || src.value, '')
  page.stop()
})

for (const role of ['teacher', 'parent']) {
  test(role + ' 图片由当前页面持有，主动关闭、后台、卸载和身份更替立即撤下预览', () => {
    const src = { value: '' }
    const session = current(role)
    const page = bindPage(session, { value: true }, () => null, {}, src)
    const url = 'https://demo.invalid/example.jpg'
    const tap = () => page.preview({ urls: [url], current: url })
    tap()
    assert.equal(src.value, url)
    page.closePhoto()
    assert.equal(src.value, '')
    tap()
    page.hide()
    assert.equal(src.value, '')
    tap()
    assert.equal(src.value, '')
    page.show()
    assert.equal(src.value, '')
    tap()
    assert.equal(src.value, url)
    session.clear()
    assert.equal(src.value, '')
    tap()
    assert.equal(src.value, '')
    page.stop()
    const other = bindPage(current(role), { value: true }, () => null, {}, src)
    other.preview({ urls: [url] })
    assert.equal(src.value, url)
    other.stop()
    other.preview({ urls: [url] })
    assert.equal(src.value, '')
  })
}

test('换孩子即关闭老照片，原页面不向新孩子转交预览', () => {
  const session = current('parent')
  const src = { value: '' }
  session.restoreStudents([{ id: 1 }, { id: 2 }])
  const page = bindPage(session, { value: true }, () => null, {}, src)
  const url = 'wxfile://tmp/form.jpg'
  page.preview({ urls: [url] })
  assert.equal(src.value, url)
  session.choose(2, { id: 2 })
  assert.equal(src.value, '')
  page.preview({ urls: [url] })
  assert.equal(src.value, '')
  page.stop()
})

test('老师任务拒绝只关对应任务的照片，旧点击不能再打开', () => {
  const session = current('teacher')
  const src = { value: '' }
  const page = bindPage(session, { value: true }, () => null, {}, src, () => 9)
  const tap = () => page.preview({ urls: ['https://demo.invalid/task.jpg'] })
  tap()
  session.invalidateTask(8)
  assert.ok(src.value)
  session.invalidateTask(9)
  assert.equal(src.value, '')
  tap()
  assert.equal(src.value, '')
  page.stop()
})

for (const [path, name] of [['pages/notice/index', 'previewAttachment'], ['pages/tasks/detail', 'previewMedia']]) {
  test(name + ' 回到前台、关闭或切到另一张后，迟到的签名不能重新弹图', async () => {
    const session = current('teacher')
    const photo = { value: '' }
    const page = bindPage(session, { value: true }, () => null, {}, photo, () => 17)
    const row = { media_url: 'before', file_url: 'before' }
    const requests = []
    const ctx = {
      dmpPage: page, teacherSession: session, resolveTeacherPreview: () => new Promise(resolve => requests.push(resolve)),
      detail: { value: { id: 17 } }, detailVisible: { value: true },
      taskId: { value: 17 }, canUseTask: () => true,
      historyOpen: { value: true }, historyItems: { value: [row] }, historyRow: { value: { id: 23 } },
      taskSeq: 1, historySeq: 1, access: { denied: () => false }, uni: { showToast: assert.fail }
    }
    const raw = readFileSync(new URL('../../teacher/src/' + path + '.vue', import.meta.url), 'utf8')
    const source = protectPage(raw, path, 'teacher')
    const handler = source.match(new RegExp('async function ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}'))[0]
    const tap = new Function(...Object.keys(ctx), handler + '\nreturn ' + name)(...Object.values(ctx))
    const old = tap(row)
    assert.equal(requests.length, 1)
    page.hide()
    page.show()
    requests.shift()('hidden')
    await old
    assert.equal(photo.value, '')
    const first = tap(row)
    const second = tap(row)
    requests.pop()('current')
    await second
    assert.equal(photo.value, 'current')
    requests.shift()('earlier')
    await first
    assert.equal(photo.value, 'current')
    const pending = tap(row)
    page.closePhoto()
    requests.shift()('closed')
    await pending
    assert.equal(photo.value, '')
    const fresh = tap(row)
    requests.shift()('allowed')
    await fresh
    assert.equal(photo.value, 'allowed')
    page.stop()
  })
}

test('同一个通知关闭又打开，上一轮详情的图片应答不能再弹出', async () => {
  const session = current('teacher')
  const photo = { value: '' }
  const page = bindPage(session, { value: true }, () => null, {}, photo)
  const ctx = {
    dmpPage: page, teacherSession: session, detail: { value: { id: 17 } }, detailVisible: { value: true },
    detailLoading: { value: false }, detailError: { value: '' }, resetReceiptState() {},
    resolveTeacherPreview: async () => 'image', uni: { showToast: assert.fail }
  }
  const path = 'pages/notice/index'
  const raw = readFileSync(new URL('../../teacher/src/' + path + '.vue', import.meta.url), 'utf8')
  const source = protectPage(raw, path, 'teacher')
  const tap = source.match(/async function previewAttachment\(file\) \{[\s\S]*?\n\}/)[0]
  const exit = source.match(/function dismissDetail\(\) \{[\s\S]*?\n\}/)[0]
  const ui = new Function(...Object.keys(ctx), tap + '\n' + exit +
    '\nreturn {previewAttachment, dismissDetail} ')(...Object.values(ctx))
  const file = { file_url: 'thumbnail' }
  const pending = ui.previewAttachment(file)
  ui.dismissDetail()
  ctx.detail.value = { id: 17 }
  ctx.detailVisible.value = true
  await pending
  assert.equal(photo.value, '')
  await ui.previewAttachment(file)
  assert.equal(photo.value, 'image')
  ui.dismissDetail()
  assert.equal(photo.value, '')
  page.stop()
})

function taskPreview() {
  const session = current('parent')
  session.restoreStudents([{ id: 1 }, { id: 2 }, { id: 3 }])
  const photo = { value: '' }
  const epoch = { value: '' }
  const open = { value: true }
  const binding = bindPage(session, open, () => null, {}, photo, undefined, { epoch, reset() {} })
  const event = () => ({ currentTarget: { dataset: { dmpEpoch: epoch.value } } })
  const tap = e => binding.preview({ urls: ['wxfile://tmp/same.jpg'] }, e)
  return { session, binding, photo, open, tap, event }
}

test('专属任务换孩后只接受新详情上的点击，同图也要区分，第二次换孩仍立即关闭', () => {
  const { session, binding, photo, event, tap } = taskPreview()
  binding.confirmDetail(1)
  const first = event()
  tap(first)
  assert.ok(photo.value)
  binding.hide()
  session.choose(2, { id: 2 })
  binding.show()
  binding.confirmDetail(1)
  tap(event())
  assert.equal(photo.value, '')
  binding.confirmDetail(2)
  tap(first)
  tap()
  tap({ currentTarget: { dataset: {} } })
  assert.equal(photo.value, '')
  tap(event())
  assert.ok(photo.value)
  session.choose(3, { id: 3 })
  assert.equal(photo.value, '')
  binding.confirmDetail(2)
  tap(event())
  assert.equal(photo.value, '')
  binding.confirmDetail(3)
  tap(event())
  assert.ok(photo.value)
  binding.stop()
})

test('换孩导航失败回滚后要求重新加载，失败、后台和已卸载的页面不能续期', () => {
  const { session, binding, photo, event, tap } = taskPreview()
  binding.confirmDetail(1)
  const first = event()
  const undo = session.choose(2, { id: 2 })
  undo()
  binding.hide()
  binding.confirmDetail(1)
  binding.show()
  tap(event())
  assert.equal(photo.value, '')
  binding.confirmDetail(1)
  tap(first)
  assert.equal(photo.value, '')
  tap(event())
  assert.ok(photo.value)
  const previous = event()
  binding.clearDetail()
  tap(previous)
  tap(event())
  assert.equal(photo.value, '')
  binding.stop()
  binding.show()
  binding.confirmDetail(1)
  tap(event())
  assert.equal(photo.value, '')
})

test('任务详情即使原账号重新登录、孩子相同，也不能恢复已撤权页面的预览', () => {
  const { session, binding, open, photo, event, tap } = taskPreview()
  binding.confirmDetail(1)
  tap(event())
  assert.ok(photo.value)
  session.clear()
  assert.equal(open.value, false)
  assert.equal(photo.value, '')
  const data = login()
  data.user.roles[0].role = 'parent'
  session.acceptLogin(data)
  session.setConsent(true)
  session.restoreStudents([{ id: 1 }])
  binding.confirmDetail(1)
  tap(event())
  assert.equal(photo.value, '')
  binding.stop()
})

test('专属任务换到无图孩子前同步撤下原生媒体和表单，不闪登录提示也不清理同孩暂存', () => {
  const session = current('parent')
  session.restoreStudents([{ id: 1 }, { id: 2 }])
  const open = { value: true }
  const src = { value: '' }
  const epoch = { value: '' }
  const native = {
    data: { r0: 1, r1: 2, a: true, z: 'old signed image', rows: [{ url: 'history' }] },
    setData(patch) { Object.assign(this.data, patch) }
  }
  let reset = 0
  const binding = bindPage(session, open, () => native, {}, src, undefined, {
    epoch, reset: () => {
      reset++
      if (reset === 2) throw new Error('平台取消提示异常')
    }
  })
  binding.confirmDetail(1)
  binding.hide()
  binding.show()
  session.choose(1, { id: 1 })
  assert.equal(reset, 0)
  assert.equal(native.data.z, 'old signed image')
  session.choose(2, { id: 2 })
  assert.deepEqual(native.data, { r0: 1, r1: 2, a: true, z: '', rows: [] })
  assert.equal(reset, 1)
  assert.equal(open.value, true)
  binding.confirmDetail(2)
  native.data.z = 'second signed image'
  session.choose(1, { id: 1 })
  assert.equal(native.data.z, '')
  assert.equal(reset, 2)
  session.clear()
  assert.equal(open.value, false)
  assert.equal(native.data.a, false)
  binding.stop()
})
