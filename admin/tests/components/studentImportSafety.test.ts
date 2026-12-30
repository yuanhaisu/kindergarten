import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { stubResizeObserver } from '../helpers/stubs'
import { usePagination } from '~/composables/usePagination'
import DataTable from '~/components/common/DataTable.vue'
import SearchBar from '~/components/common/SearchBar.vue'
import Students from '~/pages/students/index.vue'

const http = { get: vi.fn(), getBlob: vi.fn(), post: vi.fn(), delete: vi.fn(), raw: { post: vi.fn() } }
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
    ref, reactive, computed, watch, nextTick, onMounted, onUnmounted, usePagination,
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
  grants.add('student:view').add('student:manage').add('student:import').add('student:export')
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

async function click(page: VueWrapper, label: string, index = 0) {
  const button = page.findAll('button').filter(b => !b.element.closest('.hidden-columns') && b.text().trim() === label)[index]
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

const students = [{ id: 21, name: '合成幼儿甲' }, { id: 22, name: '合成幼儿乙' }]
async function withStudents() {
  http.get.mockResolvedValueOnce({ list: students, total: 2 })
  return openPage()
}

describe('学生名册', () => {
  it.each(['切园', '重新登录', '换账号', '撤权后恢复'])('%s只读新名册一次，清除旧条件和详情并忽略旧查询', async action => {
    const page = await withStudents()
    http.get.mockResolvedValueOnce({ ...students[0], parents: [{ user_id: 5, name: '合成家长甲' }] })
    await click(page, '详情')
    expect(page.text()).toContain('合成家长甲')
    const pending = deferred<unknown>()
    http.get.mockReturnValueOnce(pending.promise)
    const keyword = page.get<HTMLInputElement>('input[placeholder="关键词"]')
    await keyword.setValue('上次速查')
    await click(page, '查询')
    http.get.mockClear().mockResolvedValueOnce({ list: [{ id: 31, name: '新名单' }], total: 1 })
    invalidate(page, action, 'student:view')
    await flushPromises()
    pending.resolve({ list: students, total: 2 })
    await flushPromises()
    expect(keyword.element.value).toBe('')
    expect(page.text()).not.toMatch(/合成幼儿|合成家长/)
    expect(page.text()).toContain('新名单')
    expect(http.get).toHaveBeenCalledTimes(1)
    expect(http.get).toHaveBeenCalledWith('/admin/students', { params: { page: 1, page_size: 20 } })
  })

  it('切园后旧详情不能弹出，过时的导出结果不提示', async () => {
    const page = await withStudents()
    const detail = deferred<unknown>()
    const file = deferred<unknown>()
    http.get.mockReturnValueOnce(detail.promise)
    http.getBlob.mockReturnValueOnce(file.promise)
    await click(page, '详情')
    await click(page, '导出名册')
    auth.sessionVersion++
    auth.user.roles[0].kindergarten_id++
    await flushPromises()
    detail.resolve({ ...students[0], parents: [{ user_id: 5, name: '旧档案' }] })
    file.reject(new Error('dummy-private'))
    await flushPromises()
    expect(page.text()).not.toContain('旧档案')
    expect(message.error).not.toHaveBeenCalled()
    expect(http.getBlob).toHaveBeenCalledTimes(1)
    expect(http.get).toHaveBeenCalledTimes(3)
  })
})

function faceResult(label: string, status = 1) {
  return { enabled: true, list: [], total: 0, max_count: 5, status, status_label: label }
}

async function pickEmptyFiles(page: VueWrapper, count = 1) {
  const input = page.get('input[accept="image/*"]')
  const files = Array.from({ length: count }, (_, i) => new File([], 'empty-' + i + '.png', { type: 'image/png' }))
  Object.defineProperty(input.element, 'files', { value: files, configurable: true })
  await input.trigger('change')
  await flushPromises()
}

describe('学生底库', () => {
  it('同时选中两个空文件时，沿用当前学生一次关联两项', async () => {
    const page = await withStudents()
    http.get.mockResolvedValueOnce(faceResult('甲的底库'))
    http.raw.post.mockResolvedValueOnce({ data: { id: 51 } }).mockResolvedValueOnce({ data: { id: 52 } })
    http.post.mockResolvedValueOnce(faceResult('已更新'))
    await click(page, '底库')
    await pickEmptyFiles(page, 2)
    expect(http.post).toHaveBeenCalledTimes(1)
    expect(http.post).toHaveBeenCalledWith('/admin/students/21/faces', { file_ids: [51, 52] })
    expect(page.text()).toContain('已更新')
  })

  it.each(['改看乙', '关闭', '切园', '撤权后恢复', '卸载'])('上传期间%s，旧文件返回后不再发起关联', async action => {
    const page = await withStudents()
    http.get.mockResolvedValueOnce(faceResult('甲的底库'))
    const upload = deferred<unknown>()
    http.raw.post.mockReturnValueOnce(upload.promise)
    await click(page, '底库')
    await pickEmptyFiles(page)
    expect(http.raw.post).toHaveBeenCalledTimes(1)
    if (action === '改看乙') {
      http.get.mockResolvedValueOnce(faceResult('乙的底库'))
      await click(page, '底库', 1)
    } else if (action === '关闭') await page.get('button.el-dialog__headerbtn').trigger('click')
    else invalidate(page, action, 'student:manage')
    upload.resolve({ data: { id: 51 } })
    await flushPromises()
    expect(http.post).not.toHaveBeenCalled()
    expect(message.success).not.toHaveBeenCalled()
    if (action === '改看乙') expect(page.text()).toContain('乙的底库')
  })

  it('切换学生立即撤下原数据，旧读取晚到不能覆盖新底库', async () => {
    const page = await withStudents()
    const late = deferred<unknown>()
    http.get.mockResolvedValueOnce(faceResult('甲的底库')).mockReturnValueOnce(late.promise)
    await click(page, '底库')
    await click(page, '底库', 1)
    expect(page.text()).not.toContain('甲的底库')
    http.get.mockResolvedValueOnce(faceResult('甲的新结果'))
    await click(page, '底库')
    late.resolve(faceResult('乙的底库'))
    await flushPromises()
    expect(page.text()).toContain('甲的新结果')
    expect(page.text()).not.toContain('乙的底库')
  })

  it('提交关联后切换学生，不显示旧结果，不刷新新名单', async () => {
    const page = await withStudents()
    const late = deferred<unknown>()
    http.get.mockResolvedValueOnce(faceResult('甲的底库')).mockResolvedValueOnce(faceResult('乙的底库'))
    http.raw.post.mockResolvedValueOnce({ data: { id: 51 } })
    http.post.mockReturnValueOnce(late.promise)
    await click(page, '底库')
    await pickEmptyFiles(page)
    expect(http.post).toHaveBeenCalledWith('/admin/students/21/faces', { file_ids: [51] })
    await click(page, '底库', 1)
    http.get.mockClear()
    late.resolve(faceResult('甲的迟到结果'))
    await flushPromises()
    expect(page.text()).toContain('乙的底库')
    expect(http.get).not.toHaveBeenCalled()
    expect(message.success).not.toHaveBeenCalled()
  })

  it('选择后立刻切园，组件排队的底库变更不再上传', async () => {
    const page = await withStudents()
    http.get.mockResolvedValueOnce(faceResult('甲的底库'))
    await click(page, '底库')
    const selected = pickEmptyFiles(page)
    auth.user.roles[0].kindergarten_id++
    await selected
    expect(http.raw.post).not.toHaveBeenCalled()
    expect(page.text()).not.toContain('甲的底库')
  })

  const failed = {
    ...faceResult('甲的底库', 2), total: 1,
    list: [{ id: 61, face_url: 'data:,', status: 2, status_label: '合成失败项' }],
  }

  it.each([
    ['读取', '暂时无法读取底库，请重新打开。'],
    ['上传', '请核对文件格式和照片内容后重试。'],
    ['关联', '请核对文件格式和照片内容后重试。'],
    ['重试注册', '注册失败，请核对底库照片后重试。'],
    ['移除', '移除失败，请重新打开底库后重试。'],
  ])('%s返回 422 时仅提示本次操作相关的处理方式', async (action, hint) => {
    const page = await withStudents()
    const failure = { status: 422, message: 'dummy-private' }
    if (action === '读取') http.get.mockRejectedValueOnce(failure)
    else http.get.mockResolvedValue(failed)
    await click(page, '底库')
    if (action === '上传' || action === '关联') {
      if (action === '上传') http.raw.post.mockRejectedValueOnce(failure)
      else {
        http.raw.post.mockResolvedValueOnce({ data: { id: 51 } })
        http.post.mockRejectedValueOnce(failure)
      }
      await pickEmptyFiles(page)
    } else if (action === '重试注册') {
      http.post.mockRejectedValueOnce(failure)
      await click(page, '重试注册')
    } else if (action === '移除') {
      http.delete.mockRejectedValueOnce(failure)
      await page.get('.el-dialog .el-button--danger').trigger('click')
      await flushPromises()
    }
    expect(message.error.mock.calls).toEqual([[hint]])
  })

  it('关闭重开同一学生后，旧上传失败不能提示、刷新或解除新一轮上传限制', async () => {
    const page = await withStudents()
    http.get.mockResolvedValue(faceResult('甲的底库'))
    const oldUpload = deferred<unknown>()
    const newUpload = deferred<unknown>()
    http.raw.post.mockReturnValueOnce(oldUpload.promise).mockReturnValueOnce(newUpload.promise)
    await click(page, '底库')
    await pickEmptyFiles(page)
    await page.get('button.el-dialog__headerbtn').trigger('click')
    await click(page, '底库')
    await pickEmptyFiles(page)
    expect(http.raw.post).toHaveBeenCalledTimes(2)
    http.get.mockClear()
    oldUpload.reject({ status: 422 })
    await flushPromises()
    expect(message.error).not.toHaveBeenCalled()
    expect(http.get).not.toHaveBeenCalled()
    expect(page.get('input[accept="image/*"]').attributes('disabled')).toBeDefined()
    newUpload.resolve({ data: { id: 52 } })
    await flushPromises()
    expect(http.post).toHaveBeenCalledWith('/admin/students/21/faces', { file_ids: [52] })
  })

  it.each(['重试注册', '移除'])('%s期间改看另一学生，旧结果不再触发提示、写回或后续读取', async action => {
    const page = await withStudents()
    const late = deferred<unknown>()
    http.get.mockResolvedValueOnce(failed).mockResolvedValueOnce(faceResult('乙的底库'))
    await click(page, '底库')
    if (action === '重试注册') {
      http.post.mockReturnValueOnce(late.promise)
      await click(page, '重试注册')
      expect(http.post).toHaveBeenCalledWith('/admin/students/21/faces/retry')
    } else {
      http.delete.mockReturnValueOnce(late.promise)
      await page.get('.el-dialog .el-button--danger').trigger('click')
      expect(http.delete).toHaveBeenCalledWith('/admin/students/21/faces/61')
    }
    await click(page, '底库', 1)
    http.get.mockClear()
    late.resolve(faceResult('甲的迟到结果'))
    await flushPromises()
    expect(page.text()).toContain('乙的底库')
    expect(http.get).not.toHaveBeenCalled()
    expect(message.success).not.toHaveBeenCalled()
  })

  it('只有查看权可读底库状态，不能触发上传、重试或移除', async () => {
    grants.delete('student:manage')
    const page = await withStudents()
    http.get.mockResolvedValueOnce(failed)
    await click(page, '底库')
    expect(page.text()).toContain('合成失败项')
    expect(page.text()).not.toMatch(/上传照片|重试注册/)
    expect(page.find('.el-dialog .el-button--danger').exists()).toBe(false)
  })
})

describe('添加学生', () => {
  it.each(['失败', '为空'])('班级目录%s时提示原因并保留重新添加入口，不展示无法提交的表单', async state => {
    const page = await openPage()
    if (state === '失败') http.get.mockRejectedValueOnce(new Error('dummy-private'))
    else http.get.mockResolvedValueOnce({ list: [], total: 0 })
    await click(page, '添加学生')
    expect(page.find('input[aria-label="学生姓名"]').exists()).toBe(false)
    if (state === '失败') expect(message.error).toHaveBeenCalledWith(expect.stringMatching(/未能读取班级目录.*重试/))
    else expect(message.warning).toHaveBeenCalledWith(expect.stringMatching(/暂无可选班级.*重试/))
    await click(page, '添加学生')
    expect(page.find('input[aria-label="学生姓名"]').exists()).toBe(true)
  })

  it.each(['成功', '失败'])('关闭动画中收到学生新增结果时不提示 %s', async outcome => {
    const page = await openPage()
    const pending = deferred<void>()
    http.post.mockReturnValueOnce(pending.promise)
    await submitStudent(page, '合成甲')
    await page.get('button.el-dialog__headerbtn').trigger('click')
    if (outcome === '成功') pending.resolve()
    else pending.reject({ status: 409 })
    await flushPromises()
    expect(message.success).not.toHaveBeenCalled()
    expect(message.error).not.toHaveBeenCalled()
  })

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
  it('说明生日可留空，遇到错误时只标明日期列和所在行', async () => {
    const page = await openPage()
    confirm.mockResolvedValueOnce('confirm')
    http.raw.post.mockResolvedValueOnce({ data: {
      success_count: 1, fail_count: 1,
      fail_details: [{ row: 4, name: 'dummy-name', reason: '生日格式错误' }],
    } })
    await chooseFile(page)
    for (const context of [page.text(), confirm.mock.calls[0][0]]) {
      expect(context).toMatch(/第 5 列.*生日.*留空/)
      expect(context).toContain('YYYY-MM-DD')
    }
    expect(page.text()).toContain('第 4 行')
    expect(page.text()).toContain('请核实第 5 列的生日')
    expect(page.text()).not.toContain('dummy-name')
  })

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
