import {
  AxiosError,
  type AxiosAdapter,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios'
import { createPinia, getActivePinia, setActivePinia } from 'pinia'
import { computed, defineComponent, onMounted, provide, reactive, ref, toRef, type Component } from 'vue'
import type { RouteLocationNormalized } from 'vue-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PlatformAuthTokens } from '../../api/platform/types'
import { applyPairAction, getPair, registerPair } from '../../api/platform/miniapps'
import { usePlatformLogout } from '../../composables/useLogout'
import { usePlatformAuthStore } from '../../stores/platformAuth'
import { holdSessionQueue } from '../helpers/sessionQueue'
import {
  ADMIN_REFRESH_COOKIE, ADMIN_TOKEN_COOKIE,
  PLATFORM_REFRESH_COOKIE, PLATFORM_TOKEN_COOKIE,
} from '../../utils/authCookie'
import {
  createNuxtPlatformSession,
  createPlatformHttpClient,
  type PlatformSessionAdapter,
  usePlatformHttp,
} from '../../composables/usePlatformHttp'

// 登录页使用 public 根路径，单元测试不交由 Windows 文件加载器解析该图片。
vi.mock('/brand-badge.png', () => ({ default: '/brand-badge.png' }))

/**
 * 平台端单飞续期：拦截器是唯一观察点。
 * 用自定义 axios adapter 驱动真实拦截器链路，注入会话替身，
 * 断言「请求次数、重放结果、Cookie 写入与跳转」这些外部可观察行为。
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

function createSession(initial: { accessToken?: string | null; refreshToken?: string | null } = {}) {
  let accessToken = initial.accessToken === undefined ? 'old-access' : initial.accessToken
  let refreshToken = initial.refreshToken === undefined ? 'old-refresh' : initial.refreshToken
  const saved: PlatformAuthTokens[] = []
  const calls = { clear: 0, redirect: 0 }
  const session: PlatformSessionAdapter = {
    getAccessToken: () => accessToken,
    getRefreshToken: () => refreshToken,
    saveTokens: (pair) => {
      saved.push(pair)
      accessToken = pair.token
      if (pair.refresh_token) refreshToken = pair.refresh_token
    },
    clearSession: () => {
      calls.clear += 1
      accessToken = null
      refreshToken = null
    },
    redirectToLogin: () => {
      calls.redirect += 1
    },
    onLoginPage: () => false,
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

const REFRESH_URL = '/platform/auth/refresh'
const LOGIN_URL = '/platform/auth/login'

describe('平台运营账号与标签页', () => {
  function startTab() {
    const tab = createPinia()
    setActivePinia(tab)
    const cookies = new Map<string, { value: string | null }>()
    vi.stubGlobal('ref', ref)
    vi.stubGlobal('reactive', reactive)
    vi.stubGlobal('onMounted', onMounted)
    vi.stubGlobal('definePageMeta', vi.fn())
    vi.stubGlobal('defineNuxtRouteMiddleware', (guard: unknown) => guard)
    vi.stubGlobal('useCookie', (name: string) => {
      if (!cookies.has(name)) cookies.set(name, ref<string | null>(null))
      return cookies.get(name)
    })
    vi.stubGlobal('useRuntimeConfig', () => ({ public: { apiBase: '/api/v1' } }))
    vi.stubGlobal('useRoute', () => ({ path: '/platform/kindergartens', query: {} }))
    const navigate = vi.fn()
    const warning = vi.fn()
    vi.stubGlobal('navigateTo', navigate)
    vi.stubGlobal('ElMessage', { warning, error: vi.fn(), success: vi.fn() })
    const login = (id: number) => {
      useCookie(PLATFORM_TOKEN_COOKIE).value = 'dummy-access-' + id
      useCookie(PLATFORM_REFRESH_COOKIE).value = 'dummy-refresh-' + id
      localStorage.setItem('platform_user_name', '测试运营' + id)
    }
    login(1)
    const client = usePlatformHttp().raw
    function switchTab() {
      const current = getActivePinia()
      try {
        setActivePinia(createPinia())
        createNuxtPlatformSession().clearSession()
        login(2)
      } finally {
        setActivePinia(current)
      }
    }
    return { client, switchTab, navigate, warning }
  }

  function expectNewLogin() {
    expect(useCookie(PLATFORM_TOKEN_COOKIE).value).toBe('dummy-access-2')
    expect(useCookie(PLATFORM_REFRESH_COOKIE).value).toBe('dummy-refresh-2')
    expect(localStorage.getItem('platform_user_name')).toBe('测试运营2')
  }

  // 用轻量表单控件触发真实页面回调；网络边界沿用本文件的 Axios adapter。
  async function mountPage(page: 'login' | 'accounts') {
    const { mount, flushPromises } = await import('@vue/test-utils')
    const component: Component = page === 'login'
      ? (await import('../../pages/platform/login.vue')).default
      : (await import('../../pages/platform/accounts/index.vue')).default
    const wrapper = mount(component, { global: { stubs: {
      SearchBar: true,
      DataTable: { template: '<div><slot /></div>' },
      ElTableColumn: {
        data: () => ({ row: { id: 8, username: 'test-ops', status: 'disabled' } }),
        template: '<div><slot :row="row" /></div>',
      },
      ElTag: true,
      ElForm: {
        methods: { validate: async () => true },
        template: '<form><slot /></form>',
      },
      ElFormItem: { template: '<div><slot /></div>' },
      ElInput: { template: '<input @input="$emit(\'update:modelValue\', $event.target.value)" />' },
      ElButton: { template: '<button><slot /></button>' },
      ElDialog: {
        props: ['modelValue'],
        template: '<div v-if="modelValue"><slot /><slot name="footer" /></div>',
      },
    } } })
    await flushPromises()
    async function click(label: string) {
      const button = wrapper.findAll('button').find(item => item.text() === label)
      if (!button) throw new Error('缺少按钮 ' + label)
      await button.trigger('click')
      await flushPromises()
    }
    return { wrapper, click, flushPromises }
  }

  async function mountKindergartenPage(validate: () => Promise<boolean>) {
    const { mount, flushPromises } = await import('@vue/test-utils')
    const { default: Page } = await import('../../pages/platform/kindergartens/index.vue')
    vi.stubGlobal('computed', computed)
    const wrapper = mount(Page, { global: {
      directives: { loading: () => undefined },
      stubs: {
        ElTable: defineComponent({
          props: { data: Array },
          setup(props) { provide('kindergartenRows', toRef(props, 'data')) },
          template: '<div><slot /></div>',
        }),
        ElTableColumn: {
          inject: ['kindergartenRows'],
          template: '<div><div v-for="row in kindergartenRows" :key="row.id"><slot :row="row" /></div></div>',
        },
        ElTag: { template: '<span><slot /></span>' },
        ElSelect: { template: '<div />' },
        ElOption: { template: '<div />' },
        ElPagination: { template: '<div />' },
        ElDrawer: { template: '<div />' },
        ElForm: {
          methods: { validate, clearValidate: () => undefined },
          template: '<form><slot /></form>',
        },
        ElFormItem: { template: '<div><slot /></div>' },
        ElInput: { template: '<input @input="$emit(\'update:modelValue\', $event.target.value)" />' },
        ElButton: { template: '<button type="button"><slot /></button>' },
        ElRadioGroup: { template: '<div />' },
        ElRadio: { template: '<div />' },
        ElDialog: {
          props: ['modelValue'],
          template: '<div v-if="modelValue"><slot /><slot name="footer" /></div>',
        },
      },
    } })
    await flushPromises()
    async function click(label: string) {
      const button = wrapper.findAll('button').find(item => item.text() === label)
      if (!button) throw new Error('缺少按钮 ' + label)
      await button.trigger('click')
      await flushPromises()
    }
    return { wrapper, click, flushPromises }
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    setActivePinia(undefined)
    localStorage.clear()
  })

  const pendingKindergartenScenarios = [
    { scenario: '原页面和账号都仍在', unmountPage: false, changeAccount: false },
    { scenario: '原页面卸载', unmountPage: true, changeAccount: false },
    { scenario: '当前标签页退出并登录另一账号', unmountPage: false, changeAccount: true },
    { scenario: '原页面卸载且当前标签页退出并登录另一账号', unmountPage: true, changeAccount: true },
  ]
  const kindergartenActions = [
    { action: '开通园所', step: '校验', method: 'post', url: '/platform/kindergartens' },
    { action: '停用园所', step: '确认', method: 'patch', url: '/platform/kindergartens/7/status' },
  ] as const
  const pendingKindergartenCases = kindergartenActions.flatMap(action =>
    pendingKindergartenScenarios.map(scenario => ({ ...action, ...scenario })),
  )

  it.each(pendingKindergartenCases)('$action 等待$step 时，$scenario', async ({
    action, method, url, unmountPage, changeAccount,
  }) => {
    const { client, navigate } = startTab()
    const writes: unknown[] = []
    client.defaults.adapter = adapterOf(config => {
      if (config.url === LOGIN_URL) {
        expect(config.headers.Authorization).toBeUndefined()
        return { status: 200, data: { code: 0, data: {
          token: 'dummy-access-2', refresh_token: 'dummy-refresh-2',
          admin: { id: 2, username: 'test-ops', name: '测试运营2' },
        } } }
      }
      if (config.url === '/platform/auth/logout') {
        expect(config.headers.Authorization).toBe('Bearer dummy-access-1')
        return { status: 200, data: { code: 0, data: null } }
      }
      if (config.method === 'get') {
        return { status: 200, data: { code: 0, data: { list: [
          { id: 7, name: '合成园', principal: '测试园长', status: 'active', app_channel: 'shared' },
        ], total: 1 } } }
      }
      writes.push({ method: config.method, url: config.url, authorization: config.headers.Authorization })
      return { status: 200, data: { code: 0, data: { kindergarten_id: 8 } } }
    })
    let approve!: () => void
    const pending = new Promise<boolean>(resolve => { approve = () => resolve(true) })
    const validate = vi.fn(() => pending)
    const confirm = vi.fn(() => pending.then(() => 'confirm'))
    vi.stubGlobal('ElMessageBox', { confirm })
    const { wrapper, click, flushPromises } = await mountKindergartenPage(validate)
    let mounted = true
    try {
      if (action === '开通园所') {
        await click('开通园所')
        await wrapper.get('input[placeholder="如：阳光幼儿园"]').setValue('合成测试园')
        await wrapper.get('input[placeholder="园长称呼"]').setValue('测试园长')
        await wrapper.get('input[placeholder="用于登录园所后台"]').setValue('13800001234')
        await wrapper.get('input[type="password"]').setValue('Dummy-Pass-123')
        await click('开通')
        expect(validate).toHaveBeenCalledOnce()
      } else {
        await click('停用')
        expect(confirm).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('合成园'), '停用园所', expect.any(Object))
      }
      expect(writes).toEqual([])

      if (unmountPage) {
        wrapper.unmount()
        mounted = false
      }
      if (changeAccount) {
        await usePlatformLogout()()
        expect(navigate).toHaveBeenCalledWith('/platform/login')
        const login = await mountPage('login')
        try {
          await login.wrapper.get('input[placeholder="平台账号"]').setValue('test-ops')
          await login.wrapper.get('input[placeholder="密码"]').setValue('synthetic-input')
          await login.wrapper.get('form').trigger('submit')
          await login.flushPromises()
          expectNewLogin()
        } finally {
          login.wrapper.unmount()
        }
      }

      approve()
      await flushPromises()
      expect(writes).toEqual(unmountPage || changeAccount ? [] : [
        { method, url, authorization: 'Bearer dummy-access-1' },
      ])
    } finally {
      if (mounted) wrapper.unmount()
    }
  })

  it.each(['register', 'suspend', 'release', 'rollback'] as const)(
    '另一页切换操作人后，旧抽屉不能提交 %s，也不清除新账号', async action => {
      const { client, switchTab, navigate, warning } = startTab()
      const sent: string[] = []
      client.defaults.adapter = adapterOf(config => {
        sent.push(config.method!)
        return { status: 200, data: { code: 0, data: { revision: action === 'register' ? 0 : 3 } } }
      })
      const pair = await getPair(7)
      switchTab()
      const pending = action === 'register'
        ? registerPair(7, {
            revision: 0, reason: '测试登记',
            teacher: { name: '测试老师', app_id: 'synthetic-teacher' },
            parent: { name: '测试家长', app_id: 'synthetic-parent' },
          })
        : applyPairAction(7, {
            revision: pair.revision, action, role: 'teacher', reason: '测试操作', release_version: 'v2',
          })
      await expect(pending).rejects.toMatchObject({ status: 401 })
      expect(sent).toEqual(['get'])
      expect(warning).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('刷新'))
      expect(navigate).not.toHaveBeenCalled()
      expectNewLogin()
    },
  )

  it.each([200, 403, 401])('其他页切换运营账号后不返回原操作的 %i，也不清新会话', async status => {
    const { client, switchTab, navigate } = startTab()
    const calls: string[] = []
    client.defaults.adapter = adapterOf(config => {
      calls.push(config.url!)
      switchTab()
      return { status, data: { code: status === 200 ? 0 : 1, message: 'synthetic-detail', data: { revision: 4 } } }
    })
    const pending = applyPairAction(7, { action: 'suspend', role: 'parent', revision: 3, reason: '测试停用' })
    await expect(pending).rejects.toMatchObject({ status: 401 })
    await expect(pending).rejects.not.toThrow('synthetic-detail')
    expect(calls).toEqual(['/platform/kindergartens/7/miniapps/actions'])
    expect(navigate).not.toHaveBeenCalled()
    expectNewLogin()
  })

  it.each([200, 401])('其他页换账号时，原登录续期迟到 %i 不覆盖新凭据、不重放', async status => {
    const { client, switchTab, navigate } = startTab()
    const calls: string[] = []
    client.defaults.adapter = adapterOf(config => {
      calls.push(config.url!)
      if (config.url !== REFRESH_URL) return { status: 401, data: { code: 40100 } }
      switchTab()
      return { status, data: { code: 0, data: { token: 'synthetic-rotated', refresh_token: 'synthetic-next' } } }
    })
    await expect(getPair(7)).rejects.toMatchObject({ status: 401 })
    expect(calls).toEqual(['/platform/kindergartens/7/miniapps', REFRESH_URL])
    expect(navigate).not.toHaveBeenCalled()
    expectNewLogin()
  })

  it('同一轮事件先提交再退出，已发请求只带原操作人凭据，迟到结果不得返回', async () => {
    const { client, navigate } = startTab()
    const headers: unknown[] = []
    client.defaults.adapter = adapterOf(config => {
      headers.push(config.headers.Authorization)
      return { status: 200, data: { code: 0, data: { revision: 4 } } }
    })
    const pending = applyPairAction(7, { action: 'suspend', role: 'teacher', revision: 3, reason: '测试停用' })
    createNuxtPlatformSession().clearSession()
    await expect(pending).rejects.toMatchObject({ status: 401 })
    expect(headers).toEqual(['Bearer dummy-access-1'])
    expect(navigate).not.toHaveBeenCalled()
  })

  it('主动退出过程中另一页换账号，不续期或清掉后来账号的显示名和登录', async () => {
    const { client, switchTab, navigate } = startTab()
    const calls: string[] = []
    client.defaults.adapter = adapterOf(config => {
      calls.push(config.url!)
      switchTab()
      return { status: 401, data: { code: 40100 } }
    })
    await usePlatformLogout()()
    expect(calls).toEqual(['/platform/auth/logout'])
    expect(navigate).not.toHaveBeenCalled()
    expectNewLogin()
  })

  it('正常刷新、访问 Cookie 到期和园方切换都不影响平台续期', async () => {
    const { client, navigate, warning } = startTab()
    const { default: guard } = await import('../../middleware/platform-auth.global')
    const session = createNuxtPlatformSession()
    const version = session.getSessionVersion?.()
    useCookie(PLATFORM_TOKEN_COOKIE).value = null
    useCookie(ADMIN_TOKEN_COOKIE).value = 'synthetic-garden'
    useCookie(ADMIN_REFRESH_COOKIE).value = 'synthetic-garden-next'
    await guard({ path: '/platform/kindergartens' } as RouteLocationNormalized, {} as RouteLocationNormalized)
    expect(navigate).not.toHaveBeenCalled()
    const calls: string[] = []
    client.defaults.adapter = adapterOf(config => {
      calls.push(config.url!)
      if (config.url === REFRESH_URL) {
        expect(JSON.parse(config.data)).toEqual({ refresh_token: 'dummy-refresh-1' })
        return { status: 200, data: { code: 0, data: { token: 'synthetic-rotated', refresh_token: 'synthetic-next' } } }
      }
      if (!config.headers.Authorization) return { status: 401, data: { code: 40100 } }
      expect(config.headers.Authorization).toBe('Bearer synthetic-rotated')
      return { status: 200, data: { code: 0, data: { revision: 3 } } }
    })
    await expect(getPair(7)).resolves.toMatchObject({ revision: 3 })
    expect(calls).toEqual(['/platform/kindergartens/7/miniapps', REFRESH_URL, '/platform/kindergartens/7/miniapps'])
    expect(session.getSessionVersion?.()).toBe(version)
    expect(warning).not.toHaveBeenCalled()
    expect(JSON.stringify(getActivePinia()?.state.value)).not.toContain('synthetic-')
    setActivePinia(createPinia())
    const reloaded = createNuxtPlatformSession()
    expect(reloaded.getAccessToken()).toBe('synthetic-rotated')
    expect(reloaded.getRefreshToken()).toBe('synthetic-next')
    reloaded.clearSession()
    expect(useCookie(ADMIN_TOKEN_COOKIE).value).toBe('synthetic-garden')
    expect(useCookie(ADMIN_REFRESH_COOKIE).value).toBe('synthetic-garden-next')
  })

  it('同页退出并通过登录页重新登录，首个配对请求使用新的运营账号', async () => {
    const { client, navigate, warning } = startTab()
    client.defaults.adapter = adapterOf(config => {
      if (config.url === LOGIN_URL) {
        expect(config.headers.Authorization).toBeUndefined()
        return { status: 200, data: { code: 0, data: {
          token: 'dummy-access-2', refresh_token: 'dummy-refresh-2',
          admin: { id: 2, username: 'test-ops', name: '测试运营2' },
        } } }
      }
      if (config.url === '/platform/auth/logout') {
        expect(config.headers.Authorization).toBe('Bearer dummy-access-1')
        return { status: 200, data: { code: 0, data: null } }
      }
      expect(config.headers.Authorization).toBe('Bearer dummy-access-2')
      return { status: 200, data: { code: 0, data: { revision: 3 } } }
    })
    await usePlatformLogout()()
    expect(navigate).toHaveBeenCalledWith('/platform/login')
    const { wrapper, flushPromises } = await mountPage('login')
    try {
      await wrapper.findAll('input')[0]!.setValue('test-ops')
      await wrapper.findAll('input')[1]!.setValue('synthetic-input')
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expectNewLogin()
      await expect(getPair(7)).resolves.toMatchObject({ revision: 3 })
      expect(warning).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
    }
  })

  it('账号表重置与启用仍针对选中行，修改本人密码后清除两份凭据和显示名', async () => {
    const { client, navigate } = startTab()
    const writes: string[] = []
    client.defaults.adapter = adapterOf(config => {
      if (config.method !== 'get') writes.push(config.method + ' ' + config.url)
      return { status: 200, data: { code: 0, data: { list: [], changed: true } } }
    })
    const { wrapper, click } = await mountPage('accounts')
    try {
      await click('重置密码')
      await wrapper.get('input').setValue('Synthetic8')
      await click('重置')
      await click('启用')
      await click('修改我的密码')
      await wrapper.findAll('input')[0]!.setValue('Synthetic8')
      await wrapper.findAll('input')[1]!.setValue('Synthetic9')
      await click('确认修改')
      expect(writes).toEqual([
        'post /platform/admins/8/reset-password', 'patch /platform/admins/8/status', 'put /platform/admins/me/password',
      ])
      expect(useCookie(PLATFORM_TOKEN_COOKIE).value).toBeNull()
      expect(useCookie(PLATFORM_REFRESH_COOKIE).value).toBeNull()
      expect(localStorage.getItem('platform_user_name')).toBeNull()
      expect(navigate).toHaveBeenCalledWith('/platform/login')
    } finally {
      wrapper.unmount()
    }
  })

  it.each([
    ['login', '保持原登录'], ['login', '另一页换号'],
    ['accounts', '保持原登录'], ['accounts', '另一页换号'],
  ] as const)('平台 %s 等待同端续期，排队时%s', async (page, outcome) => {
    const { client, switchTab, navigate } = startTab()
    if (page === 'login') createNuxtPlatformSession().clearSession()
    const writes: string[] = []
    client.defaults.adapter = adapterOf(config => {
      if (config.method === 'get') return { status: 200, data: { code: 0, data: { list: [] } } }
      writes.push(config.url!)
      const data = page === 'login'
        ? { token: 'dummy-form', refresh_token: 'dummy-form-next', admin: { id: 1, username: 'test-old' } }
        : { changed: true }
      return { status: 200, data: { code: 0, data } }
    })
    const { wrapper, click, flushPromises } = await mountPage(page)
    const queue = holdSessionQueue('platform')
    try {
      if (page === 'accounts') await click('修改我的密码')
      await wrapper.findAll('input')[0]!.setValue('Synthetic8')
      await wrapper.findAll('input')[1]!.setValue('Synthetic9')
      if (page === 'login') await wrapper.get('form').trigger('submit')
      else await click('确认修改')
      await flushPromises()
      expect(writes).toEqual([page === 'login' ? LOGIN_URL : '/platform/admins/me/password'])
      expect(navigate).not.toHaveBeenCalled()
      expect(useCookie(PLATFORM_TOKEN_COOKIE).value).toBe(page === 'login' ? null : 'dummy-access-1')
      expect(useCookie(PLATFORM_REFRESH_COOKIE).value).toBe(page === 'login' ? null : 'dummy-refresh-1')
      if (outcome === '另一页换号') switchTab()
      queue.release()
      await flushPromises()
      if (outcome === '另一页换号') {
        expect(navigate).not.toHaveBeenCalled()
        expectNewLogin()
      } else {
        expect(navigate).toHaveBeenCalledWith(page === 'login' ? '/platform' : '/platform/login')
        expect(useCookie(PLATFORM_TOKEN_COOKIE).value).toBe(page === 'login' ? 'dummy-form' : null)
        expect(useCookie(PLATFORM_REFRESH_COOKIE).value).toBe(page === 'login' ? 'dummy-form-next' : null)
        expect(localStorage.getItem('platform_user_name')).toBe(page === 'login' ? 'test-old' : null)
      }
    } finally {
      queue.restore()
      wrapper.unmount()
    }
  })

  it.each(['login', 'accounts'] as const)('另一页换账号后，旧 %s 页的登录或改密成功结果不能改写新会话', async page => {
    const { client, switchTab, navigate } = startTab()
    if (page === 'login') createNuxtPlatformSession().clearSession()
    const writes: string[] = []
    client.defaults.adapter = adapterOf(config => {
      if (config.method === 'get') return { status: 200, data: { code: 0, data: { list: [] } } }
      writes.push(config.url!)
      switchTab()
      const data = page === 'login'
        ? { token: 'synthetic-late', refresh_token: 'synthetic-late-next', admin: { id: 1, username: 'test-old' } }
        : { changed: true }
      return { status: 200, data: { code: 0, data } }
    })
    const { wrapper, click, flushPromises } = await mountPage(page)
    try {
      if (page === 'accounts') await click('修改我的密码')
      await wrapper.findAll('input')[0]!.setValue('Synthetic8')
      await wrapper.findAll('input')[1]!.setValue('Synthetic9')
      if (page === 'login') await wrapper.get('form').trigger('submit')
      else await click('确认修改')
      await flushPromises()
      expect(writes).toEqual([page === 'login' ? LOGIN_URL : '/platform/admins/me/password'])
      expect(navigate).not.toHaveBeenCalled()
      expectNewLogin()
    } finally {
      wrapper.unmount()
    }
  })

  it('登录响应省略续期凭据时不沿用前一账号的续期凭据或显示名', async () => {
    const { client, navigate } = startTab()
    useCookie(PLATFORM_TOKEN_COOKIE).value = null
    client.defaults.adapter = adapterOf(() => ({ status: 200, data: { code: 0, data: { token: 'synthetic-new' } } }))
    const { wrapper, flushPromises } = await mountPage('login')
    try {
      await wrapper.findAll('input')[0]!.setValue('test-ops')
      await wrapper.findAll('input')[1]!.setValue('synthetic-input')
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(navigate).toHaveBeenCalledWith('/platform')
      expect(useCookie(PLATFORM_TOKEN_COOKIE).value).toBe('synthetic-new')
      expect(useCookie(PLATFORM_REFRESH_COOKIE).value).toBeNull()
      expect(localStorage.getItem('platform_user_name')).toBeNull()
    } finally {
      wrapper.unmount()
    }
  })

  it('同页重新登录后，新账号可以独立续期，原账号迟到的续期不能写回', async () => {
    const { client, navigate } = startTab()
    const { flushPromises } = await import('@vue/test-utils')
    let resume!: () => void
    const hold = new Promise<void>(resolve => { resume = resolve })
    const refreshes: string[] = []
    client.defaults.adapter = async config => {
      if (config.url === REFRESH_URL) {
        const token = JSON.parse(config.data).refresh_token
        refreshes.push(token)
        const first = token === 'dummy-refresh-1'
        if (first) await hold
        return respond(config, { status: 200, data: { code: 0, data: {
          token: first ? 'synthetic-late' : 'synthetic-new', refresh_token: first ? 'synthetic-old' : 'synthetic-next',
        } } })
      }
      return respond(config, config.headers.Authorization === 'Bearer synthetic-new'
        ? { status: 200, data: { code: 0, data: { revision: 5 } } }
        : { status: 401, data: { code: 40100 } })
    }
    const previous = getPair(7)
    await flushPromises()
    const auth = usePlatformAuthStore()
    auth.clearSession()
    auth.setSession({ token: 'dummy-access-2', refresh_token: 'dummy-refresh-2' })
    const next = getPair(8)
    await flushPromises()
    resume()
    await expect(previous).rejects.toMatchObject({ status: 401 })
    await expect(next).resolves.toMatchObject({ revision: 5 })
    expect(refreshes).toEqual(['dummy-refresh-1', 'dummy-refresh-2'])
    expect(useCookie(PLATFORM_TOKEN_COOKIE).value).toBe('synthetic-new')
    expect(useCookie(PLATFORM_REFRESH_COOKIE).value).toBe('synthetic-next')
    expect(navigate).not.toHaveBeenCalled()
  })
})

describe('usePlatformHttp 单飞续期', () => {
  it('配对变更携带平台认证，401 时结束会话，不重放操作', async () => {
    const fake = createSession()
    const calls: string[] = []
    const client = createPlatformHttpClient({
      baseURL: '/api/v1', session: fake.session,
      adapter: adapterOf(config => {
        calls.push(String(config.headers.Authorization))
        return { status: 401, data: { code: 40100 } }
      }),
    })
    await expect(client.post('/platform/kindergartens/7/miniapps/actions', {}, {
      noPlatformAuthReplay: true,
    })).rejects.toMatchObject({ status: 401 })
    expect(calls).toEqual(['Bearer old-access'])
    expect(fake.calls).toEqual({ clear: 1, redirect: 1 })
  })

  it('并发 401 只触发一次续期，成功后更新两个凭证并重放原请求', async () => {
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

    const client = createPlatformHttpClient({
      baseURL: '/api/v1',
      session: fake.session,
      adapter,
    })

    const [orders, plans] = await Promise.all([
      client.get('/platform/orders'),
      client.get('/platform/plans'),
    ])

    expect(refreshBodies).toHaveLength(1)
    expect(refreshBodies[0]).toEqual({ refresh_token: 'old-refresh' })
    // 续期请求不带过期的访问凭证
    expect(refreshAuthHeaders[0]).toBeUndefined()
    expect(fake.accessToken).toBe('new-access')
    expect(fake.refreshToken).toBe('new-refresh')
    expect(fake.saved).toEqual([
      expect.objectContaining({ token: 'new-access', refresh_token: 'new-refresh' }),
    ])
    expect(fake.calls).toEqual({ clear: 0, redirect: 0 })
    expect(orders.data).toEqual({ path: '/platform/orders' })
    expect(plans.data).toEqual({ path: '/platform/plans' })
  })

  it('登录端点返回 401（密码错误）不触发续期、不清态、不跳转', async () => {
    const fake = createSession()
    let refreshCount = 0

    const adapter = adapterOf((config) => {
      if (config.url === REFRESH_URL) {
        refreshCount += 1
        return { status: 200, data: { code: 0, data: { token: 'x', refresh_token: 'y' } } }
      }
      return { status: 401, data: { code: 401, message: '用户名或密码错误' } }
    })

    const client = createPlatformHttpClient({
      baseURL: '/api/v1',
      session: fake.session,
      adapter,
    })

    await expect(client.post(LOGIN_URL, { username: 'ops', password: 'wrong' })).rejects.toMatchObject({
      message: '用户名或密码错误',
      status: 401,
    })
    expect(refreshCount).toBe(0)
    expect(fake.calls).toEqual({ clear: 0, redirect: 0 })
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

    const client = createPlatformHttpClient({
      baseURL: '/api/v1',
      session: fake.session,
      adapter,
    })

    const results = await Promise.allSettled([
      client.get('/platform/orders'),
      client.get('/platform/plans'),
      client.get('/platform/distributors'),
    ])

    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected', 'rejected'])
    expect(refreshCount).toBe(1)
    expect(fake.calls).toEqual({ clear: 1, redirect: 1 })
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

    const client = createPlatformHttpClient({
      baseURL: '/api/v1',
      session: fake.session,
      adapter,
    })

    await expect(client.get('/platform/orders')).rejects.toMatchObject({ status: 401 })
    expect(refreshCount).toBe(1)
    expect(fake.calls.redirect).toBe(1)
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

    const client = createPlatformHttpClient({
      baseURL: '/api/v1',
      session: fake.session,
      adapter,
    })

    await expect(client.get('/platform/orders')).rejects.toBeInstanceOf(Error)
    expect(refreshCount).toBe(0)
    expect(fake.calls).toEqual({ clear: 1, redirect: 1 })
  })
})
