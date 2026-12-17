import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { onMounted, ref, watch } from 'vue'
import Page from '~/pages/audit/index.vue'

const api = vi.hoisted(() => ({ getAuditList: vi.fn(), auditContent: vi.fn() }))
vi.mock('~/api/audit', () => api)
afterEach(() => vi.unstubAllGlobals())

it.each(['notice', 'growth'])('%s 只有待审内容显示通过和驳回，审批后刷新并隐藏两项操作', async (type) => {
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('onMounted', onMounted)
  vi.stubGlobal('useRoute', () => ({ query: {} }))
  vi.stubGlobal('ElMessage', { success: vi.fn(), error: vi.fn() })
  vi.stubGlobal('usePagination', () => ({ page: ref(1), pageSize: ref(20), total: ref(0) }))
  const data = (status: string) => ({ total: 1, list: [{ id: 4, type, status }] })
  api.getAuditList.mockResolvedValueOnce(data('pending')).mockResolvedValue(data('passed'))
  const page = mount(Page, { global: { stubs: {
    ElCard: { template: '<div><slot /></div>' },
    DataTable: { props: ['data'], provide() { return { table: this } }, template: '<div><slot /></div>' },
    ElTableColumn: { inject: ['table'], template: '<div><slot v-for="row in table.data" :row="row" /></div>' },
    ElButton: { template: '<button><slot /></button>' },
    ElSelect: true, ElOption: true,
  } } })
  await flushPromises()
  expect(page.findAll('button').map(b => b.text())).toEqual(['通过', '驳回'])
  await page.get('button').trigger('click')
  await flushPromises()
  expect(api.auditContent).toHaveBeenCalledWith(4, { action: 'pass', remark: '' })
  expect(page.findAll('button')).toHaveLength(0)
  expect(page.text()).toContain('已处理')
})
