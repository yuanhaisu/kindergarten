import { beforeAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { stubNuxtPageMeta, stubResizeObserver } from '../helpers/stubs'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { computed, onMounted, reactive, ref, type Ref } from 'vue'
import type { PairDetails } from '~/api/platform/miniapps'
import { usePlatformAuthStore } from '~/stores/platformAuth'

/**
 * 平台园所页的家长入口码交付（#204）：
 * - 开通成功后的弹窗必须持久（不随 toast 消失），展示园所 ID + 10 位入口码，
 *   支持复制与跳转详情，且不回显初始口令；
 * - 剪贴板不可用（HTTP staging）时降级为可手动选中的只读输入框并给出提示；
 * - 详情抽屉可事后找回入口码，空码显示「未生成」且复制禁用；
 * - 列表不加入口码列；
 * - 弹窗/抽屉在移动宽度下不溢出。
 */

const listKindergartens = vi.fn()
const getKindergarten = vi.fn()
const onboardKindergarten = vi.fn()
const setKindergartenStatus = vi.fn()
const platform = { get: vi.fn(), put: vi.fn(), post: vi.fn() }
vi.mock('~/composables/usePlatformHttp', () => ({ usePlatformHttp: () => platform }))

vi.mock('~/api/platform/kindergartens', () => ({
  listKindergartens: (...args: unknown[]) => listKindergartens(...args),
  getKindergarten: (...args: unknown[]) => getKindergarten(...args),
  onboardKindergarten: (...args: unknown[]) => onboardKindergarten(...args),
  setKindergartenStatus: (...args: unknown[]) => setKindergartenStatus(...args),
}))

const listRow = {
  id: 7,
  name: '阳光幼儿园',
  principal: '王园长',
  status: 'active',
  student_count: 180,
  active_plan_name: '—',
  soonest_expire_at: null,
  created_at: '2026-11-06T10:00:00+08:00',
  tier_max_students: 0,
  over_limit: false,
}

const detailResponse = {
  id: 21,
  name: '审计园-ENTRY',
  principal: '王园长',
  status: 'active',
  student_count: 0,
  public_code: 'ab12cd34ef',
  entitlements: [],
  recent_orders: [],
}

const onboardResult = {
  kindergarten_id: 21,
  admin_phone: '13800001234',
  must_change_password: true,
  trial_expires_at: '2026-12-23T10:00:00+08:00',
  public_code: 'ab12cd34ef',
}

// 假口令需同时满足前端策略（大小写 + 数字）并含 dummy 占位词，避免 secret 扫描误报。
const PASSWORD = 'Dummy-Pass-123'

let Page: any
let ElementPlus: any
let message: { error: ReturnType<typeof vi.fn>; success: ReturnType<typeof vi.fn>; warning: ReturnType<typeof vi.fn> }

const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard')

function removeClipboard() {
  delete (navigator as { clipboard?: unknown }).clipboard
}

beforeAll(async () => {
  stubResizeObserver()
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('reactive', reactive)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('onMounted', onMounted)
  stubNuxtPageMeta()
  message = { error: vi.fn(), success: vi.fn(), warning: vi.fn() }
  vi.stubGlobal('ElMessage', message)
  vi.stubGlobal('ElMessageBox', { confirm: vi.fn().mockResolvedValue('confirm') })
  ElementPlus = (await import('element-plus')).default
  Page = (await import('~/pages/platform/kindergartens/index.vue')).default
})

beforeEach(() => {
  const cookies = new Map<string, Ref<string | null>>()
  vi.stubGlobal('useCookie', (name: string) => {
    const existing = cookies.get(name)
    if (existing) return existing
    const cookie = ref<string | null>(null)
    cookies.set(name, cookie)
    return cookie
  })
  document.body.innerHTML = ''
  removeClipboard()
  listKindergartens.mockReset().mockResolvedValue({ list: [listRow], total: 1, page: 1, page_size: 20 })
  getKindergarten.mockReset().mockResolvedValue({ ...detailResponse })
  onboardKindergarten.mockReset().mockResolvedValue({ ...onboardResult })
  setKindergartenStatus.mockReset()
  Object.values(platform).forEach(fn => fn.mockReset())
  Object.values(message).forEach((fn) => fn.mockReset())
})

afterEach(() => {
  vi.useRealTimers()
  if (clipboardDescriptor) {
    Object.defineProperty(navigator, 'clipboard', clipboardDescriptor)
  } else {
    removeClipboard()
  }
})

function mountPage(pinia = createPinia()) {
  return mount(Page, { global: { plugins: [ElementPlus, pinia] } })
}

function pageText(wrapper: ReturnType<typeof mountPage>): string {
  // Element Plus 弹窗/抽屉在本配置下渲染在组件树内；两边都读，兼容 teleport。
  return `${wrapper.text()}\n${document.body.textContent || ''}`
}

function clickButton(wrapper: ReturnType<typeof mountPage>, label: string) {
  const local = wrapper.findAll('button').find((b) => b.text().trim() === label)
  if (local) {
    local.element.click()
    return
  }
  const teleported = Array.from(document.querySelectorAll('button')).find(
    (b) => (b.textContent || '').trim() === label,
  )
  if (!teleported) throw new Error(`未找到「${label}」按钮`)
  teleported.click()
}

function findDialogByTitle(wrapper: ReturnType<typeof mountPage>, title: string) {
  const dialog = wrapper.findAllComponents({ name: 'ElDialog' }).find((c) => c.props('title') === title)
  if (!dialog) throw new Error(`未找到标题为「${title}」的弹窗`)
  return dialog
}

function setInput(wrapper: ReturnType<typeof mountPage>, placeholder: string, value: string) {
  const input = wrapper
    .findAllComponents({ name: 'ElInput' })
    .find((c) => c.props('placeholder') === placeholder)
  if (!input) throw new Error(`未找到占位符为「${placeholder}」的输入框`)
  input.vm.$emit('update:modelValue', value)
}

async function openAndSubmitCreate(wrapper: ReturnType<typeof mountPage>, dedicated = false) {
  clickButton(wrapper, '开通园所')
  await flushPromises()
  if (dedicated) await wrapper.get('input[value="dedicated"]').setValue()

  setInput(wrapper, '如：阳光幼儿园', '审计园-ENTRY')
  setInput(wrapper, '园长称呼', '王园长')
  setInput(wrapper, '用于登录园所后台', '13800001234')
  setInput(wrapper, '含大写、小写与数字，至少 8 位', PASSWORD)
  await flushPromises()

  clickButton(wrapper, '开通')
  await flushPromises()
  await flushPromises()
}

function stubClipboardSuccess() {
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  return writeText
}

const endpoint = {
  app_id: 'wxaaaaaaaaaaaaaaaa', name: '甲园老师', verified: false, verified_at: null,
  suspended: false, review_ref: '', release_version: '', brand_version: '', build_sha256: '', rollback_version: '',
}
const emptyPair = { revision: 0, business_open: false, teacher: null, parent: null }
const registered = {
  revision: 1, business_open: false, teacher: endpoint,
  parent: { ...endpoint, app_id: 'wxbbbbbbbbbbbbbbbb', name: '甲园家长' },
}
const pairURL = '/platform/kindergartens/7/miniapps'

async function openPair(state: unknown, pinia = createPinia()) {
  listKindergartens.mockResolvedValue({ list: [{ ...listRow, app_channel: 'dedicated' }], total: 1 })
  platform.get.mockResolvedValue(state)
  const wrapper = mountPage(pinia)
  await flushPromises()
  clickButton(wrapper, '管理双端')
  await flushPromises()
  expect(platform.get).toHaveBeenCalledWith(pairURL)
  return wrapper
}

describe('按园管理双端', () => {
  it('仅提交本园两个不同的公开 AppID、名称和原因，登记后切换到服务端返回的状态', async () => {
    platform.put.mockResolvedValue(registered)
    const wrapper = await openPair(emptyPair)
    expect(wrapper.text()).toContain('未开放')
    const fill = (label: string, value: string) => wrapper.get('input[aria-label="' + label + '"]').setValue(value)
    await fill('老师端名称', ' 甲园老师 ')
    await fill('老师端 AppID', endpoint.app_id)
    await fill('家长端名称', '甲园家长')
    await fill('家长端 AppID', endpoint.app_id)
    await fill('操作原因', ' 首次开通 ')
    clickButton(wrapper, '确认登记')
    await flushPromises()
    expect(platform.put).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('不能相同')
    await fill('家长端 AppID', registered.parent.app_id)
    clickButton(wrapper, '确认登记')
    await flushPromises()
    expect(platform.put.mock.calls[0].slice(0, 2)).toEqual([pairURL, {
      revision: 0, reason: '首次开通',
      teacher: { app_id: endpoint.app_id, name: '甲园老师' },
      parent: { app_id: registered.parent.app_id, name: '甲园家长' },
    }])
    expect(wrapper.text()).toContain('甲园老师')
    expect(wrapper.get('[role="status"]').text()).toContain('双端已登记')
    expect(wrapper.text()).not.toContain('确认登记')
    expect(listKindergartens).toHaveBeenCalledTimes(2)
  })

  it('双端名称按码点计长，保留修剪后的原文，超长或含敏感内容时不提交', async () => {
    const wrapper = await openPair(emptyPair)
    const input = (label: string) => wrapper.get('input[aria-label="' + label + '"]')
    await input('老师端 AppID').setValue(endpoint.app_id)
    await input('家长端 AppID').setValue(registered.parent.app_id)
    await input('操作原因').setValue('首次开通')
    const teacher = 'Ａ' + '园'.repeat(62) + '🌱'
    await input('老师端名称').setValue('　' + teacher + ' ')
    for (const name of [
      '　', '园'.repeat(65), '园\u0001', '园\u200d', '园\ue000', '园\u0378', '园\ufffd', '\ufeff园',
      '园<', '园>', '园/', '园\\', 'HTTP:园', 'https:园', endpoint.app_id, '园Ｔｏｋｅｎ：dummy',
      '园１３８-００００-００００', '园110000 20000101 000X', '园api_key', '园www.invalid',
    ]) {
      await input('家长端名称').setValue(name)
      clickButton(wrapper, '确认登记')
      await flushPromises()
      expect(platform.put).not.toHaveBeenCalled()
      expect(wrapper.get('[role="alert"]').text()).toContain('家长端名称')
    }
    expect(input('老师端名称').attributes('maxlength')).toBeUndefined()
    expect(input('家长端名称').attributes('maxlength')).toBeUndefined()
    await input('家长端名称').setValue(' 家 ')
    platform.put.mockResolvedValue(registered)
    clickButton(wrapper, '确认登记')
    await flushPromises()
    expect(platform.put.mock.calls[0][1]).toMatchObject({ teacher: { name: teacher }, parent: { name: '家' } })
  })

  const verified = {
    verified: true, verified_at: '2026-12-26T10:30:00Z', release_version: 'v1.1', brand_version: 'winter-1',
    build_sha256: 'b'.repeat(64), review_ref: 'check-26',
  }
  const ready = {
    revision: 5, business_open: false, teacher: { ...registered.teacher, ...verified, rollback_version: 'v1.0' },
    parent: { ...registered.parent, ...verified },
  }
  const writeReason = (wrapper: ReturnType<typeof mountPage>) =>
    wrapper.get('input[aria-label="操作原因"]').setValue('核实本园变更')

  describe('双端表单账号边界', () => {
    const original = { token: 'dummy-access-a', refresh_token: 'dummy-refresh-a' }
    const replacement = { token: 'dummy-access-b', refresh_token: 'dummy-refresh-b' }
    const renewed = { token: 'dummy-access-rotated', refresh_token: 'dummy-refresh-rotated' }
    const scenarios = [
      { action: '登记', change: '换账号' },
      { action: '停用老师端', change: '换账号' },
      { action: '登记', change: '续期' },
      { action: '停用老师端', change: '续期' },
    ] as const

    it.each(scenarios)('$action 确认前发生 $change', async ({ action, change }) => {
      const pinia = createPinia()
      const auth = usePlatformAuthStore(pinia)
      expect(auth.setSession(original)).toBe(true)
      const register = action === '登记'
      const state = register ? emptyPair : ready
      const result = register ? registered : {
        ...ready, revision: ready.revision + 1, teacher: { ...ready.teacher, suspended: true },
      }
      const writes: { url: string; token: string | null }[] = []
      const send = register ? platform.put : platform.post
      send.mockImplementation(async (url: string) => {
        writes.push({ url, token: auth.getAccessToken() })
        return result
      })
      const wrapper = await openPair(state, pinia)
      try {
        if (register) {
          await wrapper.get('input[aria-label="老师端名称"]').setValue(registered.teacher.name)
          await wrapper.get('input[aria-label="老师端 AppID"]').setValue(registered.teacher.app_id)
          await wrapper.get('input[aria-label="家长端名称"]').setValue(registered.parent.name)
          await wrapper.get('input[aria-label="家长端 AppID"]').setValue(registered.parent.app_id)
        } else {
          clickButton(wrapper, action)
          await flushPromises()
        }
        await writeReason(wrapper)
        const confirmation = () => wrapper.findAll('button').find(item => item.text().trim() === '确认' + action)
        expect(confirmation()).toBeDefined()
        expect(writes).toEqual([])

        if (change === '换账号') {
          expect(auth.clearSession()).toBe(true)
          expect(auth.setSession(replacement)).toBe(true)
          expect(auth.getAccessToken()).toBe(replacement.token)
          await flushPromises()
          confirmation()?.element.click()
          await flushPromises()
          expect.soft(writes).toEqual([])
          expect(wrapper.findAllComponents({ name: 'ElDrawer' }).some(item => item.props('title') === '专属小程序')).toBe(false)
        } else {
          auth.saveTokens(renewed)
          expect(auth.getAccessToken()).toBe(renewed.token)
          await flushPromises()
          clickButton(wrapper, '确认' + action)
          await flushPromises()
          expect(writes).toEqual([{ url: register ? pairURL : pairURL + '/actions', token: renewed.token }])
          expect(send.mock.calls[0]?.[1]).toMatchObject({ reason: '核实本园变更' })
        }
      } finally {
        wrapper.unmount()
      }
    })

    it('换账号后从仍打开的旧园所页不能再进入双端抽屉', async () => {
      const pinia = createPinia()
      const auth = usePlatformAuthStore(pinia)
      expect(auth.setSession(original)).toBe(true)
      listKindergartens.mockResolvedValue({ list: [{ ...listRow, app_channel: 'dedicated' }], total: 1 })
      platform.get.mockResolvedValue(emptyPair)
      const wrapper = mountPage(pinia)
      try {
        await flushPromises()
        expect(auth.clearSession()).toBe(true)
        expect(auth.setSession(replacement)).toBe(true)
        await flushPromises()
        expect(wrapper.text()).toContain('阳光幼儿园')
        clickButton(wrapper, '管理双端')
        await flushPromises()
        expect(platform.get).not.toHaveBeenCalled()
      } finally {
        wrapper.unmount()
      }
    })
  })

  it('核验前拦截原因中的敏感资料，保留正常的工单号、版本及轮换说明', async () => {
    const wrapper = await openPair(registered)
    clickButton(wrapper, '核验老师端')
    await flushPromises()
    const reason = wrapper.get('input[aria-label="操作原因"]')
    platform.post.mockRejectedValue({ status: 422 })
    for (const text of [
      '凭据：dummy', 'Ｔｏｋｅｎ：dummy', '登录码=dummy', 'api\u200b_key=dummy', '访问 weixin.qq.com',
      '号码１３８-００００-００００', '身份 110000 20000101 000X', endpoint.app_id,
    ]) {
      await reason.setValue(text)
      clickButton(wrapper, '确认核验老师端')
      await flushPromises()
      expect(platform.post).not.toHaveBeenCalled()
      expect(wrapper.get('[role="alert"]').text()).toContain('操作原因')
    }
    const valid = '凭据轮换，工单 20261228，老师端 1.2.0'
    await reason.setValue(valid)
    clickButton(wrapper, '确认核验老师端')
    await flushPromises()
    expect(platform.post).toHaveBeenCalledTimes(1)
    expect(platform.post.mock.calls[0][1].reason).toBe(valid)
  })

  it.each([
    ['核验老师端', registered, { action: 'verify', role: 'teacher' }],
    ['停用家长端', { ...ready, business_open: true }, { action: 'suspend', role: 'parent' }],
    ['恢复老师端', { ...ready, teacher: { ...ready.teacher, suspended: true } }, { action: 'resume', role: 'teacher' }],
    ['开放业务', ready, { action: 'open' }],
    ['关闭业务', { ...ready, business_open: true }, { action: 'close' }],
    ['回退老师端', ready, { action: 'rollback', role: 'teacher', release_version: 'v1.0' }],
  ] as const)('%s 只提交目标字段及本次修订号，不自动重复发送', async (label, state, action) => {
    const wrapper = await openPair(state)
    const business_open = action.action === 'open' ? true : action.action === 'close' ? false : state.business_open
    const result: PairDetails = {
      ...state, revision: state.revision + 1, business_open,
      teacher: {
        ...state.teacher,
        ...(action.action === 'verify' ? { verified: true, verified_at: verified.verified_at } : {}),
        ...(action.action === 'resume' ? { suspended: false } : {}),
        ...(action.action === 'rollback' ? { release_version: action.release_version } : {}),
      },
      parent: { ...state.parent, suspended: action.action === 'suspend' },
    }
    platform.post.mockResolvedValue(result)
    clickButton(wrapper, label)
    await flushPromises()
    expect(wrapper.text()).toContain('阳光幼儿园')
    expect(wrapper.find('input[aria-label="实际发行版本"]').exists()).toBe(false)
    await writeReason(wrapper)
    clickButton(wrapper, '确认' + label)
    await flushPromises()
    expect(platform.post).toHaveBeenCalledTimes(1)
    expect(platform.post).toHaveBeenCalledWith(pairURL + '/actions', {
      revision: state.revision, reason: '核实本园变更', ...action,
    }, { noPlatformAuthReplay: true })
    expect(wrapper.get('[role="status"]').text()).toContain(label + '成功')
  })

  it('版本只接受发行清单索引，无本端旧版时不提供自由填写回退', async () => {
    const wrapper = await openPair(ready)
    expect(wrapper.text()).toContain('实际发行版本' + verified.release_version)
    expect(wrapper.text()).toContain('可回退版本' + ready.teacher.rollback_version)
    expect(wrapper.text()).toContain('可回退版本无')
    expect(wrapper.text()).toContain('check-26')
    expect(wrapper.text()).toContain('winter-1')
    expect(wrapper.text()).toContain(verified.build_sha256)
    expect(wrapper.text()).not.toContain('回退家长端')
    platform.post.mockResolvedValue({ ...ready, revision: 6, parent: { ...ready.parent, release_version: 'v1.2_test-2' } })
    clickButton(wrapper, '登记家长端版本')
    await flushPromises()
    await writeReason(wrapper)
    const input = wrapper.get('input[aria-label="实际发行版本"]')
    for (const bad of ['https://invalid.example/', 'v1..2', 'v1.', '.x', 'v1.1']) {
      await input.setValue(bad)
      clickButton(wrapper, '确认登记家长端版本')
      await flushPromises()
      expect(platform.post).not.toHaveBeenCalled()
    }
    await input.setValue('v1.2_test-2')
    clickButton(wrapper, '确认登记家长端版本')
    await flushPromises()
    expect(platform.post.mock.calls[0][1]).toEqual({
      revision: 5, reason: '核实本园变更', role: 'parent', action: 'release', release_version: 'v1.2_test-2',
    })
  })

  it.each(['核验老师端', '恢复老师端'])('%s 返回 503 后按刷新结果提示更换已作废凭据，不重发', async (label) => {
    const before = { ...ready, business_open: true, teacher: { ...ready.teacher, suspended: label === '恢复老师端' } }
    const wrapper = await openPair(before)
    platform.post.mockRejectedValue({ status: 503, message: 'dummy-sensitive-debug' })
    platform.get.mockResolvedValue({
      ...before, revision: 6, teacher: { ...before.teacher, verified: false, verified_at: null },
    })
    clickButton(wrapper, label)
    await flushPromises()
    await writeReason(wrapper)
    clickButton(wrapper, '确认' + label)
    await flushPromises()
    expect(platform.post).toHaveBeenCalledTimes(1)
    expect(platform.get).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('修订号 6')
    expect(wrapper.text()).toContain('已开放')
    expect(wrapper.findAll('section').map(section => section.text())).toEqual(expect.arrayContaining([
      expect.stringMatching(/老师端.*待核验.*暂无/), expect.stringMatching(/家长端.*已核验/),
    ]))
    expect(wrapper.text()).not.toContain('dummy-sensitive-debug')
    expect(wrapper.get('[role="alert"]').text()).toMatch(/老师端.*旧授权.*更高版本/)
    clickButton(wrapper, label)
    await flushPromises()
    expect(wrapper.text()).toContain('更高版本')
    expect(wrapper.get<HTMLInputElement>('input[aria-label="操作原因"]').element.value).toBe('')
  })

  it.each([502, 503])('核验失败 %s 且刷新失败时不保留旧状态，手动刷新后不误判凭据作废', async (status) => {
    const wrapper = await openPair(ready)
    platform.post.mockRejectedValue({ status })
    platform.get.mockRejectedValueOnce(new Error('dummy-sensitive-debug'))
    clickButton(wrapper, '核验老师端')
    await flushPromises()
    await writeReason(wrapper)
    clickButton(wrapper, '确认核验老师端')
    await flushPromises()
    expect(wrapper.text()).toContain('请刷新重试')
    expect(wrapper.text()).not.toContain('核验老师端')
    clickButton(wrapper, '刷新状态')
    await flushPromises()
    expect(platform.post).toHaveBeenCalledTimes(1)
    expect(platform.get).toHaveBeenCalledTimes(3)
    expect(wrapper.text()).toContain('修订号 5')
    expect(wrapper.text()).not.toContain('旧授权')
  })

  it.each([409, 502, 503, undefined])('写入失败 %s 只刷新一次，清空表单且不回显底层异常', async (status) => {
    const wrapper = await openPair(ready)
    platform.post.mockRejectedValue(Object.assign(new Error('dummy-sensitive-debug'), { status }))
    platform.get.mockResolvedValue({ ...ready, revision: 10, business_open: true })
    clickButton(wrapper, '开放业务')
    await flushPromises()
    await writeReason(wrapper)
    clickButton(wrapper, '确认开放业务')
    await flushPromises()
    expect(platform.post).toHaveBeenCalledTimes(1)
    expect(platform.get).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('修订号 10')
    expect(wrapper.text()).toContain('关闭业务')
    expect(wrapper.text()).not.toContain('dummy-sensitive-debug')
    expect(wrapper.find('input[aria-label="操作原因"]').exists()).toBe(false)
  })

  it('手动刷新双端时同时刷新园所状态', async () => {
    const wrapper = await openPair(ready)
    listKindergartens.mockResolvedValueOnce({ list: [{ ...listRow, app_channel: 'dedicated', status: 'suspended' }], total: 1 })
    clickButton(wrapper, '刷新状态')
    await flushPromises()
    expect(listKindergartens).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).not.toMatch(/开放业务|停用老师端/)
    expect(wrapper.text()).toContain('园所已停用，仅可查看登记信息')
  })

  it('写入被拒后等待园所状态期间不得继续提交', async () => {
    const wrapper = await openPair(ready)
    platform.post.mockRejectedValue({ status: 403 })
    let finish!: () => void
    listKindergartens.mockReturnValueOnce(new Promise(resolve => {
      finish = () => resolve({ list: [{ ...listRow, app_channel: 'dedicated' }], total: 1 })
    }))
    clickButton(wrapper, '开放业务')
    await flushPromises()
    await writeReason(wrapper)
    clickButton(wrapper, '确认开放业务')
    await flushPromises()
    expect(listKindergartens).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).not.toMatch(/开放业务|停用老师端/)
    finish()
    await flushPromises()
    expect(wrapper.text()).toContain('开放业务')
  })

  it.each(['suspended', 'shared', 'missing', 'error'])('写入被拒后必须用最新园所范围约束后续管理 %s', async mode => {
    const wrapper = await openPair(ready)
    platform.post.mockRejectedValue({ status: 403 })
    if (mode === 'error') listKindergartens.mockRejectedValueOnce(new Error('dummy-raw'))
    else listKindergartens.mockResolvedValueOnce({
      list: mode === 'missing' ? [] : [{ ...listRow, status: mode === 'suspended' ? 'suspended' : 'active',
        app_channel: mode === 'shared' ? 'shared' : 'dedicated' }], total: 1,
    })
    clickButton(wrapper, '开放业务')
    await flushPromises()
    await writeReason(wrapper)
    clickButton(wrapper, '确认开放业务')
    await flushPromises()
    expect(listKindergartens).toHaveBeenCalledTimes(2)
    expect(platform.post).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).not.toMatch(/开放业务|停用老师端|dummy-raw/)
    if (mode === 'suspended') expect(wrapper.text()).toContain('园所已停用，仅可查看登记信息')
    else expect(wrapper.text()).not.toContain('修订号')
  })

  it.each(['forbidden', 'unchanged'] as const)('服务拒绝开放或回包未开放时不得提示成功 %s', async mode => {
    const wrapper = await openPair(ready)
    if (mode === 'forbidden') platform.post.mockRejectedValue({ status: 403 })
    else platform.post.mockResolvedValue({ ...ready, revision: ready.revision + 1 })
    clickButton(wrapper, '开放业务')
    await flushPromises()
    await writeReason(wrapper)
    clickButton(wrapper, '确认开放业务')
    await flushPromises()
    expect(platform.post).toHaveBeenCalledTimes(1)
    expect(platform.get).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('未开放')
    expect(wrapper.text()).not.toContain('开放业务成功')
    expect(wrapper.text()).toContain(mode === 'forbidden' ? '未允许这项操作' : '未能确认操作结果')
  })

  it.each([
    ['停用老师端', ready],
    ['恢复老师端', { ...ready, teacher: { ...ready.teacher, suspended: true } }],
    ['核验老师端', registered],
    ['回退老师端', ready],
  ] as const)('%s 仅修订号推进但目标端未变更时必须重读，不报告成功', async (label, state) => {
    const wrapper = await openPair(state)
    platform.post.mockResolvedValue({ ...state, revision: state.revision + 1 })
    clickButton(wrapper, label)
    await flushPromises()
    await writeReason(wrapper)
    clickButton(wrapper, '确认' + label)
    await flushPromises()
    expect(platform.get).toHaveBeenCalledTimes(2)
    expect(platform.post).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).not.toContain(label + '成功')
    expect(wrapper.text()).toContain('未能确认操作结果')
  })
})

describe('平台园所页的入口码交付', () => {
  it('新园可明确选择专属双端，成功后提示尚未开放。共享园不提供配对操作', async () => {
    listKindergartens.mockResolvedValue({ list: [
      { ...listRow, app_channel: 'shared' },
      { ...listRow, id: 21, app_channel: 'dedicated', pair_registered: true, business_open: false },
    ], total: 2 })
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.text()).toContain('已登记')
    expect(wrapper.text()).toContain('未开放')
    expect(wrapper.findAll('button').filter(b => b.text() === '管理双端')).toHaveLength(1)
    await openAndSubmitCreate(wrapper, true)
    expect(onboardKindergarten).toHaveBeenCalledWith({
      app_channel: 'dedicated', name: '审计园-ENTRY', principal: '王园长', phone: onboardResult.admin_phone,
      address: '', admin_password: PASSWORD,
    })
    expect(findDialogByTitle(wrapper, '开通成功').text()).toContain('尚未开放')
  })

  it('专属开园异常不显示未知错误原文或初始口令，取消时清除口令', async () => {
    onboardKindergarten.mockRejectedValueOnce(Object.assign(new Error('dummy-sensitive-debug'), { status: 503 }))
    const wrapper = mountPage()
    await flushPromises()
    await openAndSubmitCreate(wrapper, true)
    expect(message.error).toHaveBeenCalledOnce()
    expect(String(message.error.mock.calls[0][0])).not.toContain('dummy-sensitive-debug')
    clickButton(wrapper, '取消')
    await flushPromises()
    const passwordInput = wrapper.findAllComponents({ name: 'ElInput' }).find(c => c.props('placeholder') === '含大写、小写与数字，至少 8 位')
    expect(passwordInput?.props('modelValue')).toBe('')
  })

  it('开通成功后持久弹窗展示园所 ID 与入口码，不回显口令并清空表单', async () => {
    const wrapper = mountPage()
    await flushPromises()
    await openAndSubmitCreate(wrapper)

    // toast 只保留一句「已开通」，入口码靠弹窗交付。
    expect(message.success).toHaveBeenCalledWith('已开通')
    expect(onboardKindergarten).toHaveBeenCalledWith(expect.objectContaining({ app_channel: 'shared' }))

    const text = pageText(wrapper)
    expect(text).toContain('家长入口码')
    expect(text).toContain('21')
    expect(text).toContain('园长')
    expect(text).not.toContain(PASSWORD)
    // 码本身在只读输入框里（可选中），不在 textContent 中。
    const codeInput = findDialogByTitle(wrapper, '开通成功').find('input').element as HTMLInputElement
    expect(codeInput.value).toBe('ab12cd34ef')
    for (const call of message.success.mock.calls) {
      expect(String(call[0])).not.toContain(PASSWORD)
    }

    // 表单已清空（含初始口令）；不要靠重新打开弹窗兜底。
    const passwordInput = wrapper
      .findAllComponents({ name: 'ElInput' })
      .find((c) => c.props('placeholder') === '含大写、小写与数字，至少 8 位')
    expect(passwordInput?.props('modelValue')).toBe('')
  })

  it('成功弹窗超过 5 秒仍在，直到显式关闭', async () => {
    const wrapper = mountPage()
    await flushPromises()
    await openAndSubmitCreate(wrapper)

    const successDialog = findDialogByTitle(wrapper, '开通成功')
    expect(successDialog.props('modelValue')).toBe(true)

    vi.useFakeTimers()
    vi.advanceTimersByTime(6000)
    expect(successDialog.props('modelValue')).toBe(true)
    vi.useRealTimers()

    clickButton(wrapper, '关闭')
    await flushPromises()
    expect(successDialog.props('modelValue')).toBe(false)
  })

  it('复制按钮写入精确入口码并给出已复制提示', async () => {
    const writeText = stubClipboardSuccess()
    const wrapper = mountPage()
    await flushPromises()
    await openAndSubmitCreate(wrapper)

    clickButton(wrapper, '复制')
    await flushPromises()

    expect(writeText).toHaveBeenCalledTimes(1)
    expect(writeText).toHaveBeenCalledWith('ab12cd34ef')
    expect(pageText(wrapper)).toContain('已复制')
  })

  it('剪贴板不可用时降级为可手动选中的只读码并提示', async () => {
    const wrapper = mountPage()
    await flushPromises()
    await openAndSubmitCreate(wrapper)

    clickButton(wrapper, '复制')
    await flushPromises()

    expect(message.warning).toHaveBeenCalled()
    expect(pageText(wrapper)).toContain('手动选中')

    const input = findDialogByTitle(wrapper, '开通成功').find('input').element as HTMLInputElement
    expect(input.readOnly).toBe(true)
    expect(input.value).toBe('ab12cd34ef')
  })

  it('详情抽屉显示入口码并可复制', async () => {
    const writeText = stubClipboardSuccess()
    const wrapper = mountPage()
    await flushPromises()

    clickButton(wrapper, '详情')
    await flushPromises()

    const text = pageText(wrapper)
    expect(text).toContain('家长入口码')
    const codeInput = wrapper.find('.el-drawer input').element as HTMLInputElement
    expect(codeInput.value).toBe('ab12cd34ef')

    clickButton(wrapper, '复制')
    await flushPromises()

    expect(writeText).toHaveBeenCalledWith('ab12cd34ef')
  })

  it('详情抽屉空码显示未生成且复制禁用', async () => {
    getKindergarten.mockResolvedValue({ ...detailResponse, public_code: '   ' })
    const wrapper = mountPage()
    await flushPromises()

    clickButton(wrapper, '详情')
    await flushPromises()

    expect(pageText(wrapper)).toContain('家长入口码')
    const codeInput = wrapper.find('.el-drawer input').element as HTMLInputElement
    expect(codeInput.value).toBe('未生成')

    const copyButton = wrapper
      .findAll('.el-drawer button')
      .find((b) => b.text().trim() === '复制')
    expect(copyButton).toBeTruthy()
    expect((copyButton?.element as HTMLButtonElement).disabled).toBe(true)
  })

  it('列表不新增入口码列，也不渲染入口码', async () => {
    listKindergartens.mockResolvedValue({
      list: [{ ...listRow, public_code: 'listonly99' }],
      total: 1,
      page: 1,
      page_size: 20,
    })
    const wrapper = mountPage()
    await flushPromises()

    const headers = wrapper.findAll('th').map((th) => th.text())
    expect(headers.join('|')).not.toContain('入口码')
    expect(wrapper.text()).not.toContain('listonly99')
  })

  it('弹窗与抽屉使用移动宽度上限', async () => {
    const wrapper = mountPage()
    await flushPromises()
    await openAndSubmitCreate(wrapper)

    expect(findDialogByTitle(wrapper, '开通园所').props('width')).toBe('min(480px, 92vw)')
    expect(findDialogByTitle(wrapper, '开通成功').props('width')).toBe('min(480px, 92vw)')

    clickButton(wrapper, '查看该园详情')
    await flushPromises()
    expect(wrapper.findComponent({ name: 'ElDrawer' }).props('size')).toBe('min(520px, 92vw)')
  })
})
