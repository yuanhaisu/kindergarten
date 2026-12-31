import { expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { computed, onMounted, ref } from 'vue'
import StatCard from '../../components/common/StatCard.vue'
import Dashboard from '../../pages/index.vue'

const data = vi.hoisted(() => ({ pending: 0, rate: vi.fn(), tasks: vi.fn(), leaves: vi.fn() }))
vi.mock('~/constants/menus', () => ({ matchMenuByPath: (path: string) => ({ permission: path }) }))
vi.mock('~/api/dashboard', () => ({
  getDashboardOverview: async () => ({
    realtime: { total_student_count: 1, present_count: 0, attendance_rate: '0.0%' },
    today: { new_tasks: 1, growth_logs: 2, new_notices: 3, pending_leaves: data.pending },
  }),
  getAttendanceTrend: async () => ({}),
  getClassActivity: async () => ({}),
  getClassRanking: vi.fn(),
  getLeaveReasons: data.leaves,
  getNoticeReadRate: data.rate,
  getTodoList: vi.fn(),
}))

it.each([[0, true, false], [3, true, false], [3, false, false], [1, true, true]] as const)(
  '看板区分今日动态与待办，待审 %i，有权 %s，部分请求失败 %s', async (pending, allowed, failed) => {
    data.pending = pending
    data.rate.mockReset().mockResolvedValue({ read_rate: pending ? '33.3%' : null })
    data.tasks.mockReset().mockResolvedValue({ pending_count: pending })
    data.leaves.mockReset().mockResolvedValue({ reasons: [], total: 0 })
    // 延迟返回旧 API 的完整响应，验证卡片先显示加载态，再读取同名计数。
    let finishTasks: (() => void) | undefined
    if (pending === 3 && allowed) {
      data.tasks.mockImplementationOnce(() => new Promise((resolve) => {
        finishTasks = () => resolve({ pending_count: pending, by_activity: [], by_class: [] })
      }))
    }
    if (failed) {
      data.tasks.mockRejectedValueOnce(new Error('offline'))
      data.rate.mockRejectedValueOnce(new Error('offline'))
      data.leaves.mockRejectedValueOnce(new Error('offline'))
    }
    for (const [name, value] of Object.entries({
      computed, onMounted, ref, useRouter: () => ({}), usePermissionStore: () => ({ can: () => allowed }),
      useHttp: () => ({ get: data.tasks }),
    })) vi.stubGlobal(name, value)
    try {
      const wrapper = mount(Dashboard, {
        global: {
          components: { StatCard },
          stubs: {
            ElIcon: true, ElCard: { template: '<section><slot name="header"/><slot/></section>' },
            ElButton: { template: '<button><slot/></button>' }, ElTag: { template: '<span><slot/></span>' }, AttendanceTrendChart: true,
            LeaveReasonPieChart: true, ClassRankingTable: true, TodoList: true,
          },
        },
      })
      await flushPromises()
      if (pending === 3 && allowed) {
        expect(wrapper.findAllComponents(StatCard).map(card => card.text())).toContain('本月任务待回应加载中…')
        expect(wrapper.text()).toContain('总学生数1')
        expect(finishTasks).toBeDefined()
        finishTasks!()
        await flushPromises()
      }
      expect(wrapper.findAllComponents(StatCard).map(card => card.text())).toEqual([
        '总学生数1', '今日出勤00.0%今日出勤率',
        ...(allowed ? [failed ? '本月通知已读率加载失败' : pending ? '本月通知已读率33.3%' : '本月通知已读率暂无统计', '本月任务待回应' + (failed ? '加载失败' : pending)] : []),
      ])
      for (const call of [data.rate, data.tasks, data.leaves]) expect(call).toHaveBeenCalledTimes(allowed ? 1 : 0)
      if (allowed) {
        expect(data.tasks).toHaveBeenCalledWith('/admin/tasks/stats', { params: { view: 'pending_count' } })
      }
      if (failed) {
        const retry = wrapper.findAll('button').find(b => b.text().includes('重试'))
        expect(retry).toBeDefined()
        await retry!.trigger('click')
        await flushPromises()
        expect(data.leaves).toHaveBeenCalledTimes(2)
        expect(wrapper.text()).not.toContain('点击重试')
      }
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
  },
)
