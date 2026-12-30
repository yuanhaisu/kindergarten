import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios'
import { describe, expect, it, vi } from 'vitest'
import { createAdminHttpClient, type AdminSessionAdapter } from '../../composables/useHttp'
import { createPlatformHttpClient } from '../../composables/usePlatformHttp'

const cases = [
  {
    role: '园方',
    create: createAdminHttpClient,
    refresh: '/auth/refresh',
    change: '/admin/teachers/5/status',
    list: '/admin/teachers',
    config: { noAdminAuthReplay: true },
  },
  {
    role: '平台',
    create: createPlatformHttpClient,
    refresh: '/platform/auth/refresh',
    change: '/platform/kindergartens/7/miniapps',
    list: '/platform/kindergartens',
    config: { noPlatformAuthReplay: true },
  },
]

function signal() {
  let send!: () => void
  const wait = new Promise<void>(resolve => { send = resolve })
  return { send, wait }
}

function respond(config: InternalAxiosRequestConfig, status: number, data: unknown = {}) {
  const response = {
    status, statusText: '', config, headers: {},
    data: { code: status === 401 ? 40100 : 0, data },
  }
  if (status === 401) throw new AxiosError('expired', 'ERR_BAD_REQUEST', config, null, response)
  return response
}

function createTab() {
  let access = 'dummy-before'
  let refresh = 'dummy-refresh'
  const session: AdminSessionAdapter = {
    getSessionVersion: () => 1,
    getAccessToken: () => access,
    getRefreshToken: () => refresh,
    saveTokens: vi.fn(tokens => {
      access = tokens.token
      refresh = tokens.refresh_token!
    }),
    clearSession: vi.fn(() => { access = refresh = '' }),
    redirectToLogin: vi.fn(),
    onLoginPage: () => false,
    onChangePasswordPage: () => false,
    redirectToConsent: vi.fn(),
    redirectToChangePassword: vi.fn(),
  }
  return session
}

const renewed = { token: 'dummy-renewed', refresh_token: 'dummy-next' }

describe.each(cases)('$role 同一轮登录的续期', ({ create, refresh, list, change, config }) => {
  it.each(['续期成功后', '续期进行中'])('%s旧写入收到拒绝，不清登录也不自动再提交', async timing => {
    const session = createTab()
    const start = signal()
    const release = signal()
    const finish = signal()
    const writes: string[] = []
    const adapter: AxiosAdapter = async req => {
      if (req.url === refresh) {
        start.send()
        await release.wait
        return respond(req, 200, renewed)
      }
      if (req.url === change) {
        writes.push(String(req.headers.Authorization))
        await finish.wait
        return respond(req, 401)
      }
      return respond(req, req.headers.Authorization === 'Bearer dummy-renewed' ? 200 : 401)
    }
    const client = create({ baseURL: '/api/v1', session, adapter })
    const write = client.put(change, {}, config)
    const read = client.get(list)
    await start.wait
    if (timing === '续期成功后') {
      release.send()
      await read
    }
    finish.send()
    await expect(write).rejects.toMatchObject({ status: 401 })
    release.send()
    await expect(read).resolves.toMatchObject({ status: 200 })
    expect(writes).toEqual(['Bearer dummy-before'])
    expect(session.saveTokens).toHaveBeenCalledTimes(1)
    expect(session.clearSession).not.toHaveBeenCalled()
    expect(session.redirectToLogin).not.toHaveBeenCalled()
    expect(session.getAccessToken()).toBe(renewed.token)
    expect(session.getRefreshToken()).toBe(renewed.refresh_token)
  })

  it('同一批读取迟到的 401 用已更新的登录重试一次，不再次续期', async () => {
    const session = createTab()
    const reply = signal()
    const requests: string[] = []
    const client = create({
      baseURL: '/api/v1', session,
      adapter: async req => {
        if (req.url === refresh) return respond(req, 200, renewed)
        requests.push(String(req.headers.Authorization))
        if (requests.length === 1) await reply.wait
        return respond(req, req.headers.Authorization === 'Bearer dummy-renewed' ? 200 : 401)
      },
    })
    const late = client.get(list)
    await expect(client.get(list)).resolves.toMatchObject({ status: 200 })
    reply.send()
    await expect(late).resolves.toMatchObject({ status: 200 })
    expect(session.saveTokens).toHaveBeenCalledTimes(1)
    expect(requests).toEqual([
      'Bearer dummy-before', 'Bearer dummy-before',
      'Bearer dummy-renewed', 'Bearer dummy-renewed',
    ])
  })

  it('两页签同时续期只消费一次，等待的旧页不能接管或清掉新登录', async () => {
    // 用同源互斥队列控制两个独立页面，响应次序由测试显式决定。
    let tail = Promise.resolve()
    const locks = {
      request: (_name: string, work: () => Promise<void>) => {
        const step = tail.then(work)
        tail = step.catch(() => {})
        return step
      },
    }
    vi.stubGlobal('navigator', { locks })
    const started = signal()
    const finish = signal()
    const first = createTab()
    const second = createTab()
    let shared = first.getRefreshToken()
    for (const tab of [first, second]) {
      tab.ownsSession = () => tab.getRefreshToken() === shared
      const save = tab.saveTokens
      tab.saveTokens = tokens => { save(tokens); shared = tab.getRefreshToken() }
      const clear = tab.clearSession
      tab.clearSession = vi.fn(() => { clear(); shared = null })
    }
    let consumed = 0
    const adapter: AxiosAdapter = async req => {
      if (req.url === refresh) {
        if (++consumed > 1) return respond(req, 401)
        started.send()
        await finish.wait
        return respond(req, 200, renewed)
      }
      return respond(req, req.headers.Authorization === 'Bearer dummy-renewed' ? 200 : 401)
    }
    try {
      const own = create({ baseURL: '/api/v1', session: first, adapter }).get(list)
      await started.wait
      const other = create({ baseURL: '/api/v1', session: second, adapter }).get(list)
      const result = Promise.allSettled([own, other])
      await new Promise(resolve => setTimeout(resolve, 0))
      finish.send()
      expect((await result).map(item => item.status)).toEqual(['fulfilled', 'rejected'])
      expect(consumed).toBe(1)
      expect(shared).toBe(renewed.refresh_token)
      expect(second.getAccessToken()).toBe('dummy-before')
      expect(second.clearSession).not.toHaveBeenCalled()
      expect(first.redirectToLogin).not.toHaveBeenCalled()
    } finally {
      finish.send()
      vi.unstubAllGlobals()
    }
  })
})
