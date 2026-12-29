import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { stubResizeObserver } from '../helpers/stubs'
import { usePagination } from '~/composables/usePagination'
import DataTable from '~/components/common/DataTable.vue'
import SearchBar from '~/components/common/SearchBar.vue'
import Students from '~/pages/students/index.vue'

const http = { get: vi.fn(), post: vi.fn(), raw: { post: vi.fn() } }
const confirm = vi.fn()
const message = { error: vi.fn(), success: vi.fn(), warning: vi.fn() }
const auth = reactive({ sessionVersion: 1, user: { id: 11, roles: [{ role: 'admin', kindergarten_id: 1 }] } })
const grants = reactive(new Set<string>())
const permissions = reactive({ loaded: true, can: (code: string) => grants.has(code) })
let ElementPlus: typeof import('element-plus')['default']

enableAutoUnmount(afterEach)
beforeAll(async () => {
  stubResizeObserver()
  const stubs = {
    ref, reactive, computed, watch, onMounted, onUnmounted, usePagination,
    useRoute: () => ({ query: {} }), useHttp: () => http,
    useAuthStore: () => auth, usePermissionStore: () => permissions,
    ElMessage: message, ElMessageBox: { confirm },
  }
  Object.entries(stubs).forEach(([key, value]) => vi.stubGlobal(key, value))
  ElementPlus = (await import('element-plus')).default
})

beforeEach(() => {
  vi.resetAllMocks()
  document.body.innerHTML = ''
  auth.sessionVersion = auth.user.roles[0].kindergarten_id = 1
  auth.user.id = 11
  permissions.loaded = true
  grants.add('student:view').add('student:manage').add('student:import')
  http.get.mockImplementation(async path => path === '/admin/classes'
    ? { list: [{ id: 3, name: '测试一班', grade: '小班' }] }
    : { list: [], total: 0 })
})

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail })
  return { promise, resolve, reject }
}

async function openPage() {
  const page = mount(Students, { global: { plugins: [ElementPlus], components: { DataTable, SearchBar } } })
  await flushPromises()
  return page
}

async function click(page: VueWrapper, label: string) {
  const button = page.findAll('button').find(b => b.text().trim() === label)
  if (!button) throw new Error('未找到按钮 ' + label)
  await button.trigger('click')
  await flushPromises()
}

async function submitStudent(page: VueWrapper, name: string) {
  await click(page, '添加学生')
  await page.get('input[aria-label="学生姓名"]').setValue(name)
  await page.get('input[aria-label="家长姓名"]').setValue('合成家长')
  await page.get('input[aria-label="家长手机号"]').setValue('13800001234')
  page.findComponent({ name: 'ElDatePicker' }).vm.$emit('update:modelValue', '2022-02-01')
  const relation = page.findAllComponents({ name: 'ElSelect' }).find(c => c.props('placeholder') === '请选择与学生的关系')
  relation!.vm.$emit('update:modelValue', 'mother')
  await click(page, '保存')
  expect(http.post).toHaveBeenLastCalledWith('/admin/students', expect.objectContaining({ name, class_id: 3 }))
}

function invalidate(page: VueWrapper, action: string, grant: string) {
  if (action === '切园') auth.user.roles[0].kindergarten_id++
  else if (action === '重新登录') auth.sessionVersion++
  else if (action === '换账号') auth.user.id++
  else if (action === '撤权后恢复') {
    grants.delete(grant)
    grants.add(grant)
  } else if (action === '卸载') page.unmount()
  else throw new Error('未知操作 ' + action)
}

describe('添加学生', () => {
  it.each(['成功', '失败'])('取消重开后可立即提交，旧请求%s不能关闭新表单、提示或解除本次防重', async outcome => {
    const page = await openPage()
    const first = deferred<void>()
    const second = deferred<void>()
    http.post.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    await submitStudent(page, '合成甲')
    await click(page, '取消')
    await submitStudent(page, '合成乙')
    if (outcome === '成功') first.resolve()
    else first.reject(new Error('首份保存失败'))
    await flushPromises()
    expect(page.findAllComponents({ name: 'ElDialog' }).some(c => c.props('modelValue'))).toBe(true)
    expect(page.get<HTMLInputElement>('input[aria-label="学生姓名"]').element.value).toBe('合成乙')
    expect(message.success).not.toHaveBeenCalled()
    expect(message.error).not.toHaveBeenCalled()
    await click(page, '保存')
    expect(http.post).toHaveBeenCalledTimes(2)
    second.resolve()
    await flushPromises()
    expect(message.success).toHaveBeenCalledTimes(1)
    expect(page.findAllComponents({ name: 'ElDialog' }).some(c => c.props('modelValue'))).toBe(false)
  })

  it.each(['切园', '重新登录', '撤权后恢复', '卸载'])('保存时%s，旧表单关闭，返回后不再提示或刷新名册', async action => {
    const page = await openPage()
    const pending = deferred<void>()
    http.post.mockReturnValueOnce(pending.promise)
    await submitStudent(page, '合成甲')
    invalidate(page, action, 'student:manage')
    await flushPromises()
    if (action !== '卸载') {
      expect(page.findAllComponents({ name: 'ElDialog' }).some(c => c.props('modelValue'))).toBe(false)
    }
    http.get.mockClear()
    pending.resolve()
    await flushPromises()
    expect(message.success).not.toHaveBeenCalled()
    expect(message.error).not.toHaveBeenCalled()
    expect(http.get).not.toHaveBeenCalled()
  })

  it('等待班级列表时切园，旧班级返回不能打开添加表单', async () => {
    const page = await openPage()
    const pending = deferred<unknown>()
    http.get.mockReturnValueOnce(pending.promise)
    await click(page, '添加学生')
    auth.user.roles[0].kindergarten_id++
    pending.resolve({ list: [{ id: 9, name: '旧班级' }] })
    await flushPromises()
    expect(page.find('input[aria-label="学生姓名"]').exists()).toBe(false)
  })
})

async function chooseFile(page: VueWrapper) {
  const picker = page.get('input[type="file"]')
  const file = new File(['dummy-cell'], 'dummy-private.xlsx')
  Object.defineProperty(picker.element, 'files', { value: [file], configurable: true })
  await picker.trigger('change')
  await flushPromises()
  return file
}

describe('导入 Excel', () => {
  it('页面说明关系限制，确认全表均符合条件后才上传选中的原文件', async () => {
    const page = await openPage()
    const pending = deferred<string>()
    confirm.mockReturnValueOnce(pending.promise)
    http.raw.post.mockResolvedValueOnce({ data: { success_count: 2, fail_count: 0 } })
    const file = await chooseFile(page)
    expect(http.raw.post).not.toHaveBeenCalled()
    expect(confirm).toHaveBeenCalledTimes(1)
    const [text, , options] = confirm.mock.calls[0]
    for (const guidance of [page.text(), text]) {
      expect(guidance).toMatch(/整份文件|全表|每一行/)
      expect(guidance).toMatch(/爸爸.*主要联系人/)
      expect(guidance).toContain('监护关系')
      expect(guidance).toMatch(/第 6 列.*本园家长 ID/)
      expect(guidance).toMatch(/第 3 列.*已确认.*手机号/)
      expect(guidance).not.toMatch(/dummy-private|dummy-cell/)
    }
    expect(page.text()).toMatch(/其他关系.*逐个.*实际关系/)
    expect(options.confirmButtonText).toContain('导入')
    pending.resolve('confirm')
    await flushPromises()
    expect(http.raw.post).toHaveBeenCalledTimes(1)
    expect(http.raw.post.mock.calls[0][1].get('file')).toBe(file)
    expect(message.success).toHaveBeenCalledWith('已导入 2 行')
  })

  it('取消确认不上传，重新选择文件仍需确认', async () => {
    const page = await openPage()
    confirm.mockRejectedValueOnce('cancel').mockRejectedValueOnce('close')
    await chooseFile(page)
    await chooseFile(page)
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(http.raw.post).not.toHaveBeenCalled()
    expect(page.text()).not.toContain('未能确认导入结果')
    expect(message.error).not.toHaveBeenCalled()
  })

  it('仅有导入权限时引导联系有权人员逐个添加，撤权再恢复不保留失败行', async () => {
    grants.delete('student:manage')
    const page = await openPage()
    expect(page.findAll('button').some(b => b.text() === '添加学生')).toBe(false)
    expect(page.text()).toMatch(/其他关系.*联系.*学生管理权限.*逐个/)
    expect(page.text()).toMatch(/第 6 列须填.*本园家长 ID/)
    confirm.mockResolvedValueOnce('confirm')
    http.raw.post.mockResolvedValueOnce({ data: {
      success_count: 0, fail_count: 1,
      fail_details: [{ row: 3, name: 'dummy-name', reason: '手机号格式错误' }],
    } })
    await chooseFile(page)
    expect(page.text()).toContain('第 3 行')
    expect(page.text()).not.toContain('dummy-name')
    invalidate(page, '撤权后恢复', 'student:import')
    await flushPromises()
    expect(page.text()).not.toContain('第 3 行')
  })

  it.each(['切园', '重新登录', '换账号', '撤权后恢复', '卸载'])('等待确认时%s，迟到的确认不能上传', async action => {
    const page = await openPage()
    const pending = deferred<string>()
    confirm.mockReturnValueOnce(pending.promise)
    await chooseFile(page)
    expect(confirm).toHaveBeenCalledTimes(1)
    invalidate(page, action, 'student:import')
    pending.resolve('confirm')
    await flushPromises()
    expect(http.raw.post).not.toHaveBeenCalled()
  })

  it('选中文件后立即切园，上传组件排队的变更不能借新园身份继续', async () => {
    const page = await openPage()
    confirm.mockResolvedValue('confirm')
    const selected = chooseFile(page)
    auth.user.roles[0].kindergarten_id++
    await selected
    expect(confirm).not.toHaveBeenCalled()
    expect(http.raw.post).not.toHaveBeenCalled()
  })

  it('上传中切园可选择新文件，上一园的结果不能覆盖本园反馈或刷新名册', async () => {
    const page = await openPage()
    const previous = deferred<unknown>()
    confirm.mockResolvedValue('confirm')
    http.raw.post.mockReturnValueOnce(previous.promise).mockRejectedValueOnce({ status: 422 })
    await chooseFile(page)
    auth.user.roles[0].kindergarten_id++
    await flushPromises()
    await chooseFile(page)
    expect(page.text()).toContain('核对 Excel')
    http.get.mockClear()
    previous.resolve({ data: { success_count: 1, fail_count: 1, fail_details: [{ row: 7, reason: '班级不存在' }] } })
    await flushPromises()
    expect(page.text()).toContain('核对 Excel')
    expect(page.text()).not.toContain('第 7 行')
    expect(http.get).not.toHaveBeenCalled()
  })
})
