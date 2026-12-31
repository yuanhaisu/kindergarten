import { dedicated } from "../dedicated.js"
import { clearEntitlementCache } from "./entitlement-cache.mjs"
import { createParentEntry } from "./dedicatedEntry.mjs"

export function validId(value) {
  return Number.isSafeInteger(value) && value > 0
}

function invalidSession() {
  return Object.assign(new Error("请重新确认本园家长身份"), { code: "INVALID_SESSION" })
}

// 专属版冷启动重新向微信和服务端核验。令牌、手机号、头像签名、授权与页面快照都只在本进程内用。
// 只持久化完整作用域内的候选编号或待选标记。重新拉到本园名单前两者都不授予权限。
export function createParentSession(app, storage, readMiniProgram) {
  const prefix = ["parent", app.environment, app.app_id, app.kindergarten_id, app.release_version].join(":")
  let version = 0
  let credentials = null
  let studentId = null
  let allowed = new Map()
  let consented = false
  let automatic = false
  let identityConflict = false
  let authRedirect = null
  let nextTick
  const entry = createParentEntry(app)
  const values = new Map()
  const remembered = new Map()
  const NEEDS_CHOICE = "choose"
  const mediaViews = new Set()
  const sessionViews = new Set()
  const cache = {
    getStorageSync: key => values.get(key),
    setStorageSync: (key, value) => values.set(key, value),
    removeStorageSync: key => values.delete(key)
  }

  function loginIdentity() {
    let current
    try { current = readMiniProgram() } catch { /* 基础库不支持时阻断 */ }
    const environmentOK = app.environment === "staging"
      ? ["develop", "trial"].includes(current?.envVersion)
      : app.environment === "production" && current?.envVersion === "release" && !!current.version
    if (!environmentOK || app.role !== "parent" || !validId(app.kindergarten_id) ||
        !app.app_id || current.appId !== app.app_id || !app.release_version ||
        (current.version && current.version !== app.release_version)) {
      throw Object.assign(new Error("当前小程序或版本与本园不符，请从本园入口重新打开"), { code: "INVALID_APP" })
    }
    return { app_id: current.appId, kindergarten_id: app.kindergarten_id, release_version: app.release_version }
  }

  function validUser(user, allowPending) {
    if (!validId(user?.id)) return false
    const roles = user.roles
    if (roles === null || (Array.isArray(roles) && !roles.length)) return allowPending
    return Array.isArray(roles) && roles.length === 1 &&
      roles[0]?.role === "parent" && roles[0].kindergarten_id === app.kindergarten_id
  }

  function selectionKey() {
    return prefix + ":" + credentials.user.id + ":student"
  }

  function invalidate({ changingStudent = false } = {}) {
    version++
    authRedirect = null
    values.clear()
    clearEntitlementCache(cache)
    if (credentials) credentials.user = { ...credentials.user, avatar: "" }
    // 微信替换页面栈是异步的，先同步撤下尚在栈内的照片、视频和预览。
    // 同一账号主动换孩子时，选择页仍须完成跳转或回退。身份失效时整栈失效。
    for (const views of changingStudent ? [mediaViews] : [sessionViews, mediaViews]) {
      for (const clearView of views) {
        try { clearView() } catch { /* 单页清理失败不能阻断凭证失效或其他页面清理 */ }
      }
      views.clear()
    }
  }

  // 只保留本次会话的本地门禁目标。平台回调与 Promise 任选其一，
  // 失败后等下一次前台事件，不在失败回调中重跳或还原旧页面。
  function redirectToAuth(platform, consent = false, { afterViewUpdate = false } = {}) {
    if (authRedirect && !authRedirect.failed) return
    const attempt = { consent, failed: false }
    authRedirect = attempt
    const fail = () => { attempt.failed = true }
    const complete = () => {
      if (authRedirect === attempt && !attempt.failed) authRedirect = null
    }
    const launch = () => {
      // 等待视图更新时也要让断网处理看到待跳转状态。会话换代时 invalidate 会撤销本次登记。
      if (authRedirect !== attempt) return
      try {
        const url = consent ? "/pages/auth/consent" : "/pages/auth/login"
        platform.reLaunch({ url, fail, success: complete, complete })?.then?.(complete, fail)
      } catch {
        fail()
      }
    }
    if (afterViewUpdate && nextTick) nextTick().then(launch, fail)
    else launch()
  }

  function retryAuthRedirect(platform) {
    if (!authRedirect?.failed) return false
    redirectToAuth(platform, authRedirect.consent)
    return true
  }

  function savedChoice() {
    const key = selectionKey()
    if (remembered.has(key)) return remembered.get(key)
    try { return storage.getStorageSync(key) } catch { return null }
  }

  function activate(next) {
    if (studentId !== next) invalidate({ changingStudent: true })
    studentId = next
  }

  function select(next, requireChoice = false) {
    activate(next)
    if (!credentials) return
    const key = selectionKey()
    const saved = requireChoice ? NEEDS_CHOICE : next
    if (saved) remembered.set(key, saved)
    else remembered.delete(key)
    try {
      if (saved) storage.setStorageSync(key, saved)
      else storage.removeStorageSync(key)
    } catch { /* 存储不可用时同一进程仍须记住重选义务 */ }
  }

  function clear({ interrupted = false } = {}) {
    invalidate()
    // 断网立即清空活动身份。恢复时只有同一账号能重新核对原候选。
    // 主动退出会移除编号；已撤权的标记须等到家长明确选定后才能消除。
    if (credentials && !interrupted && savedChoice() !== NEEDS_CHOICE) select(null)
    studentId = null
    credentials = null
    allowed.clear()
    consented = false
    automatic = false
    entry.clear()
  }

  function acceptLogin(data, binding = false) {
    loginIdentity()
    if (!validUser(data?.user, !binding) || typeof data.token !== "string" || !data.token.trim() ||
        (data.album_read_only !== undefined && typeof data.album_read_only !== "boolean") ||
        (data.album_read_only && (binding || !data.user.roles?.length)) ||
        typeof data.refresh_token !== "string" || !data.refresh_token.trim() ||
        (binding && (!credentials || credentials.user.roles?.length))) throw invalidSession()
    studentId = null
    allowed.clear()
    consented = false
    invalidate()
    credentials = {
      user: data.user, token: data.token, refreshToken: data.refresh_token, policyVersion: data.current_policy_version,
      albumReadOnly: data.album_read_only === true
    }
  }

  function validStudent(item) {
    return validId(item?.id) &&
      (item.kindergarten_id === undefined || item.kindergarten_id === app.kindergarten_id) &&
      (item.album_read_only === undefined || typeof item.album_read_only === "boolean")
  }

  function validList(list) {
    return !!credentials?.user.roles?.length && Array.isArray(list) &&
      list.every(validStudent) && new Set(list.map(item => item.id)).size === list.length &&
      (!list.length || list.every(item => item.album_read_only === true) === credentials.albumReadOnly)
  }

  function restoreStudents(list) {
    if (!validList(list)) throw invalidSession()
    // 只记服务端授予的孩子编号和访问范围，不缓存姓名、头像或班级。
    allowed = new Map(list.map(item => [item.id, item.album_read_only === true]))
    const saved = studentId || savedChoice()
    // 旧相册选择不能替家长处理新收到的任务。即使仅一名同胞在读，也须主动选择。
    const albumForTask = entry.taskId && !credentials.albumReadOnly && allowed.get(saved) === true
    // 相册关系仍然有效。放弃本次任务时，普通入口仍可在核验后恢复原选择。
    if (albumForTask) activate(null)
    else if (allowed.has(saved)) select(saved)
    else if (saved) select(null, true)
    else select(list.length === 1 ? list[0].id : null)
    return studentId
  }

  async function confirmStudent(id, api) {
    if (!allowed.has(id) || !consented) throw invalidSession()
    if (!allowed.get(id)) return (await api.switchStudent(id)).data?.current_student
    // 只读孩子不使用首页的 PUT。重新拉取名单，严禁用旧行或同胞代替已失效的目标。
    const list = (await api.fetchStudents()).data?.list
    if (!validList(list)) throw invalidSession()
    return list.find(item => item.id === id && item.album_read_only === true)
  }

  async function studentChoices(overview, fetchStudents) {
    // 首页概览只含在读孩子，不能将已毕业同胞当作普通学生补进概览。
    const active = (overview || []).filter(item => allowed.get(item.id) === false)
    if (![...allowed.values()].includes(true)) return active
    const before = version
    const list = (await fetchStudents()).data?.list
    if (version !== before || !validList(list)) throw invalidSession()
    const current = new Set(list.filter(item => !item.album_read_only).map(item => item.id))
    const retained = list.filter(item => item.album_read_only && allowed.get(item.id))
      .map(({ id, name }) => ({ id, name, album_read_only: true }))
    return active.filter(item => current.has(item.id)).concat(retained)
  }

  return {
    loginIdentity, acceptLogin, restoreStudents, confirmStudent, studentChoices, clear, cache, entry,
    redirectToAuth, retryAuthRedirect,
    setNextTick(fn) { nextTick = fn },
    get authRedirectPending() { return !!authRedirect },
    get version() { return version },
    get token() { return credentials?.token || "" },
    get refreshToken() { return credentials?.refreshToken || "" },
    get policyVersion() { return credentials?.policyVersion || "" },
    get user() { return credentials?.user || null },
    get bound() { return !!credentials?.user.roles?.length },
    get albumReadOnly() { return !!credentials?.albumReadOnly || allowed.get(studentId) === true },
    get albumEntry() { return allowed.get(studentId) ? "/pages/album/index?student_id=" + studentId : "" },
    isAlbumStudent(id) { return allowed.get(id) === true },
    matchesSelection(list) {
      return validList(list) && list.some(item => item.id === studentId &&
        (item.album_read_only === true) === allowed.get(studentId))
    },
    get studentId() { return studentId },
    get consented() { return consented },
    setConsent(value) {
      if (consented && !value) invalidate()
      consented = !!credentials && value === true
    },
    get identityConflict() { return identityConflict },
    rejectLoginConflict() {
      // 跨协议版本重取微信身份时可能仍有旧凭证。冲突后不得继续沿用或在复网时重放。
      identityConflict = true
      clear()
    },
    beginEntry(options) {
      // 新入口还在排队，普通唤醒携带的上一次参数不能覆盖它。
      if (automatic && options?.scene === 1001) return false
      const explicit = entry.capture(options)
      if (identityConflict && !explicit) {
        // 普通恢复可能带回上次的参数。保留核实提示，不暂存旧目标或发起登录。
        entry.clear()
        automatic = false
        return
      }
      // 冲突时凭据和旧视图已经清空。只有新入口才取消正在进行的核实页导航。
      invalidate()
      consented = false
      studentId = null
      allowed.clear()
      identityConflict = false
      automatic = true
      // 新增同胞也会使混合家庭的旧凭证失效。有效任务入口先重新换码，
      // 避免用旧凭证核验同意时的 401 清掉本次任务。选择仍按新身份与最新名单核对。
      if (entry.taskId) credentials = null
    },
    takeAutomaticLogin() {
      const value = automatic
      automatic = false
      return value
    },
    updateUser(user) {
      if (user?.id !== credentials?.user.id || !validUser(user, false)) throw invalidSession()
      credentials.user = user
    },
    canChoose(id) { return allowed.has(id) },
    onSessionInvalidated(clearView) {
      sessionViews.add(clearView)
      return () => sessionViews.delete(clearView)
    },
    onMediaInvalidated(clearView) {
      mediaViews.add(clearView)
      return () => mediaViews.delete(clearView)
    },
    checkMedia(expectedVersion) {
      loginIdentity()
      if (expectedVersion !== version || !consented || !studentId) {
        throw Object.assign(new Error("请重新打开图片"), { code: "SESSION_CHANGED" })
      }
    },
    choose(id, current) {
      if (!validStudent(current) || current.id !== id ||
          allowed.get(id) !== (current.album_read_only === true)) throw invalidSession()
      const previous = studentId
      const pending = savedChoice() === NEEDS_CHOICE
      select(id)
      const selectedVersion = version
      return function undoFailedNavigation() {
        if (version === selectedVersion) select(previous, pending)
      }
    },
    discardPendingLogin() {
      // 绑定的事务可能已经提交。只丢弃待绑定凭据，保留已校验的本次分享入口。
      if (!credentials || credentials.user.roles?.length || studentId) throw invalidSession()
      invalidate()
      credentials = null
      consented = false
      allowed.clear()
    },
    forgetStudent() {
      allowed.clear()
      select(null, true)
    }
  }
}

export const parentSession = dedicated
  ? createParentSession(dedicated, uni, () => wx.getAccountInfoSync().miniProgram)
  : null
