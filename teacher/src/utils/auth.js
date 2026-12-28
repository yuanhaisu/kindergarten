import { clearEntitlementCache } from "./entitlement-cache.mjs"
import { teacherSession } from "./dedicatedSession.mjs"

const TOKEN_KEY = "teacher_token"
const REFRESH_TOKEN_KEY = "teacher_refresh_token"
const USER_KEY = "teacher_user"

// 登录、切园和退出隔离在途请求，同园续期保持代次。
let sessionVersion = 0
export function getSessionVersion() {
  if (teacherSession) return teacherSession.version
  return sessionVersion
}

export function setToken(token, renewal = false) {
  if (teacherSession) throw new Error("本园会话需同时核验身份和凭证")
  if (!renewal) sessionVersion++
  uni.setStorageSync(TOKEN_KEY, token || "")
}

export function getToken() {
  if (teacherSession) return teacherSession.token
  return uni.getStorageSync(TOKEN_KEY) || ""
}

export function setRefreshToken(token) {
  if (teacherSession) throw new Error("本园会话需同时核验身份和凭证")
  uni.setStorageSync(REFRESH_TOKEN_KEY, token || "")
}

export function getRefreshToken() {
  if (teacherSession) return teacherSession.refreshToken
  return uni.getStorageSync(REFRESH_TOKEN_KEY) || ""
}

export function setUser(user) {
  if (teacherSession) return teacherSession.updateUser(user)
  uni.setStorageSync(USER_KEY, user || null)
}

export function getUser() {
  if (teacherSession) return teacherSession.user
  return uni.getStorageSync(USER_KEY) || null
}

export function clearAuth() {
  if (teacherSession) return teacherSession.clear()
  sessionVersion++
  uni.removeStorageSync(TOKEN_KEY)
  uni.removeStorageSync(REFRESH_TOKEN_KEY)
  uni.removeStorageSync(USER_KEY)
  // 授权缓存属于上一个会话：共享设备换账号后不能继续按上一园所展示入口与到期日。
  clearEntitlementCache(uni)
}

// 切换园所（#169）后清「跟随园所」的本地缓存，但保留刚换发的 token 与用户资料。
// 与 clearAuth 的区别是登录态仍然有效；授权缓存按园所解析，必须作废。
export function clearScopedCaches() {
  if (teacherSession) return teacherSession.clear()
  clearEntitlementCache(uni)
}
