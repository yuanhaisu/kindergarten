import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { computed, nextTick, onMounted, ref, type Ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import ElementPlus, { ElDatePicker } from 'element-plus'
import { createPinia, setActivePinia } from 'pinia'
import Pickup from '../../pages/pickup/index.vue'
import StatCard from '../../components/common/StatCard.vue'
import { usePagination } from '../../composables/usePagination'
import { usePermissionStore } from '../../stores/permission'

const { getPickupAbnormal, getPickupOverview, getPickupOverdue, notifyPickupOverdue } = vi.hoisted(() => ({
  getPickupAbnormal: vi.fn(async () => ({ list: [], total: 0 })),
  getPickupOverview: vi.fn(),
  getPickupOverdue: vi.fn(),
  notifyPickupOverdue: vi.fn(),
}))

vi.mock('~/api/pickup', () => ({
  getPickupOverdue,
  notifyPickupOverdue,
  getPickupOverview,
  getPickupRecords: async () => ({ list: [], total: 0 }),
  getPickupAbnormal,
  getAuthorizedPersons: async () => ({ list: [], total: 0 }),
  auditPickupAuthorizedPerson: vi.fn(),
}))

const today = '2027-01-02'

function overview(overdue_count: number) {
  return { arrived: 15, picked_up: 6, not_picked_up: 9, abnormal_count: 0, overdue_not_picked: overdue_count }
}

function roster(count: number, first = 1, date = today) {
  return {
    date,
    overdue_total: count,
    by_class: [{
      class_id: 1,
      class_name: '测试班',
      overdue_count: count,
      students: Array.from({ length: count }, (_, index) => ({
        student_id: first + index,
        name: '学生 ' + (first + index),
        pickup_deadline: '16:00',
        arrive_time: '08:30',
      })),
    }],
  }
}

const show = () => mount(Pickup, {
  global: {
    plugins: [ElementPlus],
    components: { StatCard },
    stubs: { DataTable: true },
  },
})
const rows = (wrapper: ReturnType<typeof show>) =>
  wrapper.findAll('#pane-overdue .el-table__body tbody tr')
const overviewOverdueCount = (wrapper: ReturnType<typeof show>) =>
  wrapper.findAllComponents(StatCard).find(card => card.props('title') === '超时未接')?.props('value')

let permissions: ReturnType<typeof usePermissionStore>
const auth = ref({ sessionVersion: 0, user: { id: 1 } })
const confirm = vi.fn()
const fetchProfile = vi.fn<() => Promise<void>>()
const messageSuccess = vi.fn()
const messageError = vi.fn()
const messageWarning = vi.fn()
let wrapper: ReturnType<typeof show> | undefined

beforeEach(() => {
  getPickupOverdue.mockReset()
  getPickupOverview.mockReset().mockResolvedValue(overview(0))
  getPickupAbnormal.mockClear()
  vi.setSystemTime(new Date('2027-01-01T18:00:00Z'))
  notifyPickupOverdue.mockReset().mockImplementation(async ({ student_id }) => ({
    student_id,
    notified: true,
    sent_count: 1,
  }))
  confirm.mockReset().mockResolvedValue('confirm')
  fetchProfile.mockReset().mockResolvedValue(undefined)
  messageSuccess.mockReset()
  messageError.mockReset()
  messageWarning.mockReset()
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('onMounted', onMounted)
  vi.stubGlobal('useRoute', () => ({ query: { tab: 'overdue' } }))
  vi.stubGlobal('usePagination', usePagination)
  const appState = new Map<string, Ref<unknown>>()
  vi.stubGlobal('useState', <T>(key: string, init: () => T) => {
    if (!appState.has(key)) appState.set(key, ref(init()))
    return appState.get(key) as Ref<T>
  })
  setActivePinia(createPinia())
  permissions = usePermissionStore()
  permissions.setCodes(['pickup:view', 'pickup:manage'])
  auth.value = { sessionVersion: 0, user: { id: 1 } }
  vi.stubGlobal('usePermission', () => ({ can: permissions.can }))
  vi.stubGlobal('usePermissionStore', () => permissions)
  vi.stubGlobal('useAuthStore', () => ({
    get sessionVersion() { return auth.value.sessionVersion },
    get user() { return auth.value.user },
    ownsSession: (version = auth.value.sessionVersion) => version === auth.value.sessionVersion,
    fetchProfile,
  }))
  vi.stubGlobal('ElMessage', { error: messageError, warning: messageWarning, success: messageSuccess })
  vi.stubGlobal('ElMessageBox', { confirm })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

async function selectDate(wrapper: ReturnType<typeof show>, date: string) {
  const field = wrapper.getComponent(ElDatePicker)
  field.vm.$emit('update:modelValue', date)
  await nextTick()
  field.vm.$emit('change', date)
  await nextTick()
}

async function clearDate(wrapper: ReturnType<typeof show>) {
  const field = wrapper.getComponent(ElDatePicker)
  await field.get('.el-date-editor').trigger('mouseenter')
  await field.get('.clear-icon').trigger('click')
  await flushPromises()
}

it('清空历史日期后查看北京时间当天，并可再次选择历史日期', async () => {
  const historicalDay = '2027-01-01'
  getPickupOverdue
    .mockResolvedValueOnce(roster(1))
    .mockResolvedValueOnce(roster(1, 2, historicalDay))
    .mockResolvedValueOnce(roster(1, 3))
    .mockResolvedValueOnce(roster(1, 4, historicalDay))
  wrapper = show()
  await flushPromises()
  await selectDate(wrapper, historicalDay)
  await flushPromises()

  await clearDate(wrapper)
  expect(getPickupOverdue).toHaveBeenLastCalledWith({ date: today })
  expect(rows(wrapper)[0].get('td').text()).toBe('学生 3')
  expect(rows(wrapper)[0].get('button').attributes()).not.toHaveProperty('disabled')
  expect(wrapper.get('#pane-overdue').text()).toContain(`北京时间 ${today}`)
  expect((wrapper.getComponent(ElDatePicker).get('input').element as HTMLInputElement).value).toBe('')

  await selectDate(wrapper, historicalDay)
  await flushPromises()
  expect(getPickupOverdue).toHaveBeenLastCalledWith({ date: historicalDay })
  expect(rows(wrapper)[0].get('td').text()).toBe('学生 4')
  expect(rows(wrapper)[0].get('button').attributes()).toHaveProperty('disabled')
})

it('日期选择器清空后，异常记录仍可查询所有日期', async () => {
  getPickupOverdue.mockResolvedValue(roster(1))
  wrapper = show()
  await flushPromises()
  await clearDate(wrapper)
  await wrapper.get('#tab-abnormal').trigger('click')
  await flushPromises()

  expect(getPickupAbnormal).toHaveBeenLastCalledWith(expect.objectContaining({ date: null }))
  expect((wrapper.getComponent(ElDatePicker).get('input').element as HTMLInputElement).value).toBe('')
})

it('同日两次清空均刷新并使之前的提醒确认失效', async () => {
  getPickupOverdue.mockResolvedValue(roster(1))
  wrapper = show()
  await flushPromises()

  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) {
      await selectDate(wrapper, today)
      await flushPromises()
    }
    let resolveConfirm!: (value: string) => void
    confirm.mockReturnValueOnce(new Promise<string>(resolve => { resolveConfirm = resolve }))
    await rows(wrapper)[0].get('button').trigger('click')
    expect(confirm).toHaveBeenCalledTimes(attempt + 1)
    const beforeClear = getPickupOverdue.mock.calls.length

    await clearDate(wrapper)
    resolveConfirm('confirm')
    await flushPromises()

    expect(getPickupOverdue).toHaveBeenCalledTimes(beforeClear + 1)
    expect(getPickupOverdue).toHaveBeenLastCalledWith({ date: today })
    expect(rows(wrapper)[0].get('td').text()).toBe('学生 1')
    expect(notifyPickupOverdue).not.toHaveBeenCalled()
  }
  expect(messageWarning).toHaveBeenCalledTimes(2)
})

it('pages through the full snapshot and keeps reminder scope on the last page', async () => {
  getPickupOverdue.mockResolvedValue(roster(65))
  wrapper = show()
  await flushPromises()
  const pageNames = () => rows(wrapper!).map(row => row.get('td').text())
  const seen = pageNames()
  expect(seen).toHaveLength(30)
  await wrapper.get('#pane-overdue .btn-next').trigger('click')
  seen.push(...pageNames())
  await wrapper.get('#pane-overdue .btn-next').trigger('click')
  seen.push(...pageNames())
  expect(seen).toEqual(Array.from({ length: 65 }, (_, index) => '学生 ' + (index + 1)))
  expect(pageNames()).toHaveLength(5)
  expect(getPickupOverdue).toHaveBeenCalledTimes(1)
  expect(wrapper.get('#pane-overdue').text()).toContain('测试班：65人')

  await rows(wrapper).at(-1)!.get('button').trigger('click')
  await wrapper.get('#pane-overdue .mb-3 button').trigger('click')
  await flushPromises()
  expect(wrapper.get('#pane-overdue .mb-3 button').attributes()).toHaveProperty('disabled')
  expect(wrapper.get('#pane-overdue').text()).toContain('暂不支持批量通知')
  expect(confirm).toHaveBeenCalledOnce()
  expect(confirm.mock.calls[0][0]).toContain('学生 65')
  expect(notifyPickupOverdue.mock.calls).toEqual([[{ student_id: 65 }]])
})

it('resets on date change and ignores a late failure for the previous request', async () => {
  getPickupOverdue.mockResolvedValue(roster(65))
  wrapper = show()
  await flushPromises()
  await wrapper.get('#pane-overdue .btn-next').trigger('click')
  let confirmOldRoster: (value: string) => void = () => {}
  confirm.mockReturnValueOnce(new Promise<string>(resolve => { confirmOldRoster = resolve }))
  const allButton = wrapper.get('#pane-overdue .mb-3 button')
  await rows(wrapper)[0].get('button').trigger('click')
  expect(confirm).toHaveBeenCalledOnce()

  let rejectOlder: (error: Error) => void = () => {}
  getPickupOverdue.mockReturnValueOnce(new Promise((_, reject) => { rejectOlder = reject }))
  getPickupOverdue.mockResolvedValueOnce(roster(31, 100, '2026-12-31'))

  await selectDate(wrapper, '2026-12-30')
  expect(allButton.attributes()).toHaveProperty('disabled')
  expect(rows(wrapper)[0].get('button').attributes()).toHaveProperty('disabled')
  expect(wrapper.get('#pane-overdue').text()).not.toContain('共 65 人滞留')
  await selectDate(wrapper, '2026-12-31')
  await flushPromises()
  expect(getPickupOverdue.mock.calls.slice(-2)).toEqual([
    [{ date: '2026-12-30' }],
    [{ date: '2026-12-31' }],
  ])
  expect(rows(wrapper)[0].get('td').text()).toBe('学生 100')
  expect(rows(wrapper)).toHaveLength(30)
  rejectOlder(new Error('旧日期读取失败'))
  await flushPromises()
  expect(rows(wrapper)[0].get('td').text()).toBe('学生 100')
  expect(messageError).not.toHaveBeenCalled()
  confirmOldRoster('confirm')
  await flushPromises()
  expect(notifyPickupOverdue).not.toHaveBeenCalled()
  expect(messageWarning).toHaveBeenCalledWith('滞留名单已更新，请重新确认。')
})

it('清空当日日期刷新后，原末页不存在时停在最新有效页', async () => {
  getPickupOverdue.mockResolvedValueOnce(roster(65)).mockResolvedValueOnce(roster(40))
  wrapper = show()
  await flushPromises()
  await wrapper.get('#pane-overdue .btn-next').trigger('click')
  await wrapper.get('#pane-overdue .btn-next').trigger('click')
  expect(rows(wrapper)[0].get('td').text()).toBe('学生 61')

  await clearDate(wrapper)
  expect(getPickupOverdue.mock.calls).toEqual([[{ date: today }], [{ date: today }]])
  expect(rows(wrapper)[0].get('td').text()).toBe('学生 31')
  expect(rows(wrapper)).toHaveLength(10)
})

it('日期留空时跨北京时间零点，新名单从第一页开始', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(new Date('2027-01-02T15:59:59Z'))
  const nextDay = '2027-01-03'
  getPickupOverdue.mockResolvedValueOnce(roster(65)).mockResolvedValueOnce(roster(65))
    .mockResolvedValueOnce(roster(65, 101, nextDay))
  wrapper = show()
  await flushPromises()
  await clearDate(wrapper)
  await wrapper.get('#pane-overdue .btn-next').trigger('click')
  expect(rows(wrapper)[0].get('td').text()).toBe('学生 31')

  await vi.advanceTimersByTimeAsync(1000)
  await flushPromises()
  expect(getPickupOverdue.mock.calls).toEqual([[{ date: today }], [{ date: today }], [{ date: nextDay }]])
  expect(rows(wrapper)[0].get('td').text()).toBe('学生 101')
  expect(rows(wrapper)).toHaveLength(30)
})


it('以实际站内提醒条数提示，零写入后可以重试', async () => {
  getPickupOverdue.mockResolvedValue(roster(1))
  notifyPickupOverdue
    .mockResolvedValueOnce({ student_id: 1, notified: false, sent_count: 0 })
    .mockResolvedValueOnce({ student_id: 1, notified: true, sent_count: 2 })
  wrapper = show()
  await flushPromises()

  const notify = rows(wrapper)[0].get('button')
  await notify.trigger('click')
  await flushPromises()
  expect(messageSuccess).not.toHaveBeenCalled()
  expect(messageWarning).toHaveBeenCalledWith('本次未发送站内提醒，可以重试。')
  expect(notify.attributes()).not.toHaveProperty('disabled')

  await notify.trigger('click')
  await flushPromises()
  expect(notifyPickupOverdue).toHaveBeenCalledTimes(2)
  expect(messageSuccess).toHaveBeenCalledOnce()
  expect(messageSuccess).toHaveBeenCalledWith('已向 学生 1 的家长发送 2 条站内提醒')
})

it.each([
  ['成功标记与零计数矛盾', { student_id: 1, notified: true, sent_count: 0 }],
  ['失败标记与非零计数矛盾', { student_id: 1, notified: false, sent_count: 2 }],
  ['收到错误学生的标识', { student_id: 2, notified: true, sent_count: 2 }],
  ['没有学生标识', { notified: true, sent_count: 2 }],
  ['收到负数计数', { student_id: 1, notified: true, sent_count: -1 }],
  ['收到小数计数', { student_id: 1, notified: true, sent_count: 1.5 }],
  ['收到非数字计数', { student_id: 1, notified: true, sent_count: '2' }],
  ['缺少计数', { student_id: 1, notified: true }],
  ['收到非布尔成功标记', { student_id: 1, notified: 1, sent_count: 2 }],
  ['收到空响应', null],
])('滞留提醒%s，告知先核对且可重试', async (_, result) => {
  getPickupOverdue.mockResolvedValue(roster(1))
  notifyPickupOverdue.mockResolvedValueOnce(result)
  wrapper = show()
  await flushPromises()

  const notify = rows(wrapper)[0].get('button')
  await notify.trigger('click')
  await flushPromises()
  expect(messageSuccess).not.toHaveBeenCalled()
  expect(messageError).toHaveBeenCalledWith('提醒结果不明确，请核对站内消息后重试。')
  expect(notify.attributes()).not.toHaveProperty('disabled')
})

it('通知请求失败时提示先核对，再允许重试', async () => {
  getPickupOverdue.mockResolvedValue(roster(1))
  notifyPickupOverdue.mockRejectedValueOnce(new Error('系统繁忙'))
  wrapper = show()
  await flushPromises()

  const notify = rows(wrapper)[0].get('button')
  await notify.trigger('click')
  await flushPromises()
  expect(messageSuccess).not.toHaveBeenCalled()
  expect(messageError).toHaveBeenCalledWith('系统繁忙，请核对站内消息后重试。')
  expect(notify.attributes()).not.toHaveProperty('disabled')
})


it.each(['2027-01-01', '2027-01-03'])('所选日期 %s 的名单仅供查看', async (day) => {
  getPickupOverdue.mockResolvedValueOnce(roster(1)).mockResolvedValueOnce(roster(1, 2, day))
  wrapper = show()
  await flushPromises()
  expect(getPickupOverdue).toHaveBeenCalledWith({ date: today })
  await selectDate(wrapper, day)
  await flushPromises()

  expect(rows(wrapper)[0].get('td').text()).toBe('学生 2')
  expect(wrapper.get('#pane-overdue').text()).toContain('仅可提醒北京时间当日的滞留名单')
  const button = rows(wrapper)[0].get('button')
  expect(button.attributes()).toHaveProperty('disabled')
  await button.trigger('click')
  expect(confirm).not.toHaveBeenCalled()
  expect(notifyPickupOverdue).not.toHaveBeenCalled()
})

it('滞留名单的返回日期不匹配时不给旧名单开放提醒', async () => {
  getPickupOverdue.mockResolvedValue(roster(1, 1, '2027-01-01'))
  wrapper = show()
  await flushPromises()

  expect(rows(wrapper)).toHaveLength(0)
  expect(messageError).toHaveBeenCalledWith('滞留名单日期与所选日期不一致，请重新加载。')
  expect(notifyPickupOverdue).not.toHaveBeenCalled()
})

it.each(['网络故障', '日期不符'])('滞留名单%s时显示读取失败，重试成功后才显示人数', async issue => {
  if (issue === '网络故障') getPickupOverdue.mockRejectedValueOnce(new Error('网络故障'))
  else getPickupOverdue.mockResolvedValueOnce(roster(1, 1, '2027-01-01'))
  getPickupOverdue.mockResolvedValueOnce(roster(0))
  wrapper = show()
  await flushPromises()

  const pane = wrapper.get('#pane-overdue')
  expect(pane.text()).not.toContain('共 0 人滞留')
  expect(pane.text()).toContain('滞留名单加载失败')
  const retry = pane.findAll('button').find(button => button.text() === '重试')
  expect(retry).toBeDefined()
  await retry!.trigger('click')
  await flushPromises()

  expect(getPickupOverdue.mock.calls).toEqual([[{ date: today }], [{ date: today }]])
  expect(pane.text()).toContain('共 0 人滞留')
  expect(pane.text()).not.toContain('滞留名单加载失败')
})

it('滞留提醒确认和请求在途时，重复点击只提交一次', async () => {
  getPickupOverdue.mockResolvedValue(roster(2))
  let resolveConfirm!: (value: string) => void
  let resolveRequest!: (value: object) => void
  confirm.mockReturnValueOnce(new Promise<string>(resolve => { resolveConfirm = resolve }))
  notifyPickupOverdue.mockReturnValueOnce(new Promise(resolve => { resolveRequest = resolve }))
  wrapper = show()
  await flushPromises()

  const [first, second] = rows(wrapper).map(row => row.get('button'))
  await Promise.all([first.trigger('click'), first.trigger('click'), second.trigger('click')])
  expect(confirm).toHaveBeenCalledOnce()
  expect(notifyPickupOverdue).not.toHaveBeenCalled()
  resolveConfirm('confirm')
  await flushPromises()
  expect(first.attributes()).toHaveProperty('disabled')
  await first.trigger('click')
  await second.trigger('click')
  expect(notifyPickupOverdue.mock.calls).toEqual([[{ student_id: 1 }]])

  resolveRequest({ student_id: 1, notified: true, sent_count: 1 })
  await flushPromises()
  expect(messageSuccess).toHaveBeenCalledOnce()
  expect(first.attributes()).not.toHaveProperty('disabled')
})

it.each(['成功', '失败'])('滞留提醒请求在途时离开并重开接送页，阻止重复提交且忽略旧页%s反馈', async outcome => {
  getPickupOverdue.mockResolvedValue(roster(1))
  let finishRequest!: () => void
  notifyPickupOverdue.mockReturnValueOnce(new Promise((resolve, reject) => {
    finishRequest = outcome === '成功'
      ? () => resolve({ student_id: 1, notified: true, sent_count: 1 })
      : () => reject(new Error('系统繁忙'))
  }))
  wrapper = show()
  await flushPromises()
  await rows(wrapper)[0].get('button').trigger('click')
  await flushPromises()
  expect(notifyPickupOverdue.mock.calls).toEqual([[{ student_id: 1 }]])

  wrapper.unmount()
  wrapper = show()
  await flushPromises()
  expect(getPickupOverdue.mock.calls).toEqual([[{ date: today }], [{ date: today }]])
  expect(rows(wrapper)[0].get('td').text()).toBe('学生 1')
  const button = rows(wrapper)[0].get('button')
  await button.trigger('click')
  await flushPromises()
  expect(notifyPickupOverdue.mock.calls).toEqual([[{ student_id: 1 }]])
  expect(confirm).toHaveBeenCalledOnce()
  expect(button.attributes()).toHaveProperty('disabled')

  finishRequest()
  await flushPromises()
  expect(button.attributes()).not.toHaveProperty('disabled')
  expect(messageSuccess).not.toHaveBeenCalled()
  expect(messageWarning).not.toHaveBeenCalled()
  expect(messageError).not.toHaveBeenCalled()
  await button.trigger('click')
  await flushPromises()
  expect(notifyPickupOverdue.mock.calls).toEqual([[{ student_id: 1 }], [{ student_id: 1 }]])
  expect(messageSuccess).toHaveBeenCalledOnce()
})

it('等待提醒确认时离开页面，旧确认不能提交且不锁住新页面', async () => {
  getPickupOverdue.mockResolvedValue(roster(1))
  let resolveConfirm!: (value: string) => void
  confirm.mockReturnValueOnce(new Promise<string>(resolve => { resolveConfirm = resolve }))
  wrapper = show()
  await flushPromises()
  await rows(wrapper)[0].get('button').trigger('click')
  expect(confirm).toHaveBeenCalledOnce()

  wrapper.unmount()
  wrapper = show()
  await flushPromises()
  resolveConfirm('confirm')
  await flushPromises()
  expect(notifyPickupOverdue).not.toHaveBeenCalled()
  expect(messageWarning).not.toHaveBeenCalled()
  const button = rows(wrapper)[0].get('button')
  expect(button.attributes()).not.toHaveProperty('disabled')
  await button.trigger('click')
  await flushPromises()
  expect(notifyPickupOverdue.mock.calls).toEqual([[{ student_id: 1 }]])
})

it('登录切换后可重新提醒，上一轮登录的请求完成不会解锁新请求', async () => {
  getPickupOverdue.mockResolvedValue(roster(1))
  let resolveOldRequest!: (value: object) => void
  let resolveNewRequest!: (value: object) => void
  notifyPickupOverdue
    .mockReturnValueOnce(new Promise(resolve => { resolveOldRequest = resolve }))
    .mockReturnValueOnce(new Promise(resolve => { resolveNewRequest = resolve }))
  wrapper = show()
  await flushPromises()
  await rows(wrapper)[0].get('button').trigger('click')
  await flushPromises()
  expect(notifyPickupOverdue.mock.calls).toEqual([[{ student_id: 1 }]])

  auth.value = { sessionVersion: 1, user: { id: 2 } }
  await flushPromises()
  const button = rows(wrapper)[0].get('button')
  await button.trigger('click')
  await flushPromises()
  expect(notifyPickupOverdue.mock.calls).toEqual([[{ student_id: 1 }], [{ student_id: 1 }]])
  expect(button.attributes()).toHaveProperty('disabled')

  resolveOldRequest({ student_id: 1, notified: true, sent_count: 1 })
  await flushPromises()
  expect(button.attributes()).toHaveProperty('disabled')
  await button.trigger('click')
  expect(notifyPickupOverdue).toHaveBeenCalledTimes(2)
  expect(messageSuccess).not.toHaveBeenCalled()

  resolveNewRequest({ student_id: 1, notified: true, sent_count: 2 })
  await flushPromises()
  expect(button.attributes()).not.toHaveProperty('disabled')
  expect(messageSuccess).toHaveBeenCalledExactlyOnceWith('已向 学生 1 的家长发送 2 条站内提醒')
})

it('滞留提醒取消确认时不提交，按钮可再次使用', async () => {
  getPickupOverdue.mockResolvedValue(roster(1))
  confirm.mockRejectedValueOnce('cancel')
  wrapper = show()
  await flushPromises()

  const button = rows(wrapper)[0].get('button')
  await button.trigger('click')
  await flushPromises()
  expect(fetchProfile).not.toHaveBeenCalled()
  expect(notifyPickupOverdue).not.toHaveBeenCalled()
  expect(messageError).not.toHaveBeenCalled()
  expect(button.attributes()).not.toHaveProperty('disabled')
})

it('确认后重新读取资料，服务端已收回管理权限时不提交', async () => {
  getPickupOverdue.mockResolvedValue(roster(1))
  let resolveConfirm!: (value: string) => void
  confirm.mockReturnValueOnce(new Promise<string>(resolve => { resolveConfirm = resolve }))
  fetchProfile.mockImplementationOnce(async () => { permissions.setCodes(['pickup:view']) })
  wrapper = show()
  await flushPromises()

  const button = rows(wrapper)[0].get('button')
  await button.trigger('click')
  expect(confirm).toHaveBeenCalledOnce()
  expect(fetchProfile).not.toHaveBeenCalled()
  resolveConfirm('confirm')
  await flushPromises()
  expect(notifyPickupOverdue).not.toHaveBeenCalled()
  expect(fetchProfile).toHaveBeenCalledOnce()
  expect(button.attributes()).toHaveProperty('disabled')
  expect(wrapper.get('#pane-overdue').text()).toContain('当前账号仅可查看滞留名单')
  expect(messageWarning).toHaveBeenCalledWith('接送管理权限已变更，本次提醒未发送。')
})

it('重新核对接送管理权限失败时不提交，操作员可重新确认', async () => {
  getPickupOverdue.mockResolvedValue(roster(1))
  fetchProfile.mockRejectedValueOnce(new Error('获取资料失败'))
  wrapper = show()
  await flushPromises()

  const button = rows(wrapper)[0].get('button')
  await button.trigger('click')
  await flushPromises()
  expect(notifyPickupOverdue).not.toHaveBeenCalled()
  expect(messageSuccess).not.toHaveBeenCalled()
  expect(messageError).toHaveBeenCalledWith('无法核对接送管理权限，本次提醒未发送，请重试。')
  expect(button.attributes()).not.toHaveProperty('disabled')

  await button.trigger('click')
  await flushPromises()
  expect(confirm).toHaveBeenCalledTimes(2)
  expect(fetchProfile).toHaveBeenCalledTimes(2)
  expect(notifyPickupOverdue.mock.calls).toEqual([[{ student_id: 1 }]])
})

it('核对接送管理权限期间切换登录，旧资料完成后不能发送提醒', async () => {
  getPickupOverdue.mockResolvedValueOnce(roster(1)).mockResolvedValueOnce(roster(1, 2))
  let resolveProfile!: () => void
  fetchProfile.mockReturnValueOnce(new Promise<void>(resolve => { resolveProfile = resolve }))
  wrapper = show()
  await flushPromises()
  await rows(wrapper)[0].get('button').trigger('click')
  await flushPromises()
  expect(notifyPickupOverdue).not.toHaveBeenCalled()
  expect(fetchProfile).toHaveBeenCalledOnce()

  auth.value = { sessionVersion: 1, user: { id: 2 } }
  await flushPromises()
  resolveProfile()
  await flushPromises()
  expect(notifyPickupOverdue).not.toHaveBeenCalled()
  expect(messageWarning).not.toHaveBeenCalled()
  expect(messageError).not.toHaveBeenCalled()
  expect(messageSuccess).not.toHaveBeenCalled()
  expect(rows(wrapper)[0].get('td').text()).toBe('学生 2')
  await rows(wrapper)[0].get('button').trigger('click')
  await flushPromises()
  expect(notifyPickupOverdue.mock.calls).toEqual([[{ student_id: 2 }]])
})

it('切走后返回同日新名单，旧的滞留提醒确认失效', async () => {
  getPickupOverdue
    .mockResolvedValueOnce(roster(1))
    .mockResolvedValueOnce(roster(1, 2, '2027-01-01'))
    .mockResolvedValueOnce(roster(1))
  let resolveConfirm!: (value: string) => void
  confirm.mockReturnValueOnce(new Promise<string>(resolve => { resolveConfirm = resolve }))
  wrapper = show()
  await flushPromises()
  await rows(wrapper)[0].get('button').trigger('click')
  expect(confirm).toHaveBeenCalledOnce()
  await selectDate(wrapper, '2027-01-01')
  await selectDate(wrapper, today)
  await flushPromises()
  resolveConfirm('confirm')
  await flushPromises()

  expect(notifyPickupOverdue).not.toHaveBeenCalled()
  expect(messageWarning).toHaveBeenCalledWith('滞留名单已更新，请重新确认。')
  const button = rows(wrapper)[0].get('button')
  await button.trigger('click')
  await flushPromises()
  expect(notifyPickupOverdue.mock.calls).toEqual([[{ student_id: 1 }]])
})

it.each(['成功', '失败'])('切换日期后忽略滞留提醒的迟到%s反馈', async result => {
  getPickupOverdue.mockResolvedValueOnce(roster(1)).mockResolvedValueOnce(roster(1, 2, '2027-01-01'))
  let resolveRequest!: (value: object) => void
  let rejectRequest!: (cause: Error) => void
  notifyPickupOverdue.mockReturnValueOnce(new Promise((resolve, reject) => {
    resolveRequest = resolve
    rejectRequest = reject
  }))
  wrapper = show()
  await flushPromises()
  await rows(wrapper)[0].get('button').trigger('click')
  await flushPromises()
  expect(notifyPickupOverdue).toHaveBeenCalledOnce()
  await selectDate(wrapper, '2027-01-01')
  await flushPromises()

  if (result === '成功') resolveRequest({ student_id: 1, notified: true, sent_count: 1 })
  else rejectRequest(new Error('旧名单的网络错误'))
  await flushPromises()
  expect(messageSuccess).not.toHaveBeenCalled()
  expect(messageWarning).not.toHaveBeenCalled()
  expect(messageError).not.toHaveBeenCalled()
})

it('跨过北京时间零点后，旧滞留名单变只读，迟到确认不能提交', async () => {
  const beforeMidnight = new Date('2027-01-02T15:59:59Z')
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(beforeMidnight)
  getPickupOverdue.mockResolvedValue(roster(1))
  let resolveConfirm!: (value: string) => void
  confirm.mockReturnValueOnce(new Promise<string>(resolve => { resolveConfirm = resolve }))
  wrapper = show()
  await flushPromises()
  const button = rows(wrapper)[0].get('button')
  await button.trigger('click')
  expect(confirm).toHaveBeenCalledOnce()

  // 先模拟休眠或后台恢复，真实时间跨日而页面计时回调尚未执行。
  vi.setSystemTime(new Date('2027-01-02T16:00:00Z'))
  resolveConfirm('confirm')
  await flushPromises()
  expect(notifyPickupOverdue).not.toHaveBeenCalled()

  await vi.advanceTimersByTimeAsync(1000)
  expect(wrapper.get('#pane-overdue').text()).toContain('仅可提醒北京时间当日的滞留名单')
  expect(button.attributes()).toHaveProperty('disabled')
})


it('跨日后先重读此前查看的未来名单，再开放提醒', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(new Date('2027-01-02T15:59:59Z'))
  const nextDay = '2027-01-03'
  let resolveReload!: (value: object) => void
  getPickupOverdue
    .mockResolvedValueOnce(roster(1))
    .mockResolvedValueOnce(roster(1, 2, nextDay))
    .mockReturnValueOnce(new Promise(resolve => { resolveReload = resolve }))
  wrapper = show()
  await flushPromises()
  await selectDate(wrapper, nextDay)
  await flushPromises()
  const oldButton = rows(wrapper)[0].get('button')
  expect(oldButton.attributes()).toHaveProperty('disabled')

  await vi.advanceTimersByTimeAsync(1000)
  expect(oldButton.attributes()).toHaveProperty('disabled')
  await oldButton.trigger('click')
  expect(confirm).not.toHaveBeenCalled()
  expect(getPickupOverdue.mock.calls).toEqual([
    [{ date: today }],
    [{ date: nextDay }],
    [{ date: nextDay }],
  ])

  resolveReload(roster(1, 3, nextDay))
  await flushPromises()
  await rows(wrapper)[0].get('button').trigger('click')
  await flushPromises()
  expect(notifyPickupOverdue.mock.calls).toEqual([[{ student_id: 3 }]])
})

it('清空日期后跨北京时间零点，自动重读当天名单并使旧确认失效', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(new Date('2027-01-02T15:59:59Z'))
  const nextDay = '2027-01-03'
  getPickupOverview.mockResolvedValueOnce(overview(8))
    .mockResolvedValueOnce(overview(7))
    .mockResolvedValueOnce(overview(1))
  getPickupOverdue
    .mockResolvedValueOnce(roster(1))
    .mockResolvedValueOnce(roster(1))
    .mockResolvedValueOnce(roster(1, 2, nextDay))
  let resolveConfirm!: (value: string) => void
  confirm.mockReturnValueOnce(new Promise<string>(resolve => { resolveConfirm = resolve }))
  wrapper = show()
  await flushPromises()
  await rows(wrapper)[0].get('button').trigger('click')
  expect(confirm).toHaveBeenCalledOnce()
  await clearDate(wrapper)
  expect(overviewOverdueCount(wrapper)).toBe(7)

  await vi.advanceTimersByTimeAsync(1000)
  resolveConfirm('confirm')
  await flushPromises()

  expect(getPickupOverdue.mock.calls).toEqual([
    [{ date: today }],
    [{ date: today }],
    [{ date: nextDay }],
  ])
  expect(rows(wrapper)[0].get('td').text()).toBe('学生 2')
  expect(notifyPickupOverdue).not.toHaveBeenCalled()
  expect(overviewOverdueCount(wrapper)).toBe(1)
  expect(getPickupOverview).toHaveBeenLastCalledWith({ date: nextDay })
})

it.each(['选日', '登录代次'])('%s变化后旧接送概览不能覆盖新数据', async context => {
  let resolveOldOverview!: (value: ReturnType<typeof overview>) => void
  getPickupOverview
    .mockResolvedValueOnce(overview(1))
    .mockReturnValueOnce(new Promise(resolve => { resolveOldOverview = resolve }))
    .mockResolvedValueOnce(overview(3))
  getPickupOverdue.mockImplementation(async ({ date }) => roster(1, 1, date))
  wrapper = show()
  await flushPromises()
  expect(overviewOverdueCount(wrapper)).toBe(1)
  await selectDate(wrapper, '2027-01-01')

  if (context === '选日') await selectDate(wrapper, today)
  else auth.value = { sessionVersion: 1, user: { id: 2 } }
  await flushPromises()
  expect(overviewOverdueCount(wrapper)).toBe(3)

  resolveOldOverview(overview(9))
  await flushPromises()
  expect(overviewOverdueCount(wrapper)).toBe(3)
})


it('只有接送查看权限时仍可查看滞留名单，无法提交提醒', async () => {
  permissions.setCodes(['pickup:view'])
  getPickupOverdue.mockResolvedValue(roster(1))
  wrapper = show()
  await flushPromises()

  expect(getPickupOverdue).toHaveBeenCalledWith({ date: today })
  expect(rows(wrapper)[0].get('td').text()).toBe('学生 1')
  expect(wrapper.get('#pane-overdue').text()).toContain('当前账号仅可查看滞留名单')
  const button = rows(wrapper)[0].get('button')
  expect(button.attributes()).toHaveProperty('disabled')
  await button.trigger('click')
  expect(confirm).not.toHaveBeenCalled()
  expect(notifyPickupOverdue).not.toHaveBeenCalled()
})

it.each([false, true])('确认期间接送管理权限被撤销，之后恢复权限=%s 时原确认仍失效', async restore => {
  getPickupOverdue.mockResolvedValue(roster(1))
  let resolveConfirm!: (value: string) => void
  confirm.mockReturnValueOnce(new Promise<string>(resolve => { resolveConfirm = resolve }))
  wrapper = show()
  await flushPromises()

  const button = rows(wrapper)[0].get('button')
  await button.trigger('click')
  expect(confirm).toHaveBeenCalledOnce()
  permissions.setCodes(['pickup:view'])
  if (restore) permissions.setCodes(['pickup:view', 'pickup:manage'])
  resolveConfirm('confirm')
  await flushPromises()

  expect(notifyPickupOverdue).not.toHaveBeenCalled()
  expect(messageWarning).toHaveBeenCalledWith('接送管理权限已变更，本次提醒未发送。')
  if (restore) {
    await button.trigger('click')
    await flushPromises()
    expect(notifyPickupOverdue.mock.calls).toEqual([[{ student_id: 1 }]])
  } else {
    expect(button.attributes()).toHaveProperty('disabled')
  }
})

it('权限未加载时可看名单，资料确认允许管理后才可提交提醒', async () => {
  permissions.reset()
  getPickupOverdue.mockResolvedValue(roster(1))
  wrapper = show()
  await flushPromises()

  const button = rows(wrapper)[0].get('button')
  expect(rows(wrapper)[0].get('td').text()).toBe('学生 1')
  expect(button.attributes()).toHaveProperty('disabled')
  await button.trigger('click')
  expect(confirm).not.toHaveBeenCalled()
  expect(notifyPickupOverdue).not.toHaveBeenCalled()

  permissions.setCodes(['*'])
  await nextTick()
  expect(button.attributes()).not.toHaveProperty('disabled')
  await button.trigger('click')
  await flushPromises()
  expect(notifyPickupOverdue.mock.calls).toEqual([[{ student_id: 1 }]])
})

it('确认期间权限重置，恢复通配权限也不继续原提醒', async () => {
  permissions.setCodes(['*'])
  getPickupOverdue.mockResolvedValue(roster(1))
  let resolveConfirm!: (value: string) => void
  confirm.mockReturnValueOnce(new Promise<string>(resolve => { resolveConfirm = resolve }))
  wrapper = show()
  await flushPromises()

  const button = rows(wrapper)[0].get('button')
  await button.trigger('click')
  expect(confirm).toHaveBeenCalledOnce()
  permissions.reset()
  permissions.setCodes(['*'])
  resolveConfirm('confirm')
  await flushPromises()

  expect(notifyPickupOverdue).not.toHaveBeenCalled()
  expect(messageWarning).toHaveBeenCalledWith('接送管理权限已变更，本次提醒未发送。')
  await button.trigger('click')
  await flushPromises()
  expect(notifyPickupOverdue.mock.calls).toEqual([[{ student_id: 1 }]])
})

it('提醒在途时登录代次变化，忽略旧会话的错误反馈', async () => {
  getPickupOverdue.mockResolvedValue(roster(1))
  let rejectRequest!: (error: Error) => void
  notifyPickupOverdue.mockReturnValueOnce(new Promise((_, reject) => { rejectRequest = reject }))
  wrapper = show()
  await flushPromises()
  const button = rows(wrapper)[0].get('button')
  await button.trigger('click')
  await flushPromises()
  expect(notifyPickupOverdue).toHaveBeenCalledOnce()

  auth.value.sessionVersion++
  rejectRequest(new Error('旧会话失败'))
  await flushPromises()

  expect(messageError).not.toHaveBeenCalled()
  expect(messageSuccess).not.toHaveBeenCalled()
  expect(rows(wrapper)[0].get('button').attributes()).not.toHaveProperty('disabled')
})

it('同权限账号换登录后先换名单，旧的确认和名单都不能沿用', async () => {
  let resolveRoster!: (value: ReturnType<typeof roster>) => void
  getPickupOverdue
    .mockResolvedValueOnce(roster(1))
    .mockReturnValueOnce(new Promise(resolve => { resolveRoster = resolve }))
  let resolveConfirm!: (value: string) => void
  confirm.mockReturnValueOnce(new Promise<string>(resolve => { resolveConfirm = resolve }))
  wrapper = show()
  await flushPromises()
  await rows(wrapper)[0].get('button').trigger('click')
  expect(confirm).toHaveBeenCalledOnce()

  auth.value = { sessionVersion: 1, user: { id: 2 } }
  await flushPromises()
  expect(rows(wrapper)).toHaveLength(0)
  expect(getPickupOverdue).toHaveBeenCalledTimes(2)
  resolveConfirm('confirm')
  await flushPromises()
  expect(notifyPickupOverdue).not.toHaveBeenCalled()

  resolveRoster(roster(1, 2))
  await flushPromises()
  expect(rows(wrapper)[0].get('td').text()).toBe('学生 2')
  await rows(wrapper)[0].get('button').trigger('click')
  await flushPromises()
  expect(notifyPickupOverdue.mock.calls).toEqual([[{ student_id: 2 }]])
})

it('浏览器不支持 sv-SE 时仍使用北京时间 ISO 日期', async () => {
  const DateTimeFormat = Intl.DateTimeFormat
  const locale = vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (locales, options) {
    return new DateTimeFormat(locales === 'sv-SE' ? 'en-US' : locales, options)
  })
  try {
    getPickupOverdue.mockResolvedValue(roster(1))
    wrapper = show()
    await flushPromises()
    expect(getPickupOverdue).toHaveBeenCalledWith({ date: today })
    expect(rows(wrapper)[0].get('button').attributes()).not.toHaveProperty('disabled')
  } finally {
    locale.mockRestore()
  }
})
