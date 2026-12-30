import axios, {
  type AxiosAdapter,
  type AxiosInstance,
  type AxiosRequestConfig,
  type AxiosResponse,
} from 'axios'
import { defineStore } from 'pinia'
import { usePlatformAuthStore } from '~/stores/platformAuth'
import type { ApiEnvelope } from '~/types/api'
import {
  PLATFORM_AUTH_LOGIN_PATH,
  PLATFORM_AUTH_REFRESH_PATH,
  type PlatformAuthTokens,
} from '~/api/platform/types'

declare module 'axios' {
  interface AxiosRequestConfig {
    /** 该请求本身是登录/续期或已显式排除，401 时不进入续期 */
    skipPlatformAuthRefresh?: boolean
    /** 已用新凭证重放过一次，再次 401 不再续期 */
    platformAuthRetried?: boolean
    /** 写操作必须由操作人核对后重新发起。照常携带认证，401 时直接回登录页。 */
    noPlatformAuthReplay?: boolean
    /** 仅在本地判断请求、重放和响应是否仍属于原操作人。 */
    platformSessionVersion?: number
  }
}

/** 平台会话的读写与跳转；拦截器只依赖这个接口，便于单测注入替身。 */
export interface PlatformSessionAdapter {
  getSessionVersion?(): number
  ownsSession?(): boolean
  getAccessToken(): string | null
  getRefreshToken(): string | null
  saveTokens(tokens: PlatformAuthTokens): void
  clearSession(): void
  redirectToLogin(): void
  onLoginPage(): boolean
}

export interface CreatePlatformHttpOptions {
  baseURL: string
  session: PlatformSessionAdapter
  /** 测试注入用；默认走 axios 自带 adapter */
  adapter?: AxiosAdapter
}

export interface PlatformHttp {
  raw: AxiosInstance
  get<T = unknown>(url: string, axiosConfig?: AxiosRequestConfig): Promise<T>
  post<T = unknown>(url: string, body?: unknown, axiosConfig?: AxiosRequestConfig): Promise<T>
  put<T = unknown>(url: string, body?: unknown, axiosConfig?: AxiosRequestConfig): Promise<T>
  patch<T = unknown>(url: string, body?: unknown, axiosConfig?: AxiosRequestConfig): Promise<T>
  del<T = unknown>(url: string, axiosConfig?: AxiosRequestConfig): Promise<T>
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

function wrapError(err: unknown): Error & { status?: number } {
  if (err instanceof Error && 'isAxiosError' in err) {
    const axiosErr = err as Error & {
      response?: AxiosResponse
    }
    const data = axiosErr.response?.data
    const msg =
      (data && typeof data === 'object' && 'message' in data && (data as { message?: string }).message) ||
      err.message ||
      '网络错误'
    const wrapped = new Error(String(msg)) as Error & { status?: number }
    wrapped.status = axiosErr.response?.status
    return wrapped
  }
  return err instanceof Error ? (err as Error & { status?: number }) : new Error(String(err))
}

function unauthorizedError(): Error & { status?: number } {
  const err = new Error('登录已过期，请重新登录') as Error & { status?: number }
  err.status = 401
  return err
}

function shouldAttemptRefresh(
  config: AxiosRequestConfig | undefined,
  session: PlatformSessionAdapter,
): boolean {
  if (!config) return false
  if (config.skipPlatformAuthRefresh || config.platformAuthRetried || config.noPlatformAuthReplay) return false
  const url = config.url ?? ''
  // 登录 401 是「密码错误」，续期 401 是「续期凭证失效」——都不能再触发续期。
  if (url === PLATFORM_AUTH_LOGIN_PATH || url === PLATFORM_AUTH_REFRESH_PATH) return false
  // 登录页上的请求不续期，避免 401 → 跳登录 → 再 401 的循环。
  return !session.onLoginPage()
}

/**
 * 创建平台方 axios 客户端。
 *
 * 401 时用续期凭证换取新凭证并重放原请求。并发 401 共享同一个续期 Promise
 * （单飞），续期失败只在单飞体内清一次登录态、跳一次登录页。
 */
export function createPlatformHttpClient(options: CreatePlatformHttpOptions): AxiosInstance {
  const { session } = options
  const client = axios.create({
    baseURL: options.baseURL,
    timeout: 60000,
    headers: { 'Content-Type': 'application/json' },
    ...(options.adapter ? { adapter: options.adapter } : {}),
  })

  const currentLogin = (version?: number) =>
    (version === undefined || version === session.getSessionVersion?.()) && session.ownsSession?.() !== false
  const refreshes = new Map<number | undefined, Promise<void>>()

  async function performRefresh(version?: number): Promise<void> {
    try {
      const refreshToken = session.getRefreshToken()
      if (!refreshToken) throw unauthorizedError()
      const res = await client.post<PlatformAuthTokens>(
        PLATFORM_AUTH_REFRESH_PATH,
        { refresh_token: refreshToken },
        { skipPlatformAuthRefresh: true, platformSessionVersion: version },
      )
      const tokens = res.data
      if (!currentLogin(version) || !tokens || typeof tokens !== 'object' || !tokens.token) {
        throw unauthorizedError()
      }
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

  client.interceptors.request.use((req) => {
    if (!currentLogin(req.platformSessionVersion)) throw unauthorizedError()
    req.platformSessionVersion = session.getSessionVersion?.()
    if (req.skipPlatformAuthRefresh || req.url === PLATFORM_AUTH_LOGIN_PATH) return req
    const token = session.getAccessToken()
    if (token) {
      req.headers.Authorization = `Bearer ${token}`
    }
    return req
  }, (error) => { throw error }, { synchronous: true })

  client.interceptors.response.use(
    (res) => {
      if (!currentLogin(res.config.platformSessionVersion)) throw unauthorizedError()
      res.data = unwrapEnvelope(res.data)
      return res
    },
    async (err) => {
      const status = err.response?.status
      const config = err.config as AxiosRequestConfig | undefined
      if (!currentLogin(config?.platformSessionVersion)) throw unauthorizedError()

      if (status === 401 && shouldAttemptRefresh(config, session)) {
        try {
          await refreshOnce(config?.platformSessionVersion)
        } catch (refreshErr) {
          throw wrapError(refreshErr)
        }
        // 重放原请求；request 拦截器会用新凭证覆盖 Authorization。
        return client.request({ ...config, platformAuthRetried: true })
      }

      if (status === 401 && (config?.platformAuthRetried || config?.noPlatformAuthReplay)) {
        session.clearSession()
        session.redirectToLogin()
      }

      throw wrapError(err)
    },
  )

  return client
}

export function createNuxtPlatformSession(): PlatformSessionAdapter {
  const auth = usePlatformAuthStore()
  return {
    getSessionVersion: () => auth.sessionVersion,
    ownsSession: auth.ownsSession,
    getAccessToken: auth.getAccessToken,
    getRefreshToken: auth.getRefreshToken,
    saveTokens: auth.saveTokens,
    clearSession: auth.clearSession,
    redirectToLogin: () => {
      const route = useRoute()
      if (route.path !== '/platform/login') {
        navigateTo('/platform/login')
      }
    },
    onLoginPage: () => useRoute().path === '/platform/login',
  }
}

function createHttpMethods(client: AxiosInstance): PlatformHttp {
  return {
    raw: client,
    async get<T = unknown>(url: string, axiosConfig?: AxiosRequestConfig) {
      const res = await client.get<T>(url, axiosConfig)
      return res.data
    },
    async post<T = unknown>(url: string, body?: unknown, axiosConfig?: AxiosRequestConfig) {
      const res = await client.post<T>(url, body, axiosConfig)
      return res.data
    },
    async put<T = unknown>(url: string, body?: unknown, axiosConfig?: AxiosRequestConfig) {
      const res = await client.put<T>(url, body, axiosConfig)
      return res.data
    },
    async patch<T = unknown>(url: string, body?: unknown, axiosConfig?: AxiosRequestConfig) {
      const res = await client.patch<T>(url, body, axiosConfig)
      return res.data
    },
    async del<T = unknown>(url: string, axiosConfig?: AxiosRequestConfig) {
      const res = await client.delete<T>(url, axiosConfig)
      return res.data
    },
  }
}

// 每个应用实例独立保留拦截器和续期任务，避免模块单例跨会话共享。
const usePlatformClient = defineStore('platform-http', () => {
  const config = useRuntimeConfig()
  const http = createHttpMethods(createPlatformHttpClient({
    baseURL: config.public.apiBase as string,
    session: createNuxtPlatformSession(),
  }))
  return { getHttp: () => http }
})

export function usePlatformHttp(): PlatformHttp {
  return usePlatformClient().getHttp()
}
