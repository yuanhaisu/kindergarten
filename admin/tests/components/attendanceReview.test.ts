import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { onMounted, ref } from 'vue'
import Page from '~/pages/attendance/index.vue'

const api = vi.hoisted(() => ({
  getAttendanceOverview: vi.fn(),
  getAttendanceRecords: vi.fn(),
  resolveAttendanceConflict: vi.fn(),
}))
vi.mock('~/api/attendance', () => api)

const container = { template: '<div><slot /></div>' }
const conflict = { student_id: 2, attendance_id: 7, name: '测试幼儿', class_name: '一班', arrive_time: '08:20' }

async function render(allowed: boolean) {
  vi.stubGlobal('usePermissionStore', () => ({ loaded: true, can: (key: string) => allowed && key === 'attendance:resolve' }))
  const wrapper = mount(Page, { global: { directives: { loading: () => {} }, stubs: {
    ElCard: container, ElAlert: container, ElTable: true, ElTableColumn: true, StatCard: true, DataTable: true, NuxtLink: true,
    ElDatePicker: true, ElForm: container, ElFormItem: container, ElCollapse: container, ElCollapseItem: container,
    ElButton: { template: '<button><slot /></button>' },
    ElDialog: { props: ['modelValue'], template: '<div v-if="modelValue"><slot/><slot name="footer"/></div>' },
    ElRadioGroup: { template: '<button id="present" @click="$emit(\'update:modelValue\', \'present\')">出勤</button>' },
    ElRadio: true,
    ElInput: { template: '<textarea @input="$emit(\'update:modelValue\', $event.target.value)" />' },
  } } })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('onMounted', onMounted)
  vi.stubGlobal('ElMessage', { success: vi.fn(), error: vi.fn() })
  vi.stubGlobal('usePagination', () => ({ page: ref(1), pageSize: ref(20), total: ref(0) }))
  api.getAttendanceOverview.mockResolvedValue({ conflicts: [conflict] })
  api.getAttendanceRecords.mockResolvedValue({ list: [], total: 0 })
})
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

it('只读账号看得到冲突但不能结案', async () => {
  const page = await render(false)
  expect(page.text()).toContain('测试幼儿')
  expect(page.text()).not.toContain('核对处理')
})

it('按当日记录提交，必须选择结果并填写原因，成功后刷新统计和明细', async () => {
  const page = await render(true)
  const day = api.getAttendanceOverview.mock.calls[0][0].date
  await page.get('button').trigger('click')
  const save = page.findAll('button').find(b => b.text() === '确认结案')!
  expect(save.attributes('disabled')).toBeDefined()
  await page.get('#present').trigger('click')
  await page.get('textarea').setValue('  ')
  expect(save.attributes('disabled')).toBeDefined()
  await page.get('textarea').setValue('  已核对签到  ')
  expect(save.attributes('disabled')).toBeUndefined()
  api.getAttendanceOverview.mockResolvedValueOnce({ conflicts: [] })
  await save.trigger('click')
  await flushPromises()
  expect(api.resolveAttendanceConflict).toHaveBeenCalledWith({ date: day, attendance_id: 7, student_id: 2, decision: 'present', reason: '已核对签到' })
  expect(api.getAttendanceRecords).toHaveBeenCalledTimes(2)
  expect(page.text()).not.toContain('核对处理')
})
