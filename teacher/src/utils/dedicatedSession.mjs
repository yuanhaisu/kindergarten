import { dedicated } from "../dedicated.js"
import { clearEntitlementCache } from "./entitlement-cache.mjs"
import { decodeScene } from "./inviteScene.mjs"
import { closeTeacherPreview } from "./dedicatedPreview.mjs"

const HOME = "/pages/index/index"
const LOGIN = "/pages/auth/login"
const validID = n => Number.isSafeInteger(n) && n > 0
const reject = () => Object.assign(new Error("请从本园老师端重新进入"), { code: "INVALID_SESSION" })

// 分享落点与老师业务深链分开。分享只有一个 id，且不接收邀请、园所、孩子或其他参数。
export function parseTeacherEntry(options = {}) {
  const path = "/" + String(options?.path || HOME).replace(/^\//,"")
  const query = options?.query || {}
  const keys = Object.keys(query)
  const plain = path === LOGIN || path === HOME
  if (!keys.length) {
    if (plain) return { url: HOME }
    if (["/pages/notice/index", "/pages/leave/index", "/pages/messages/index"].includes(path)) return { url:path }
  }
  if (keys.length === 1 && keys[0] === "id" && typeof query.id === "string" &&
      /^[1-9]\d*$/.test(query.id) && validID(Number(query.id))) {
    if (path === LOGIN) return { taskId:Number(query.id) }
    if (path === "/pages/notice/index") return { url:path + "?id=" + query.id + "&view=detail" }
    if (path === "/pages/tasks/detail") return { url:path + "?id=" + query.id }
  }
  if (plain && keys.length === 1) {
    const code = typeof query.scene === "string"
      ? decodeScene(query.scene).match(/^invite_code=([0-9a-f]{16})$/)?.[1] : query.invite_code
    if (typeof code === "string" && /^[0-9a-f]{16}$/.test(code)) return { url:HOME, invite:code }
  }
  return { invalid:true }
}

// 每个包只持有当前账号的一份内存状态。换入口、失效或退出销毁全部凭据和临时签名，
// 不从共享版 storage 读取邀请码、账号、园所或授权。匿名中转也不复用已登录的个人信息。
export function createTeacherSession(app, readRuntime) {
  let version = 0
  let credentials = null
  let consented = false
  let entry = { url:HOME }
  let automatic = false
  let authRedirect = null
  const memory = new Map()
  const taskViews = new Set()
  const sessionViews = new Set()
  const cache = {
    getStorageSync: key => memory.get(key),
    setStorageSync: (key, value) => memory.set(key, value),
    removeStorageSync: key => memory.delete(key)
  }

  function identity() {
    let current
    try { current = readRuntime() } catch { /* 不支持识别当前应用时停止 */ }
    const matching = app.environment === "staging"
      ? ["develop","trial"].includes(current?.envVersion)
      : app.environment === "production" && current?.envVersion === "release" && !!current.version
    if (!matching || !validID(app.kindergarten_id) || !app.release_version || app.role !== "teacher" ||
        !app.app_id || current.appId !== app.app_id || !app.peer_app_id || app.app_id === app.peer_app_id ||
        (current.version && current.version !== app.release_version)) {
      throw Object.assign(new Error("当前小程序或版本与本园不符"), { code:"INVALID_APP" })
    }
    return { app_id:current.appId, kindergarten_id:app.kindergarten_id, release_version:app.release_version }
  }

  function invalidate() {
    if (consented && credentials?.user.roles?.length) closeTeacherPreview()
    version++
    authRedirect = null
    credentials = null
    consented = false
    memory.clear()
    clearEntitlementCache(cache)
    // 页面跳转可能失败。所有仍在栈中的页面都要先清除，单个页面异常不能阻断其他页面。
    for (const views of [sessionViews, taskViews]) {
      for (const clearView of views) {
        try { clearView() } catch { /* 继续清理其余页面 */ }
      }
      views.clear()
    }
  }

  // 只允许重新打开本端门禁。会话变更时丢弃旧尝试，迟到的失败不能触发新入口跳转。
  function redirectToAuth(runtime, consent = false) {
    if (authRedirect && !authRedirect.failed) return
    const attempt = { consent, failed: false }
    authRedirect = attempt
    const fail = () => { attempt.failed = true }
    const complete = () => {
      if (authRedirect === attempt && !attempt.failed) authRedirect = null
    }
    try {
      const url = consent ? "/pages/auth/consent" : LOGIN
      runtime.reLaunch({ url, fail, success: complete, complete })?.then?.(complete, fail)
    } catch {
      fail()
    }
  }

  function retryAuthRedirect(runtime) {
    if (!authRedirect?.failed) return false
    redirectToAuth(runtime, authRedirect.consent)
    return true
  }

  function clear() {
    invalidate()
    entry = { url:HOME }
    automatic = false
  }

  function check(expected = version) {
    if (expected !== version) throw Object.assign(new Error("会话已切换"), { code:"SESSION_CHANGED" })
    identity()
  }

  function requireReady(expected) {
    check(expected)
    if (!consented || !credentials?.user.roles?.length || entry.taskId || entry.invalid) throw reject()
  }

  function validTeacher(user) {
    return validID(user?.id) && Array.isArray(user.roles) && user.roles.length === 1 &&
      user.roles[0]?.role === "teacher" && user.roles[0].kindergarten_id === app.kindergarten_id
  }

  function accept(data, binding = false) {
    check()
    const user = data?.user
    const pending = validID(user?.id) && (user.roles === null || Array.isArray(user.roles) && !user.roles.length)
    if (entry.invalid || entry.taskId || !validTeacher(user) && (!pending || binding) ||
        binding && (!consented || !entry.invite || credentials?.user.roles?.length) ||
        typeof data?.token !== "string" || !data.token.trim() ||
        typeof data.refresh_token !== "string" || !data.refresh_token.trim() ||
        typeof data.current_policy_version !== "string" || !data.current_policy_version) throw reject()
    invalidate()
    if (!pending) delete entry.invite
    credentials = { user, token:data.token, refresh:data.refresh_token, policy:data.current_policy_version }
  }

  return {
    identity, accept, check, requireReady, clear, cache, app, redirectToAuth, retryAuthRedirect,
    // 编辑页、详情和列表可同时留在微信栈内。拒绝立即通知本次会话的页面，不存任务数据。
    onSessionInvalidated(clearView) {
      sessionViews.add(clearView)
      return () => sessionViews.delete(clearView)
    },
    onTaskInvalidated(clearView) {
      taskViews.add(clearView)
      return () => taskViews.delete(clearView)
    },
    invalidateTask(id) {
      if (validID(id)) for (const clearView of taskViews) clearView(id)
    },
    get version() { return version },
    get user() { return credentials?.user || null },
    get token() { return credentials?.token || "" },
    get refreshToken() { return credentials?.refresh || "" },
    get policy() { return credentials?.policy || "" },
    get bound() { return !!credentials?.user.roles?.length },
    get consented() { return consented },
    get entry() { return { ...entry } },
    get invite() { return entry.invite || "" },
    begin(options) {
      clear()
      entry = parseTeacherEntry(options)
      automatic = !entry.taskId && !entry.invalid
    },
    takeAutomatic() {
      const result = automatic
      automatic = false
      return result
    },
    consent(policy) {
      check()
      if (!credentials || !policy || policy !== credentials.policy) throw reject()
      consented = true
    },
    updateUser(user) {
      if (!validTeacher(user) || credentials?.user.id !== user.id) throw reject()
      credentials.user = user
    }
  }
}

export const teacherSession = dedicated
  ? createTeacherSession(dedicated, () => wx.getAccountInfoSync().miniProgram)
  : null
