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

function roster(count: number, first = 1) {
  return {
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

const confirm = vi.fn()
const messageError = vi.fn()
const messageWarning = vi.fn()
let wrapper: ReturnType<typeof show> | undefined

beforeEach(() => {
  getPickupOverdue.mockReset()
  notifyPickupOverdue.mockReset().mockResolvedValue({ notified: 1 })
  confirm.mockReset().mockResolvedValue('confirm')
  messageError.mockReset()
  messageWarning.mockReset()
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('onMounted', onMounted)
  vi.stubGlobal('useRoute', () => ({ query: { tab: 'overdue' } }))
  vi.stubGlobal('usePagination', usePagination)
  vi.stubGlobal('ElMessage', { error: messageError, warning: messageWarning, success: vi.fn() })
  vi.stubGlobal('ElMessageBox', { confirm })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.unstubAllGlobals()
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
  expect(confirm.mock.calls[0][0]).toContain('全部 65 位')
  expect(notifyPickupOverdue.mock.calls).toEqual([[{ student_id: 65 }], [{}]])
})

it('resets on date change and ignores a late failure for the previous request', async () => {
  getPickupOverdue.mockResolvedValue(roster(65))
  wrapper = show()
  await flushPromises()
  await wrapper.get('#pane-overdue .btn-next').trigger('click')
  let confirmOldRoster: (value: string) => void = () => {}
  confirm.mockReturnValueOnce(new Promise<string>(resolve => { confirmOldRoster = resolve }))
  const allButton = wrapper.get('#pane-overdue .mb-3 button')
  await allButton.trigger('click')

  let rejectOlder: (error: Error) => void = () => {}
  getPickupOverdue.mockReturnValueOnce(new Promise((_, reject) => { rejectOlder = reject }))
  getPickupOverdue.mockResolvedValueOnce(roster(31, 100))
  const dateField = wrapper.getComponent(ElDatePicker)
  async function changeDay(date: string) {
    dateField.vm.$emit('update:modelValue', date)
    await nextTick()
    dateField.vm.$emit('change', date)
  }

  await changeDay('2026-12-30')
  expect(allButton.attributes()).toHaveProperty('disabled')
  expect(rows(wrapper)[0].get('button').attributes()).toHaveProperty('disabled')
  await changeDay('2026-12-31')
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
