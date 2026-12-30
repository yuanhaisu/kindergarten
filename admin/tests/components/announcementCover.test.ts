import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { stubResizeObserver } from '../helpers/stubs'
import { usePagination } from '~/composables/usePagination'
import DataTable from '~/components/common/DataTable.vue'
import Page from '~/pages/announcements/index.vue'

const http = { get: vi.fn(), post: vi.fn(), put: vi.fn(), raw: { post: vi.fn() } }
const message = { error: vi.fn(), success: vi.fn(), warning: vi.fn() }
const auth = reactive({ sessionVersion: 1, user: { id: 10, roles: [{ role: 'admin', kindergarten_id: 1 }] } })
const permissions = reactive({
  loaded: true, manage: true,
  can: (code: string): boolean => code === 'announcement:view' || (code === 'announcement:manage' && permissions.manage),
})
const path = '/admin/announcements'
const cover = 'https://example.invalid/cover.jpg?signature=new'
const oldCover = 'https://example.invalid/previous.jpg?signature=old'
const attachments = [{ file_url: 'https://example.invalid/note.pdf?signature=old', file_name: '附件.pdf', file_size: 100 }]
const first = { id: 1, title: '春游', cover_url: oldCover, attachments, target_roles: ['parent'] }
const second = { id: 2, title: '运动会', cover_url: '', attachments: [] }
let ElementPlus: typeof import('element-plus')['default']

enableAutoUnmount(afterEach)
beforeAll(async () => {
  stubResizeObserver()
  const stubs = {
    ref, reactive, computed, nextTick, watch, onMounted, onUnmounted, usePagination,
    useHttp: () => http, useAuthStore: () => auth, usePermissionStore: () => permissions, ElMessage: message,
  }
  Object.entries(stubs).forEach(([k, v]) => vi.stubGlobal(k, v))
  ElementPlus = (await import('element-plus')).default
})

beforeEach(() => {
  vi.resetAllMocks()
  permissions.loaded = permissions.manage = true
  http.get.mockResolvedValue({ list: [], total: 0, cover_upload_required: true })
  http.raw.post.mockResolvedValue({ data: { file_url: cover, file_type: 'image' } })
})

async function openPage() {
  const wrapper = mount(Page, { global: { plugins: [ElementPlus], components: { DataTable } } })
  await flushPromises()
  return wrapper
}

async function withAnnouncements() {
  http.get.mockImplementation(async url => {
    if (url === path) return { list: [first, second], total: 2, cover_upload_required: true }
    return url === path + '/1' ? first : second
  })
  return openPage()
}

function button(wrapper: VueWrapper, label: string, index = 0) {
  const found = wrapper.findAll('button').filter(b => !b.element.closest('.hidden-columns') && b.text().trim() === label)[index]
  if (!found) throw new Error('未找到按钮 ' + label)
  return found
}

async function click(wrapper: VueWrapper, label: string, index = 0) {
  await button(wrapper, label, index).trigger('click')
  await flushPromises()
}

async function choose(wrapper: VueWrapper, file = new File(['image'], 'cover.jpg', { type: 'image/jpeg' })) {
  const picker = wrapper.get('input[type="file"]')
  Object.defineProperty(picker.element, 'files', { value: [file], configurable: true })
  await picker.trigger('change')
  await flushPromises()
}

function deferred<T>() {
  let resolve!: (result: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

it('获取公告列表前或读取失败时不能发布，重试后按本园要求显示上传入口', async () => {
  const pending = deferred<unknown>()
  http.get.mockReturnValueOnce(pending.promise)
  const wrapper = await openPage()
  expect(button(wrapper, '发布公告').attributes('disabled')).toBeDefined()
  pending.reject(new Error('加载失败'))
  await flushPromises()
  expect(button(wrapper, '发布公告').attributes('disabled')).toBeDefined()
  await click(wrapper, '重新加载')
  await click(wrapper, '发布公告')
  expect(wrapper.find('input[type="file"]').exists()).toBe(true)
})

it.each([false, undefined])('共享园保留封面URL输入及提交（cover_upload_required=%s）', async flag => {
  http.get.mockResolvedValue({ list: [], total: 0, cover_upload_required: flag })
  const wrapper = await openPage()
  await click(wrapper, '发布公告')
  expect(wrapper.text()).toContain('封面URL')
  expect(wrapper.find('input[type="file"]').exists()).toBe(false)
  const fields = wrapper.findAll('.el-dialog input[type="text"]')
  await fields[0].setValue('共享公告')
  await fields[1].setValue('https://example.invalid/public.jpg')
  await click(wrapper, '发布')
  expect(http.post).toHaveBeenCalledWith(path, expect.objectContaining({ cover_url: 'https://example.invalid/public.jpg' }))
  expect(http.raw.post).not.toHaveBeenCalled()
})

it('专属园首次发布可直接选图，只用公告权限上传，预览并保存 file_url', async () => {
  const wrapper = await openPage()
  await click(wrapper, '发布公告')
  expect(wrapper.text()).not.toContain('封面URL')
  await wrapper.get('.el-dialog input[type="text"]').setValue('新公告')
  await choose(wrapper)
  expect(http.get.mock.calls.map(([url]) => url)).toEqual([path])
  const [url, formData] = http.raw.post.mock.calls[0]
  expect(url).toBe('/common/upload')
  expect(formData.get('biz_type')).toBe('announcement')
  expect(formData.get('file').name).toBe('cover.jpg')
  expect(wrapper.get('img[alt="公告封面"]').attributes('src')).toBe(cover)
  await click(wrapper, '发布')
  expect(http.post).toHaveBeenCalledWith(path, expect.objectContaining({ title: '新公告', cover_url: cover, target_roles: ['parent', 'teacher'] }))
})

it.each([
  [0, '草稿'], [1, '定时发布'], [2, '已发布'], [3, '已撤回'],
] as const)('详情中的公告状态 %s 与园方发布状态一致', async (status, label) => {
  const wrapper = await withAnnouncements()
  http.get.mockResolvedValueOnce({ ...first, status })
  await click(wrapper, '详情')
  expect(wrapper.text()).toContain('状态：' + label)
})

it.each([true, false])('只编辑已展示的内容，不重写接收角色、定时和附件，专属模式 %s', async dedicated => {
  http.get.mockResolvedValueOnce({ list: [first], total: 1, cover_upload_required: dedicated })
  const wrapper = await openPage()
  http.get.mockResolvedValueOnce({ ...first, target_roles: [], status: 1 })
  await click(wrapper, '编辑')
  await wrapper.get('.el-dialog input[type="text"]').setValue('更新标题')
  await click(wrapper, '保存')
  expect(http.put).toHaveBeenCalledWith(path + '/1', { title: '更新标题' })
  for (const field of ['scheduled_at', 'target_roles', 'attachments', 'status', 'cover_url']) {
    expect(http.put.mock.calls[0][1]).not.toHaveProperty(field)
  }
})

it('换图期间不能保存，成功后只更新封面，保留原附件和接收人', async () => {
  const wrapper = await withAnnouncements()
  await click(wrapper, '编辑')
  const pending = deferred<unknown>()
  http.raw.post.mockReturnValueOnce(pending.promise)
  await choose(wrapper, new File(['image'], 'cover.JPEG', { type: 'image/jpeg' }))
  expect(button(wrapper, '保存').attributes('disabled')).toBeDefined()
  await click(wrapper, '保存')
  expect(http.put).not.toHaveBeenCalled()
  expect(wrapper.get('img[alt="公告封面"]').attributes('src')).toBe(oldCover)
  pending.resolve({ data: { file_url: cover, file_type: 'image' } })
  await flushPromises()
  expect(wrapper.get('img[alt="公告封面"]').attributes('src')).toBe(cover)
  await click(wrapper, '保存')
  expect(http.put).toHaveBeenCalledWith(path + '/1', { cover_url: cover })
  expect(http.put.mock.calls[0][1]).not.toHaveProperty('attachments')
})

it('错误格式和超限文件不上传，换图失败时仍可保存正文而不回写旧图或附件', async () => {
  const wrapper = await withAnnouncements()
  await click(wrapper, '编辑')
  expect(wrapper.findAll('.el-dialog input[type="text"]')).toHaveLength(1)
  await choose(wrapper, new File(['text'], 'other.pdf', { type: 'application/pdf' }))
  const large = new File(['image'], 'big.png', { type: 'image/png' })
  Object.defineProperty(large, 'size', { value: 20 * 1024 * 1024 + 1 })
  await choose(wrapper, large)
  expect(http.raw.post).not.toHaveBeenCalled()
  http.raw.post.mockRejectedValueOnce(new Error('网络中断')).mockResolvedValueOnce({ data: { file_url: '' } })
  await choose(wrapper)
  await choose(wrapper)
  expect(http.raw.post).toHaveBeenCalledTimes(2)
  expect(message.error).toHaveBeenCalledTimes(2)
  expect(wrapper.get('img[alt="公告封面"]').attributes('src')).toBe(oldCover)
  await wrapper.get('textarea').setValue('集合时间有变')
  await click(wrapper, '保存')
  const body = http.put.mock.calls[0][1]
  expect(body).toEqual({ content: '集合时间有变' })
  expect(body).not.toHaveProperty('cover_url')
  expect(body).not.toHaveProperty('attachments')
})

it('主动移除封面时发送空串，保留原附件', async () => {
  const wrapper = await withAnnouncements()
  await click(wrapper, '编辑')
  await click(wrapper, '移除封面')
  expect(wrapper.find('img[alt="公告封面"]').exists()).toBe(false)
  await click(wrapper, '保存')
  expect(http.put).toHaveBeenCalledWith(path + '/1', { cover_url: '' })
  expect(http.put.mock.calls[0][1]).not.toHaveProperty('attachments')
})

it('先点第一条再点第二条，第一条的迟到详情不会覆盖第二条', async () => {
  const wrapper = await withAnnouncements()
  const pending = deferred<typeof first>()
  http.get.mockReturnValueOnce(pending.promise)
  await click(wrapper, '编辑')
  await click(wrapper, '编辑', 1)
  pending.resolve(first)
  await flushPromises()
  expect(wrapper.get<HTMLInputElement>('.el-dialog input[type="text"]').element.value).toBe(second.title)
  expect(wrapper.find('img[alt="公告封面"]').exists()).toBe(false)
  await wrapper.get('.el-dialog input[type="text"]').setValue('第二条新标题')
  await click(wrapper, '保存')
  expect(http.put).toHaveBeenCalledWith(path + '/2', { title: '第二条新标题' })
})

it('取消后重新编辑同一公告，旧上传既不能写回也不能提前解锁保存', async () => {
  const wrapper = await withAnnouncements()
  const previous = deferred<unknown>()
  const current = deferred<unknown>()
  http.raw.post.mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise)
  await click(wrapper, '编辑')
  await choose(wrapper)
  await click(wrapper, '取消')
  await click(wrapper, '编辑')
  await choose(wrapper)
  expect(http.raw.post).toHaveBeenCalledTimes(2)
  previous.resolve({ data: { file_url: 'https://example.invalid/stale.jpg' } })
  await flushPromises()
  expect(wrapper.get('img[alt="公告封面"]').attributes('src')).toBe(oldCover)
  expect(button(wrapper, '保存').attributes('disabled')).toBeDefined()
  current.resolve({ data: { file_url: cover } })
  await flushPromises()
  await click(wrapper, '保存')
  expect(http.put.mock.calls[0][1].cover_url).toBe(cover)
})

it('先前的保存完成时不关闭新表单或沿用旧图', async () => {
  const wrapper = await withAnnouncements()
  const pending = deferred<unknown>()
  http.put.mockReturnValueOnce(pending.promise)
  await click(wrapper, '编辑')
  await wrapper.get('textarea').setValue('保存中的内容')
  await click(wrapper, '保存')
  expect(http.put).toHaveBeenCalledTimes(1)
  await click(wrapper, '取消')
  await click(wrapper, '发布公告')
  await wrapper.get('.el-dialog input[type="text"]').setValue('新公告')
  pending.resolve({})
  await flushPromises()
  expect(message.success).not.toHaveBeenCalled()
  await click(wrapper, '发布')
  expect(http.post).toHaveBeenCalledWith(path, expect.objectContaining({ title: '新公告', cover_url: '', attachments: [] }))
})

it('切园后重新加载列表，上一园的迟到响应不能恢复共享输入或旧公告', async () => {
  const pending = deferred<unknown>()
  http.get.mockReturnValueOnce(pending.promise)
  const wrapper = await openPage()
  auth.user.roles[0].kindergarten_id++
  await flushPromises()
  pending.resolve({ list: [first], total: 1, cover_upload_required: false })
  await flushPromises()
  expect(wrapper.text()).not.toContain(first.title)
  await click(wrapper, '发布公告')
  expect(wrapper.find('input[type="file"]').exists()).toBe(true)
})

it('重新登录立即撤下旧公告及封面，迟到上传不能污染当前园的表单', async () => {
  const wrapper = await withAnnouncements()
  const pending = deferred<unknown>()
  http.raw.post.mockReturnValueOnce(pending.promise)
  await click(wrapper, '编辑')
  await choose(wrapper)
  http.get.mockResolvedValue({ list: [], total: 0, cover_upload_required: true })
  auth.sessionVersion++
  await flushPromises()
  expect(wrapper.text()).not.toContain(first.title)
  expect(wrapper.find('img[alt="公告封面"]').exists()).toBe(false)
  await click(wrapper, '发布公告')
  pending.resolve({ data: { file_url: cover } })
  await flushPromises()
  expect(wrapper.find('img[alt="公告封面"]').exists()).toBe(false)
  await wrapper.get('.el-dialog input[type="text"]').setValue('另一园新公告')
  await click(wrapper, '发布')
  expect(http.post).toHaveBeenCalledWith(path, expect.objectContaining({ title: '另一园新公告', cover_url: '' }))
})

it.each(['view', 'loading'])('只有查看权或权限还在加载时只允许查看公告（%s）', async mode => {
  permissions.manage = mode === 'loading'
  permissions.loaded = mode !== 'loading'
  const wrapper = await withAnnouncements()
  for (const action of ['发布公告', '编辑', '置顶', '删除']) {
    expect(wrapper.text()).not.toContain(action)
  }
  await click(wrapper, '详情')
  expect(wrapper.text()).toContain(first.title)
  expect(wrapper.find('input[type="file"]').exists()).toBe(false)
  expect(http.raw.post).not.toHaveBeenCalled()
  expect(http.put).not.toHaveBeenCalled()
})

it('编辑加载过程中失去管理权限再恢复，旧详情不能打开编辑器', async () => {
  const wrapper = await withAnnouncements()
  const pending = deferred<typeof first>()
  http.get.mockReturnValueOnce(pending.promise)
  await click(wrapper, '编辑')
  permissions.manage = false
  permissions.manage = true
  pending.resolve(first)
  await flushPromises()
  expect(wrapper.find('input[type="file"]').exists()).toBe(false)
})

it('上传中失去管理权限收起编辑器，迟到图片不能回填', async () => {
  const wrapper = await withAnnouncements()
  const pending = deferred<unknown>()
  await click(wrapper, '编辑')
  http.raw.post.mockReturnValueOnce(pending.promise)
  await choose(wrapper)
  permissions.manage = false
  await flushPromises()
  expect(wrapper.find('input[type="file"]').exists()).toBe(false)
  expect(wrapper.text()).not.toContain('编辑')
  expect(wrapper.text()).toContain('详情')
  permissions.manage = true
  await flushPromises()
  await click(wrapper, '编辑', 1)
  pending.resolve({ data: { file_url: cover } })
  await flushPromises()
  expect(wrapper.find('img[alt="公告封面"]').exists()).toBe(false)
  expect(http.put).not.toHaveBeenCalled()
})

it('未更改或还原输入不产生更新请求，不宣称已更新', async () => {
  const wrapper = await withAnnouncements()
  await click(wrapper, '编辑')
  await wrapper.get('textarea').setValue('临时输入')
  await wrapper.get('textarea').setValue('')
  await click(wrapper, '保存')
  expect(http.put).not.toHaveBeenCalled()
  expect(message.success).not.toHaveBeenCalled()
})

it('明确清空内容、关闭重要并开启置顶时保留空值与布尔差异，不带出原始标题', async () => {
  const wrapper = await withAnnouncements()
  http.get.mockResolvedValueOnce({ ...first, title: '  春游  ', content: '集合', is_important: true, is_top: false })
  await click(wrapper, '编辑')
  await wrapper.get('textarea').setValue('')
  const flags = wrapper.findAll('.el-dialog .el-switch')
  expect(flags).toHaveLength(2)
  for (const flag of flags) await flag.trigger('click')
  await click(wrapper, '保存')
  expect(http.put).toHaveBeenCalledWith(path + '/1', { content: '', is_important: false, is_top: true })
})
