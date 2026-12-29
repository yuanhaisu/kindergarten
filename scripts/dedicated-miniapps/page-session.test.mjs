import assert from 'node:assert/strict'
import test from 'node:test'
import { createTeacherSession } from '../../teacher/src/utils/dedicatedSession.mjs'
import { createTeacherLifecycle } from '../../teacher/src/utils/dedicatedLifecycle.mjs'
import { app, login } from '../../teacher/tests/helpers/dedicated.mjs'
import { createParentSession } from '../../parent/src/utils/dedicatedSession.mjs'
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
