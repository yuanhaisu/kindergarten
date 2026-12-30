import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { reactive } from 'vue'
import { stubResizeObserver } from '../helpers/stubs'
import Drawer from '~/components/roster/MemberContactDrawer.vue'

const http = { get: vi.fn(), post: vi.fn(), put: vi.fn() }
const permissions = reactive({
  loaded: true, manage: true, students: true,
  can(code: string) {
    if (code === 'student:view') return this.students
    return code === 'parent:view' || (code === 'parent:manage' && this.manage)
  },
})
const detailPath = '/admin/parents/7'
const path = detailPath + '/student-bindings'
const contact = { confirmed: true, auth_version: 5 }
const parent = {
  id: 7, real_name: '家长甲', nickname: '', status: 1, contact,
  children: [{ student_id: 1, student_name: '原孩子', class_name: '小班', relation_label: '妈妈' }],
}
const student = { id: 2, name: '新孩子', class_name: '中班', class_id: 4, student_no: 'S02', status: 1 }
let ElementPlus: typeof import('element-plus')['default']
enableAutoUnmount(afterEach)
beforeAll(async () => {
  stubResizeObserver()
  vi.stubGlobal('useHttp', () => http)
  vi.stubGlobal('usePermissionStore', () => permissions)
  ElementPlus = (await import('element-plus')).default
})

beforeEach(() => {
  vi.resetAllMocks()
  permissions.manage = permissions.students = true
  http.get.mockImplementation(async (url: string) => {
    if (url === detailPath) return structuredClone(parent)
    if (url === detailPath + '/support') return { user_id: 7, identities: [], memberships: [] }
    if (url === '/admin/students') return { list: [student], total: 1 }
    throw new Error('unexpected get')
  })
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(res => { resolve = res })
  return { promise, resolve }
}
async function page() {
  const w = mount(Drawer, {
    props: { role: 'parent', userId: 7 },
    global: { plugins: [ElementPlus] },
  })
  await flushPromises()
  return w
}
function button(w: VueWrapper, name: string) {
  const b = w.findAll('button').find(b => b.text().trim() === name)
  if (!b) throw new Error('未找到 ' + name)
  return b
}
async function click(w: VueWrapper, name: string) {
  await button(w, name).trigger('click')
  await flushPromises()
}
async function search(w: VueWrapper, query = 'S02') {
  await w.get('input[aria-label="孩子姓名或学号"]').setValue(query)
  await click(w, '查询')
}
async function choose(w: VueWrapper) {
  await click(w, '关联孩子')
  await search(w)
  await w.get('button[aria-label="选择中班 新孩子 S02"]').trigger('click')
  await flushPromises()
  expect(button(w, '确认关联').attributes('disabled')).toBeDefined()
  await w.get('input[type="radio"][value="mother"]').setValue()
  await w.get('input[type="radio"][value="no"]').setValue()
  await flushPromises()
}

it('仅追加选定孩子，保留已有监护关系，不重写昵称或重放请求，成功后重读', async () => {
  const w = await page()
  expect(w.text()).toContain('原孩子')
  await choose(w)
  expect(http.get).toHaveBeenCalledWith('/admin/students', { params: { keyword: 'S02', page: 1, page_size: 10, status: 1 } })
  expect(w.text()).toContain('家长甲')
  const pending = deferred<unknown>()
  http.post.mockReturnValueOnce(pending.promise)
  await click(w, '确认关联')
  expect(http.post).toHaveBeenCalledWith(path, {
    class_id: 4, student_id: 2, auth_version: 5, relation: 'mother', is_primary: false,
  }, { noAdminAuthReplay: true })
  expect(http.put).not.toHaveBeenCalled()
  await click(w, '确认关联')
  expect(http.post).toHaveBeenCalledTimes(1)
  http.get.mockResolvedValueOnce({
    ...parent, contact: { ...contact, auth_version: 6 },
    children: [...parent.children, { student_id: 2, student_name: student.name, class_name: '中班', relation_label: '妈妈' }],
  })
  pending.resolve({})
  await flushPromises()
  expect(w.text()).toContain('新孩子')
  expect(w.text()).toContain('原孩子')
  expect(w.emitted('changed')).toHaveLength(1)
  expect(w.find('input[aria-label="孩子姓名或学号"]').exists()).toBe(false)
})

it.each(['shared', 'viewer', 'no-students', 'suspended', 'unconfirmed', 'unversioned'])('不符合入口条件时不查询或写入 %s', async scenario => {
  permissions.students = scenario !== 'no-students'
  permissions.manage = scenario !== 'viewer'
  http.get.mockResolvedValueOnce({
    ...parent, status: scenario === 'suspended' ? 0 : 1,
    contact: scenario === 'shared' ? undefined : { confirmed: scenario !== 'unconfirmed', auth_version: scenario === 'unversioned' ? 0 : 5 },
  })
  const w = await page()
  expect(w.text()).toContain('原孩子')
  expect(w.text()).not.toContain('关联孩子')
  expect(http.get.mock.calls.some(c => c[0] === '/admin/students')).toBe(false)
  expect(http.post).not.toHaveBeenCalled()
})

it('只列当前在读且不重复的结果，修改查询后旧选择不能提交', async () => {
  const w = await page()
  await click(w, '关联孩子')
  await click(w, '查询')
  expect(http.get.mock.calls.some(c => c[0] === '/admin/students')).toBe(false)
  http.get.mockResolvedValueOnce({ list: [student, { ...student, id: 1, name: '已关联' }, { ...student, id: 3, status: 2, name: '非在读' }], total: 3 })
  await search(w)
  expect(w.text()).not.toContain('非在读')
  expect(w.findAll('button[aria-label^="选择中班"]')).toHaveLength(1)
  await w.get('button[aria-label="选择中班 新孩子 S02"]').trigger('click')
  await w.get('input[aria-label="孩子姓名或学号"]').setValue('S03')
  expect(w.text()).not.toContain('新孩子')
  expect(http.post).not.toHaveBeenCalled()
})

it('搜索翻页使用原条件，撤去查看学生权限后即使恢复也不回填旧结果', async () => {
  const w = await page()
  await click(w, '关联孩子')
  http.get.mockResolvedValueOnce({ list: [], total: 11 })
  await search(w, '同名')
  const pending = deferred<unknown>()
  http.get.mockReturnValueOnce(pending.promise)
  await click(w, '下一页')
  expect(http.get).toHaveBeenLastCalledWith('/admin/students', { params: { keyword: '同名', page: 2, page_size: 10, status: 1 } })
  permissions.students = false
  permissions.students = true
  pending.resolve({ list: [student], total: 11 })
  await flushPromises()
  expect(w.text()).not.toContain('新孩子')
  expect(w.find('input[aria-label="孩子姓名或学号"]').exists()).toBe(false)
  expect(http.post).not.toHaveBeenCalled()
})

it.each([409, 503])('关联结果冲突或不确定要重新读取，禁止重放与直接替换 %s', async status => {
  const w = await page()
  await choose(w)
  http.post.mockRejectedValueOnce(Object.assign(new Error('private-test-input'), { status }))
  await click(w, '确认关联')
  expect(http.post).toHaveBeenCalledTimes(1)
  expect(http.put).not.toHaveBeenCalled()
  expect(w.text()).toContain('重新读取')
  expect(w.text()).not.toContain('private-test-input')
  expect(w.text()).not.toContain('确认关联')
  await click(w, '重新读取')
  expect(w.text()).toContain('关联孩子')
  expect(http.post).toHaveBeenCalledTimes(1)
})

it('收起选择后迟到的搜索不进入下次操作', async () => {
  const w = await page()
  await click(w, '关联孩子')
  const pending = deferred<unknown>()
  http.get.mockReturnValueOnce(pending.promise)
  await search(w)
  await click(w, '取消关联')
  await click(w, '关联孩子')
  pending.resolve({ list: [student], total: 1 })
  await flushPromises()
  expect(w.text()).not.toContain(student.name)
  expect(http.post).not.toHaveBeenCalled()
})

it('姓名查询时迟到的旧结果不能覆盖下一次查询，换人必须重选关系', async () => {
  const w = await page()
  await click(w, '关联孩子')
  const stale = deferred<unknown>()
  http.get.mockReturnValueOnce(stale.promise)
  await search(w, '旧条件')
  const other = { ...student, id: 9, name: '另一孩子', student_no: 'S09' }
  http.get.mockResolvedValueOnce({ list: [student, other], total: 2 })
  await search(w, '孩子')
  stale.resolve({ list: [], total: 0 })
  await flushPromises()
  await w.get('button[aria-label="选择中班 新孩子 S02"]').trigger('click')
  await w.get('input[type="radio"][value="other"]').setValue()
  await w.get('input[type="radio"][value="yes"]').setValue()
  await flushPromises()
  expect(button(w, '确认关联').attributes('disabled')).toBeUndefined()
  await w.get('button[aria-label="选择中班 另一孩子 S09"]').trigger('click')
  expect(button(w, '确认关联').attributes('disabled')).toBeDefined()
  expect(http.post).not.toHaveBeenCalled()
})

it('已发出的关联在抽屉卸载后返回，不读取旧家庭或刷新新名册', async () => {
  const w = await page()
  await choose(w)
  const pending = deferred<unknown>()
  http.post.mockReturnValueOnce(pending.promise)
  await click(w, '确认关联')
  const reads = http.get.mock.calls.length
  w.unmount()
  pending.resolve({})
  await flushPromises()
  expect(http.post).toHaveBeenCalledTimes(1)
  expect(http.get).toHaveBeenCalledTimes(reads)
  expect(w.emitted('changed')).toBeUndefined()
})

it('查询失败不展示原始信息或残留的选择，可手动重试', async () => {
  const w = await page()
  await choose(w)
  http.get.mockRejectedValueOnce(new Error('private-test-input'))
  await search(w, 'S03')
  expect(w.text()).toContain('重新查询')
  expect(w.text()).not.toMatch(/private-test-input|新孩子/)
  expect(button(w, '确认关联').attributes('disabled')).toBeDefined()
  await search(w)
  expect(w.text()).toContain('新孩子')
  expect(http.post).not.toHaveBeenCalled()
})
