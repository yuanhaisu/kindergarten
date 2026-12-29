import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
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
      if (url === '/admin/teachers') return { list: [{ ...teacher, status, status_label: status === 1 ? '在职' : '离职' }], total: 1 }
      if (url === '/admin/teachers/42') return { ...teacher }
      if (url === '/admin/teachers/42/invitation') return issued || { invitation: null }
      if (url === '/admin/classes') return { list: [{ id: 3, name: '小班' }] }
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

function input(label: string) {
  const field = wrapper.findAll('.el-form-item').find(item => item.get('.el-form-item__label').text() === label)
  if (!field) throw new Error(`未找到「${label}」`)
  return field.get<HTMLInputElement>('input')
}

beforeEach(async () => {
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
