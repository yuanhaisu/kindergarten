import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import ElementPlus, { ElFormItem, ElSelect } from 'element-plus'
import DataTable from '~/components/common/DataTable.vue'
import Page from '~/pages/tasks/index.vue'
import { usePagination } from '~/composables/usePagination'
import type { TaskDetail } from '~/types/api'
import { stubResizeObserver } from '../helpers/stubs'

const classes = Array.from({ length: 24 }, (_, i) => ({ id: i + 1, name: '测试班 ' + (i + 1) }))
const task: TaskDetail = {
  id: 1, title: '阅读周', class_id: 1, class_name: classes[0].name,
  learning_link: '春天主题', target_student_id: 0, frequency: 'daily', frequency_label: '每日任务',
  start_date: '2026-12-01', end_date: '2026-12-05', status: 1,
  allow_public: false, allow_late_submission: false, requirements: [],
  recognition_ritual: 'sticker', star_scope: 'class', star_goal: 10,
  activity_id: '', creator: { id: 1, nickname: '值班老师', avatar: '' }, created_at: '2026-12-01T00:00:00Z',
  description: '一起读绘本', submission_count: 0,
  responded_count: 0, pending_count: 0, response_rate: null,
  participation_rate: null, notify_target_count: null,
}
const configured = { configured: true, goal: 20, term: '测试学期' }
const starJar = vi.fn()
let wrapper: ReturnType<typeof mount>

beforeEach(async () => {
  stubResizeObserver()
  for (const [name, value] of Object.entries({ computed, onMounted, reactive, ref, watch, usePagination })) {
    vi.stubGlobal(name, value)
  }
  starJar.mockReset().mockResolvedValue(configured)
  vi.stubGlobal('useHttp', () => ({
    async get(url: string) {
      if (url === '/admin/classes') return { list: classes, total: classes.length }
      if (url === '/admin/tasks') return { list: [task], total: 1 }
      if (url === '/admin/tasks/1') return task
      const match = url.match(/^\/admin\/classes\/(\d+)\/star-jar$/)
      if (match) return starJar(Number(match[1]))
      throw new Error(url)
    },
  }))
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
})

afterEach(() => {
  wrapper.unmount()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function button(label: string) {
  const match = wrapper.findAll('button').find(item => item.text() === label)
  if (!match) throw new Error('Missing button ' + label)
  return match
}

function dialog() {
  return wrapper.get('[aria-label="新建任务"], [aria-label="编辑任务"]')
}

async function change(label: string, value: string | number | number[]) {
  const field = dialog().findAllComponents(ElFormItem).find(item => item.props('label') === label)
  if (!field) throw new Error('Missing field ' + label)
  const select = field.getComponent(ElSelect)
  select.vm.$emit('update:modelValue', value)
  select.vm.$emit('change', value)
  await nextTick()
}

function submitDisabled(label = '创建') {
  return button(label).attributes('disabled') !== undefined
}

it('连选 24 班只完整检查最后的选择，查询完成前禁止创建', async () => {
  await button('新建任务').trigger('click')
  vi.useFakeTimers()
  starJar.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve(configured), 400)))
  await change('星星范围', 'class')
  for (let id = 2; id <= classes.length; id++) {
    await change('班级', classes.slice(0, id).map(item => item.id))
    if (id !== classes.length) await vi.advanceTimersByTimeAsync(160)
  }
  expect(starJar.mock.calls).toEqual([[1], [1], [2]])
  expect(submitDisabled()).toBe(true)
  expect(dialog().text()).toContain('查询中…')
  await vi.advanceTimersByTimeAsync(219)
  expect(starJar).toHaveBeenCalledTimes(3)
  await vi.advanceTimersByTimeAsync(1)
  expect(starJar.mock.calls.slice(3)).toEqual(classes.map(item => [item.id]))
  await vi.advanceTimersByTimeAsync(399)
  expect(submitDisabled()).toBe(true)
  await vi.advanceTimersByTimeAsync(1)
  expect(submitDisabled()).toBe(false)
})

it('常速多选与编辑换班即时查询，编辑既有范围仍可改其他字段', async () => {
  await button('新建任务').trigger('click')
  vi.useFakeTimers()
  await change('星星范围', 'class')
  await change('班级', [1, 2])
  expect(starJar.mock.calls).toEqual([[1], [1], [2]])
  await vi.advanceTimersByTimeAsync(500)
  await change('班级', [1, 2, 3])
  expect(starJar.mock.calls.slice(3)).toEqual([[1], [2], [3]])
  await button('取消').trigger('click')

  starJar.mockClear().mockImplementation(() => new Promise(() => {}))
  await button('编辑').trigger('click')
  await flushPromises()
  expect(starJar.mock.calls).toEqual([[1]])
  expect(submitDisabled('保存')).toBe(false)
  await change('班级', 2)
  expect(starJar.mock.calls).toEqual([[1], [2]])
  expect(submitDisabled('保存')).toBe(true)
})

it('未配置和断网均禁创建，重新选择星星范围后即时重试', async () => {
  await button('新建任务').trigger('click')
  starJar.mockResolvedValueOnce({ configured: false })
  await change('星星范围', 'class')
  await flushPromises()
  expect(dialog().text()).toContain('当前学期未配置')
  expect(submitDisabled()).toBe(true)
  starJar.mockRejectedValueOnce(new Error('网络超时'))
  await change('星星范围', 'task')
  await change('星星范围', 'class')
  await flushPromises()
  expect(dialog().text()).toContain('查询失败：网络超时')
  expect(submitDisabled()).toBe(true)
  await change('星星范围', 'task')
  await change('星星范围', 'class')
  await flushPromises()
  expect(submitDisabled()).toBe(false)
  expect(starJar.mock.calls).toEqual([[1], [1], [1]])
})

it('快速切换班级、作用域和弹窗时取消待发请求，忽略迟到成功与失败', async () => {
  await button('新建任务').trigger('click')
  vi.useFakeTimers()
  starJar
    .mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(configured), 300)))
    .mockImplementationOnce(() => new Promise((_, reject) => setTimeout(() => reject(new Error('旧请求')), 350)))
  await change('星星范围', 'class')
  await change('班级', [1, 2])
  await change('班级', [1, 2, 3])
  await change('星星范围', 'task')
  await vi.advanceTimersByTimeAsync(220)
  expect(starJar.mock.calls).toEqual([[1], [1], [2]])
  await change('星星范围', 'class')
  await change('班级', [1, 2])
  await change('班级', [1, 2, 3])
  await button('取消').trigger('click')
  await button('新建任务').trigger('click')
  starJar.mockResolvedValueOnce({ configured: false })
  await change('星星范围', 'class')
  await vi.advanceTimersByTimeAsync(500)
  expect(starJar.mock.calls).toEqual([[1], [1], [2], [1], [2], [3], [1], [2], [1]])
  expect(dialog().text()).toContain('当前学期未配置')
  expect(dialog().text()).not.toContain('旧请求')
  expect(submitDisabled()).toBe(true)
})
