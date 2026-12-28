import config from "@/config/env"
import { teacherSession } from "../utils/dedicatedSession.mjs"
import { checkTeacherRequest, checkTeacherResponse } from "../utils/dedicatedRequest.mjs"
import {
  clearAuth,
  clearScopedCaches,
  getRefreshToken,
  getToken,
  getSessionVersion,
  setRefreshToken,
  setToken,
  setUser
} from "@/utils/auth"

const SUCCESS_CODE = 0
const LOGIN_URL = "/pages/auth/login"
const CONSENT_URL = "/pages/auth/consent"
const AUTH_EXPIRED_MESSAGE = "登录状态已失效，请重新登录"

// 后端 refresh token 一次性消费（Redis ConsumeRefresh 是 get + del）：并发 401 各发一次刷新时，
// 后到的那次必然失败，还会把刚续上的会话清掉。所以同一时刻只允许一次刷新，
// 其余请求共享这个 Promise，成功后各自重放一次。
let refreshPromise = null
let refreshVersion
let switchVersion

function sessionChanged() {
  return { code: "SESSION_CHANGED", message: "会话已切换，请重新确认操作", data: null }
}

// 切换园所（#169）同样换发 access + refresh，且与续期共用同一枚一次性 refresh。
// 两个写操作必须串行：切换等待在飞的刷新落盘，续期等待在飞的切换落盘，
// 否则同一旧 refresh 可能被双方各消费一次（一个成功一个被踢）。
let switchPromise = null
// 同一批失败只跳一次登录页：多个 reLaunch 会互相打断。
let redirecting = false
// 同意门禁同样只跳一次，避免并发业务请求叠多个 reLaunch。
let consentRedirecting = false

function normalizeResponse(body, statusCode) {
  // 微信的 success 回调也会收到网关错误。保留服务端业务错误，但不把非 2xx 兜底为成功。
  if (!(statusCode >= 200 && statusCode < 300) &&
      !(typeof body?.code === "number" && body.code !== SUCCESS_CODE) &&
      body?.success !== false) {
    return { code: 50000, statusCode, message: "请求失败，请稍后重试", data: null }
  }
  if (typeof body?.code === "number") return body

  if (typeof body?.success === "boolean") {
    return body.success
      ? { code: SUCCESS_CODE, message: "success", data: body.data, request_id: body.request_id }
      : {
          code: body.error?.code || 50000,
          message: body.error?.message || "请求失败",
          data: null,
          request_id: body.request_id
        }
  }

  return { code: SUCCESS_CODE, message: "success", data: body }
}

function redirectToLogin() {
  if (config.dedicated) return teacherSession.redirectToAuth(uni)
  if (redirecting) return
  redirecting = true
  uni.reLaunch({
    url: LOGIN_URL,
    complete() {
      redirecting = false
    }
  })
}

function redirectToConsent() {
  if (config.dedicated) return teacherSession.redirectToAuth(uni, true)
  if (consentRedirecting) return
  consentRedirecting = true
  uni.reLaunch({
    url: CONSENT_URL,
    complete() {
      consentRedirecting = false
    }
  })
}

// 401 包络里的后端文案比本地兜底更准；网络层错误没有 code，用兜底文案。
function authError(err) {
  const hasServerMessage = typeof err?.code === "number" && err.code !== SUCCESS_CODE && !!err.message
  return {
    code: typeof err?.code === "number" ? err.code : 40100,
    message: hasServerMessage ? err.message : AUTH_EXPIRED_MESSAGE,
    data: null
  }
}

// 续期失败：清会话、跳登录（并发只跳一次），返回归一化错误供调用方 reject。
// tokenUsed 是触发 401 的那次请求实际带的 token。迟到的 401 可能在别处刷新/重新登录
// 之后才回来，此时 storage 里已是更新的会话，不能把它清掉，也不该再跳登录。
function failToLogin(err, tokenUsed) {
  const current = getToken()
  if (current && current !== tokenUsed) return authError(err)
  clearAuth()
  redirectToLogin()
  return authError(err)
}

// 不走 request()：refresh 自身 401 会再次进入续期，形成递归。
function refreshSession() {
  const version = getSessionVersion()
  if (refreshPromise && refreshVersion === version) return refreshPromise
  refreshVersion = version

  const token = getRefreshToken()
  // 空 refresh token 不发起请求：结果与直接跳登录相同，徒增一次往返。
  if (!token) return Promise.reject({ code: 40100, message: AUTH_EXPIRED_MESSAGE, data: null })

  refreshPromise = new Promise((resolve, reject) => {
    uni.request({
      url: `${config.baseURL}/auth/refresh`,
      method: "POST",
      data: { refresh_token: token },
      header: {
        "Content-Type": "application/json",
        platform: "mp-weixin",
        terminal_from: "teacher"
      },
      success(res) {
        if (getSessionVersion() !== version) return reject(sessionChanged())
        const body = normalizeResponse(res.data, res.statusCode)
        // 两个 token 缺一不可：只落 access 会留下空 refresh，下次过期就再也续不上。
        if (
          res.statusCode >= 200 &&
          res.statusCode < 300 &&
          body.code === SUCCESS_CODE &&
          body.data?.token &&
          body.data?.refresh_token
        ) {
          resolve(body.data)
          return
        }
        reject(body)
      },
      fail(err) {
        if (getSessionVersion() !== version) return reject(sessionChanged())
        reject({ ...err, message: err?.message || "网络异常" })
      }
    })
  }).finally(() => {
    if (refreshVersion === version) refreshPromise = null
  })

  return refreshPromise
}

// 401 后调用：已有请求续过期就直接用新 token 重放，否则发一次刷新并落盘轮换后的 token。
function recoverSession(tokenUsed, version) {
  const current = getToken()
  if (current && current !== tokenUsed) return Promise.resolve()

  // 等待当前切园结束。成功后代次改变，终止原请求；
  // 切换失败（网络/403）才补一次刷新兜底，不能拿同一枚旧 refresh 和它抢。
  const gate = switchPromise && switchVersion === version ? switchPromise.catch(() => null) : Promise.resolve()
  return gate
    .then(() => {
      if (getSessionVersion() !== version) throw sessionChanged()
      const now = getToken()
      if (now && now !== tokenUsed) return
      return refreshSession().then((data) => {
        if (getSessionVersion() !== version) throw sessionChanged()
        setToken(data.token, true)
        setRefreshToken(data.refresh_token)
      })
    })
    .catch((err) => {
      if (getSessionVersion() !== version) throw sessionChanged()
      throw failToLogin(err, tokenUsed)
    })
}

// 切换园所（#169）：用目标园重新签发 access + refresh，旧 refresh 由服务端原子消费。
// 成功后清掉跟随园所的本地缓存并落盘新会话；返回的错误码 401 才代表会话失效。
export function switchKindergartenSession(kindergartenID) {
  if (config.dedicated) return Promise.reject({ code: 40300, message: "请使用本园入口" })
  const version = getSessionVersion()
  if (switchPromise && switchVersion === version) return switchPromise
  switchVersion = version

  // 刷新在飞时先等它落盘：随后读到的 refresh 才是最新一枚。
  const gate = refreshPromise && refreshVersion === version ? refreshPromise.catch(() => null) : Promise.resolve()
  switchPromise = gate
    .then(() => {
      if (getSessionVersion() !== version) throw sessionChanged()
      return sendSwitch(kindergartenID, version)
    })
    .finally(() => {
      if (switchVersion === version) switchPromise = null
    })
  return switchPromise
}

function sendSwitch(kindergartenID, version) {
  return new Promise((resolve, reject) => {
    const access = getToken()
    const refresh = getRefreshToken()
    if (!access || !refresh) {
      reject({ code: 40100, message: AUTH_EXPIRED_MESSAGE, data: null })
      return
    }

    uni.request({
      url: `${config.baseURL}/auth/switch-kindergarten`,
      method: "POST",
      data: { kindergarten_id: kindergartenID, refresh_token: refresh },
      header: {
        "Content-Type": "application/json",
        platform: "mp-weixin",
        terminal_from: "teacher",
        Authorization: `Bearer ${access}`
      },
      success(res) {
        if (getSessionVersion() !== version) return reject(sessionChanged())
        const body = normalizeResponse(res.data, res.statusCode)
        // 两枚 token 缺一不可，且必须同一 tick 落盘：切换后迟到的 401
        // 会因代次已变被拒绝，不影响新会话。
        if (
          res.statusCode >= 200 &&
          res.statusCode < 300 &&
          body.code === SUCCESS_CODE &&
          body.data?.token &&
          body.data?.refresh_token
        ) {
          setToken(body.data.token)
          setRefreshToken(body.data.refresh_token)
          if (body.data.user) setUser(body.data.user)
          clearScopedCaches()
          resolve(body.data)
          return
        }
        // 只有仍带着同一枚 access 时才算真失效：切换期间别处已换过会话则返回普通鉴权错误。
        if (res.statusCode === 401 || body.code === 40100) {
          reject(failToLogin(body, access))
          return
        }
        reject(body)
      },
      fail(err) {
        if (getSessionVersion() !== version) return reject(sessionChanged())
        reject({ ...err, message: err?.message || "网络异常" })
      }
    })
  })
}

// silent: true 时不弹全局 toast，由调用方自己渲染错误（登录页用内联错误态）。
// 默认 false，现有调用方行为不变。
// replay: 已完成一次刷新的重放；重放再 401 不再续期，直接按失败处理，防止循环。
function request({ url, method = "GET", data, header = {}, auth = false, silent = false }, replay = false) {
  return new Promise((resolve, reject) => {
    const version = getSessionVersion()
    const token = auth ? getToken() : ""
    if (config.dedicated) checkTeacherRequest(teacherSession, { url, method, data, header, auth })

    uni.request({
      url: `${config.baseURL}${url}`,
      method,
      data,
      header: {
        "Content-Type": "application/json",
        platform: "mp-weixin",
        terminal_from: "teacher",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...header
      },
      success(res) {
        if (getSessionVersion() !== version) return reject(sessionChanged())
        const body = normalizeResponse(res.data, res.statusCode)

        if (config.dedicated) {
          try { teacherSession.check(version) } catch (error) { return reject(error) }
          if (url === "/public/miniapps/parent-target" && (res.statusCode !== 200 || res.data?.code !== 0)) {
            return reject({ code:40300, message:"本园家长端暂不可用", data:null })
          }
          if (url.endsWith("/share-card") && body.code === SUCCESS_CODE && (res.statusCode !== 200 || res.data?.code !== 0)) {
            return reject({ code:40300, message:"本园家长端暂不可用", data:null })
          }
          if (auth && [40301, 40302].includes(body.code)) return reject(failToLogin(body, token))
          if (res.statusCode === 403 && url === "/common/user/profile") return reject(failToLogin(body, token))
        }
        if (res.statusCode === 401 || body.code === 40100) {
          if (auth && (config.dedicated || url === "/common/user/bind-invite")) return reject(failToLogin(body, token))
          if (!auth && (config.dedicated || url === "/auth/login/wechat")) return reject(authError(body))
          // 只有带 token 的请求才续期；rawRequest（登录/刷新）保持原行为：立即回登录页。
          if (auth) {
            if (replay) {
              reject(failToLogin(body, token))
              return
            }
            recoverSession(token, version).then(
              () => getSessionVersion() === version
                ? request({ url, method, data, header, auth, silent }, true).then(resolve, reject)
                : reject(sessionChanged()),
              reject
            )
            return
          }
          clearAuth()
          redirectToLogin()
          reject(body)
          return
        }

        if (res.statusCode >= 200 && res.statusCode < 300 && body.code === SUCCESS_CODE) {
          if (config.dedicated && auth) {
            try { checkTeacherResponse(teacherSession, url, method, body.data) } catch (error) { return reject(error) }
          }
          resolve(body)
          return
        }

        // 未同意当前隐私政策：服务端兜底 403 + 40301，跳阻断页而不是普通错误 toast。
        if (res.statusCode === 403 && body.code === 40301) {
          redirectToConsent()
          reject(body)
          return
        }

        if (!silent) {
          uni.showToast({ title: body.message || "请求失败", icon: "none" })
        }
        reject(body)
      },
      fail(err) {
        if (getSessionVersion() !== version) return reject(sessionChanged())
        if (!silent) {
          uni.showToast({ title: "网络异常", icon: "none" })
        }
        // 归一化：调用方读 err.message，而微信 fail 对象只带 errMsg，
        // 不补这一层则页面的 err?.message 恒为 undefined，永远走到兜底文案。
        reject({ ...err, message: err?.message || "网络异常" })
      }
    })
  })
}

export function rawRequest(options) {
  return request({ ...options, auth: false })
}

export function requestWithAuth(options) {
  return request({ ...options, auth: true })
}

// 文件上传（multipart）：与 request() 同一套 token 注入、401 处理与错误归一化约定。
// 服务端契约见 POST /common/upload：form 字段 file + biz_type；成功判定同为 2xx + code===0。
// 用法（成长记录）：uploadFile({ url: "/common/upload", filePath, formData: { biz_type: "growth" } })
// onProgressUpdate 可选：把 uni.uploadFile 返回任务的进度回调整体透传出去
// （参数 { progress, totalBytesSent, totalBytesExpectedToSend }）；不传时行为不变。
export function uploadFile(options) {
  return sendUpload(options, false)
}

// replay 语义与 request() 相同：续期后重放一次，重放再 401 直接失败。
function sendUpload({
  url,
  filePath,
  name = "file",
  formData = {},
  header = {},
  silent = false,
  onProgressUpdate = null
}, replay) {
  return new Promise((resolve, reject) => {
    const version = getSessionVersion()
    const token = getToken()
    if (config.dedicated) checkTeacherRequest(teacherSession, { url, method: "POST", header, auth: true, upload: true })
    const task = uni.uploadFile({
      url: `${config.baseURL}${url}`,
      filePath,
      name,
      formData,
      header: {
        platform: "mp-weixin",
        terminal_from: "teacher",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...header
      },
      success(res) {
        if (getSessionVersion() !== version) return reject(sessionChanged())
        let body = res.data
        if (typeof body === "string") {
          try { body = JSON.parse(body) } catch { body = null }
        }
        body = normalizeResponse(body, res.statusCode)

        if (config.dedicated) {
          try { teacherSession.requireReady(version) } catch (error) { return reject(error) }
          if (res.statusCode === 401 || [40100, 40301, 40302].includes(body.code)) return reject(failToLogin(body, token))
        }
        if (res.statusCode === 401 || body.code === 40100) {
          if (replay) {
            reject(failToLogin(body, token))
            return
          }
          recoverSession(token, version).then(
            () => getSessionVersion() !== version ? reject(sessionChanged()) :
              sendUpload({ url, filePath, name, formData, header, silent, onProgressUpdate }, true).then(
                resolve,
                reject
              ),
            reject
          )
          return
        }
        if (res.statusCode >= 200 && res.statusCode < 300 && body.code === SUCCESS_CODE) {
          resolve(body)
          return
        }
        if (!silent) {
          uni.showToast({ title: body.message || "上传失败", icon: "none" })
        }
        reject(body)
      },
      fail(err) {
        if (getSessionVersion() !== version) return reject(sessionChanged())
        if (!silent) {
          uni.showToast({ title: "网络异常", icon: "none" })
        }
        reject({ ...err, message: err?.message || "上传失败" })
      }
    })
    // 老基础库 / 非上传环境可能不返回 UploadTask，此时静默跳过进度，不影响上传本身
    if (typeof onProgressUpdate === "function" && task && typeof task.onProgressUpdate === "function") {
      task.onProgressUpdate(({ progress }) => {
        if (getSessionVersion() !== version) return
        if (config.dedicated) {
          try { teacherSession.requireReady(version) } catch { return }
        }
        onProgressUpdate(progress)
      })
    }
  })
}
