import config from "@/config/env"
import { setHomeReselectionRequired } from "@/utils/currentStudent"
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
import { rememberPendingRoute } from "@/utils/pendingRoute"
import { parentSession } from "@/utils/dedicatedSession.mjs"
import { prepareParentRequest, checkParentResponse } from "@/utils/dedicatedRequest.mjs"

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

// 401 发生在哪个页面，就把那个页面（含 query）记下来，登录后回跳。
// 深链尤其重要：从消息点进任务详情时 token 过期，不能把用户丢回首页。
function currentRoutePath() {
  try {
    const pages = getCurrentPages()
    const page = pages[pages.length - 1]
    if (!page || !page.route) return ""
    const opts = page.options || {}
    const qs = Object.keys(opts).map((k) => `${k}=${opts[k]}`).join("&")
    return `/${page.route}${qs ? `?${qs}` : ""}`
  } catch (e) {
    return ""
  }
}

function normalizeResponse(body) {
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
  if (config.dedicated) return parentSession.redirectToAuth(uni)
  if (redirecting) return
  redirecting = true
  uni.reLaunch({
    url: LOGIN_URL,
    complete() {
      redirecting = false
    }
  })
}

// 403 + 40301：未同意当前隐私政策。跳到阻断页，不弹全局错误。
function redirectToConsent() {
  if (config.dedicated) return parentSession.redirectToAuth(uni, true)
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

// 续期失败：清会话、记录回跳路由、跳登录（并发只跳一次），返回归一化错误供调用方 reject。
// tokenUsed 是触发 401 的那次请求实际带的 token。迟到的 401 可能在别处刷新/重新登录
// 之后才回来，此时 storage 里已是更新的会话，不能把它清掉，也不该再跳登录。
function failToLogin(err, tokenUsed) {
  const current = getToken()
  if (current && current !== tokenUsed) return authError(err)
  // 401 也可能发生在名单加载或选人确认时。已绑定会话失效后，即使仅剩一人仍须重选。
  if (config.dedicated && parentSession?.bound) parentSession.forgetStudent()
  clearAuth()
  // 登录页自己不能成为回跳目标，否则登录成功后又被送回登录页。
  const path = currentRoutePath()
  if (path !== LOGIN_URL) rememberPendingRoute(path)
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
        terminal_from: "parent"
      },
      success(res) {
        if (getSessionVersion() !== version) return reject(sessionChanged())
        const body = normalizeResponse(res.data)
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
  if (config.dedicated) return Promise.reject({ code: 40300, message: "请从本园入口使用" })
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
        terminal_from: "parent",
        Authorization: `Bearer ${access}`
      },
      success(res) {
        if (getSessionVersion() !== version) return reject(sessionChanged())
        const body = normalizeResponse(res.data)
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
        if (res.statusCode === 401) {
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

// 原生 tab、冷启动深链和旧页面重试都可能出现在撤权之后。重选期间只允许
// 首页读取名单，或为已点选的同一孩子依次核对切换、概览和动态。
let selectingChild = false

function canReselect(url, method, data) {
  if (url === "/parent/students") return method === "GET"
  if (!Number.isSafeInteger(data?.student_id) || data.student_id <= 0) return false
  return (method === "PUT" && url === "/parent/home/switch-student") ||
    (method === "GET" && (url === "/parent/home/overview" || url === "/parent/home/feeds"))
}

function requireHomeSelection(refreshHome = false) {
  const home = "/pages/index/index"
  if (!selectingChild && (refreshHome || currentRoutePath().split("?")[0] !== home)) {
    selectingChild = true
    uni.reLaunch({ url: home, complete() { selectingChild = false } })
  }
  return { code: "STUDENT_SELECTION_REQUIRED", message: "请先在首页选择孩子", data: null }
}

// silent: true 时不弹全局 toast，由调用方自己渲染错误（登录页用内联错误态）。
// deferConsentRedirect: true 时保留 40301 给页面渲染阻断态，不自动 reLaunch。
// 默认 false，现有调用方行为不变。
// replay: 已完成一次刷新的重放；重放再 401 不再续期，直接按失败处理，防止循环。
function request({ url, method = "GET", data, header = {}, auth = false, silent = false, deferConsentRedirect = false, reselect = false, homeRecovery = false, globalReadId, canReplay }, replay = false) {
  return new Promise((resolve, reject) => {
    if (config.dedicated) {
      const scoped = prepareParentRequest(parentSession, { url, method, data, auth })
      url = scoped.url
      data = scoped.data
    }
    const version = getSessionVersion()
    const token = auth ? getToken() : ""
    const scoped = !config.dedicated && auth && (url.startsWith("/parent/") || url.startsWith("/common/messages"))
    const revision = () => scoped && uni.getStorageSync?.("parent_reselection_revision")
    const sentRevision = revision()
    // “我的”等页面也会请求当前概览。迟到的拒绝不能把刚切换的孩子再次清空。
    const storedId = () => uni.getStorageSync?.("parent_current_student_id")
    const sentStudentId = globalReadId ? storedId() : null
    // 仅首次无参概览可被动填充选择。离开入口后不得在新页面继续消费。
    const initialPage = !config.dedicated && auth && url === "/parent/home/overview" &&
      !data?.student_id ? currentRoutePath() : ""
    const currentOverview = !config.dedicated && auth && !reselect &&
      url === "/parent/home/overview" && data?.student_id > 0 && data.student_id === storedId()
    const isStale = () => getSessionVersion() !== version || sentRevision !== revision() ||
      (initialPage && currentRoutePath() !== initialPage) ||
      (currentOverview && data.student_id !== storedId())
    if (scoped && uni.getStorageSync?.("parent_home_reselect") === true &&
        !(reselect && canReselect(url, method, data))) {
      return reject(requireHomeSelection())
    }
    // 续期仍由同会话共享。仅在重发前复核依赖页面状态的操作。
    if (replay && canReplay && !canReplay()) return reject(sessionChanged())

    uni.request({
      url: `${config.baseURL}${url}`,
      method,
      data,
      header: {
        "Content-Type": "application/json",
        platform: "mp-weixin",
        terminal_from: "parent",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...header
      },
      success(res) {
        if (isStale()) {
          // 同园切孩时只让已发出的全园单条已读确认完成对账。禁止传递旧正文、重放或换会话。
          const ack = res.data?.data
          if (auth && token && !config.dedicated && getSessionVersion() === version &&
              !uni.getStorageSync?.("parent_home_reselect") && storedId() > 0 &&
              method === "PUT" && Number.isSafeInteger(globalReadId) && globalReadId > 0 &&
              url === `/common/messages/${globalReadId}/read?student_id=${sentStudentId}` &&
              Number.isSafeInteger(sentStudentId) && sentStudentId > 0 &&
              res.statusCode === 200 && res.data?.code === SUCCESS_CODE &&
              ack?.id === globalReadId && ack?.is_read === true) {
            return resolve({ code: SUCCESS_CODE, data: { id: globalReadId, is_read: true } })
          }
          return reject(sessionChanged())
        }
        const body = normalizeResponse(res.data)

        if (res.statusCode === 401 || body.code === 40100) {
          // 首次换码没有可恢复会话。交登录页显示，避免在登录页上重新打开自己。
          if (url === "/auth/login/wechat") return reject(authError(body))
          // 专属会话每次请求重验，失效后必须重新登录。共享版也不可重放一次性手机号授权。
          if (config.dedicated || url === "/common/user/bind-parent-phone") return reject(failToLogin(body, token))
          if (auth) {
            if (replay) {
              reject(failToLogin(body, token))
              return
            }
            recoverSession(token, version).then(
              () => {
                if (isStale()) return reject(sessionChanged())
                // logout 必须吊销轮换后的会话；重放时不能沿用调用前捕获的旧 refresh。
                const replayData = auth && url === "/auth/logout"
                  ? { ...(data || {}), refresh_token: getRefreshToken() }
                  : data
                return request({ url, method, data: replayData, header, auth, silent, deferConsentRedirect, reselect, homeRecovery, globalReadId, canReplay }, true).then(resolve, reject)
              },
              reject
            )
            return
          }
          clearAuth()
          // 与 failToLogin 同一条规则：登录页自己不能成为回跳目标。
          const path = currentRoutePath()
          if (path !== LOGIN_URL) rememberPendingRoute(path)
          redirectToLogin()
          reject(body)
          return
        }

        if (res.statusCode >= 200 && res.statusCode < 300 && body.code === SUCCESS_CODE) {
          if (config.dedicated) {
            try { checkParentResponse(parentSession, { url, data }, body.data) }
            catch (err) { return reject(err) }
            // 同一孩子在读与相册只读之间发生变化时，不能沿用旧权限或改选同胞。
            if (url === "/parent/students" && parentSession.studentId && !parentSession.matchesSelection(body.data?.list)) {
              revokeSelection()
              return reject(sessionChanged())
            }
          }
          resolve(body)
          return
        }

        // 只有发起概览且仍在前台的首页自己读取名单。其他入口的拒绝
        // 即使在切回首页以后才到，也要重新打开首页以丢弃在途的旧选择。
        if (currentOverview && body.code === 40300 &&
            !(homeRecovery && currentRoutePath().split("?")[0] === "/pages/index/index")) {
          setHomeReselectionRequired(true)
          return reject(requireHomeSelection(true))
        }

        // 未同意当前隐私政策：默认跳阻断页；消息页可延迟给页面渲染 consent-required 状态。
        if (res.statusCode === 403 && body.code === 40301) {
          if (config.dedicated) {
            parentSession.setConsent(false)
            rememberPendingRoute(currentRoutePath())
          }
          if (config.dedicated || !deferConsentRedirect) redirectToConsent()
          // 调用方需要区分“已由请求层处理”的 403，避免页面再次 reLaunch。
          reject({ ...body, statusCode: res.statusCode })
          return
        }

        if (config.dedicated && auth && body.code === 40300 && parentSession.studentId &&
            (url.startsWith("/parent/") || url.startsWith("/common/messages"))) {
          // 名单本身已明确拒绝，不能被更早发出的业务复查合并或覆盖。
          if (url === "/parent/students") revokeSelection()
          else checkSelectionAfterDenial(version)
        }

        if (!silent) {
          uni.showToast({ title: body.message || "请求失败", icon: "none" })
        }
        reject(body)
      },
      fail(err) {
        if (isStale()) return reject(sessionChanged())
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

// 先记住下次必须重选，再撤下整栈，避免跳转失败后仍展示旧孩子的内容。
function revokeSelection() {
  parentSession.forgetStudent()
  clearAuth()
  parentSession.redirectToAuth(uni, false, { afterViewUpdate: true })
}

// 拒绝可能只针对某条任务或某个模块。名单能确认原关系时保留会话，绝不重放原请求。
let checkingVersion
async function checkSelectionAfterDenial(version) {
  if (checkingVersion === version) return
  checkingVersion = version
  try {
    const res = await requestWithAuth({ url: "/parent/students", silent: true })
    if (parentSession.matchesSelection(res.data?.list)) return
  } catch {
    // 无法确认关系时同样不保留旧选择。
  } finally {
    if (checkingVersion === version) checkingVersion = undefined
  }
  if (getSessionVersion() !== version) return
  revokeSelection()
}

// 文件上传（multipart）：与 request() 共用 token 注入、单飞续期与错误归一化。
// url 可传完整地址（config.uploadURL）或相对 /common/upload；成功判定同为 2xx + code===0。
// silent 默认 true：上传点的 loading 与文案由调用方自己渲染。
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
  silent = true,
  onProgressUpdate = null
}, replay) {
  return new Promise((resolve, reject) => {
    const version = getSessionVersion()
    const token = getToken()
    const target = /^https?:\/\//i.test(url || "") ? url : `${config.baseURL}${url}`
    if (config.dedicated) {
      if (target !== config.uploadURL) return reject({ code: "INVALID_SCOPE", message: "上传地址不匹配" })
      prepareParentRequest(parentSession, { url: "/common/upload", method: "POST", auth: true })
    }
    const task = uni.uploadFile({
      url: target,
      filePath,
      name,
      formData,
      header: {
        platform: "mp-weixin",
        terminal_from: "parent",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...header
      },
      success(res) {
        if (getSessionVersion() !== version) return reject(sessionChanged())
        let body = res.data
        if (typeof body === "string") {
          try { body = JSON.parse(body) } catch { body = null }
        }
        body = normalizeResponse(body)

        if (res.statusCode === 401 || body.code === 40100) {
          if (replay || config.dedicated) {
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
          if (config.dedicated) {
            try { parentSession.loginIdentity() }
            catch (err) { return reject(err) }
          }
          resolve(body)
          return
        }
        if (config.dedicated && body.code === 40301) {
          parentSession.setConsent(false)
          redirectToConsent()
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
          try { parentSession.loginIdentity() }
          catch { return }
        }
        onProgressUpdate(progress)
      })
    }
  })
}
