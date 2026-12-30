import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount, type DOMWrapper } from '@vue/test-utils'
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import ElementPlus, { ElMessageBox } from 'element-plus'
import DataTable from '~/components/common/DataTable.vue'
import Page from '~/pages/teachers/index.vue'
import { usePagination } from '~/composables/usePagination'
import { stubResizeObserver } from '../helpers/stubs'

const teacher = {
  id: 42, nickname: '李老师', real_name: '李明', phone: '13900000001', gender: 1, status: 1,
  classes: [{ class_id: 3, class_name: '小班', title: 'head', title_label: '班主任' }],
  education: '本科', major: '学前教育', certificate_no: '', join_date: '2026-09-01',
}
const middleClass = { class_id: 4, class_name: '中班', title: 'assistant', title_label: '配班老师' }
const seniorClass = { class_id: 5, class_name: '大班', title: 'head', title_label: '班主任' }
let teacherClasses = teacher.classes
const put = vi.fn()
const post = vi.fn()
let status = 1
let issued: { token: string; status: number; expires_at: string } | null = null
const error = vi.fn()
const warning = vi.fn()
let wrapper: ReturnType<typeof mount>

const invitationFixture = `test-only-${teacher.id}`
const noReplay = { noAdminAuthReplay: true }

beforeAll(() => {
  stubResizeObserver()
  for (const [name, value] of Object.entries({ computed, onMounted, onUnmounted, reactive, ref, watch, usePagination })) {
    vi.stubGlobal(name, value)
  }
  vi.stubGlobal('useRoute', () => ({ query: {} }))
  vi.stubGlobal('useAuthStore', () => ({ sessionVersion: 1, user: { id: 8, roles: [{ role: 'admin', kindergarten_id: 1 }] } }))
  vi.stubGlobal('usePermissionStore', () => ({ loaded: true, can: (code: string) => ['teacher:view', 'teacher:manage', 'student:view'].includes(code) }))
  vi.stubGlobal('ElMessage', { error, success: vi.fn(), warning })
  vi.stubGlobal('ElMessageBox', ElMessageBox)
  vi.stubGlobal('useHttp', () => ({
    get: async (url: string) => {
      if (url === '/admin/teachers') return { list: [{ ...teacher, classes: teacherClasses, status, status_label: status === 1 ? '在职' : '离职' }], total: 1 }
      if (url === '/admin/teachers/42') return { ...teacher, classes: teacherClasses }
      if (url === '/admin/teachers/42/invitation') return issued || { invitation: null }
      if (url === '/admin/classes') return { list: [{ id: 3, name: '小班' }, { id: 4, name: '中班' }, { id: 5, name: '大班' }] }
      throw new Error(url)
    },
    getBlob: vi.fn().mockRejectedValue({ status: 503 }),
    put,
    post,
  }))
})

async function click(label: string) {
  const button = wrapper.findAll('button').find(b => b.text() === label)
  if (!button) throw new Error(`未找到「${label}」`)
  await button.trigger('click')
  await flushPromises()
}

function formItem(label: string) {
  const field = wrapper.findAll('.el-form-item').find(item => item.get('.el-form-item__label').text() === label)
  if (!field) throw new Error(`未找到「${label}」`)
  return field
}

function input(label: string) {
  return formItem(label).get<HTMLInputElement>('input')
}

async function selectOption(select: DOMWrapper<HTMLInputElement>, label: string) {
  await select.trigger('click')
  await flushPromises()
  const listId = select.attributes('aria-controls')
  if (!listId) throw new Error(`「${label}」对应的选择框未关联选项列表`)
  const list = document.getElementById(listId)
  const option = Array.from(list?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])
    .find(item => item.textContent?.trim() === label)
  if (!option) throw new Error(`未找到选项「${label}」`)
  option.click()
  await flushPromises()
}

async function removeFirstAssignment() {
  const button = formItem('带班').get('button')
  expect(button.text()).toBe('删除')
  await button.trigger('click')
}

async function addAssignment(className: string, title: string) {
  await click('+ 添加班级')
  const [classSelect, titleSelect] = formItem('带班').findAll<HTMLInputElement>('input[role="combobox"]').slice(-2)
  await selectOption(classSelect, className)
  await selectOption(titleSelect, title)
}

beforeEach(async () => {
  teacherClasses = teacher.classes
  status = 1
  put.mockReset().mockImplementation(async (url: string, body: { status?: number }) => {
    if (url === '/admin/teachers/42/status' && body.status !== undefined) status = body.status
    return { id: teacher.id, status, status_label: status === 1 ? '在职' : '离职' }
  })
  issued = null
  post.mockReset().mockImplementation(async () => {
    issued = { token: invitationFixture, status: 1, expires_at: new Date(Date.now() + 60_000).toISOString() }
    return issued
  })
  error.mockClear()
  warning.mockClear()
  wrapper = mount(Page, { global: {
    plugins: [ElementPlus],
    components: { DataTable },
    stubs: {
      SearchBar: true,
      ElDialog: { props: ['modelValue'], template: '<div v-if="modelValue"><slot/><slot name="footer"/></div>' },
    },
  } })
  await flushPromises()
})

afterEach(() => {
  ElMessageBox.close()
  wrapper.unmount()
})

it('共享园只改昵称时不把原带班、性别、学历或电话写回', async () => {
  await click('编辑')
  await input('昵称').setValue('新昵称')
  await click('保存')
  expect(put).toHaveBeenCalledWith('/admin/teachers/42', {
    nickname: '新昵称',
  })
})

it('删掉首班再以原职务加回时，改昵称不会把旧带班写回', async () => {
  teacherClasses = [...teacher.classes, middleClass]
  await click('编辑')
  await removeFirstAssignment()
  await addAssignment('小班', '班主任')
  teacherClasses = [seniorClass, middleClass]
  await input('昵称').setValue('新昵称')
  await click('保存')

  expect(put).toHaveBeenCalledTimes(1)
  expect(put).toHaveBeenCalledWith('/admin/teachers/42', { nickname: '新昵称' })
})

it.each([
  { change: '更换职务', className: '小班', title: '保育员', expected: { class_id: 3, title: 'nursery' } },
  { change: '更换班级', className: '大班', title: '班主任', expected: { class_id: 5, title: 'head' } },
  { change: '重复选择已有带班', className: '中班', title: '配班老师', expected: { class_id: 4, title: 'assistant' } },
])('$change 时提交带班供服务端校验', async ({ className, title, expected }) => {
  teacherClasses = [...teacher.classes, middleClass]
  await click('编辑')
  await removeFirstAssignment()
  await addAssignment(className, title)
  await click('保存')

  expect(put).toHaveBeenCalledWith('/admin/teachers/42', {
    class_assignments: [{ class_id: 4, title: 'assistant' }, expected],
  })
})

it('删掉一个任教班未加回时提交剩余带班', async () => {
  teacherClasses = [...teacher.classes, middleClass]
  await click('编辑')
  await removeFirstAssignment()
  await click('保存')

  expect(put).toHaveBeenCalledWith('/admin/teachers/42', {
    class_assignments: [{ class_id: 4, title: 'assistant' }],
  })
})

it('明确改号时带上打开详情时的原号，冲突后保留编辑内容并提示重新核对', async () => {
  await click('编辑')
  const message = '手机号信息已过期，请重新打开编辑页核对后再保存。'
  put.mockRejectedValueOnce(new Error(message))
  await input('手机').setValue(' 13900000002 ')
  await click('保存')
  expect(put).toHaveBeenCalledWith('/admin/teachers/42', {
    phone: '13900000002', original_phone: teacher.phone,
  }, noReplay)
  expect(error).toHaveBeenCalledWith(message)
  expect(input('手机').element.value.trim()).toBe('13900000002')
  await input('手机').setValue(teacher.phone)
  await input('昵称').setValue('仅改昵称')
  await click('保存')
  expect(put).toHaveBeenCalledTimes(2)
  expect(put.mock.calls[1][1]).toEqual({ nickname: '仅改昵称' })
  expect(put.mock.calls[1][1]).not.toHaveProperty('phone')
  expect(put.mock.calls[1][1]).not.toHaveProperty('original_phone')
})

it('共享账号兼任家长时提示由同时拥有两项权限的人员在家长详情更正', async () => {
  await click('编辑')
  expect(wrapper.text()).toContain('兼任家长')
  expect(wrapper.text()).toContain('家长详情')
  expect(wrapper.text()).toContain('老师和家长管理权限')
  put.mockRejectedValueOnce(Object.assign(new Error('该账号的手机号需单独核实，请联系有权限的管理员更正。'), { status: 409 }))
  await input('手机').setValue('13900000002')
  await click('保存')
  expect(error).toHaveBeenCalledWith(expect.stringContaining('家长详情'))
  expect(put).toHaveBeenCalledTimes(1)
  expect(input('手机').element.value).toBe('13900000002')
})

it('已填写的手机号不能被静默清空', async () => {
  await click('编辑')
  await input('手机').setValue(' ')
  await click('保存')
  expect(put).not.toHaveBeenCalled()
  expect(warning).toHaveBeenCalledWith('请核对老师手机号。')
})

async function answerConfirmation(action: string, answer: string) {
  await click(action)
  const dialog = Array.from(document.querySelectorAll('.el-message-box')).at(-1)
  if (!dialog) throw new Error('未打开确认框')
  const text = dialog.textContent
  const button = Array.from(dialog.querySelectorAll('button')).find(b => b.textContent?.trim() === answer)
  if (!button) throw new Error(`确认框未找到「${answer}」`)
  button.click()
  await flushPromises()
  return text
}

it('离职确认说明未使用邀请失效及复职后需重新邀请，取消不提交', async () => {
  expect(wrapper.text()).not.toContain('休假')
  const text = await answerConfirmation('设为离职', '取消')
  expect(text).toContain('李老师')
  expect(text).toContain('设为离职')
  expect(text).toContain('未使用邀请将失效')
  expect(text).toContain('复职后需重新邀请')
  expect(put).not.toHaveBeenCalled()
  expect(error).not.toHaveBeenCalled()
  expect(wrapper.text()).toContain('邀请')
})

it('离职后没有邀请入口，恢复在职后可重新生成邀请', async () => {
  await answerConfirmation('设为离职', '设为离职')
  expect(put).toHaveBeenNthCalledWith(1, '/admin/teachers/42/status', { status: 2 }, noReplay)
  expect(wrapper.text()).toContain('离职')
  expect(wrapper.findAll('button').some(b => b.text() === '邀请')).toBe(false)
  const text = await answerConfirmation('恢复在职', '恢复在职')
  expect(text).toContain('重新邀请')
  expect(put).toHaveBeenNthCalledWith(2, '/admin/teachers/42/status', { status: 1 }, noReplay)
  expect(post).not.toHaveBeenCalled()
  await click('邀请')
  await click('生成邀请码')
  expect(post).toHaveBeenCalledWith('/admin/teachers/42/invitation', undefined, noReplay)
  expect(wrapper.text()).toContain(invitationFixture)
})

it('离职提交失败时显示错误，仍保留在职状态和邀请入口', async () => {
  put.mockRejectedValueOnce(new Error('更新老师状态失败'))
  await answerConfirmation('设为离职', '设为离职')
  expect(error).toHaveBeenCalledWith('更新老师状态失败')
  expect(wrapper.text()).toContain('在职')
  expect(wrapper.findAll('button').some(b => b.text() === '邀请')).toBe(true)
})
