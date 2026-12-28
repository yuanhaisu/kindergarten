import axios, {
  type AxiosAdapter,
  type AxiosInstance,
  type AxiosRequestConfig,
  type AxiosResponse,
} from 'axios'
import type { ApiEnvelope } from '~/types/api'
import { useAuthStore } from '~/stores/auth'
import {
  ADMIN_AUTH_LOGIN_PATH,
  ADMIN_AUTH_REFRESH_PATH,
  ADMIN_CHANGE_PASSWORD_PAGE_PATH,
  ADMIN_CONSENT_PAGE_PATH,
  ADMIN_LOGIN_PAGE_PATH,
} from '~/utils/authPaths'
import {
  ADMIN_REFRESH_COOKIE,
  ADMIN_TOKEN_COOKIE,
  ADMIN_TOKEN_MAX_AGE,
  buildAuthCookieOptions,
} from '~/utils/authCookie'

declare module 'axios' {
  interface AxiosRequestConfig {
    /** 该请求本身是登录/续期或已显式排除，401 时不进入续期 */
    skipAdminAuthRefresh?: boolean
    /** 已用新凭证重放过一次，再次 401 不再续期 */
    adminAuthRetried?: boolean
    /** 身份及复核变更不可自动重放，仍须携带当前登录态。 */
    noAdminAuthReplay?: boolean
    /** 发送时的园方登录代次，仅用于本地判断响应归属。 */
    adminSessionVersion?: number
  }
}

let client: AxiosInstance | null = null

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    // 续期 Promise 是客户端闭包内的状态，随单例一起丢弃，避免热更新后
    // 复用一个持有旧会话的续期结果。
    client = null
  })
}

/** 管理端登录与续期响应里续期拦截器关心的字段。 */
export interface AdminAuthTokens {
  token: string
  refresh_token?: string
}

/** 管理端会话的读写与跳转；拦截器只依赖这个接口，便于单测注入替身。 */
export interface AdminSessionAdapter {
  getSessionVersion?(): number
  getAccessToken(): string | null
  getRefreshToken(): string | null
  saveTokens(tokens: AdminAuthTokens): void
  clearSession(): void
  redirectToLogin(): void
  onLoginPage(): boolean
  /** 未同意当前隐私政策（403 + 40301）时跳到同意页并带回跳地址 */
  redirectToConsent(): void
  /** 首登未改密（403 + 40303）时跳到改密页；不得清会话 */
  redirectToChangePassword(): void
  /** 当前已在改密页：40303 不再跳转，避免循环 */
  onChangePasswordPage(): boolean
}

export interface CreateAdminHttpOptions {
  baseURL: string
  session: AdminSessionAdapter
  /** 测试注入用；默认走 axios 自带 adapter */
  adapter?: AxiosAdapter
}

type HttpError = Error & {
  status?: number
  data?: unknown
  code?: number
}

function unwrapEnvelope<T>(raw: unknown): T {
  if (raw && typeof raw === 'object' && 'code' in raw) {
    const body = raw as ApiEnvelope<T>
    if (body.code !== 0) {
      throw new Error(body.message || '请求失败')
    }
    return body.data as T
  }
  return raw as T
}

function unauthorizedError(): HttpError {
  const err = new Error('登录已过期，请重新登录') as HttpError
  err.status = 401
  return err
}

function wrapError(err: unknown): HttpError {
  if (err instanceof Error && 'isAxiosError' in err) {
    const axiosErr = err as Error & { response?: AxiosResponse }
    const data = axiosErr.response?.data
    const msg =
      (data && typeof data === 'object' && 'message' in data && (data as { message?: string }).message) ||
      err.message ||
      '网络错误'
    const wrapped = new Error(String(msg)) as HttpError
    // 保留 HTTP 状态码：调用方需要区分「无权限（403）」与真实故障
    wrapped.status = axiosErr.response?.status
    // 保留业务错误里的 data（如取消订单被拒时的 unrefunded_amount_cents），
    // 调用方据此展示结构化信息，而不是解析文案。
    wrapped.data =
      data && typeof data === 'object' && 'data' in data
        ? (data as { data?: unknown }).data
        : undefined
    const code =
      data && typeof data === 'object' && 'code' in data
        ? (data as { code?: unknown }).code
        : undefined
    if (typeof code === 'number') wrapped.code = code
    return wrapped
  }
  return err instanceof Error ? (err as HttpError) : (new Error(String(err)) as HttpError)
}

function shouldAttemptRefresh(
  config: AxiosRequestConfig | undefined,
  session: AdminSessionAdapter,
): boolean {
  if (!config) return false
  if (config.skipAdminAuthRefresh || config.adminAuthRetried || config.noAdminAuthReplay) return false
  const url = config.url ?? ''
  // 登录 401 是「账号或密码错误」，续期 401 是「续期凭证失效」——都不能再触发续期。
  if (url === ADMIN_AUTH_LOGIN_PATH || url === ADMIN_AUTH_REFRESH_PATH) return false
  // 登录页上的请求不续期，避免 401 → 跳登录 → 再 401 的循环。
  return !session.onLoginPage()
}

/**
 * 创建管理端 axios 客户端。
 *
 * 401 时用续期凭证换取新凭证并重放原请求。并发 401 共享同一个续期 Promise
 * （单飞），续期失败只在单飞体内清一次登录态、跳一次登录页。
 */
export function createAdminHttpClient(options: CreateAdminHttpOptions): AxiosInstance {
  const { session } = options
  const instance = axios.create({
    baseURL: options.baseURL,
    timeout: 60000,
    headers: { 'Content-Type': 'application/json', terminal_from: 'admin' },
    ...(options.adapter ? { adapter: options.adapter } : {}),
  })

  const currentLogin = (version?: number) => version === undefined || version === session.getSessionVersion?.()
  // 同一轮登录共享续期。换账号后无须等待上一轮请求。
  const refreshes = new Map<number | undefined, Promise<void>>()

  async function performRefresh(version?: number): Promise<void> {
    try {
      const refreshToken = session.getRefreshToken()
      if (!refreshToken) throw unauthorizedError()
      const res = await instance.post<AdminAuthTokens>(
        ADMIN_AUTH_REFRESH_PATH,
        { refresh_token: refreshToken },
        { skipAdminAuthRefresh: true },
      )
      const tokens = res.data
      if (!currentLogin(version) || !tokens || typeof tokens !== 'object' || !tokens.token) {
        throw unauthorizedError()
      }
      // 成功必须同时写回 access 与 refresh：只写 access 会让下一次过期无法续期。
      session.saveTokens(tokens)
    } catch (err) {
      // 单飞体内只执行一次：并发等待者不会再各自清态/跳转。
      if (currentLogin(version)) {
        session.clearSession()
        session.redirectToLogin()
      }
      throw err
    }
  }

  function refreshOnce(version?: number): Promise<void> {
    const pending = refreshes.get(version)
    if (pending) return pending
    const next = performRefresh(version).finally(() => refreshes.delete(version))
    refreshes.set(version, next)
    return next
  }

  // 同步绑定账号，避免排队时换登录后借用新令牌。
  instance.interceptors.request.use((req) => {
    if (req.adminAuthRetried && !currentLogin(req.adminSessionVersion)) throw unauthorizedError()
    req.adminSessionVersion = session.getSessionVersion?.()
    if (req.skipAdminAuthRefresh) return req
    const token = session.getAccessToken()
    if (token) {
      req.headers.Authorization = `Bearer ${token}`
    }
    return req
  }, (error) => { throw error }, { synchronous: true })

  instance.interceptors.response.use(
    (res) => {
      if (!currentLogin(res.config.adminSessionVersion)) throw unauthorizedError()
      if (res.config.responseType === 'blob' || res.config.responseType === 'arraybuffer') {
        return res
      }
      res.data = unwrapEnvelope(res.data)
      return res
    },
    async (err) => {
      const status = err.response?.status
      const config = err.config as AxiosRequestConfig | undefined
      const data = err.response?.data

      // 同样丢弃旧账号的错误详情，不续期、不清理也不跳转新账号。
      if (!currentLogin(config?.adminSessionVersion)) throw unauthorizedError()

      if (status === 401 && shouldAttemptRefresh(config, session)) {
        try {
          await refreshOnce(config?.adminSessionVersion)
        } catch (refreshErr) {
          throw wrapError(refreshErr)
        }
        // 重放原请求；request 拦截器会用新凭证覆盖 Authorization。
        return instance.request({ ...config, adminAuthRetried: true })
      }

      if (status === 401 && (config?.adminAuthRetried || config?.noAdminAuthReplay)) {
        session.clearSession()
        session.redirectToLogin()
      }

      const bizCode =
        data && typeof data === 'object' && 'code' in data
          ? (data as { code?: unknown }).code
          : undefined
      // 未同意当前隐私政策：服务端兜底 403 + 40301，先完成同意再回原页。
      if (status === 403 && bizCode === 40301) {
        session.redirectToConsent()
      }
      // 首登未改密：403 + 40303 只引导到改密页。这不是会话失效，
      // 不能清态/续期/跳登录，否则用户会被莫名登出；在改密页上则不再跳转。
      if (status === 403 && bizCode === 40303 && !session.onChangePasswordPage()) {
        session.redirectToChangePassword()
      }

      throw wrapError(err)
    },
  )

  return instance
}

export function createNuxtAdminSession(): AdminSessionAdapter {
  const accessCookie = () =>
    useCookie<string | null>(
      ADMIN_TOKEN_COOKIE,
      buildAuthCookieOptions({ maxAge: ADMIN_TOKEN_MAX_AGE }),
    )
  // admin_refresh 是会话级 Cookie（不传 maxAge）
  const refreshCookie = () =>
    useCookie<string | null>(ADMIN_REFRESH_COOKIE, buildAuthCookieOptions())

  return {
    getSessionVersion: () => useAuthStore().sessionVersion,
    getAccessToken: () => accessCookie().value ?? null,
    getRefreshToken: () => refreshCookie().value ?? null,
    saveTokens: (tokens) => {
      accessCookie().value = tokens.token
      if (tokens.refresh_token) refreshCookie().value = tokens.refresh_token
    },
    // 与主动退出共用清理路径，同一标签页重新登录时须重新读取园方权限。
    clearSession: () => useAuthStore().clearSession(),
    redirectToLogin: () => {
      const route = useRoute()
      if (route.path !== ADMIN_LOGIN_PAGE_PATH) {
        navigateTo(ADMIN_LOGIN_PAGE_PATH)
      }
    },
    onLoginPage: () => useRoute().path === ADMIN_LOGIN_PAGE_PATH,
    redirectToConsent: () => {
      const route = useRoute()
      if (route.path !== ADMIN_CONSENT_PAGE_PATH) {
        navigateTo({ path: ADMIN_CONSENT_PAGE_PATH, query: { redirect: route.fullPath } })
      }
    },
    redirectToChangePassword: () => {
      const route = useRoute()
      if (route.path !== ADMIN_CHANGE_PASSWORD_PAGE_PATH) {
        navigateTo({ path: ADMIN_CHANGE_PASSWORD_PAGE_PATH, query: { redirect: route.fullPath } })
      }
    },
    onChangePasswordPage: () => useRoute().path === ADMIN_CHANGE_PASSWORD_PAGE_PATH,
  }
}

/**
 * 管理后台 HTTP 客户端（单例），自动附加 Token、解析统一 data 包装，
 * 访问凭证过期时单飞续期并重放原请求（#166）。
 */
export function useHttp() {
  const config = useRuntimeConfig()

  if (!client) {
    client = createAdminHttpClient({
      baseURL: config.public.apiBase as string,
      session: createNuxtAdminSession(),
    })
  }

  const http = {
    raw: client,
    async get<T = unknown>(url: string, axiosConfig?: AxiosRequestConfig) {
      const res = await client!.get<T>(url, axiosConfig)
      return res.data as T
    },
    async post<T = unknown>(url: string, body?: unknown, axiosConfig?: AxiosRequestConfig) {
      const res = await client!.post<T>(url, body, axiosConfig)
      return res.data as T
    },
    async put<T = unknown>(url: string, body?: unknown, axiosConfig?: AxiosRequestConfig) {
      const res = await client!.put<T>(url, body, axiosConfig)
      return res.data as T
    },
    async delete<T = unknown>(url: string, axiosConfig?: AxiosRequestConfig) {
      const res = await client!.delete<T>(url, axiosConfig)
      return res.data as T
    },
    /** 文件流（不走 JSON 解包逻辑时直接用 raw） */
    async getBlob(url: string, axiosConfig?: AxiosRequestConfig) {
      const res = await client!.get(url, {
        ...axiosConfig,
        responseType: 'blob',
        // 避免对 GET 二进制接口带上 application/json，减少预检/网关异常
        transformRequest: [
          (data, headers) => {
            delete headers['Content-Type']
            return data
          },
        ],
      })
      return res
    },
  }

  return http
}
