import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { computed, defineComponent, h, onMounted, ref, shallowRef } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import Statistics from '../../pages/statistics/index.vue'
import type { TaskStatsByActivity } from '../../types/api'

const { getTaskStats, getGrowthStats } = vi.hoisted(() => ({
  getTaskStats: vi.fn(),
  getGrowthStats: vi.fn(),
}))
vi.mock('~/api/tasks', () => ({ getTaskStats }))
vi.mock('~/api/growth', () => ({ getGrowthStats }))
vi.mock('~/api/leaves', () => ({ getLeaveStats: async () => ({}) }))

const StubTable = defineComponent({
  props: { data: { type: Array, default: () => [] }, emptyText: String },
  setup(props) {
    return () => h('div', props.data.length
      ? (props.data as TaskStatsByActivity[]).map((row) =>
        h('div', { 'data-row': row.task_id || row.activity_id }, row.title),
      )
      : props.emptyText)
  },
})
const StubPagination = defineComponent({
  props: ['currentPage', 'total', 'pageSize'],
  emits: ['update:currentPage'],
  setup(props, { emit }) {
    return () => h('button', {
      'data-total': props.total,
      disabled: props.currentPage >= Math.ceil(props.total / props.pageSize),
      onClick: () => emit('update:currentPage', props.currentPage + 1),
    }, String(props.currentPage))
  },
})
const StubInput = defineComponent({
  props: ['modelValue'],
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () => h('input', {
      value: props.modelValue,
      onInput: (event: Event) => emit('update:modelValue', (event.target as HTMLInputElement).value),
    })
  },
})

const fixture = (count: number) => ({
  period: { start: '2026-12-01', end: '2026-12-31' },
  total_tasks: count,
  by_class: [],
  by_activity: Array.from({ length: count }, (_, index) => ({
    activity_id: index < 2 ? `activity-${index}` : '',
    task_id: index < 2 ? 0 : index + 1,
    title: index === count - 1 ? '最后一行 Alpha' : `示例 ${index + 1}`,
  })),
})
const show = () => mount(Statistics, {
  global: {
    stubs: {
      ElCard: { template: '<section><slot name="header" /><slot /></section>' },
      ElDescriptions: true,
      ElDescriptionsItem: true,
      ElTable: StubTable,
      ElPagination: StubPagination,
      ElInput: StubInput,
      ElSkeleton: true,
      ElAlert: true,
      ElButton: { template: '<button><slot /></button>' },
      PieChart: true,
      BarChart: true,
    },
  },
})
const displayed = (wrapper: ReturnType<typeof show>) =>
  wrapper.findAll('[data-row]').map((row) => row.attributes('data-row'))

beforeEach(() => {
  getGrowthStats.mockReset().mockResolvedValue({})
  getTaskStats.mockReset()
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('onMounted', onMounted)
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('shallowRef', shallowRef)
  vi.stubGlobal('ElMessage', { error: vi.fn() })
})
afterEach(() => vi.unstubAllGlobals())

it('displays each activity and standalone task once in response order', async () => {
  const response = fixture(62)
  getTaskStats.mockResolvedValue(response)
  const wrapper = show()
  await flushPromises()
  const pager = wrapper.get('button[aria-label="活动和任务分页"]')
  expect(pager.attributes('data-total')).toBe('62')
  expect(displayed(wrapper)).toHaveLength(30)
  const visibleIds = displayed(wrapper)
  await pager.trigger('click')
  expect(displayed(wrapper)).toHaveLength(30)
  visibleIds.push(...displayed(wrapper))
  await pager.trigger('click')
  expect(displayed(wrapper)).toHaveLength(2)
  visibleIds.push(...displayed(wrapper))
  expect(visibleIds).toEqual(response.by_activity.map((row) => String(row.task_id || row.activity_id)))
  expect(getTaskStats).toHaveBeenCalledTimes(1)
  wrapper.unmount()
})

it('filters across all pages, returns to page one, and distinguishes no matches', async () => {
  getTaskStats.mockResolvedValue(fixture(62))
  const wrapper = show()
  await flushPromises()
  await wrapper.get('button[aria-label="活动和任务分页"]').trigger('click')
  const search = wrapper.get('input')
  await search.setValue('  ALPHA ')
  expect(displayed(wrapper)).toEqual(['62'])
  expect(wrapper.find('button[aria-label="活动和任务分页"]').exists()).toBe(false)
  await search.setValue('无匹配标题')
  expect(displayed(wrapper)).toEqual([])
  expect(wrapper.text()).toContain('没有匹配的活动或任务')
  await search.setValue('')
  expect(displayed(wrapper)[0]).toBe('activity-0')
  expect(wrapper.get('button[aria-label="活动和任务分页"]').text()).toBe('1')
  expect(getTaskStats).toHaveBeenCalledTimes(1)
  wrapper.unmount()
})

it('shows loading for delayed stats and recovers from a dropped request without showing false zeroes', async () => {
  let rejectStats!: (reason: Error) => void
  getTaskStats.mockReturnValueOnce(new Promise((_, reject) => { rejectStats = reject }))
    .mockResolvedValueOnce(fixture(0))
  const wrapper = show()
  await flushPromises()
  expect(wrapper.find('[aria-label="正在加载任务统计"]').exists()).toBe(true)
  expect(wrapper.text()).not.toContain('暂无活动或任务统计')
  rejectStats(new Error('network'))
  await flushPromises()
  expect(wrapper.find('el-alert-stub').attributes('title')).toBe('任务统计加载失败，请重试')
  expect(wrapper.text()).not.toContain('暂无活动或任务统计')
  const retry = wrapper.get('button')
  await Promise.all([retry.trigger('click'), retry.trigger('click')])
  await flushPromises()
  expect(wrapper.text()).toContain('暂无活动或任务统计')
  expect(getTaskStats).toHaveBeenCalledTimes(2)
  wrapper.unmount()
})

it('can display task stats even when growth stats fail', async () => {
  getGrowthStats.mockRejectedValue(new Error('network'))
  getTaskStats.mockResolvedValue(fixture(1))
  const wrapper = show()
  await flushPromises()
  expect(displayed(wrapper)).toEqual(['activity-0'])
  wrapper.unmount()
})
