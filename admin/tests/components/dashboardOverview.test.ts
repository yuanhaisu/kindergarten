import { expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { computed, onMounted, ref } from 'vue'
import StatCard from '../../components/common/StatCard.vue'
import Dashboard from '../../pages/index.vue'

const data = vi.hoisted(() => ({ pending: 0 }))
vi.mock('~/constants/menus', () => ({ matchMenuByPath: (path: string) => ({ permission: path }) }))
vi.mock('~/api/dashboard', () => ({
  getDashboardOverview: async () => ({
    realtime: { total_student_count: 1, present_count: 0, attendance_rate: '0.0%' },
    today: { new_tasks: 1, growth_logs: 2, new_notices: 3, pending_leaves: data.pending },
  }),
  getAttendanceTrend: async () => ({}),
  getClassActivity: async () => ({}),
  getClassRanking: vi.fn(),
  getLeaveReasons: async () => ({}),
  getTodoList: vi.fn(),
}))

it.each([[0, true], [3, true], [3, false]] as const)('看板区分今日动态与待办，待审 %i，有权 %s', async (pending, allowed) => {
  data.pending = pending
  for (const [name, value] of Object.entries({
    computed, onMounted, ref, useRouter: () => ({}), usePermissionStore: () => ({ can: () => allowed }),
  })) vi.stubGlobal(name, value)
  try {
    const wrapper = mount(Dashboard, {
      global: {
        components: { StatCard },
        stubs: {
          ElIcon: true, ElCard: { template: '<section><slot name="header"/><slot/></section>' },
          ElButton: true, ElTag: { template: '<span><slot/></span>' }, AttendanceTrendChart: true,
          LeaveReasonPieChart: true, ClassRankingTable: true, TodoList: true,
        },
      },
    })
    await flushPromises()
    expect(wrapper.findAllComponents(StatCard).map(card => card.text())).toEqual([
      '总学生数1', '今日出勤00.0%今日出勤率', '通知已读率暂无统计', '任务完成率暂无统计',
    ])
    expect(wrapper.text()).not.toMatch(/待分配|待发布|新通知待查看/)
    expect(wrapper.text().includes('3 条待处理')).toBe(allowed && pending === 3)
    expect(wrapper.text().includes('暂无待办事项')).toBe(!allowed || pending === 0)
    for (const label of ['新增通知 3 条', '成长记录 2 条', '新增亲子任务 1 个']) {
      expect(wrapper.text().includes(label)).toBe(allowed)
    }
    wrapper.unmount()
  } finally {
    vi.unstubAllGlobals()
  }
})
