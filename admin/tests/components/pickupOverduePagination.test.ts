import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { computed, nextTick, onMounted, ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import ElementPlus, { ElDatePicker } from 'element-plus'
import Pickup from '../../pages/pickup/index.vue'
import { usePagination } from '../../composables/usePagination'

const { getPickupOverdue, notifyPickupOverdue } = vi.hoisted(() => ({
  getPickupOverdue: vi.fn(),
  notifyPickupOverdue: vi.fn(),
}))

vi.mock('~/api/pickup', () => ({
  getPickupOverdue,
  notifyPickupOverdue,
  getPickupOverview: async () => ({}),
  getPickupRecords: async () => ({ list: [], total: 0 }),
  getPickupAbnormal: async () => ({ list: [], total: 0 }),
  getAuthorizedPersons: async () => ({ list: [], total: 0 }),
  auditPickupAuthorizedPerson: vi.fn(),
}))

const today = '2027-01-02'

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
    stubs: { StatCard: true, DataTable: true },
  },
})
const rows = (wrapper: ReturnType<typeof show>) =>
  wrapper.findAll('#pane-overdue .el-table__body tbody tr')

const permissions = ref(new Set<string>())
const confirm = vi.fn()
const messageSuccess = vi.fn()
const messageError = vi.fn()
const messageWarning = vi.fn()
let wrapper: ReturnType<typeof show> | undefined

beforeEach(() => {
  getPickupOverdue.mockReset()
  permissions.value = new Set(['pickup:view', 'pickup:manage'])
  vi.setSystemTime(new Date('2027-01-01T18:00:00Z'))
  notifyPickupOverdue.mockReset().mockImplementation(async ({ student_id }) => ({
    student_id,
    notified: true,
    sent_count: 1,
  }))
  confirm.mockReset().mockResolvedValue('confirm')
  messageSuccess.mockReset()
  messageError.mockReset()
  messageWarning.mockReset()
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('onMounted', onMounted)
  vi.stubGlobal('useRoute', () => ({ query: { tab: 'overdue' } }))
  vi.stubGlobal('usePagination', usePagination)
  vi.stubGlobal('usePermission', () => ({ can: (code: string) => permissions.value.has(code) }))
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

it('滞留提醒取消确认时不提交，按钮可再次使用', async () => {
  getPickupOverdue.mockResolvedValue(roster(1))
  confirm.mockRejectedValueOnce('cancel')
  wrapper = show()
  await flushPromises()

  const button = rows(wrapper)[0].get('button')
  await button.trigger('click')
  await flushPromises()
  expect(notifyPickupOverdue).not.toHaveBeenCalled()
  expect(messageError).not.toHaveBeenCalled()
  expect(button.attributes()).not.toHaveProperty('disabled')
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


it('只有接送查看权限时仍可查看滞留名单，无法提交提醒', async () => {
  permissions.value = new Set(['pickup:view'])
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
  permissions.value = new Set(['pickup:view'])
  if (restore) permissions.value = new Set(['pickup:view', 'pickup:manage'])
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
