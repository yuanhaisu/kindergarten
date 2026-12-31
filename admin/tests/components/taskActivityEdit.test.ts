import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { computed, onMounted, reactive, ref, watch } from 'vue'
import ElementPlus from 'element-plus'
import DataTable from '~/components/common/DataTable.vue'
import Page from '~/pages/tasks/index.vue'
import { usePagination } from '~/composables/usePagination'
import type { TaskActivityEdit, TaskItem } from '~/types/api'
import { stubResizeObserver } from '../helpers/stubs'

const visibleTask: TaskItem = {
  id: 10, title: '阅读周', class_id: 1, class_name: '小一班',
  learning_link: '春天主题', target_student_id: 0, frequency: 'daily', frequency_label: '每日任务',
  start_date: '2026-12-01', end_date: '2026-12-05', status: 1,
  allow_public: false, allow_late_submission: false, requirements: [],
  recognition_ritual: 'sticker', star_scope: 'task', star_goal: 10,
  activity_id: 'act_read', creator: { nickname: '值班老师' }, created_at: '2026-12-01T00:00:00Z',
}
const secondTask: TaskItem = { ...visibleTask, id: 20, activity_id: 'act_art', title: '绘画周' }
const snapshot: TaskActivityEdit = {
  task: { ...visibleTask, description: '一起读绘本' },
  members: [
    { id: 11, class_name: '小二班', status: 0, allow_public: true },
    { id: visibleTask.id, class_name: visibleTask.class_name, status: 1, allow_public: false },
  ],
  has_submissions: true,
}

const get = vi.fn()
const activityRead = vi.fn()
const error = vi.fn()
let wrapper: ReturnType<typeof mount>

beforeEach(async () => {
  stubResizeObserver()
  for (const [name, value] of Object.entries({ computed, onMounted, reactive, ref, watch, usePagination })) {
    vi.stubGlobal(name, value)
  }
  vi.stubGlobal('useHttp', () => ({ get }))
  vi.stubGlobal('ElMessage', { error })
  error.mockReset()
  activityRead.mockReset().mockImplementation(async (url: string) => url.includes('/act_art/')
    ? { ...snapshot, task: { ...snapshot.task, title: secondTask.title } }
    : snapshot)
  get.mockReset().mockImplementation(async (url: string) => {
    if (url === '/admin/classes') return { list: [{ id: 1, name: '小一班' }], total: 1 }
    if (url === '/admin/tasks') return { list: [visibleTask, secondTask], total: 600 }
    if (url.endsWith('/edit')) return activityRead(url)
    throw new Error(url)
  })
  wrapper = mount(Page, { global: {
    plugins: [ElementPlus],
    components: { DataTable },
    stubs: {
      ElDialog: {
        props: ['modelValue', 'title'],
        template: '<section v-if="modelValue" :aria-label="title"><slot/><slot name="footer"/></section>',
      },
    },
  } })
  await flushPromises()
  get.mockClear()
})

afterEach(() => {
  wrapper.unmount()
  vi.unstubAllGlobals()
})

async function clickActivityEdit(index = 0) {
  const buttons = wrapper.findAll('button').filter(button => button.text() === '编辑活动')
  await buttons[index].trigger('click')
  await flushPromises()
}

function titleField() {
  return wrapper.get<HTMLInputElement>('input[placeholder="例如：每日阅读 10 分钟"]')
}

it('一次读取完整活动，打开当前行的表单并按跨页提交锁定标题', async () => {
  await clickActivityEdit()
  expect(get.mock.calls).toEqual([['/admin/task-activities/act_read/edit', { params: { task_id: 10 } }]])
  const dialog = wrapper.get('[aria-label="编辑多班活动"]')
  expect(dialog.text()).toContain('小一班、小二班')
  expect(dialog.text()).toContain('状态不一致')
  expect(titleField().element.value).toBe('阅读周')
  expect(titleField().element.disabled).toBe(true)
})

it('活动请求失败提示错误，重试仍可打开编辑', async () => {
  activityRead.mockRejectedValueOnce(new Error('网络超时'))
  await clickActivityEdit()
  expect(error).toHaveBeenCalledWith('网络超时')
  expect(wrapper.find('[aria-label="编辑多班活动"]').exists()).toBe(false)
  await clickActivityEdit()
  expect(titleField().element.value).toBe('阅读周')
})

it('另一个活动已打开后忽略较早请求的超时', async () => {
  let rejectOld!: (error: Error) => void
  activityRead.mockImplementationOnce(() => new Promise((_, reject) => { rejectOld = reject }))
  await clickActivityEdit()
  await clickActivityEdit(1)
  rejectOld(new Error('旧请求超时'))
  await flushPromises()
  expect(titleField().element.value).toBe('绘画周')
  expect(error).not.toHaveBeenCalled()
})
