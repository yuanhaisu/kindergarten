import { ref, watch } from "vue"
import { bindInvite, wxCodeLogin } from "@/api/auth"
import { getConsentStatus } from "@/api/consent"
import { clearAuth, getSessionVersion, getToken, setRefreshToken, setToken, setUser } from "@/utils/auth"
import { teacherSession } from "./dedicatedSession.mjs"
import { clearEntitlementCache } from "./entitlement-cache.mjs"
// #168：邀请码由启动参数写入（含小程序码 scene），绑定成功后立即消费，
// 避免下次启动拿旧码重试。键名与写入方共用同一常量。
import { INVITE_CODE_KEY } from "./inviteScene.mjs"

let loginPromise = null
// 40900 在微信登录和共享邀请绑定中语义不同。只在本地标记发起阶段，
// 不从响应文案猜测原因。已拒绝的邀请只保留在进程内，用于识别旧入口。
const INVITE_OCCUPIED = Object.freeze({ code:40900, source:"bind-invite" })
const WECHAT_CONFLICT = Object.freeze({ code:40900, source:"wechat" })
let identityConflict = null
let lastInviteEntry
const rejectedInvites = new Set()
const recoveryInvite = ref("")

export function getLoginConflict() {
  return recoveryInvite.value ? null : identityConflict
}

// 只有 App 从本次入口解析出的码可以解锁手动登录，storage 不能解除冲突。
export function receiveLoginInvite(code) {
  lastInviteEntry = { code }
  if (identityConflict !== INVITE_OCCUPIED) return false
  const next = rejectedInvites.has(code) ? "" : code
  if (!next) uni.removeStorageSync(INVITE_CODE_KEY)
  if (next === recoveryInvite.value) return false
  clearAuth()
  recoveryInvite.value = next
  return !!next
}

export function watchInviteRecovery(show) {
  return watch(recoveryInvite, () => {
    if (identityConflict) show(getLoginConflict())
  }, { flush:"sync" })
}

function rejectSharedLogin(conflict, usedInvite, inviteEntry) {
  if (usedInvite) rejectedInvites.add(usedInvite)
  identityConflict = conflict
  clearAuth()
  const newCode = lastInviteEntry !== inviteEntry ? lastInviteEntry?.code : ""
  const next = conflict === INVITE_OCCUPIED && newCode && !rejectedInvites.has(newCode) ? newCode : ""
  if (!next) uni.removeStorageSync(INVITE_CODE_KEY)
  recoveryInvite.value = next
  throw conflict
}

function uniLogin() {
  return new Promise((resolve, reject) => {
    uni.login({
      provider: "weixin",
      success: resolve,
      fail: reject
    })
  })
}

// 老师端 token 只携带当前客户端角色族：有 teacher 角色才算真正绑定。
export function hasTeacherRole(user) {
  const roles = Array.isArray(user?.roles) ? user.roles : []
  return roles.some((role) => role?.role === "teacher")
}

function applySession(data) {
  // 登录成功即换会话：未走登出直接登录另一账号时，也要丢弃上一会话的授权缓存。
  clearEntitlementCache(uni)
  setToken(data.token)
  setRefreshToken(data.refresh_token)
  setUser(data.user)
}

export async function silentLogin(extra = {}, checkCurrent) {
  if (teacherSession) {
    if (teacherSession.entry.invalid || teacherSession.entry.taskId) throw { code:"INVALID_SCOPE" }
    teacherSession.check()
  }
  if (identityConflict) throw identityConflict
  return loginWithWechat(extra, "", checkCurrent)
}

async function loginWithWechat(extra, confirmedInvite, checkCurrent) {
  const expected = getSessionVersion()
  const loginRes = await uniLogin()
  if (getSessionVersion() !== expected) throw { code:"SESSION_CHANGED" }
  checkCurrent?.(expected)
  const res = await wxCodeLogin({
    code: loginRes.code,
    encryptedData: extra.encryptedData,
    iv: extra.iv
  }).catch(err => {
    if (!teacherSession && err?.code === 40900) {
      if (getSessionVersion() !== expected) throw { code:"SESSION_CHANGED" }
      rejectSharedLogin(WECHAT_CONFLICT)
    }
    throw err
  })

  let data = res.data || {}
  if (getSessionVersion() !== expected) throw { code:"SESSION_CHANGED" }
  if (teacherSession) {
    checkCurrent?.(expected)
    teacherSession.accept(data)
    return data
  }
  // 先落待绑定会话：邀请码绑定接口要求持有这枚 token。
  applySession(data)

  // 登录只负责识别身份；加入园所是独立一步（#168）。
  if (hasTeacherRole(data.user)) {
    // 已绑定账号不再需要邀请码：避免换微信登录时误用设备上残留的旧码。
    uni.removeStorageSync(INVITE_CODE_KEY)
  } else {
    const inviteCode = confirmedInvite || uni.getStorageSync(INVITE_CODE_KEY) || ""
    if (inviteCode) {
      const version = getSessionVersion()
      const inviteEntry = lastInviteEntry
      const bound = await bindInvite(inviteCode).catch(err => {
        if (err?.code !== 40900) throw err
        if (version !== getSessionVersion()) throw { code:"SESSION_CHANGED" }
        rejectSharedLogin(INVITE_OCCUPIED, inviteCode, inviteEntry)
      })
      if (version !== getSessionVersion()) throw { code:"SESSION_CHANGED" }
      data = bound.data || {}
      uni.removeStorageSync(INVITE_CODE_KEY)
      applySession(data)
    }
  }
  if (confirmedInvite && hasTeacherRole(data.user)) {
    identityConflict = null
    lastInviteEntry = undefined
    rejectedInvites.clear()
    recoveryInvite.value = ""
  }
  return data
}

export async function bindPhoneLogin(extra = {}) {
  if (recoveryInvite.value) return loginWithWechat(extra, recoveryInvite.value)
  return silentLogin(extra)
}

export async function ensureLogin() {
  if (teacherSession) {
    teacherSession.requireReady()
    return true
  }
  if (identityConflict) throw identityConflict
  if (getToken()) return true

  if (!loginPromise) {
    loginPromise = silentLogin().catch(err => {
      if (identityConflict) uni.reLaunch({ url:"/pages/auth/login" })
      throw err
    }).finally(() => {
      loginPromise = null
    })
  }

  return loginPromise
}

// 已登录用户启动时检查隐私政策同意状态；缺同意时进入阻断页。
// 网络/服务异常不在这里阻断，交给后续业务请求的 403 兜底。
export async function ensureConsent() {
  if (teacherSession) return teacherSession.consented
  if (!getToken()) return true
  try {
    const res = await getConsentStatus()
    const data = res.data || {}
    if (data.consented) return true
    uni.reLaunch({ url: "/pages/auth/consent" })
    return false
  } catch (err) {
    return true
  }
}

// 登录失败原因分档，供登录页渲染内联错误态（取代转瞬即逝的 toast）。
//
// 覆盖本页真实会遇到的失败：网络层（http.js fail）、微信层（uni.login fail）、
// 服务层（body.code），以及邀请绑定（#168）的业务分档：邀请码无效/已用、
// 客户端与园所通道不匹配、教师账号已绑其他微信、以及「没有邀请码」的待绑定态。
export function toLoginError(err) {
  if (err?.code === 40020) {
    return { title: "邀请码无效或已过期", detail: "请向园方索取新的邀请链接" }
  }
  if (err?.code === 40021) {
    return { title: "邀请码已被使用", detail: "请联系园方管理员重新获取邀请" }
  }
  if (err?.code === 40900) {
    if (err === INVITE_OCCUPIED) {
      return { title:"该教师账号已绑定其他微信", detail:"请联系园方管理员处理" }
    }
    return { title: "微信身份需要核实", detail: "请联系园方管理员核实后再从本园入口打开" }
  }
  if (err?.code === 40100) return { title:"登录状态已失效", detail:"请重新登录" }
  if (err?.code === "INVALID_APP") return { title:"当前小程序或版本与本园不符", detail:"请从本园入口重新打开" }
  if (err?.code === 40302) {
    return { title: "账号尚未绑定", detail: "请通过园方发放的邀请链接完成绑定" }
  }
  if (err?.code === 40002) {
    return { title: "微信登录失败", detail: "请稍后重试" }
  }
  // uni.login 的 fail 对象只带 errMsg，没有 message
  if (err?.errMsg && !err?.message) {
    return { title: "微信登录失败", detail: "请稍后重试" }
  }
  if (err?.message === "网络异常") {
    return { title: "网络异常", detail: "请检查网络后重试" }
  }
  return { title: err?.message || "登录失败", detail: "请稍后重试" }
}

// 登录成功但仍是待绑定账号：没有邀请码时不是错误，而是需要园方开通。
export const UNBOUND_LOGIN_ERROR = {
  title: "尚未绑定教师账号",
  detail: "请通过园方发放的邀请链接进入，或联系园方获取邀请码"
}
