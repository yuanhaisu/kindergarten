import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { computed, onMounted, ref } from 'vue'
import DemoWorkbench from '../../components/platform/DemoWorkbench.vue'

const { post, confirm } = vi.hoisted(() => ({ post: vi.fn(), confirm: vi.fn() }))
vi.mock('~/composables/usePlatformHttp', () => ({ usePlatformHttp: () => ({ post }) }))
vi.mock('element-plus', () => ({ ElMessageBox: { confirm } }))
const report = { School: '测试园', Revision: 3, Checks: [], History: [], Leave: false, Notice: true, Task: true }
const show = () => mount(DemoWorkbench, {
  global: { stubs: { ElAlert: true, ElTag: true, ElButton: { template: '<button><slot/></button>' } } },
})
beforeEach(() => {
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('onMounted', onMounted)
  post.mockResolvedValue(report)
})
afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks() })

it('requires confirmation and sends only the selected scene with its revision', async () => {
  const wrapper = show()
  await flushPromises()
  const restore = wrapper.findAll('button').find(b => b.text() === '恢复此场景')!
  confirm.mockRejectedValueOnce('cancel')
  await restore.trigger('click')
  await flushPromises()
  expect(post).toHaveBeenCalledTimes(1)
  confirm.mockResolvedValueOnce('confirm')
  await restore.trigger('click')
  await flushPromises()
  expect(post).toHaveBeenLastCalledWith('/platform/demo', { action: 'leave', revision: 3 })
})

it('hides all maintenance actions during a presentation', async () => {
  post.mockResolvedValueOnce({ ...report, Until: '2026-12-19T02:00:00+08:00' })
  const wrapper = show()
  await flushPromises()
  expect(wrapper.findAll('button').map(b => b.text())).toEqual(['重新检查', '结束演示'])
})

it('discards stale controls after a conflict and allows recheck', async () => {
  post.mockRejectedValueOnce(new Error('请重新检查'))
  const wrapper = show()
  await flushPromises()
  expect(wrapper.get('[role=alert]').text()).toContain('重新检查')
  await wrapper.get('button').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('测试园')
})
