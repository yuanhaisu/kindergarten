import { wxCodeLogin } from "@/api/auth"
import { getConsentStatus } from "@/api/consent"
import { getSessionVersion, getToken, setRefreshToken, setToken, setUser } from "@/utils/auth"
import { clearEntitlementCache } from "./entitlement-cache.mjs"
import { parentSession } from "./dedicatedSession.mjs"

let loginPromise = null
const IDENTITY_CONFLICT = Object.freeze({ code: 40900, message: "请联系园所管理员核实微信身份" })
const SESSION_CHANGED = Object.freeze({ code: "SESSION_CHANGED", message: "登录已取消" })
let sharedIdentityConflict = false
let sharedConflictVersion = 0
let activeSharedRecheck

export function getIdentityConflict() {
  const blocked = parentSession ? parentSession.identityConflict : sharedIdentityConflict
  return blocked ? IDENTITY_CONFLICT : null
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

export async function silentLogin(extra = {}) {
  if (getIdentityConflict()) throw IDENTITY_CONFLICT
  return exchangeWechatCode(extra)
}

// 只有共享登录页经主动勾选和点击才调用。核对期间静默登录继续被拦截。
export async function recheckSharedIdentity(isPageActive) {
  if (parentSession || !sharedIdentityConflict) throw IDENTITY_CONFLICT
  if (!isPageActive() || activeSharedRecheck?.()) throw SESSION_CHANGED
  activeSharedRecheck = isPageActive
  try {
    return await exchangeWechatCode({}, () => activeSharedRecheck === isPageActive && isPageActive())
  } finally {
    if (activeSharedRecheck === isPageActive) activeSharedRecheck = undefined
  }
}

async function exchangeWechatCode(extra, isRecheckCurrent) {
  parentSession?.loginIdentity()
  const version = parentSession?.version ?? getSessionVersion()
  const conflictVersion = sharedConflictVersion
  function checkVersion() {
    if (version !== (parentSession?.version ?? getSessionVersion()) || conflictVersion !== sharedConflictVersion ||
      (isRecheckCurrent && !isRecheckCurrent())) throw SESSION_CHANGED
  }
  const loginRes = await uniLogin()
  checkVersion()
  const res = await wxCodeLogin({
    code: loginRes.code,
    encryptedData: extra.encryptedData,
    iv: extra.iv
  }).catch(err => {
    checkVersion()
    if (Number(err?.code) !== 40900) throw err
    if (parentSession) parentSession.rejectLoginConflict()
    else {
      sharedConflictVersion++
      sharedIdentityConflict = true
    }
    throw IDENTITY_CONFLICT
  })

  checkVersion()
  const data = res.data || {}
  if (parentSession) {
    parentSession.acceptLogin(data)
    return data
  }
  if (isRecheckCurrent && (typeof data.token !== "string" || !data.token.trim())) throw IDENTITY_CONFLICT
  // 登录成功即换会话：未走登出直接登录另一账号时，也要丢弃上一会话的授权缓存。
  clearEntitlementCache(uni)
  setToken(data.token)
  setRefreshToken(data.refresh_token)
  setUser(data.user)
  if (isRecheckCurrent) {
    sharedIdentityConflict = false
    return { data, version: getSessionVersion() }
  }
  return data
}

export async function bindPhoneLogin(extra = {}) {
  return silentLogin(extra)
}

export async function ensureLogin() {
  if (getToken()) return true
  if (getIdentityConflict()) throw IDENTITY_CONFLICT
  // 专属版的首次换码和重登只由登录页发起，防止多个业务页在错误后反复拉起微信。
  if (parentSession) throw { code: "LOGIN_REQUIRED", message: "请先登录" }

  if (!loginPromise) {
    loginPromise = silentLogin().catch(err => {
      if (err?.code === 40900) uni.reLaunch({ url: "/pages/auth/login" })
      throw err
    }).finally(() => {
      loginPromise = null
    })
  }

  return loginPromise
}

// 已登录用户启动时检查隐私政策同意状态。缺同意时进入阻断页；
// 网络/服务异常不在这里阻断，交给后续业务请求的 403 兜底。
export async function ensureConsent() {
  if (!getToken()) return !parentSession
  try {
    const res = await getConsentStatus()
    const data = res.data || {}
    if (data.consented === true) return true
    uni.reLaunch({ url: "/pages/auth/consent" })
    return false
  } catch (err) {
    // http 层处理 401 时已清会话、保存待回跳并跳登录。这里必须返回 false，
    // 阻止调用方把清空后的 user 误判为非家长，进而删掉待回跳并跳首页。
    if (Number(err?.statusCode) === 401 || Number(err?.code) === 40100) return false
    return !parentSession
  }
}

// 登录失败原因分档，供登录页渲染内联错误态（取代转瞬即逝的 toast）。
//
// 只覆盖本页真实会遇到的失败：网络层（http.js fail）、微信层（uni.login fail）、
// 服务层（body.code）。注意「账号未开通」不在其中——/auth/login/wechat 命中
// resolveWeChatUser 时会自动创建空白 User，不会因此失败；家长账号未开通的失败
// （40031 PARENT_RECORD_NOT_FOUND）发生在首页绑卡，不在这一页。
export function toLoginError(err) {
  if (parentSession && Number(err?.code) === 40300) {
    return { title: "当前版本暂不可用", detail: "请更新小程序后重新打开，或联系园所管理员。", terminal: true }
  }
  if (Number(err?.code) === 40900) {
    return { title: "微信身份需要核实", detail: "请联系园所管理员核实微信身份", terminal: true }
  }
  if (err?.code === "INVALID_APP") {
    return { title: "小程序版本不符", detail: "请从本园入口重新打开或联系园所管理员", terminal: true }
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
  if (parentSession) return { title: "暂时无法核对", detail: "请稍后重试" }
  return { title: err?.message || "登录失败", detail: "请稍后重试" }
}
