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
