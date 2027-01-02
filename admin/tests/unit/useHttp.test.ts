import {
  AxiosError,
  type AxiosAdapter,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios'
import { createPinia, getActivePinia, setActivePinia } from 'pinia'
import { ref } from 'vue'
import type { RouteLocationNormalized } from 'vue-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { uploadFile } from '../../api/common'
import { notifyPickupOverdue } from '../../api/pickup'
import { importStudents } from '../../api/students'
import { useAdminLogout } from '../../composables/useLogout'
import { useAuthStore } from '../../stores/auth'
import { usePermissionStore } from '../../stores/permission'
import type { LoginResult } from '../../types/api'
import { ADMIN_REFRESH_COOKIE, ADMIN_TOKEN_COOKIE, PLATFORM_REFRESH_COOKIE, PLATFORM_TOKEN_COOKIE } from '../../utils/authCookie'
import {
  createAdminHttpClient,
  createNuxtAdminSession,
  useHttp,
  type AdminAuthTokens,
  type AdminSessionAdapter,
} from '../../composables/useHttp'

/**
 * 管理端单飞续期：拦截器是唯一观察点。
 * 用自定义 axios adapter 驱动真实拦截器链路，注入会话替身，
 * 断言「续期次数、重放结果、两个凭证的写入与跳转」这些外部可观察行为。
 */

interface HandlerResult {
  status: number
  data: unknown
}

function respond(
  config: InternalAxiosRequestConfig,
  { status, data }: HandlerResult,
): AxiosResponse {
  const response = {
    data,
    status,
    statusText: '',
    headers: {},
    config,
  } as AxiosResponse
  if (status >= 200 && status < 300) return response
  throw new AxiosError(
    `Request failed with status code ${status}`,
    'ERR_BAD_REQUEST',
    config,
    null,
    response,
  )
}

function adapterOf(handler: (config: InternalAxiosRequestConfig) => HandlerResult): AxiosAdapter {
  return async (config) => respond(config, handler(config))
}

function createSession(
  initial: {
    accessToken?: string | null
    refreshToken?: string | null
    onLoginPage?: boolean
    onChangePasswordPage?: boolean
  } = {},
) {
  let accessToken = initial.accessToken === undefined ? 'old-access' : initial.accessToken
  let refreshToken = initial.refreshToken === undefined ? 'old-refresh' : initial.refreshToken
  const saved: AdminAuthTokens[] = []
  const calls = { clear: 0, redirect: 0, consent: 0, changePassword: 0 }

  const session: AdminSessionAdapter = {
    getAccessToken: () => accessToken,
    getRefreshToken: () => refreshToken,
    saveTokens: (tokens) => {
      saved.push(tokens)
      accessToken = tokens.token
      if (tokens.refresh_token) refreshToken = tokens.refresh_token
    },
    clearSession: () => {
      calls.clear += 1
      accessToken = null
      refreshToken = null
    },
    redirectToLogin: () => {
      calls.redirect += 1
    },
    onLoginPage: () => Boolean(initial.onLoginPage),
    redirectToConsent: () => {
      calls.consent += 1
    },
    redirectToChangePassword: () => {
      calls.changePassword += 1
    },
    onChangePasswordPage: () => Boolean(initial.onChangePasswordPage),
  }

  return {
    session,
    saved,
    calls,
    get accessToken() {
      return accessToken
    },
    get refreshToken() {
      return refreshToken
    },
  }
}

const REFRESH_URL = '/auth/refresh'
const LOGIN_URL = '/auth/login/password'

it.each(['announcement', 'logo', 'face'])('园方 %s 已登记文件后返回 401，不重复上传', async bizType => {
  const file = new File(['synthetic-image'], 'cover.png', { type: 'image/png' })
  const registrations: string[] = []
  let renewals = 0
  const raw = createAdminHttpClient({
    baseURL: '/api/v1',
    session: createSession().session,
    adapter: adapterOf(config => {
      if (config.url === REFRESH_URL) {
        renewals++
        return { status: 200, data: { code: 0, data: { token: 'dummy-renewed' } } }
      }
      expect(config.url).toBe('/common/upload')
      registrations.push(config.data.get('biz_type'))
      // 模拟先登记、后生成临时链接时访问到期。页面不能据此认定未写入。
      return { status: 401, data: { code: 40100 } }
    }),
  })
  vi.stubGlobal('useHttp', () => ({ raw }))
  try {
    await expect(uploadFile(file, bizType)).rejects.toMatchObject({ status: 401 })
    expect(registrations).toEqual([bizType])
    expect(renewals).toBe(0)
  } finally {
    vi.unstubAllGlobals()
  }
})

it.each(['announcement', 'logo', 'face'])('园方 %s 读取正常续期后单次上传仍保留原文件和唯一用途', async bizType => {
  const file = new File(['synthetic-image'], 'cover.png', { type: 'image/png' })
  const result = { id: 17, file_url: 'images/cover.png' }
  let reads = 0
  const requests: InternalAxiosRequestConfig[] = []
  const raw = createAdminHttpClient({
    baseURL: '/api/v1',
    session: createSession().session,
    adapter: adapterOf(config => {
      if (config.url === REFRESH_URL) {
        expect(config.headers.getContentType()).toBe('application/json')
        return { status: 200, data: { code: 0, data: { token: 'renewed', refresh_token: 'next' } } }
      }
      if (config.url === '/common/user/profile') {
        return ++reads === 1
          ? { status: 401, data: { code: 40100 } }
          : { status: 200, data: { code: 0, data: {} } }
      }
      requests.push(config)
      return { status: 200, data: { code: 0, data: result } }
    }),
  })
  vi.stubGlobal('useHttp', () => ({ raw }))
  try {
    await raw.get('/common/user/profile')
    expect(reads).toBe(2)
    await expect(uploadFile(file, bizType)).resolves.toEqual(result)
    expect(requests).toHaveLength(1)
    for (const config of requests) {
      expect(config.url).toBe('/common/upload')
      expect(config.data).toBeInstanceOf(FormData)
      expect(config.data.getAll('file')).toEqual([file])
      expect(config.data.getAll('biz_type')).toEqual([bizType])
      expect(config.headers.getContentType()).toBe('multipart/form-data')
    }
    expect(requests[0]?.headers.Authorization).toBe('Bearer renewed')
  } finally {
    vi.unstubAllGlobals()
  }
})

it('学生导入经 Axios 转换后保留原文件和表单字段，普通请求仍发 JSON', async () => {
  const file = new File(['test-workbook'], 'roster.xlsx', {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  const result = {
    total: 2, success_count: 1, fail_count: 1,
    fail_details: [{ row: 3, name: '测试学生', reason: '请核对园内家长 ID' }],
  }
  const raw = createAdminHttpClient({
    baseURL: '/api/v1',
    session: createSession().session,
    adapter: adapterOf(config => {
      expect(config.headers.Authorization).toBe('Bearer old-access')
      if (config.url === '/admin/students/import') {
        expect(config.data).toBeInstanceOf(FormData)
        expect(config.data.get('file')).toBe(file)
        expect(config.headers.getContentType()).toBe('multipart/form-data')
        return { status: 200, data: { code: 0, data: result } }
      }
      expect(config.headers.getContentType()).toBe('application/json')
      expect(JSON.parse(config.data)).toEqual({ name: '测试学生' })
      return { status: 200, data: { code: 0, data: {} } }
    }),
  })
  vi.stubGlobal('useHttp', () => ({ raw }))
  try {
    await expect(importStudents(file)).resolves.toEqual(result)
    await raw.post('/admin/students', { name: '测试学生' })
  } finally {
    vi.unstubAllGlobals()
  }
})

describe('园所后台登录切换', () => {
  function login(id: number): LoginResult {
    return {
      token: 'test-access-' + id, refresh_token: 'test-refresh-' + id,
      expires_at: '2099-01-01T00:00:00Z', consent_required: false, current_policy_version: 'v1',
      user: {
        id, phone: '', nickname: '测试管理员' + id, gender: 0,
        roles: [{ role: 'admin', kindergarten_id: id }],
      },
    }
  }

  function startSession() {
    setActivePinia(createPinia())
    const cookies = new Map<string, { value: string | null }>()
    vi.stubGlobal('ref', ref)
    vi.stubGlobal('useCookie', (name: string) => {
      if (!cookies.has(name)) cookies.set(name, ref<string | null>(null))
      return cookies.get(name)
    })
    vi.stubGlobal('usePermissionStore', usePermissionStore)
    vi.stubGlobal('useAuthStore', useAuthStore)
    vi.stubGlobal('useRoute', () => ({ path: '/teachers' }))
    vi.stubGlobal('defineNuxtRouteMiddleware', (guard: unknown) => guard)
    const navigate = vi.fn()
    vi.stubGlobal('navigateTo', navigate)
    const warning = vi.fn()
    vi.stubGlobal('ElMessage', { warning })
    const get = vi.fn()
    vi.stubGlobal('useHttp', () => ({ get }))
    const auth = useAuthStore()
    const perm = usePermissionStore()
    auth.setSession(login(1))
    perm.setCodes(['teacher:view', 'teacher:manage'])
    return { auth, perm, navigate, get, warning }
  }

  function holdNextRead<T>(get: ReturnType<typeof vi.fn>) {
    let finish!: (value: T) => void
    const waiting = new Promise<void>(started => {
      get.mockImplementationOnce(() => new Promise<T>(resolve => {
        finish = resolve
        started()
      }))
    })
    return { waiting, finish: (value: T) => finish(value) }
  }

  // 两个标签页共用 Cookie，各自保留独立的 Pinia、页面和权限。
  function loginInOtherTab() {
    const current = getActivePinia()
    try {
      const other = useAuthStore(createPinia())
      other.clearSession()
      other.setSession(login(2))
    } finally {
      setActivePinia(current)
    }
  }

  function expectNewLoginIntact() {
    setActivePinia(createPinia())
    const reopened = createNuxtAdminSession()
    expect(reopened.getAccessToken()).toBe(login(2).token)
    expect(reopened.getRefreshToken()).toBe(login(2).refresh_token)
  }

  describe.each([
    { name: '查同意状态', url: '/common/consent', load: () => import('../../middleware/auth.global') },
    { name: '加载权限', url: '/common/user/profile', load: () => import('../../middleware/permission.global') },
  ])('首次进入学生管理时$name', ({ url, load }) => {
    const to = { path: '/students', fullPath: '/students?class_id=17#list' } as RouteLocationNormalized

    async function runGuard() {
      const { default: guard } = await load()
      return guard(to, {} as RouteLocationNormalized)
    }

    function openPage(adapter: AxiosAdapter, hasRefresh = true) {
      const { navigate, warning } = startSession()
      if (!hasRefresh) useCookie(ADMIN_REFRESH_COOKIE).value = null
      setActivePinia(createPinia())
      const auth = useAuthStore()
      // Nuxt 客户端在中间件内只返回目标，真正的跳转取决于守卫返回值。
      navigate.mockImplementation((target: unknown) => target)
      vi.stubGlobal('useRoute', () => to)
      const raw = createAdminHttpClient({
        baseURL: '/api/v1', session: createNuxtAdminSession(), adapter,
      })
      vi.stubGlobal('useHttp', () => ({ get: async (path: string) => (await raw.get(path)).data }))
      return { auth, navigate, warning }
    }

    it.each([false, true])('访问失效且无法续期时返回原页面的登录重定向（有续期凭证：%s）', async hasRefresh => {
      const requests: string[] = []
      const { auth, warning } = openPage(adapterOf(config => {
        requests.push(config.url!)
        return { status: 401, data: { code: 40100 } }
      }), hasRefresh)

      const target = await runGuard()
      expect(requests).toEqual(hasRefresh ? [url, REFRESH_URL] : [url])
      expect(auth.getAccessToken()).toBeNull()
      expect(auth.getRefreshToken()).toBeNull()
      expect(warning).not.toHaveBeenCalled()
      expect(target).toEqual({ path: '/login', query: { redirect: '/students?class_id=17#list' } })
    })

    it('正常续期后继续进入原页面', async () => {
      const profile = {
        ...login(1).user, roles: [{ role: 'admin', kindergarten_id: 1, permissions: ['student:view'] }],
      }
      const { auth, navigate, warning } = openPage(adapterOf(config => {
        if (config.url === REFRESH_URL) {
          return { status: 200, data: { code: 0, data: { token: 'renewed', refresh_token: 'next' } } }
        }
        if (config.headers.Authorization !== 'Bearer renewed') return { status: 401, data: { code: 40100 } }
        const data = url === '/common/consent' ? { policy_version: 'v1', consented: true } : profile
        return { status: 200, data: { code: 0, data } }
      }))

      expect(await runGuard()).toBeUndefined()
      expect(auth.getAccessToken()).toBe('renewed')
      expect(auth.getRefreshToken()).toBe('next')
      expect(navigate).not.toHaveBeenCalled()
      expect(warning).not.toHaveBeenCalled()
    })

    it.each(['原页', '其他标签页'])('%s已换账号时，迟到的 401 取消旧导航且保留新登录', async tab => {
      let started!: () => void
      let release!: () => void
      const waiting = new Promise<void>(resolve => { started = resolve })
      const response = new Promise<void>(resolve => { release = resolve })
      const { auth, navigate } = openPage(async config => {
        started()
        await response
        return respond(config, { status: 401, data: { code: 40100 } })
      })

      const pending = runGuard()
      await waiting
      if (tab === '原页') auth.setSession(login(2))
      else loginInOtherTab()
      release()

      expect(await pending).toBe(false)
      expect(navigate).not.toHaveBeenCalled()
      expectNewLoginIntact()
    })

    it('网络故障时保留登录并沿用原页面', async () => {
      const { auth, navigate } = openPage(async () => { throw new AxiosError('Network Error', 'ERR_NETWORK') })
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        expect(await runGuard()).toBeUndefined()
        expect(auth.getAccessToken()).toBe(login(1).token)
        expect(navigate).not.toHaveBeenCalled()
      } finally {
        error.mockRestore()
      }
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    setActivePinia(undefined)
  })

  it('其他标签页换园后，原页确认的文件和表单均未发出，且不会清掉新登录', async () => {
    const { auth, perm, navigate, warning } = startSession()
    const file = new File(['synthetic-roster'], 'roster.xlsx')
    const sent = vi.fn(() => ({ status: 200, data: { code: 0, data: {} } }))
    const raw = createAdminHttpClient({
      baseURL: '/api/v1', session: createNuxtAdminSession(), adapter: adapterOf(sent),
    })
    vi.stubGlobal('useHttp', () => ({ raw }))
    loginInOtherTab()

    await expect(importStudents(file)).rejects.toMatchObject({ status: 401 })
    await expect(raw.post('/admin/students', { name: '合成学生' })).rejects.toMatchObject({ status: 401 })
    expect(sent).not.toHaveBeenCalled()
    expect(auth.user).toBeNull()
    expect(perm.loaded).toBe(false)
    expect(navigate).not.toHaveBeenCalled()
    expect(warning).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('刷新'))
    auth.clearSession()
    expectNewLoginIntact()
  })

  it.each(['json', 'blob', '403', '401'] as const)('其他标签页换园后丢弃旧请求的 %s，不续期也不跳转', async kind => {
    const { auth, perm, navigate } = startSession()
    const calls: string[] = []
    const raw = createAdminHttpClient({
      baseURL: '/api/v1', session: createNuxtAdminSession(),
      adapter: adapterOf(config => {
        calls.push(config.url!)
        loginInOtherTab()
        const data = { note: 'synthetic-private' }
        if (kind === '403') return { status: 403, data: { code: 40301, message: data.note, data } }
        if (kind === '401') return { status: 401, data: { code: 40100 } }
        return { status: 200, data: kind === 'blob' ? new Blob([data.note]) : { code: 0, data } }
      }),
    })
    const result = raw.get('/admin/teachers', { responseType: kind === 'blob' ? 'blob' : 'json' })
    await expect(result).rejects.toMatchObject({ status: 401 })
    const error = await result.catch(e => e)
    expect(error.data).toBeUndefined()
    expect(error.message).not.toContain('synthetic-private')
    expect(calls).toEqual(['/admin/teachers'])
    expect(auth.user).toBeNull()
    expect(perm.loaded).toBe(false)
    expect(navigate).not.toHaveBeenCalled()
  })

  it('刷新页面后仍能正常续期和重放，平台登录独立，园方登录代次不变', async () => {
    const { navigate } = startSession()
    setActivePinia(createPinia())
    const auth = useAuthStore()
    const version = auth.sessionVersion
    const session = createNuxtAdminSession()
    const calls: string[] = []
    const raw = createAdminHttpClient({
      baseURL: '/api/v1', session,
      adapter: adapterOf(config => {
        calls.push(config.url!)
        if (config.url === REFRESH_URL) {
          expect(JSON.parse(config.data)).toEqual({ refresh_token: login(1).refresh_token })
          return { status: 200, data: { code: 0, data: { token: 'test-rotated', refresh_token: 'test-next' } } }
        }
        if (calls.length === 1) {
          expect(config.headers.Authorization).toBe('Bearer ' + login(1).token)
          useCookie(PLATFORM_TOKEN_COOKIE).value = 'test-platform'
          useCookie(PLATFORM_REFRESH_COOKIE).value = 'test-next-platform'
          return { status: 401, data: { code: 40100 } }
        }
        expect(config.headers.Authorization).toBe('Bearer test-rotated')
        return { status: 200, data: { code: 0, data: { ok: true } } }
      }),
    })
    await expect(raw.get('/admin/teachers')).resolves.toMatchObject({ data: { ok: true } })
    expect(calls).toEqual(['/admin/teachers', REFRESH_URL, '/admin/teachers'])
    expect(auth.sessionVersion).toBe(version)
    expect(session.getRefreshToken()).toBe('test-next')
    expect(useCookie(PLATFORM_TOKEN_COOKIE).value).toBe('test-platform')
    expect(useCookie(PLATFORM_REFRESH_COOKIE).value).toBe('test-next-platform')
    expect(navigate).not.toHaveBeenCalled()
  })

  it.each(['原页', '刷新页面'])('仅访问 Cookie 到期，%s仍可用未变的续期凭证恢复', async tab => {
    const { navigate, warning } = startSession()
    useCookie(ADMIN_TOKEN_COOKIE).value = null
    if (tab === '刷新页面') setActivePinia(createPinia())
    const auth = useAuthStore()
    const version = auth.sessionVersion
    const session = createNuxtAdminSession()
    const calls: string[] = []
    const raw = createAdminHttpClient({
      baseURL: '/api/v1', session,
      adapter: adapterOf(config => {
        calls.push(config.url!)
        if (config.url === REFRESH_URL) {
          expect(JSON.parse(config.data)).toEqual({ refresh_token: login(1).refresh_token })
          return { status: 200, data: { code: 0, data: { token: 'test-renewed', refresh_token: 'test-next' } } }
        }
        if (!config.headers.Authorization) return { status: 401, data: { code: 40100 } }
        expect(config.headers.Authorization).toBe('Bearer test-renewed')
        return { status: 200, data: { code: 0, data: { policy_version: 'v1', consented: true } } }
      }),
    })
    vi.stubGlobal('useHttp', () => ({ get: async (url: string) => (await raw.get(url)).data }))
    const { default: guard } = await import('../../middleware/auth.global')
    await guard({ path: '/students' } as RouteLocationNormalized, {} as RouteLocationNormalized)
    expect(calls).toEqual(['/common/consent', REFRESH_URL, '/common/consent'])
    expect(session.getRefreshToken()).toBe('test-next')
    expect(auth.sessionVersion).toBe(version)
    expect(navigate).not.toHaveBeenCalled()
    expect(warning).not.toHaveBeenCalled()
  })

  it.each(['原页', '其他标签页'])('主动退出期间%s换园，旧退出不能手动续期、清除新登录或跳转', async tab => {
    const { auth, navigate } = startSession()
    vi.stubGlobal('useRuntimeConfig', () => ({ public: { apiBase: '/api/v1' } }))
    const raw = useHttp().raw
    const original = raw.defaults.adapter
    const calls: string[] = []
    raw.defaults.adapter = adapterOf(config => {
      calls.push(config.url!)
      if (tab === '原页') auth.setSession(login(2))
      else loginInOtherTab()
      return { status: 401, data: { code: 40100 } }
    })
    try {
      await useAdminLogout()()
      expect(calls).toEqual(['/auth/logout'])
      expect(navigate).not.toHaveBeenCalled()
      expectNewLoginIntact()
    } finally {
      raw.defaults.adapter = original
    }
  })

  it('园方滞留提醒只通过 POST 提交一名学生，并返回实际写入结果', async () => {
    startSession()
    vi.stubGlobal('useRuntimeConfig', () => ({ public: { apiBase: '/api/v1' } }))
    vi.stubGlobal('useHttp', useHttp)
    const raw = useHttp().raw
    const original = raw.defaults.adapter
    const requests: Array<{ method?: string; url?: string; data: unknown }> = []
    const payload = {
      student_id: 65,
      notified: true,
      sent_count: 2,
      notified_at: '2027-01-02T08:01:00Z',
    }
    raw.defaults.adapter = adapterOf(({ method, url, data }) => {
      requests.push({ method, url, data: JSON.parse(data) })
      return { status: 200, data: { code: 0, data: payload } }
    })
    try {
      await expect(notifyPickupOverdue({ student_id: 65 })).resolves.toEqual(payload)
      expect(requests).toEqual([{
        method: 'post',
        url: '/admin/pickup/overdue/notify',
        data: { student_id: 65 },
      }])
    } finally {
      raw.defaults.adapter = original
    }
  })

  it('园方滞留提醒收到 401 时携带原凭证且不走续期重放', async () => {
    const { auth, navigate } = startSession()
    vi.stubGlobal('useRuntimeConfig', () => ({ public: { apiBase: '/api/v1' } }))
    vi.stubGlobal('useHttp', useHttp)
    const raw = useHttp().raw
    const original = raw.defaults.adapter
    const requests: Array<{ url?: string; authorization: unknown }> = []
    raw.defaults.adapter = adapterOf(config => {
      requests.push({ url: config.url, authorization: config.headers.Authorization })
      if (config.url === REFRESH_URL) {
        return { status: 200, data: { code: 0, data: { token: 'renewed', refresh_token: 'next' } } }
      }
      return { status: 401, data: { code: 40100, message: '登录已过期，请重新登录' } }
    })
    const authorization = 'Bearer ' + auth.getAccessToken()
    try {
      await expect(notifyPickupOverdue({ student_id: 65 })).rejects.toThrow('登录已过期')
      expect(requests).toEqual([{ url: '/admin/pickup/overdue/notify', authorization }])
      expect(navigate).toHaveBeenCalledWith('/login')
    } finally {
      raw.defaults.adapter = original
    }
  })

  it('同一页退出后可以重新登录，凭据不进入可序列化的 Pinia 状态', async () => {
    const { auth, navigate, warning } = startSession()
    vi.stubGlobal('useRuntimeConfig', () => ({ public: { apiBase: '/api/v1' } }))
    const raw = useHttp().raw
    const original = raw.defaults.adapter
    const calls: string[] = []
    raw.defaults.adapter = adapterOf(config => {
      calls.push(config.url!)
      if (config.url === LOGIN_URL) {
        expect(config.headers.Authorization).toBeUndefined()
        return { status: 200, data: { code: 0, data: login(2) } }
      }
      if (config.url === '/admin/students') expect(config.headers.Authorization).toBe('Bearer ' + login(2).token)
      return { status: 200, data: { code: 0, data: null } }
    })
    try {
      await useAdminLogout()()
      expect(navigate).toHaveBeenCalledWith('/login')
      const res = await raw.post<LoginResult>(LOGIN_URL, {}, { skipAdminAuthRefresh: true })
      auth.setSession(res.data)
      await raw.get('/admin/students')
      expect(calls).toEqual(['/auth/logout', LOGIN_URL, '/admin/students'])
      expect(auth.user?.id).toBe(2)
      expect(JSON.stringify(getActivePinia()?.state.value)).not.toMatch(/test-(access|refresh)-/)
      expect(warning).not.toHaveBeenCalled()
    } finally {
      raw.defaults.adapter = original
    }
  })

  it('其他标签页正常续期后，旧页只提示刷新，不能撤销新凭据', async () => {
    const { auth, warning, navigate } = startSession()
    const current = getActivePinia()
    setActivePinia(createPinia())
    createNuxtAdminSession().saveTokens({ token: 'test-rotated', refresh_token: 'test-next' })
    setActivePinia(current)
    const sent = vi.fn(() => ({ status: 200, data: { code: 0, data: {} } }))
    const raw = createAdminHttpClient({
      baseURL: '/api/v1', session: createNuxtAdminSession(), adapter: adapterOf(sent),
    })
    await expect(raw.get('/admin/students')).rejects.toMatchObject({ status: 401 })
    auth.clearSession()
    expect(sent).not.toHaveBeenCalled()
    expect(warning).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('刷新'))
    expect(navigate).not.toHaveBeenCalled()
    setActivePinia(createPinia())
    const reopened = createNuxtAdminSession()
    expect(reopened.getAccessToken()).toBe('test-rotated')
    expect(reopened.getRefreshToken()).toBe('test-next')
  })

  it('独立平台路由不读取园方资料，也不处理园方页签变化', async () => {
    const { perm, get, warning, navigate } = startSession()
    perm.reset()
    loginInOtherTab()
    const { default: guard } = await import('../../middleware/permission.global')
    await guard({ path: '/platform/login' } as RouteLocationNormalized, {} as RouteLocationNormalized)
    expect(get).not.toHaveBeenCalled()
    expect(warning).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
  })

  it('登录响应返回后、设置资料前换园，旧页不能覆盖后来登录的账号', async () => {
    const { auth } = startSession()
    auth.clearSession()
    const raw = createAdminHttpClient({
      baseURL: '/api/v1', session: createNuxtAdminSession(),
      adapter: adapterOf(() => ({ status: 200, data: { code: 0, data: login(1) } })),
    })
    const result = await raw.post<LoginResult>(LOGIN_URL, {}, { skipAdminAuthRefresh: true })
    loginInOtherTab()
    auth.setSession(result.data)
    expect(auth.user).toBeNull()
    expectNewLoginIntact()
  })

  it('原页查询协议期间重新登录，旧路由不把新账号带到同意页', async () => {
    const { auth, get, navigate } = startSession()
    const consent = holdNextRead<{ policy_version: string; consented: boolean }>(get)
    const { default: guard } = await import('../../middleware/auth.global')
    const pending = guard({ path: '/students' } as RouteLocationNormalized, {} as RouteLocationNormalized)
    await consent.waiting
    auth.setSession(login(2))
    consent.finish({ policy_version: 'old-policy', consented: false })
    await pending
    expect(navigate).not.toHaveBeenCalled()
    expect(auth.user?.id).toBe(2)
  })

  it('其他标签页换园后，迟到的个人资料和同意结果不能更新旧页权限或政策', async () => {
    const { auth, perm, get } = startSession()
    const profile = holdNextRead<LoginResult['user']>(get)
    const loading = auth.fetchProfile()
    await profile.waiting
    const consent = holdNextRead<{ policy_version: string; consented: boolean }>(get)
    const checking = auth.ensureConsent()
    await consent.waiting
    loginInOtherTab()
    profile.finish({ ...login(1).user, roles: [{ role: 'admin', kindergarten_id: 1, permissions: ['teacher:view'] }] })
    consent.finish({ policy_version: 'old-policy', consented: true })
    await loading
    expect(await checking).toBe(false)
    expect(auth.user).toBeNull()
    expect(perm.loaded).toBe(false)
    expect(auth.currentPolicyVersion).toBe('')
    expectNewLoginIntact()
  })

  it('写操作 401 后清除原登录和权限，换账号后路由守卫加载新名册权限', async () => {
    const { auth, perm, navigate, get } = startSession()
    const session = createNuxtAdminSession()
    const raw = createAdminHttpClient({
      baseURL: '/api/v1', session,
      adapter: adapterOf(() => ({ status: 401, data: { code: 40100 } })),
    })
    await expect(raw.put('/admin/teachers/5/status', { status: 2 }, {
      noAdminAuthReplay: true,
    })).rejects.toMatchObject({ status: 401 })
    expect(navigate).toHaveBeenCalledWith('/login')
    expect(session.getAccessToken()).toBeNull()
    expect(session.getRefreshToken()).toBeNull()
    expect(auth.user).toBeNull()
    expect(perm.loaded).toBe(false)

    auth.setSession(login(2))
    get.mockResolvedValueOnce({
      ...login(2).user, roles: [{ role: 'admin', kindergarten_id: 2, permissions: ['parent:view'] }],
    })
    const { default: guard } = await import('../../middleware/permission.global')
    await guard({ path: '/parents' } as RouteLocationNormalized, { path: '/login' } as RouteLocationNormalized)
    expect(get).toHaveBeenCalledWith('/common/user/profile')
    expect(navigate).toHaveBeenCalledTimes(1)
    expect(perm.loaded).toBe(true)
    expect(perm.can('parent:view')).toBe(true)
    expect(perm.can('teacher:manage')).toBe(false)
  })

  it.each(['退出', '换账号'])('%s后上一位管理员迟到的资料不会恢复原权限', async action => {
    const { auth, perm, get } = startSession()
    const { waiting, finish } = holdNextRead<LoginResult['user']>(get)
    const pending = auth.fetchProfile()
    await waiting
    if (action === '退出') {
      auth.clearSession()
    } else {
      auth.setSession(login(2))
      expect.soft(perm.loaded).toBe(false)
      get.mockResolvedValueOnce({
        ...login(2).user, roles: [{ role: 'admin', kindergarten_id: 2, permissions: ['parent:view'] }],
      })
      await auth.fetchProfile()
    }
    finish({ ...login(1).user, roles: [{ role: 'admin', kindergarten_id: 1, permissions: ['teacher:manage'] }] })
    await pending
    if (action === '退出') {
      expect(auth.user).toBeNull()
      expect(perm.loaded).toBe(false)
    } else {
      expect(auth.user?.id).toBe(2)
      expect(perm.codes).toEqual(['parent:view'])
    }
  })

  it('换账号后忽略上一次登录迟到的协议同意结果，新账号独立查询', async () => {
    const { auth, get } = startSession()
    const { waiting, finish } = holdNextRead<{ policy_version: string; consented: boolean }>(get)
    const pending = auth.ensureConsent()
    await waiting
    auth.setSession({ ...login(2), current_policy_version: 'v2', consent_required: true })
    finish({ policy_version: 'v1', consented: true })
    expect(await pending).toBe(false)
    expect(auth.currentPolicyVersion).toBe('v2')
    expect(auth.consentRequired).toBe(true)
    get.mockResolvedValueOnce({ policy_version: 'v2', consented: false })
    expect(await auth.ensureConsent()).toBe(false)
    expect(get).toHaveBeenCalledTimes(2)
  })

  it.each(['json', 'blob', 'business-error'] as const)('切换账号后丢弃原登录的 %s 数据，不向新页面返回', async kind => {
    const { auth, perm, navigate } = startSession()
    const session = createNuxtAdminSession()
    const raw = createAdminHttpClient({
      baseURL: '/api/v1', session,
      adapter: adapterOf(config => {
        expect(config.headers.Authorization).toBe('Bearer ' + login(1).token)
        auth.setSession(login(2))
        perm.setCodes(['student:view'])
        const data = { privateNote: 'dummy-old-admin-only' }
        if (kind === 'business-error') return { status: 403, data: { code: 40301, message: 'dummy-old-admin-only', data } }
        return { status: 200, data: kind === 'blob' ? new Blob(['dummy-old-admin-only']) : { code: 0, data } }
      }),
    })
    const result = raw.get('/admin/teachers', { responseType: kind === 'blob' ? 'blob' : 'json' })
    await expect(result).rejects.toMatchObject({ status: 401 })
    const error = await result.catch(e => e)
    expect(error.data).toBeUndefined()
    expect(error.message).not.toContain('dummy-old-admin-only')
    expect(auth.user?.id).toBe(2)
    expect(perm.codes).toEqual(['student:view'])
    expect(navigate).not.toHaveBeenCalled()
  })

  it('同一轮事件切换账号，不用新账号代发上一位管理员提交的修改', async () => {
    const { auth } = startSession()
    const headers: unknown[] = []
    const raw = createAdminHttpClient({
      baseURL: '/api/v1', session: createNuxtAdminSession(),
      adapter: adapterOf(config => {
        headers.push(config.headers.Authorization)
        return { status: 200, data: { code: 0, data: null } }
      }),
    })
    const sent = raw.put('/admin/teachers/5/status', { status: 2 }, { noAdminAuthReplay: true })
    auth.setSession(login(2))
    await sent.catch(() => undefined)
    expect(headers).toEqual(['Bearer ' + login(1).token])
    expect(auth.user?.id).toBe(2)
  })

  it('上一位管理员的写请求晚到 401 时，不清空新登录或跳转登录页', async () => {
    const { auth, perm, navigate } = startSession()
    const session = createNuxtAdminSession()
    const raw = createAdminHttpClient({
      baseURL: '/api/v1', session,
      adapter: adapterOf(config => {
        expect(config.headers.Authorization).toBe('Bearer ' + login(1).token)
        // 请求已经发出，收到响应之前在同一个标签页完成了下一次登录。
        auth.clearSession()
        auth.setSession(login(2))
        perm.setCodes(['parent:view'])
        return { status: 401, data: { code: 40100 } }
      }),
    })
    await expect(raw.put('/admin/teachers/5/status', { status: 2 }, {
      noAdminAuthReplay: true,
    })).rejects.toMatchObject({ status: 401 })
    expect(auth.user?.id).toBe(2)
    expect(perm.codes).toEqual(['parent:view'])
    expect(session.getAccessToken()).toBe(login(2).token)
    expect(session.getRefreshToken()).toBe(login(2).refresh_token)
    expect(navigate).not.toHaveBeenCalled()
  })

  it.each([
    ['原页', 200], ['原页', 401], ['其他标签页', 200], ['其他标签页', 401],
  ] as const)('%s换园后上次登录的续期迟到 %i 时，不覆盖新登录或重放原请求', async (tab, status) => {
    const { auth, perm, navigate } = startSession()
    const session = createNuxtAdminSession()
    const calls: string[] = []
    const raw = createAdminHttpClient({
      baseURL: '/api/v1', session,
      adapter: adapterOf(config => {
        calls.push(config.url!)
        if (config.url !== REFRESH_URL) return { status: 401, data: { code: 40100 } }
        if (tab === '原页') {
          auth.setSession(login(2))
          perm.setCodes(['parent:view'])
        } else {
          loginInOtherTab()
        }
        return status === 200
          ? { status, data: { code: 0, data: { token: 'rotated-test-access', refresh_token: 'rotated-test-refresh' } } }
          : { status, data: { code: 40100 } }
      }),
    })
    await expect(raw.get('/admin/teachers')).rejects.toMatchObject({ status: 401 })
    expect(calls).toEqual(['/admin/teachers', REFRESH_URL])
    if (tab === '原页') {
      expect(auth.user?.id).toBe(2)
      expect(perm.codes).toEqual(['parent:view'])
      expect(session.getAccessToken()).toBe(login(2).token)
      expect(session.getRefreshToken()).toBe(login(2).refresh_token)
    } else {
      expect(auth.user).toBeNull()
      expect(perm.loaded).toBe(false)
      expectNewLoginIntact()
    }
    expect(navigate).not.toHaveBeenCalled()
  })
})

describe('useHttp 管理端单飞续期', () => {
  it('成员联系方式确认带登录态，失败时不续期或重放', async () => {
    const fake = createSession()
    const calls: string[] = []
    const client = createAdminHttpClient({
      baseURL: '/api/v1', session: fake.session,
      adapter: adapterOf(config => {
        calls.push(String(config.headers.Authorization))
        return { status: 401, data: { code: 40100 } }
      }),
    })
    await expect(client.post('/admin/teachers/5/contact/confirm', {}, {
      noAdminAuthReplay: true,
    })).rejects.toMatchObject({ status: 401 })
    expect(calls).toEqual(['Bearer old-access'])
    expect(fake.calls).toMatchObject({ clear: 1, redirect: 1 })
  })
  it('并发 401 只续期一次，成功后写入两个凭证并重放原请求', async () => {
    const fake = createSession()
    const refreshBodies: unknown[] = []
    const refreshAuthHeaders: unknown[] = []

    const adapter = adapterOf((config) => {
      const url = config.url ?? ''
      if (url === REFRESH_URL) {
        refreshBodies.push(typeof config.data === 'string' ? JSON.parse(config.data) : config.data)
        refreshAuthHeaders.push(config.headers?.Authorization)
        return {
          status: 200,
          data: {
            code: 0,
            message: 'ok',
            data: { token: 'new-access', refresh_token: 'new-refresh', expires_in: 900 },
          },
        }
      }
      const auth = String(config.headers?.Authorization ?? '')
      if (auth === 'Bearer new-access') {
        return { status: 200, data: { code: 0, message: 'ok', data: { path: url } } }
      }
      return { status: 401, data: { code: 401, message: '访问凭证已过期' } }
    })

    const client = createAdminHttpClient({
      baseURL: '/api/v1',
      session: fake.session,
      adapter,
    })

    const [students, classes] = await Promise.all([
      client.get('/admin/students'),
      client.get('/admin/classes'),
    ])

    expect(refreshBodies).toHaveLength(1)
    expect(refreshBodies[0]).toEqual({ refresh_token: 'old-refresh' })
    // 续期请求不带过期的访问凭证
    expect(refreshAuthHeaders[0]).toBeUndefined()
    expect(fake.accessToken).toBe('new-access')
    expect(fake.refreshToken).toBe('new-refresh')
    // 成功时必须同时写回 access 与 refresh，缺一个都会让下一次过期无法续期
    expect(fake.saved).toEqual([
      expect.objectContaining({ token: 'new-access', refresh_token: 'new-refresh' }),
    ])
    expect(fake.calls).toEqual({ clear: 0, redirect: 0, consent: 0, changePassword: 0 })
    expect(students.data).toEqual({ path: '/admin/students' })
    expect(classes.data).toEqual({ path: '/admin/classes' })
  })

  it('登录页上的 401 不续期、不清态、不跳转', async () => {
    const fake = createSession({ onLoginPage: true })
    let refreshCount = 0

    const adapter = adapterOf((config) => {
      if (config.url === REFRESH_URL) {
        refreshCount += 1
        return { status: 200, data: { code: 0, data: { token: 'x', refresh_token: 'y' } } }
      }
      return { status: 401, data: { code: 401, message: '登录已过期' } }
    })

    const client = createAdminHttpClient({
      baseURL: '/api/v1',
      session: fake.session,
      adapter,
    })

    await expect(client.get('/admin/dashboard/summary')).rejects.toMatchObject({ status: 401 })
    expect(refreshCount).toBe(0)
    expect(fake.calls).toEqual({ clear: 0, redirect: 0, consent: 0, changePassword: 0 })
  })

  it('登录接口 401（密码错误）不触发续期', async () => {
    const fake = createSession()
    let refreshCount = 0

    const adapter = adapterOf((config) => {
      if (config.url === REFRESH_URL) {
        refreshCount += 1
        return { status: 200, data: { code: 0, data: { token: 'x', refresh_token: 'y' } } }
      }
      return { status: 401, data: { code: 401, message: '账号或密码错误' } }
    })

    const client = createAdminHttpClient({
      baseURL: '/api/v1',
      session: fake.session,
      adapter,
    })

    await expect(client.post(LOGIN_URL, { phone: '1', password: 'wrong' })).rejects.toMatchObject({
      message: '账号或密码错误',
      status: 401,
    })
    expect(refreshCount).toBe(0)
    expect(fake.calls).toEqual({ clear: 0, redirect: 0, consent: 0, changePassword: 0 })
  })

  it('续期接口自身 401 不再次续期', async () => {
    const fake = createSession()
    let refreshCount = 0

    const adapter = adapterOf((config) => {
      if (config.url === REFRESH_URL) {
        refreshCount += 1
        return { status: 401, data: { code: 401, message: '续期凭证已失效' } }
      }
      return { status: 200, data: { code: 0, data: { ok: true } } }
    })

    const client = createAdminHttpClient({
      baseURL: '/api/v1',
      session: fake.session,
      adapter,
    })

    await expect(client.post(REFRESH_URL, { refresh_token: 'old-refresh' })).rejects.toMatchObject({
      status: 401,
    })
    expect(refreshCount).toBe(1)
    expect(fake.calls).toEqual({ clear: 0, redirect: 0, consent: 0, changePassword: 0 })
  })

  it('续期失败只清一次态、只跳转一次，所有等待的请求都失败', async () => {
    const fake = createSession()
    let refreshCount = 0

    const adapter = adapterOf((config) => {
      if (config.url === REFRESH_URL) {
        refreshCount += 1
        return { status: 401, data: { code: 401, message: '续期凭证已失效' } }
      }
      return { status: 401, data: { code: 401, message: '访问凭证已过期' } }
    })

    const client = createAdminHttpClient({
      baseURL: '/api/v1',
      session: fake.session,
      adapter,
    })

    const results = await Promise.allSettled([
      client.get('/admin/students'),
      client.get('/admin/classes'),
      client.get('/admin/teachers'),
    ])

    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected', 'rejected'])
    expect(refreshCount).toBe(1)
    expect(fake.calls).toEqual({ clear: 1, redirect: 1, consent: 0, changePassword: 0 })
    expect(fake.accessToken).toBeNull()
    expect(fake.refreshToken).toBeNull()
  })

  it('重放后的请求再次 401 不会进入第二次续期', async () => {
    const fake = createSession()
    let refreshCount = 0

    const adapter = adapterOf((config) => {
      if (config.url === REFRESH_URL) {
        refreshCount += 1
        return {
          status: 200,
          data: { code: 0, data: { token: 'new-access', refresh_token: 'new-refresh' } },
        }
      }
      // 续期成功但业务请求仍然 401：不能继续续期
      return { status: 401, data: { code: 401, message: '无权限' } }
    })

    const client = createAdminHttpClient({
      baseURL: '/api/v1',
      session: fake.session,
      adapter,
    })

    await expect(client.get('/admin/students')).rejects.toMatchObject({ status: 401 })
    expect(refreshCount).toBe(1)
    expect(fake.calls).toEqual({ clear: 1, redirect: 1, consent: 0, changePassword: 0 })
  })

  it('没有续期凭证时直接清态跳登录，不发续期请求', async () => {
    const fake = createSession({ refreshToken: null })
    let refreshCount = 0

    const adapter = adapterOf((config) => {
      if (config.url === REFRESH_URL) {
        refreshCount += 1
        return { status: 200, data: { code: 0, data: { token: 'x', refresh_token: 'y' } } }
      }
      return { status: 401, data: { code: 401, message: '访问凭证已过期' } }
    })

    const client = createAdminHttpClient({
      baseURL: '/api/v1',
      session: fake.session,
      adapter,
    })

    await expect(client.get('/admin/students')).rejects.toBeInstanceOf(Error)
    expect(refreshCount).toBe(0)
    expect(fake.calls).toEqual({ clear: 1, redirect: 1, consent: 0, changePassword: 0 })
  })

  it('403 + 40301 走隐私同意页，不触发续期', async () => {
    const fake = createSession()
    let refreshCount = 0

    const adapter = adapterOf((config) => {
      if (config.url === REFRESH_URL) {
        refreshCount += 1
        return { status: 200, data: { code: 0, data: { token: 'x', refresh_token: 'y' } } }
      }
      return { status: 403, data: { code: 40301, message: '请先同意隐私政策' } }
    })

    const client = createAdminHttpClient({
      baseURL: '/api/v1',
      session: fake.session,
      adapter,
    })

    await expect(client.get('/admin/students')).rejects.toMatchObject({
      message: '请先同意隐私政策',
      status: 403,
      code: 40301,
    })
    expect(refreshCount).toBe(0)
    expect(fake.calls).toEqual({ clear: 0, redirect: 0, consent: 1, changePassword: 0 })
  })

  it('403 + 40303 跳改密页：不清会话、不续期、不跳登录', async () => {
    const fake = createSession()
    let refreshCount = 0

    const adapter = adapterOf((config) => {
      if (config.url === REFRESH_URL) {
        refreshCount += 1
        return { status: 200, data: { code: 0, data: { token: 'x', refresh_token: 'y' } } }
      }
      return { status: 403, data: { code: 40303, message: '请先修改初始密码' } }
    })

    const client = createAdminHttpClient({
      baseURL: '/api/v1',
      session: fake.session,
      adapter,
    })

    await expect(client.get('/admin/kindergarten/info')).rejects.toMatchObject({
      message: '请先修改初始密码',
      status: 403,
      code: 40303,
    })
    expect(refreshCount).toBe(0)
    // 40303 不是会话失效：不能清态、不能走登录跳转，只引导到改密页。
    expect(fake.calls).toEqual({ clear: 0, redirect: 0, consent: 0, changePassword: 1 })
    expect(fake.accessToken).toBe('old-access')
    expect(fake.refreshToken).toBe('old-refresh')
  })

  it('改密页自身收到 40303 不再跳转，避免重定向循环', async () => {
    const fake = createSession({ onChangePasswordPage: true })
    let refreshCount = 0

    const adapter = adapterOf((config) => {
      if (config.url === REFRESH_URL) {
        refreshCount += 1
        return { status: 200, data: { code: 0, data: { token: 'x', refresh_token: 'y' } } }
      }
      return { status: 403, data: { code: 40303, message: '请先修改初始密码' } }
    })

    const client = createAdminHttpClient({
      baseURL: '/api/v1',
      session: fake.session,
      adapter,
    })

    await expect(client.get('/admin/students')).rejects.toMatchObject({ code: 40303 })
    expect(refreshCount).toBe(0)
    expect(fake.calls).toEqual({ clear: 0, redirect: 0, consent: 0, changePassword: 0 })
  })
})
