import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { stubResizeObserver } from '../helpers/stubs'
import { usePagination } from '~/composables/usePagination'
import DataTable from '~/components/common/DataTable.vue'
import SearchBar from '~/components/common/SearchBar.vue'
import Teachers from '~/pages/teachers/index.vue'
import Parents from '~/pages/parents/index.vue'
import Students from '~/pages/students/index.vue'
import Topbar from '~/components/layout/Topbar.vue'

const http = {
  get: vi.fn(), getBlob: vi.fn(), put: vi.fn(), post: vi.fn(), delete: vi.fn(),
  raw: { post: vi.fn() },
}
const confirm = vi.fn()
const message = { error: vi.fn(), success: vi.fn(), warning: vi.fn() }
const createAuth = () => reactive({ sessionVersion: 1, user: { id: 10, roles: [{ role: 'admin', kindergarten_id: 1 }] } })
let auth: ReturnType<typeof createAuth>
const permissions = reactive({ loaded: true, manage: true, classList: true, can(code: string) {
  if (code === 'student:view') return this.classList
  return code.endsWith(':view') || this.manage
} })
const teacher = { id: 5, nickname: '老师甲', classes: [], status: 1, status_label: '在职' }
const parent = { id: 8, nickname: '家长甲', children: [], status: 1, status_label: '正常' }
const teacherPath = '/admin/teachers/5'
const parentPath = '/admin/parents/8'
const phone = '13800001234'
const masked = '138****1234'
const pending = { confirmed: false, auth_version: 4 }
const identity = { id: 19, app_id: 'wxaaaaaaaaaaaaaaaa', open_id_masked: 'abc****' }
let data: Record<string, any>
let ElementPlus: any

enableAutoUnmount(afterEach)
beforeAll(async () => {
  stubResizeObserver()
  const stubs = {
    ref, reactive, watch, nextTick, onMounted, onUnmounted, computed, usePagination,
    useRoute: () => ({ query: {} }),
    useHttp: () => http,
    ElMessage: message, ElMessageBox: { confirm },
  }
  Object.entries(stubs).forEach(([k, v]) => vi.stubGlobal(k, v))
  ElementPlus = (await import('element-plus')).default
})

beforeEach(() => {
  vi.resetAllMocks()
  document.body.innerHTML = ''
  auth = createAuth()
  vi.stubGlobal('useAuthStore', () => auth)
  permissions.loaded = permissions.manage = permissions.classList = true
  vi.stubGlobal('usePermissionStore', () => permissions)
  confirm.mockResolvedValue('confirm')
  data = {
    '/admin/teachers': { list: [{ ...teacher, phone: masked, contact: pending }], total: 1 },
    '/admin/parents': { list: [{ ...parent, phone: masked, contact: pending }], total: 1 },
    [teacherPath]: { ...teacher, phone, contact: { ...pending, auth_version: 9 } },
    [parentPath]: { ...parent, phone, contact: { ...pending, auth_version: 7 } },
    [teacherPath + '/support']: { user_id: 5, identities: [], memberships: [] },
    [parentPath + '/support']: { user_id: 8, identities: [], memberships: [] },
    '/admin/classes': { list: [{ id: 1, name: '测试班' }] },
    '/admin/students': { list: [], total: 0 },
  }
  http.get.mockImplementation(async path => structuredClone(data[path]))
})

async function openPage(page: typeof Teachers | typeof Parents | typeof Students, attachTo?: HTMLElement) {
  const wrapper = mount(page, { attachTo, global: { plugins: [ElementPlus], components: { DataTable, SearchBar } } })
  await flushPromises()
  return wrapper
}

async function click(wrapper: VueWrapper, label: string) {
  const button = wrapper.findAll('button').find(b => !b.element.closest('.hidden-columns') && b.text().trim() === label)
  if (!button) throw new Error('未找到按钮 ' + label)
  await button.trigger('click')
  await flushPromises()
}

function mountTopbar() {
  vi.stubGlobal('useAppStore', () => ({ toggleSidebar: vi.fn() }))
  vi.stubGlobal('useAdminLogout', () => vi.fn())
  return mount(Topbar, { global: { plugins: [ElementPlus], stubs: { Breadcrumb: true } } })
}

describe('名册查看权限', () => {
  it('只有老师查看权限时，顶栏同号速查仅查老师，不受其他名册拒绝访问影响', async () => {
    vi.stubGlobal('usePermissionStore', () => ({ loaded: true, can: (need: string) => need === 'teacher:view' }))
    http.get.mockImplementation(async path => {
      if (path !== '/admin/teachers') throw Object.assign(new Error('dummy-sensitive-debug'), { status: 403 })
      return data[path]
    })
    const wrapper = mountTopbar()
    const input = wrapper.get('input')
    await input.setValue(phone)
    await input.trigger('keydown.enter')
    await flushPromises()
    expect(http.get.mock.calls.map(([path]) => path)).toEqual(['/admin/teachers'])
    expect(wrapper.text()).toContain('老师甲')
    expect(wrapper.text()).toContain(masked)
    expect(wrapper.text()).not.toMatch(/查询失败|家长甲|dummy-sensitive-debug/)
  })

  it('同号速查期间撤销家长查看权限，迟到的家长结果不能再显示', async () => {
    const grants = reactive(new Set(['teacher:view', 'parent:view']))
    vi.stubGlobal('usePermissionStore', () => ({ loaded: true, can: (need: string) => grants.has(need) }))
    let finish!: () => void
    const delayed = new Promise<void>(resolve => { finish = resolve })
    http.get.mockImplementation(async path => {
      if (path === '/admin/parents') await delayed
      return data[path]
    })
    const wrapper = mountTopbar()
    const input = wrapper.get('input')
    await input.setValue(phone)
    await input.trigger('keydown.enter')
    expect(http.get.mock.calls.map(([path]) => path)).toContain('/admin/parents')
    grants.delete('parent:view')
    finish()
    await flushPromises()
    expect(wrapper.text()).not.toContain('家长甲')
    expect(wrapper.get<HTMLInputElement>('input').element.value).toBe('')
    grants.clear()
    await flushPromises()
    expect(wrapper.find('input').exists()).toBe(false)
  })

  it('园方顶栏的老师速查可带原搜索条件进入名册', async () => {
    const navigate = vi.fn()
    vi.stubGlobal('navigateTo', navigate)
    const wrapper = mountTopbar()
    const input = wrapper.get('input')
    await input.setValue('老师甲')
    await input.trigger('keydown.enter')
    await flushPromises()
    const hit = wrapper.findAll('button').find(button => button.text().includes('老师甲'))
    expect(hit?.text()).toContain(masked)
    await hit!.trigger('click')
    expect(navigate).toHaveBeenCalledWith({ path: '/teachers', query: { keyword: '老师甲' } })
  })

  it.each([true, false])('仅可查看老师或码集未加载，不能编辑、查看邀请或读取身份（loaded=%s）', async loaded => {
    permissions.loaded = loaded
    permissions.manage = !loaded
    const wrapper = await openPage(Teachers)
    expect(wrapper.text()).toContain('老师甲')
    expect(wrapper.text()).not.toMatch(/编辑|添加老师|邀请|休假|设为离职|恢复在职|删除|待复核/)
    await click(wrapper, '详情')
    expect(wrapper.text()).toContain(masked)
    expect(wrapper.text()).not.toContain(phone)
    expect(wrapper.text()).not.toMatch(/解绑|复核|邀请/)
    expect(http.get.mock.calls.map(([path]) => path)).toEqual(['/admin/teachers', teacherPath])
    expect(http.getBlob).not.toHaveBeenCalled()
  })

  it('家长查看权限仍能打开基本信息，不读支持接口或透出完整手机号', async () => {
    permissions.manage = false
    const wrapper = await openPage(Parents)
    await click(wrapper, '详情')
    expect(wrapper.text()).toContain(masked)
    expect(wrapper.text()).not.toContain(phone)
    expect(wrapper.text()).not.toMatch(/解绑|添加家长|复核|更正手机号/)
    expect(http.get.mock.calls.map(([path]) => path)).toEqual(['/admin/parents', parentPath])
  })

  it('家长名册重读被拒后清空旧复核状态，不回显错误或迟到的同号查询结果', async () => {
    const wrapper = await openPage(Parents)
    expect(wrapper.text()).toContain('待复核')
    let finish!: (value: unknown) => void
    http.get.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    await click(wrapper, '查询')
    http.get.mockRejectedValueOnce(Object.assign(new Error('dummy-sensitive-debug'), { status: 403 }))
    await click(wrapper, '查询')
    expect(wrapper.text()).not.toContain(masked)
    expect(wrapper.text()).not.toMatch(/家长甲|待复核|暂无数据|dummy-sensitive-debug/)
    expect(wrapper.get('[role="alert"]').text()).toContain('没有操作权限，请联系园长。')
    expect(message.error).toHaveBeenCalledWith('没有操作权限，请联系园长。')
    finish(data['/admin/parents'])
    await flushPromises()
    expect(wrapper.text()).not.toMatch(/家长甲|待复核|暂无数据/)
    expect(wrapper.get('[role="alert"]').text()).toContain('没有操作权限，请联系园长。')
    await click(wrapper, '查询')
    expect(wrapper.text()).toContain('家长甲')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('只读家长名册翻页失败后可按原条件重试，迟到的失败不覆盖新查询的正常空结果', async () => {
    permissions.manage = false
    data['/admin/parents'].total = 21
    const wrapper = await openPage(Parents)
    const keyword = wrapper.get('input[placeholder="关键词"]')
    await keyword.setValue('家长')
    await click(wrapper, '查询')
    http.get.mockRejectedValueOnce(Object.assign(new Error('dummy-sensitive-debug'), { status: 503 }))
    await wrapper.get('button.btn-next').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('暂时无法读取家长名册')
    expect(wrapper.text()).not.toMatch(/家长甲|暂无数据|dummy-sensitive-debug|添加家长/)
    expect(http.get).toHaveBeenCalledTimes(3)

    let fail!: (reason: unknown) => void
    http.get.mockReturnValueOnce(new Promise((_, reject) => { fail = reject }))
    await click(wrapper, '重试')
    expect(http.get).toHaveBeenCalledTimes(4)
    expect(http.get).toHaveBeenLastCalledWith('/admin/parents', { params: { page: 2, page_size: 20, keyword: '家长' } })
    expect(wrapper.text()).not.toMatch(/家长甲|暂无数据/)
    await keyword.setValue('无匹配')
    http.get.mockResolvedValueOnce({ list: [], total: 0 })
    await click(wrapper, '查询')
    expect(http.get).toHaveBeenLastCalledWith('/admin/parents', { params: { page: 1, page_size: 20, keyword: '无匹配' } })
    fail({ status: 403 })
    await flushPromises()
    expect(wrapper.text()).toContain('暂无数据')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(message.error).toHaveBeenCalledTimes(1)
  })

  it('家长名册翻页失败后修改关键词再重试，从新条件的第一页恢复', async () => {
    data['/admin/parents'].total = 21
    const wrapper = await openPage(Parents)
    http.get.mockRejectedValueOnce({ status: 503 })
    await wrapper.get('button.btn-next').trigger('click')
    await flushPromises()
    await wrapper.get('input[placeholder="关键词"]').setValue('家长甲')
    await click(wrapper, '重试')
    expect(http.get).toHaveBeenLastCalledWith('/admin/parents', { params: { page: 1, page_size: 20, keyword: '家长甲' } })
    expect(wrapper.text()).toContain('家长甲')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it.each([
    [403, '重置', undefined],
    [200, '重置', undefined],
    [200, '查询', '新条件'],
  ] as const)('家长名册第二页返回 %i 后点击一次%s，只请求一次第一页', async (status, action, nextKeyword) => {
    data['/admin/parents'].total = 21
    const wrapper = await openPage(Parents)
    const input = wrapper.get<HTMLInputElement>('input[placeholder="关键词"]')
    await input.setValue('原条件')
    await click(wrapper, '查询')
    if (status === 403) http.get.mockRejectedValueOnce({ status })
    await wrapper.get('button.btn-next').trigger('click')
    await flushPromises()
    expect(http.get).toHaveBeenCalledTimes(3)
    expect(http.get).toHaveBeenLastCalledWith('/admin/parents', { params: { page: 2, page_size: 20, keyword: '原条件' } })
    expect(wrapper.find('[role="alert"]').exists()).toBe(status === 403)

    if (nextKeyword) await input.setValue(nextKeyword)
    http.get.mockResolvedValueOnce({ list: [{ ...parent, nickname: '新结果' }], total: 1 })
    await click(wrapper, action)
    expect(http.get).toHaveBeenCalledTimes(4)
    expect(http.get).toHaveBeenLastCalledWith('/admin/parents', { params: { page: 1, page_size: 20, keyword: nextKeyword } })
    expect(input.element.value).toBe(nextKeyword ?? '')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('新结果')
  })
})

describe('园内预录复核', () => {
  it('共享园老师详情能查看本端绑定及解绑，提示邀请失效，不显示专属复核', async () => {
    delete data[teacherPath].contact
    delete data['/admin/teachers'].list[0].contact
    data[teacherPath + '/support'].identities = [identity]
    const wrapper = await openPage(Teachers)
    await click(wrapper, '详情')
    expect(http.get).toHaveBeenCalledWith(teacherPath + '/support')
    expect(wrapper.text()).toContain(identity.open_id_masked)
    expect(wrapper.text()).not.toContain('确认复核')
    http.delete.mockImplementationOnce(async () => { data[teacherPath + '/support'].identities = [] })
    await click(wrapper, '解绑')
    expect(confirm.mock.calls[0][0]).toContain('未使用的邀请将失效')
    expect(http.delete).toHaveBeenCalledWith(teacherPath + '/identities/19', { noAdminAuthReplay: true })
    expect(wrapper.text()).toContain('未绑定微信')
    expect(wrapper.text()).not.toContain(identity.open_id_masked)
    expect(http.post).not.toHaveBeenCalled()
  })

  it('身份支持暂不可用时仍可核对基本档案，重读前不显示绑定或复核操作', async () => {
    const wrapper = await openPage(Teachers)
    http.get.mockResolvedValueOnce(data[teacherPath]).mockRejectedValueOnce(new Error('dummy-sensitive-debug'))
    await click(wrapper, '详情')
    expect(wrapper.text()).toContain('老师 ID 5')
    expect(wrapper.text()).not.toMatch(/dummy-sensitive-debug|确认复核|未绑定微信/)
    await click(wrapper, '重新读取')
    expect(wrapper.text()).toContain('确认复核')
  })

  it.each([401, 403, 404])('身份支持拒绝访问时撤下资料和完整号码 %s', async status => {
    const wrapper = await openPage(Teachers)
    http.get.mockResolvedValueOnce(data[teacherPath]).mockRejectedValueOnce({ status })
    await click(wrapper, '详情')
    expect(wrapper.text()).not.toContain('老师 ID 5')
    expect(wrapper.text()).not.toContain(phone)
    expect(wrapper.text()).not.toMatch(/确认复核|未绑定微信/)
  })

  it('专属园按详情的离职状态保留带班只读信息，改资料不回写带班', async () => {
    Object.assign(data[teacherPath], {
      status: 2, status_label: '离职',
      classes: [{ class_id: 1, class_name: '测试班', title: 'head', title_label: '班主任' }],
    })
    const wrapper = await openPage(Teachers)
    await click(wrapper, '编辑')
    const dialog = wrapper.findComponent({ name: 'ElDialog' })
    expect(dialog.text()).toContain('测试班')
    expect(dialog.text()).toContain('班主任')
    expect(dialog.text()).toContain('恢复在职后')
    expect(dialog.text()).not.toMatch(/添加班级|删除/)
    expect(dialog.findAllComponents({ name: 'ElSelect' })).toHaveLength(0)
    await wrapper.get('input[aria-label="老师昵称"]').setValue('老师乙')
    await click(wrapper, '保存')
    expect(http.put.mock.calls[0][1]).toMatchObject({ nickname: '老师乙' })
    expect(http.put.mock.calls[0][1]).not.toHaveProperty('class_assignments')
  })

  it('只有老师管理和查看权限时不请求班级目录，仍可换号，不能进入无法完成的添加表单', async () => {
    permissions.classList = false
    data[teacherPath].classes = [{ class_id: 1, class_name: '测试班', title: 'head', title_label: '班主任' }]
    const wrapper = await openPage(Teachers)
    await click(wrapper, '编辑')
    expect(http.get.mock.calls.map(([path]) => path)).not.toContain('/admin/classes')
    const dialog = wrapper.findComponent({ name: 'ElDialog' })
    expect(dialog.text()).toContain('测试班')
    expect(dialog.text()).not.toMatch(/离职|添加班级/)
    await wrapper.get('input[aria-label="老师手机号"]').setValue('13800004321')
    await click(wrapper, '保存')
    expect(http.put.mock.calls[0][1]).toEqual({ phone: '13800004321', original_phone: phone })
    expect(wrapper.findAll('button').find(b => b.text().trim() === '添加老师')?.attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('查看班级')
  })

  it('专属园历史老师的本园昵称和实名均为空，仍可只更正手机号', async () => {
    Object.assign(data[teacherPath], { nickname: '', real_name: '' })
    const wrapper = await openPage(Teachers)
    await click(wrapper, '编辑')
    await wrapper.get('input[aria-label="老师手机号"]').setValue('13800004321')
    await click(wrapper, '保存')
    expect(http.put).toHaveBeenCalledWith(teacherPath, {
      phone: '13800004321', original_phone: phone,
    }, { noAdminAuthReplay: true })
  })

  it('专属园历史老师空昵称不标必填，调整带班时只提交带班', async () => {
    Object.assign(data[teacherPath], {
      nickname: '', classes: [{ class_id: 1, class_name: '测试班', title: 'head', title_label: '班主任' }],
    })
    const wrapper = await openPage(Teachers)
    await click(wrapper, '编辑')
    const nickname = wrapper.get('input[aria-label="老师昵称"]')
    expect(nickname.element.closest('.el-form-item')?.classList).not.toContain('is-required')
    const selects = wrapper.findComponent({ name: 'ElDialog' }).findAllComponents({ name: 'ElSelect' })
    selects[1].vm.$emit('update:modelValue', 'assistant')
    await click(wrapper, '保存')
    expect(http.put).toHaveBeenCalledWith(teacherPath, { class_assignments: [{ class_id: 1, title: 'assistant' }] })
  })

  it.each([
    { scenario: '共享园原昵称为空', contact: undefined, original: '', value: '', required: true },
    { scenario: '专属园主动清空已有昵称', contact: pending, original: '老师甲', value: '', required: true },
    { scenario: '专属园将空昵称改为纯空格', contact: pending, original: '', value: '  ', required: false },
  ])('$scenario 时不能保存换号', async ({ contact, original, value, required }) => {
    Object.assign(data[teacherPath], { contact, nickname: original })
    const wrapper = await openPage(Teachers)
    await click(wrapper, '编辑')
    const nickname = wrapper.get('input[aria-label="老师昵称"]')
    expect(nickname.element.closest('.el-form-item')?.classList.contains('is-required')).toBe(required)
    await nickname.setValue(value)
    await wrapper.get('input[aria-label="老师手机号"]').setValue('13800004321')
    await click(wrapper, '保存')
    expect(http.put).not.toHaveBeenCalled()
    expect(message.warning).toHaveBeenCalledWith(expect.stringContaining('昵称'))
  })

  it('专属园在职老师换号不回写详情打开时的带班，实际调整班级时才发送带班', async () => {
    data[teacherPath].classes = [{ class_id: 1, class_name: '测试班', title: 'head', title_label: '班主任' }]
    const wrapper = await openPage(Teachers)
    await click(wrapper, '编辑')
    await wrapper.get('input[aria-label="老师手机号"]').setValue('13800004321')
    await click(wrapper, '保存')
    expect(http.put.mock.calls[0][1]).not.toHaveProperty('class_assignments')
    expect(http.put.mock.calls[0][1]).not.toHaveProperty('gender')
    expect(http.put.mock.calls[0][1]).not.toHaveProperty('education')
    const next = await openPage(Teachers)
    await click(next, '编辑')
    const selects = next.findComponent({ name: 'ElDialog' }).findAllComponents({ name: 'ElSelect' })
    selects[1].vm.$emit('update:modelValue', 'assistant')
    await click(next, '保存')
    expect(http.put.mock.calls[1][1].class_assignments).toEqual([{ class_id: 1, title: 'assistant' }])
  })

  it.each([0, 12])('专属园首次预录只能在详情复核，编辑资料不会提交空原号换号，版本 %i', async version => {
    data[teacherPath].contact.auth_version = version
    data[teacherPath].phone = ''
    const wrapper = await openPage(Teachers)
    await click(wrapper, '编辑')
    expect(wrapper.text()).toContain('请在详情中首次登记')
    expect(wrapper.find('input[aria-label="老师手机号"]').exists()).toBe(false)
    await wrapper.get('input[aria-label="老师昵称"]').setValue('新昵称')
    await click(wrapper, '保存')
    expect(http.put.mock.calls[0][1]).toEqual({ nickname: '新昵称' })
    expect(http.put.mock.calls[0][1]).not.toHaveProperty('phone')
    expect(http.put.mock.calls[0][1]).not.toHaveProperty('original_phone')
  })

  it.each([[Teachers, teacherPath], [Parents, parentPath]] as const)('历史成员无号码且版本已推进时按详情首次登记，冲突重读使用新版本 %#', async (page, path) => {
    // 列表仍有旧掩码和旧版本，详情已经没有本园号码。
    Object.assign(data[path], { phone: '', contact: { confirmed: false, auth_version: 11 } })
    const wrapper = await openPage(page)
    await click(wrapper, '详情')
    expect(wrapper.text()).toContain('首次登记')
    expect(wrapper.text()).not.toMatch(/更正手机号|号码有误时/)
    const submit = async () => {
      await wrapper.get('input[aria-label="复核手机号"]').setValue(phone)
      await wrapper.get('input[value="in_person"]').setValue()
      await click(wrapper, '确认复核')
    }
    http.post.mockRejectedValueOnce({ status: 409 })
    await submit()
    expect(http.post.mock.calls[0].slice(0, 2)).toEqual([path + '/contact/confirm', { phone, auth_version: 11, reason: 'in_person' }])
    expect(wrapper.text()).not.toContain('确认复核')
    data[path].contact.auth_version = 12
    await click(wrapper, '重新读取')
    expect(http.post).toHaveBeenCalledTimes(1)
    http.post.mockImplementationOnce(async () => {
      Object.assign(data[path], { phone, contact: { confirmed: true, auth_version: 13 } })
    })
    await submit()
    expect(http.post.mock.calls[1][1]).toEqual({ phone, auth_version: 12, reason: 'in_person' })
    expect(wrapper.text()).toContain('已确认')
    expect(http.put).not.toHaveBeenCalled()
  })

  it('已有本园预录时不能通过版本 0 复核另一个号码', async () => {
    data[teacherPath].contact.auth_version = 0
    const wrapper = await openPage(Teachers)
    await click(wrapper, '详情')
    expect(wrapper.text()).not.toContain('首次登记')
    await wrapper.get('input[aria-label="复核手机号"]').setValue('13800004321')
    await wrapper.get('input[value="in_person"]').setValue()
    await click(wrapper, '确认复核')
    expect(http.post).not.toHaveBeenCalled()
  })

  it.each([
    [Teachers, teacherPath, 'in_person', 9],
    [Parents, parentPath, 'records_checked', 7],
  ] as const)('复核重新检查号码与关系，只使用详情版本，成功重新读取 %#', async (page, path, reason, auth_version) => {
    const wrapper = await openPage(page)
    expect(wrapper.text()).toContain('待复核')
    await click(wrapper, '详情')
    expect(http.get).toHaveBeenCalledWith(path + '/support')
    expect(wrapper.text()).not.toContain('auth_version')
    const input = wrapper.get('input[aria-label="复核手机号"]')
    await input.setValue(masked)
    await click(wrapper, '确认复核')
    expect(http.post).not.toHaveBeenCalled()
    await input.setValue('+86 138-0000-1234')
    await click(wrapper, '确认复核')
    expect(http.post).not.toHaveBeenCalled()
    await wrapper.get('input[value="' + reason + '"]').setValue()
    http.post.mockImplementationOnce(async () => {
      data[path].contact = { confirmed: true, auth_version: auth_version + 1 }
      return {}
    })
    await click(wrapper, '确认复核')
    expect(http.post).toHaveBeenCalledTimes(1)
    expect(http.post.mock.calls[0].slice(0, 2)).toEqual([path + '/contact/confirm', { phone, auth_version, reason }])
    expect(http.get.mock.calls.filter(([p]) => p === path)).toHaveLength(2)
    expect(wrapper.text()).toContain('已确认')
    expect(wrapper.get('[role=status]').text()).toContain('联系方式已确认')
    expect(wrapper.find('input[aria-label="复核手机号"]').exists()).toBe(false)
  })

  it('首次人工登记显式提交版本 0，冲突后隐藏表单且只允许重读', async () => {
    data[teacherPath].phone = ''
    data[teacherPath].contact.auth_version = 0
    const wrapper = await openPage(Teachers)
    await click(wrapper, '详情')
    await wrapper.get('input[aria-label="复核手机号"]').setValue(phone)
    await wrapper.get('input[value="in_person"]').setValue()
    http.post.mockRejectedValueOnce({ status: 409, message: 'dummy-debug' })
    await click(wrapper, '确认复核')
    expect(http.post.mock.calls[0][1]).toEqual({ phone, reason: 'in_person', auth_version: 0 })
    expect(wrapper.text()).not.toContain('dummy-debug')
    expect(wrapper.text()).not.toContain('确认复核')
    await click(wrapper, '重新读取')
    expect(http.post).toHaveBeenCalledTimes(1)
    expect(wrapper.get<HTMLInputElement>('input[aria-label="复核手机号"]').element.value).toBe('')
  })

  it.each([[Teachers, teacherPath], [Parents, parentPath]] as const)('解绑只作用当前成员，重读后再允许复核 %#', async (page, path) => {
    data[path + '/support'].identities = [identity]
    const wrapper = await openPage(page)
    await click(wrapper, '详情')
    expect(wrapper.text()).toContain('abc****')
    expect(wrapper.text()).not.toContain('确认复核')
    confirm.mockRejectedValueOnce('cancel')
    await click(wrapper, '解绑')
    expect(http.delete).not.toHaveBeenCalled()
    http.delete.mockImplementationOnce(async () => {
      data[path + '/support'].identities = []
      return { identities: [] }
    })
    await click(wrapper, '解绑')
    expect(http.delete.mock.calls[0][0]).toBe(path + '/identities/19')
    expect(http.get.mock.calls.filter(([p]) => p === path)).toHaveLength(2)
    expect(wrapper.text()).toContain('确认复核')
  })

  it('共享园仍可更正家长手机号，不显示专属复核操作', async () => {
    delete data[parentPath].contact
    delete data['/admin/parents'].list[0].contact
    const wrapper = await openPage(Parents)
    await click(wrapper, '详情')
    expect(wrapper.text()).not.toContain('复核')
    expect(wrapper.text()).toContain('老师和家长管理权限')
    expect(wrapper.text()).toContain('未使用的老师邀请将失效')
    await wrapper.get('input[aria-label="更正手机号"]').setValue('13800000001')
    await click(wrapper, '保存新号码')
    expect(http.put).toHaveBeenCalledWith(parentPath + '/phone', { phone: '13800000001' }, { noAdminAuthReplay: true })
  })

  it.each(['+86 138-0000-1234', 'legacy-incomplete'])('共享园只改昵称不改写历史号码 %s', async oldPhone => {
    delete data['/admin/teachers'].list[0].contact
    delete data[teacherPath].contact
    data[teacherPath].phone = oldPhone
    const wrapper = await openPage(Teachers)
    await click(wrapper, '编辑')
    await wrapper.get('input[aria-label="老师昵称"]').setValue('新昵称')
    await click(wrapper, '保存')
    expect(http.put).toHaveBeenCalledTimes(1)
    expect(http.put.mock.calls[0][1]).toMatchObject({ nickname: '新昵称' })
    expect(http.put.mock.calls[0][1]).not.toHaveProperty('phone')
    expect(http.put.mock.calls[0][1]).not.toHaveProperty('original_phone')
  })

  it('换号提交后离开页面，迟到的成功不再打开详情、查询名册或提示', async () => {
    let finish!: () => void
    http.put.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve }))
    const wrapper = await openPage(Teachers)
    await click(wrapper, '编辑')
    await wrapper.get('input[aria-label="老师手机号"]').setValue('13800004321')
    await click(wrapper, '保存')
    expect(http.put).toHaveBeenCalledTimes(1)
    const count = http.get.mock.calls.length
    wrapper.unmount()
    finish()
    await flushPromises()
    expect(http.get).toHaveBeenCalledTimes(count)
    expect(message.success).not.toHaveBeenCalled()
    expect(message.error).not.toHaveBeenCalled()
  })

  it.each(['success', 'failure'])('换号请求晚到不干扰另一位老师的编辑 %s', async outcome => {
    const other = { ...teacher, id: 6, nickname: '老师乙', contact: pending }
    data['/admin/teachers'].list.push({ ...other, phone: masked })
    data['/admin/teachers'].total = 2
    data['/admin/teachers/6'] = { ...other, phone: '13800007890' }
    let finish!: () => void
    http.put.mockReturnValueOnce(new Promise<void>((resolve, reject) => {
      finish = () => outcome === 'success' ? resolve() : reject({ status: 409 })
    }))
    const wrapper = await openPage(Teachers)
    await click(wrapper, '编辑')
    await wrapper.get('input[aria-label="老师手机号"]').setValue('13800004321')
    await click(wrapper, '保存')
    expect(http.put.mock.calls[0][0]).toBe(teacherPath)
    await click(wrapper, '取消')
    const edit = wrapper.findAll('button').filter(b => !b.element.closest('.hidden-columns') && b.text().trim() === '编辑')
    await edit[1].trigger('click')
    await flushPromises()
    const field = wrapper.get<HTMLInputElement>('input[aria-label="老师昵称"]')
    expect(field.element.value).toBe('老师乙')
    await field.setValue('编辑中的昵称')
    finish()
    await flushPromises()
    expect(http.get.mock.calls.filter(([path]) => path === '/admin/teachers/6')).toHaveLength(1)
    expect(wrapper.findComponent({ name: 'ElDialog' }).props('modelValue')).toBe(true)
    expect(field.element.value).toBe('编辑中的昵称')
    expect(message.error).not.toHaveBeenCalled()
    expect(message.success).not.toHaveBeenCalled()
    await click(wrapper, '保存')
    expect(http.put.mock.calls[1][0]).toBe('/admin/teachers/6')
    expect(http.put.mock.calls[1][1]).toEqual({ nickname: '编辑中的昵称' })
  })

  it('未编辑的老师资料不会发送空的更新', async () => {
    const wrapper = await openPage(Teachers)
    await click(wrapper, '编辑')
    await click(wrapper, '保存')
    expect(http.put).not.toHaveBeenCalled()
  })

  it('老师普通编辑不重写未修改的号码，明确换号后重新打开详情', async () => {
    const wrapper = await openPage(Teachers)
    await click(wrapper, '编辑')
    expect(wrapper.text()).not.toContain('兼任家长')
    await wrapper.get('input[aria-label="老师昵称"]').setValue('新昵称')
    await click(wrapper, '保存')
    expect(http.put.mock.calls[0][1]).toEqual({ nickname: '新昵称' })
    expect(http.put.mock.calls[0][1]).not.toHaveProperty('phone')
    expect(http.put.mock.calls[0][1]).not.toHaveProperty('original_phone')
    await click(wrapper, '编辑')
    await wrapper.get('input[aria-label="老师手机号"]').setValue('+86 138-0000-4321')
    await click(wrapper, '保存')
    expect(http.put.mock.calls[1][1]).toMatchObject({ phone: '13800004321', original_phone: phone })
    expect(http.put.mock.calls[1][2]).toEqual({ noAdminAuthReplay: true })
    expect(wrapper.text()).toContain('确认复核')
  })

  it('缺少查看学生权限时停用添加家长，仍可进入家长详情更正号码和复核', async () => {
    permissions.classList = false
    const wrapper = await openPage(Parents)
    const add = wrapper.findAll('button').find(button => button.text().trim() === '添加家长')
    expect(add?.attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('查看学生')
    await click(wrapper, '添加家长')
    expect(http.get.mock.calls.map(([path]) => path)).not.toContain('/admin/classes')
    await click(wrapper, '详情')
    expect(wrapper.text()).toContain('更正手机号')
    expect(wrapper.text()).toContain('确认复核')
  })

  async function selectParentClass(wrapper: VueWrapper, id: number) {
    const menus = wrapper.findComponent({ name: 'ElDialog' }).findAllComponents({ name: 'ElSelect' })
    menus[0].vm.$emit('update:modelValue', id)
    menus[0].vm.$emit('change', id)
    await flushPromises()
    return menus[1]
  }

  async function fillParent(wrapper: VueWrapper, name: string, number: string) {
    await wrapper.get('input[aria-label="家长姓名"]').setValue(name)
    await wrapper.get('input[aria-label="家长昵称"]').setValue(name)
    await wrapper.get('input[aria-label="家长手机号"]').setValue(number)
    const students = await selectParentClass(wrapper, 1)
    students.vm.$emit('update:modelValue', 9)
  }

  it.each(['success', 'failure'])('关闭动画中收到家长新增结果时不唤起旧详情 %s', async outcome => {
    const { wrapper, finish } = await pendingParent(outcome)
    await wrapper.get('button.el-dialog__headerbtn').trigger('click')
    finish()
    await flushPromises()
    expect(http.get).not.toHaveBeenCalledWith(parentPath)
    expect(http.get).not.toHaveBeenCalledWith(parentPath + '/support')
    expect(message.success).not.toHaveBeenCalled()
    expect(message.error).not.toHaveBeenCalled()
  })

  it('添加家长遇班级查询失败时可重试，真实空目录不打开不能提交的表单', async () => {
    const wrapper = await openPage(Parents)
    const dialog = () => wrapper.getComponent({ name: 'ElDialog' })
    http.get.mockRejectedValueOnce(new Error('private-test-input'))
    await click(wrapper, '添加家长')
    expect(dialog().props('modelValue')).toBe(false)
    expect(message.error).toHaveBeenCalledWith(expect.stringContaining('读取班级'))
    expect(JSON.stringify(message.error.mock.calls)).not.toContain('private-test-input')
    http.get.mockResolvedValueOnce({ list: [], total: 0 })
    await click(wrapper, '添加家长')
    expect(dialog().props('modelValue')).toBe(false)
    expect(message.warning).toHaveBeenCalledWith(expect.stringContaining('暂无可选班级'))
    await click(wrapper, '添加家长')
    expect(dialog().props('modelValue')).toBe(true)
    expect(http.post).not.toHaveBeenCalled()
  })

  it('添加家长遇学生目录异常可按当前班级重试，空班级和失败分开显示', async () => {
    const wrapper = await openPage(Parents)
    await click(wrapper, '添加家长')
    http.get.mockRejectedValueOnce(new Error('private-test-input'))
    await selectParentClass(wrapper, 1)
    expect(wrapper.text()).toContain('重新查询学生')
    expect(wrapper.text()).not.toContain('private-test-input')
    await click(wrapper, '重新查询学生')
    expect(wrapper.text()).toContain('该班暂无可选学生')
    expect(wrapper.text()).not.toContain('重新查询学生')
    expect(http.post).not.toHaveBeenCalled()
  })

  async function pendingParent(outcome: string, withSearch = false) {
    data['/admin/students'] = { list: [{ id: 9, name: '合成学生', student_no: 'A' }] }
    let finish!: () => void
    http.post.mockReturnValueOnce(new Promise((resolve, reject) => {
      finish = () => outcome === 'success' ? resolve({ id: 8 }) : reject({ status: 409 })
    }))
    if (withSearch) data['/admin/parents'].total = 21
    const wrapper = await openPage(Parents)
    if (withSearch) {
      await wrapper.get('input[placeholder="关键词"]').setValue('旧园条件')
      await click(wrapper, '查询')
      await wrapper.get('button.btn-next').trigger('click')
      await flushPromises()
      expect(http.get).toHaveBeenLastCalledWith('/admin/parents', { params: { page: 2, page_size: 20, keyword: '旧园条件' } })
    }
    await click(wrapper, '添加家长')
    await fillParent(wrapper, '家长甲', phone)
    await click(wrapper, '保存')
    expect(http.post).toHaveBeenCalledWith('/admin/parents', expect.objectContaining({ nickname: '家长甲' }))
    return { wrapper, finish }
  }

  it.each(['success', 'failure'])('取消后重新添加家长，前一次保存迟到不关闭新表单或打开旧档案 %s', async outcome => {
    const { wrapper, finish } = await pendingParent(outcome)
    await click(wrapper, '取消')
    await click(wrapper, '添加家长')
    await fillParent(wrapper, '家长乙', '13800004321')
    finish()
    await flushPromises()
    expect(wrapper.findComponent({ name: 'ElDialog' }).props('modelValue')).toBe(true)
    expect(wrapper.get<HTMLInputElement>('input[aria-label="家长姓名"]').element.value).toBe('家长乙')
    expect(http.get).not.toHaveBeenCalledWith(parentPath)
    expect(http.get).not.toHaveBeenCalledWith(parentPath + '/support')
    expect(message.error).not.toHaveBeenCalled()
    expect(message.success).not.toHaveBeenCalled()
  })

  it('重新添加家长可以立即保存，前一次返回不能解除当前保存的防重复提交', async () => {
    const { wrapper, finish } = await pendingParent('success')
    await click(wrapper, '取消')
    await click(wrapper, '添加家长')
    await fillParent(wrapper, '家长乙', '13800004321')
    let saved!: () => void
    http.post.mockReturnValueOnce(new Promise(resolve => { saved = () => resolve({ id: 10 }) }))
    await click(wrapper, '保存')
    expect(http.post).toHaveBeenLastCalledWith('/admin/parents', expect.objectContaining({ nickname: '家长乙' }))
    finish()
    await flushPromises()
    await click(wrapper, '保存')
    expect(http.post).toHaveBeenCalledTimes(2)
    expect(message.success).not.toHaveBeenCalled()
    data['/admin/parents/10'] = { ...data[parentPath], id: 10, nickname: '家长乙', phone: '13800004321' }
    data['/admin/parents/10/support'] = { user_id: 10, identities: [], memberships: [] }
    saved()
    await flushPromises()
    expect(wrapper.text()).toContain('家长 ID 10')
    expect(http.get).not.toHaveBeenCalledWith(parentPath)
    expect(message.success).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['离开页面', 'success'], ['离开页面', 'failure'],
    ['撤权后恢复', 'success'], ['撤权后恢复', 'failure'],
    ['仅撤销查看学生权限', 'success'], ['仅撤销查看学生权限', 'failure'],
    ['同权限切园', 'success'], ['同权限切园', 'failure'],
    ['同账号重新登录', 'success'], ['同权限换账号', 'success'],
  ])('添加家长后%s，迟到的保存不读名册、打开详情或提示 %s', async (action, outcome) => {
    const switched = action === '同权限切园'
    const { wrapper, finish } = await pendingParent(outcome, switched)
    const before = http.get.mock.calls.length
    if (action === '离开页面') {
      wrapper.unmount()
    } else {
      if (action === '撤权后恢复') {
        permissions.manage = false
        await flushPromises()
        expect(wrapper.text()).not.toContain('添加家长')
        permissions.manage = true
      } else if (action === '仅撤销查看学生权限') {
        permissions.classList = false
      } else if (action === '同权限切园') {
        data['/admin/parents'] = { list: [], total: 0 }
        auth.user.roles[0].kindergarten_id++
      } else if (action === '同账号重新登录') {
        auth.sessionVersion++
      } else {
        auth.user.id++
      }
      await flushPromises()
      expect(wrapper.findComponent({ name: 'ElDialog' }).props('modelValue')).toBe(false)
      if (switched) {
        expect(wrapper.get<HTMLInputElement>('input[placeholder="关键词"]').element.value).toBe('')
        expect(wrapper.text()).not.toContain('家长甲')
        expect(wrapper.text()).toContain('暂无数据')
        expect(http.get).toHaveBeenCalledTimes(before + 1)
        expect(http.get).toHaveBeenLastCalledWith('/admin/parents', { params: { page: 1, page_size: 20, keyword: undefined } })
      }
    }
    const count = http.get.mock.calls.length
    finish()
    await flushPromises()
    expect(http.get).toHaveBeenCalledTimes(count)
    expect(message.success).not.toHaveBeenCalled()
    expect(message.error).not.toHaveBeenCalled()
  })

  it.each(['撤权后恢复', '撤销再恢复查看学生权限', '改看档案', '再次添加并取消'])('添加家长等待班级目录时%s，旧目录返回不再弹窗', async action => {
    const wrapper = await openPage(Parents)
    let finish!: (value: unknown) => void
    http.get.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    await click(wrapper, '添加家长')
    expect(wrapper.findComponent({ name: 'ElDialog' }).props('modelValue')).toBe(false)
    if (action === '撤权后恢复') {
      permissions.manage = false
      permissions.manage = true
    } else if (action === '撤销再恢复查看学生权限') {
      permissions.classList = false
      permissions.classList = true
    } else if (action === '改看档案') {
      await click(wrapper, '详情')
      expect(wrapper.text()).toContain('家长 ID 8')
    } else {
      await click(wrapper, '添加家长')
      await click(wrapper, '取消')
    }
    finish(data['/admin/classes'])
    await flushPromises()
    expect(wrapper.findComponent({ name: 'ElDialog' }).props('modelValue')).toBe(false)
  })

  it.each(['取消重开', '切班后选回'])('添加家长%s，前一次同班学生查询晚到不能覆盖最新选择', async action => {
    data['/admin/classes'].list.push({ id: 2, name: '测试二班' })
    const wrapper = await openPage(Parents)
    await click(wrapper, '添加家长')
    let finish!: (value: unknown) => void
    http.get.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    await selectParentClass(wrapper, 1)
    if (action === '取消重开') {
      await click(wrapper, '取消')
      await click(wrapper, '添加家长')
    } else {
      await selectParentClass(wrapper, 2)
    }
    data['/admin/students'] = { list: [{ id: 9, name: '合成学生', student_no: 'A' }] }
    await fillParent(wrapper, '家长甲', phone)
    finish({ list: [{ id: 11, name: '旧学生', student_no: 'B' }] })
    await flushPromises()
    http.post.mockResolvedValueOnce({ id: 8 })
    await click(wrapper, '保存')
    expect(http.post).toHaveBeenCalledWith('/admin/parents', expect.objectContaining({
      student_bindings: [{ student_id: 9, relation: 'mother', is_primary: true }],
    }))
  })

  it.each(['father', 'mother', 'grandfather', 'grandmother', 'other'])('添加家长只提交填写过的资料，选择 %s 不推断性别', async relation => {
    data['/admin/students'] = { list: [{ id: 9, name: '合成学生', student_no: 'A' }] }
    http.post.mockResolvedValueOnce({ id: 8 })
    const wrapper = await openPage(Parents)
    await click(wrapper, '添加家长')
    await fillParent(wrapper, '家长甲', phone)
    const dialog = wrapper.findComponent({ name: 'ElDialog' })
    dialog.findAllComponents({ name: 'ElSelect' })[2].vm.$emit('update:modelValue', relation)
    dialog.findComponent({ name: 'ElSwitch' }).vm.$emit('update:modelValue', false)
    await click(wrapper, '保存')
    expect(http.post.mock.calls).toStrictEqual([['/admin/parents', {
      real_name: '家长甲', nickname: '家长甲', phone,
      student_bindings: [{ student_id: 9, relation, is_primary: false }],
    }]])
  })

  it('新建家长需先核实姓名、学生和号码，加入后展示本园档案', async () => {
    data['/admin/students'] = { list: [{ id: 9, name: '合成学生', student_no: 'A' }] }
    http.post.mockResolvedValueOnce({ id: 8 })
    const wrapper = await openPage(Parents)
    await click(wrapper, '添加家长')
    await wrapper.get('input[aria-label="家长手机号"]').setValue('+86 138-0000-1234')
    const students = await selectParentClass(wrapper, 1)
    students.vm.$emit('update:modelValue', 9)
    await click(wrapper, '保存')
    expect(http.post).not.toHaveBeenCalled()
    await wrapper.get('input[aria-label="家长姓名"]').setValue('家长甲')
    await wrapper.get('input[aria-label="家长昵称"]').setValue('家长甲')
    await click(wrapper, '保存')
    expect(http.post.mock.calls[0][1]).toMatchObject({ phone, student_bindings: [{ student_id: 9 }] })
    expect(wrapper.text()).toContain('确认复核')
  })
})

describe('老师邀请', () => {
  const invitationPath = teacherPath + '/invitation'
  const validInvite = { token: 'dummy-invite', status: 1, expires_at: '2099-01-01T12:00:00Z' }

  it.each(['重新登录', '换园', '换人'])('老师名册在同权限下%s也清除旧邀请和查询条件', async action => {
    data['/admin/teachers'].list[0].contact = { confirmed: true, auth_version: 4 }
    data[invitationPath] = validInvite
    http.getBlob.mockRejectedValue({ status: 503 })
    const wrapper = await openPage(Teachers)
    await wrapper.get('input[placeholder="关键词"]').setValue('旧园搜索')
    await click(wrapper, '查询')
    await click(wrapper, '邀请')
    expect(wrapper.text()).toContain('dummy-invite')
    data['/admin/teachers'] = { list: [{ ...teacher, id: 12, nickname: '新名单' }], total: 1 }
    if (action === '重新登录') auth.sessionVersion++
    else if (action === '换园') auth.user.roles[0].kindergarten_id++
    else auth.user.id++
    await flushPromises()
    expect(wrapper.text()).not.toMatch(/老师甲|dummy-invite|邀请老师加入小程序/)
    expect(wrapper.text()).toContain('新名单')
    expect(wrapper.get<HTMLInputElement>('input[placeholder="关键词"]').element.value).toBe('')
  })

  it.each(['设为离职', '删除'])('老师名册%s确认期间换园后不提交原操作', async action => {
    let finish!: () => void
    confirm.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve }))
    const wrapper = await openPage(Teachers)
    await click(wrapper, action)
    expect(confirm).toHaveBeenCalledTimes(1)
    auth.user.roles[0].kindergarten_id++
    finish()
    await flushPromises()
    expect(http.delete).not.toHaveBeenCalled()
    expect(http.put).not.toHaveBeenCalled()
    expect(message.success).not.toHaveBeenCalled()
  })

  it('老师名册换园前的编辑查询迟到不能在新名单中打开旧编辑器', async () => {
    const wrapper = await openPage(Teachers)
    let finish!: (value: unknown) => void
    http.get.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    await click(wrapper, '编辑')
    data['/admin/teachers'] = { list: [], total: 0 }
    auth.user.roles[0].kindergarten_id++
    finish(data[teacherPath])
    await flushPromises()
    expect(wrapper.find('input[aria-label="老师昵称"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('老师甲')
  })

  it('老师名册撤去管理权限又立即恢复，不能继续旧的确认操作', async () => {
    let finish!: () => void
    confirm.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve }))
    const wrapper = await openPage(Teachers)
    await click(wrapper, '删除')
    permissions.manage = false
    permissions.manage = true
    finish()
    await flushPromises()
    expect(http.delete).not.toHaveBeenCalled()
  })

  it('共享园在职老师已有邀请时，仅 teacher:view 的员工不能查看、生成或读取二维码', async () => {
    permissions.manage = permissions.classList = false
    delete data['/admin/teachers'].list[0].contact
    data[teacherPath] = { ...teacher, phone: masked }
    data[invitationPath] = validInvite
    const wrapper = await openPage(Teachers)
    expect(wrapper.text()).toContain('在职')
    expect(wrapper.text()).not.toContain('邀请')
    await click(wrapper, '详情')
    expect(wrapper.text()).not.toMatch(/邀请|dummy-invite|解绑/)
    expect(http.get.mock.calls.map(([path]) => path)).toEqual(['/admin/teachers', teacherPath])
    expect(http.getBlob).not.toHaveBeenCalled()
    expect(http.post).not.toHaveBeenCalled()
  })

  it.each([
    [403, '没有操作权限'], [503, '无法确认邀请状态'],
  ] as const)('共享园读取邀请返回 %s，不当作无邀请，重新读取只查状态', async (status, hint) => {
    delete data['/admin/teachers'].list[0].contact
    data[invitationPath] = { invitation: null }
    const wrapper = await openPage(Teachers, document.body)
    http.get.mockRejectedValueOnce({ status, message: 'dummy-raw' })
    await click(wrapper, '邀请')
    expect(wrapper.get('[role="alert"]').text()).toContain(hint)
    expect(wrapper.text()).not.toMatch(/暂无有效邀请|生成邀请码|dummy-raw/)
    const dialog = wrapper.get('[role="dialog"][aria-label="邀请老师加入小程序"]')
    expect(dialog.element.contains(document.activeElement)).toBe(true)
    const retry = dialog.findAll('button').find(b => b.text() === '重新读取')!
    retry.element.focus()
    expect(document.activeElement).toBe(retry.element)
    await click(wrapper, '重新读取')
    expect(dialog.element.contains(document.activeElement)).toBe(true)
    expect(http.get.mock.calls.filter(([path]) => path === invitationPath)).toHaveLength(2)
    expect(wrapper.text()).toContain('暂无有效邀请')
    expect(wrapper.text()).toContain('生成邀请码')
    expect(http.post).not.toHaveBeenCalled()
    expect(http.getBlob).not.toHaveBeenCalled()
  })

  it('异常回包只可重读，直到取得有效邀请，禁止把无数据或残缺信息当作无邀请', async () => {
    delete data['/admin/teachers'].list[0].contact
    const wrapper = await openPage(Teachers)
    let action = '邀请'
    for (const result of [null, {}, { invitation: validInvite }, { ...validInvite, status: 2 }, { ...validInvite, expires_at: 'invalid' }]) {
      data[invitationPath] = result
      await click(wrapper, action)
      expect(wrapper.text()).toContain('无法确认邀请状态')
      expect(wrapper.text()).not.toMatch(/暂无有效邀请|生成邀请码|dummy-invite/)
      expect(http.getBlob).not.toHaveBeenCalled()
      action = '重新读取'
    }
    data[invitationPath] = validInvite
    http.getBlob.mockRejectedValueOnce({ status: 403 })
    await click(wrapper, '重新读取')
    expect(wrapper.text()).toContain('没有操作权限')
    expect(wrapper.html()).not.toMatch(/暂无有效邀请|生成邀请码|dummy-invite/)
    http.getBlob.mockRejectedValueOnce({ status: 503 })
    await click(wrapper, '重新读取')
    expect(wrapper.text()).toContain(validInvite.token)
    expect(http.post).not.toHaveBeenCalled()
  })

  it('只读切换至管理权限时重新读取联系方式，不在查询期间开放邀请', async () => {
    permissions.manage = false
    delete data['/admin/teachers'].list[0].contact
    const wrapper = await openPage(Teachers)
    let resolve!: (value: unknown) => void
    http.get.mockReturnValueOnce(new Promise(done => { resolve = done }))
    permissions.manage = true
    await flushPromises()
    expect(http.get).toHaveBeenCalledTimes(2)
    expect(wrapper.findAll('button').some(b => b.text() === '邀请')).toBe(false)
    data['/admin/teachers'].list[0].contact = pending
    resolve(data['/admin/teachers'])
    await flushPromises()
    expect(wrapper.text()).toContain('待复核')
    expect(wrapper.findAll('button').some(b => b.text() === '邀请')).toBe(false)
  })

  it('离职后重读名册失败时不保留旧邀请入口，不显示接口异常原文', async () => {
    delete data['/admin/teachers'].list[0].contact
    const wrapper = await openPage(Teachers)
    expect(wrapper.findAll('button').some(b => b.text() === '邀请')).toBe(true)
    http.get.mockRejectedValueOnce(new Error('dummy-sensitive-debug'))
    await click(wrapper, '设为离职')
    expect(http.put).toHaveBeenCalledTimes(1)
    expect(wrapper.findAll('button').some(b => b.text() === '邀请')).toBe(false)
    expect(message.error).toHaveBeenCalledWith('暂时无法读取老师名册，请重新查询。')
  })

  it('离职后的最新结果不会被更早的查询响应覆盖', async () => {
    delete data['/admin/teachers'].list[0].contact
    const wrapper = await openPage(Teachers)
    const before = structuredClone(data['/admin/teachers'])
    let resolve!: (value: unknown) => void
    http.get.mockReturnValueOnce(new Promise(done => { resolve = done }))
    await click(wrapper, '查询')
    Object.assign(data['/admin/teachers'].list[0], { status: 2, status_label: '离职' })
    await click(wrapper, '设为离职')
    resolve(before)
    await flushPromises()
    expect(wrapper.text()).toContain('恢复在职')
    expect(wrapper.findAll('button').some(b => b.text() === '邀请')).toBe(false)
  })

  it('专属园复职后先复核联系方式，复职不会自动恢复原邀请', async () => {
    Object.assign(data['/admin/teachers'].list[0], { status: 2, status_label: '离职' })
    const wrapper = await openPage(Teachers)
    expect(wrapper.findAll('button').some(b => b.text() === '邀请')).toBe(false)
    http.put.mockImplementationOnce(async () => {
      Object.assign(data['/admin/teachers'].list[0], { status: 1, status_label: '在职' })
    })
    await click(wrapper, '恢复在职')
    expect(confirm.mock.calls[0][0]).toContain('复核联系方式')
    expect(http.put).toHaveBeenCalledWith(teacherPath + '/status', { status: 1 }, { noAdminAuthReplay: true })
    expect(wrapper.text()).toContain('待复核')
    expect(wrapper.findAll('button').some(b => b.text() === '邀请')).toBe(false)
    expect(http.post).not.toHaveBeenCalled()
  })

  it('离职确认期间权限撤销时不写入，也不开放邀请', async () => {
    const wrapper = await openPage(Teachers)
    confirm.mockImplementationOnce(async () => { permissions.manage = false })
    await click(wrapper, '设为离职')
    expect(http.put).not.toHaveBeenCalled()
    expect(wrapper.text()).not.toMatch(/编辑|邀请|设为离职|恢复在职/)
  })

  it.each(['success', 'failure'])('关闭动画中收到老师新增结果时不展示旧邀请或错误 %s', async outcome => {
    let finish!: () => void
    http.post.mockReturnValueOnce(new Promise((resolve, reject) => {
      finish = () => outcome === 'success'
        ? resolve({ id: 5, invite_code: 'test-old-invite', expires_at: validInvite.expires_at })
        : reject({ status: 409 })
    }))
    const wrapper = await openPage(Teachers)
    await click(wrapper, '添加老师')
    await wrapper.get('input[aria-label="老师姓名"]').setValue('合成老师')
    await wrapper.get('input[aria-label="老师昵称"]').setValue('合成老师')
    await wrapper.get('input[aria-label="老师手机号"]').setValue(phone)
    wrapper.findComponent({ name: 'ElDialog' }).findComponent({ name: 'ElSelect' }).vm.$emit('update:modelValue', 1)
    await click(wrapper, '保存')
    expect(http.post).toHaveBeenCalledTimes(1)
    await wrapper.get('button.el-dialog__headerbtn').trigger('click')
    finish()
    await flushPromises()
    expect(http.getBlob).not.toHaveBeenCalled()
    expect(wrapper.text()).not.toContain('邀请老师加入小程序')
    expect(message.success).not.toHaveBeenCalled()
    expect(message.error).not.toHaveBeenCalled()
  })

  it('老师新增在班级目录加载失败时提示重试，区分真实空目录', async () => {
    const wrapper = await openPage(Teachers)
    http.get.mockRejectedValueOnce({ status: 503, message: 'test-detail-only' })
    await click(wrapper, '添加老师')
    expect(message.error).toHaveBeenCalledWith('未能读取班级目录，请核对权限后重试。')
    expect(message.warning).not.toHaveBeenCalled()
    expect(wrapper.find('input[aria-label="老师昵称"]').exists()).toBe(false)
    http.get.mockResolvedValueOnce({ list: [] })
    await click(wrapper, '添加老师')
    expect(message.warning).toHaveBeenCalledWith(expect.stringContaining('暂无可选班级'))
    await click(wrapper, '添加老师')
    expect(wrapper.find('input[aria-label="老师昵称"]').exists()).toBe(true)
    expect(http.post).not.toHaveBeenCalled()
  })

  it('新建后没有邀请码时引导复核，不拼接空链接，不获取二维码', async () => {
    http.post.mockResolvedValue({ id: 5, invite_code: '', expires_at: '' })
    const wrapper = await openPage(Teachers)
    await click(wrapper, '添加老师')
    await wrapper.get('input[aria-label="老师手机号"]').setValue(phone)
    await click(wrapper, '保存')
    expect(http.post).not.toHaveBeenCalled()
    await wrapper.get('input[aria-label="老师姓名"]').setValue('老师甲')
    await wrapper.get('input[aria-label="老师昵称"]').setValue('老师甲')
    await click(wrapper, '保存')
    expect(http.post).not.toHaveBeenCalled()
    wrapper.findComponent({ name: 'ElDialog' }).findComponent({ name: 'ElSelect' }).vm.$emit('update:modelValue', 1)
    await wrapper.get('input[aria-label="老师昵称"]').setValue('')
    await click(wrapper, '保存')
    expect(http.post).not.toHaveBeenCalled()
    expect(message.warning).toHaveBeenLastCalledWith(expect.stringContaining('昵称'))
    await wrapper.get('input[aria-label="老师昵称"]').setValue('老师甲')
    await click(wrapper, '保存')
    expect(http.post).toHaveBeenCalledTimes(1)
    expect(http.getBlob).not.toHaveBeenCalled()
    expect(wrapper.html()).not.toContain('invite_code=')
    expect(wrapper.text()).not.toContain('复制')
    expect(wrapper.text()).toContain('确认复核')
    expect(http.get).toHaveBeenCalledWith(teacherPath)
  })

  it('专属园未复核时只能打开详情，不能领取邀请', async () => {
    const wrapper = await openPage(Teachers)
    expect(wrapper.findAll('button').some(b => b.text() === '邀请')).toBe(false)
    expect(wrapper.text()).toContain('待复核')
  })

  it('无有效邀请的响应不会触发二维码，也不会将异常当作空邀请', async () => {
    delete data['/admin/teachers'].list[0].contact
    data[teacherPath + '/invitation'] = { invitation: null }
    const wrapper = await openPage(Teachers)
    await click(wrapper, '邀请')
    expect(wrapper.text()).toContain('暂无有效邀请')
    expect(http.getBlob).not.toHaveBeenCalled()
    expect(wrapper.text()).not.toContain('复制')
    http.post.mockRejectedValueOnce({ status: 409, message: 'dummy-raw' })
    await click(wrapper, '生成邀请码')
    expect(wrapper.text()).toContain('联系方式')
    expect(wrapper.text()).not.toContain('dummy-raw')
    expect(http.getBlob).not.toHaveBeenCalled()
  })

  it.each(['same', 'rotated', 'used', 'expired', 'missing', 'unreadable', 'rotated-without-image'])(
    '取码后复核同一有效邀请，变化或无法确认时隐藏二维码与路径 %s',
    async scenario => {
      data['/admin/teachers'].list[0].contact = { confirmed: true, auth_version: 4 }
      data[invitationPath] = validInvite
      const create = vi.fn().mockReturnValue('blob:invite-test')
      const previous = URL.createObjectURL
      const previousRevoke = URL.revokeObjectURL
      URL.createObjectURL = create
      URL.revokeObjectURL = vi.fn()
      try {
        http.getBlob.mockImplementationOnce(async () => {
          if (scenario.startsWith('rotated')) data[invitationPath] = { ...validInvite, token: 'dummy-rotated' }
          if (scenario === 'used') data[invitationPath] = { ...validInvite, status: 2 }
          if (scenario === 'expired') data[invitationPath] = { ...validInvite, expires_at: '2000-01-01T12:00:00Z' }
          if (scenario === 'missing') data[invitationPath] = { invitation: null }
          if (scenario === 'unreadable') http.get.mockRejectedValueOnce({ status: 503, message: 'dummy-raw' })
          if (scenario === 'rotated-without-image') throw { status: 503 }
          return { data: new Blob(['test'], { type: 'image/png' }) }
        })
        const wrapper = await openPage(Teachers)
        await click(wrapper, '邀请')
        expect(http.get.mock.calls.filter(([path]) => path === invitationPath)).toHaveLength(2)
        expect(http.getBlob).toHaveBeenCalledTimes(1)
        expect(http.post).not.toHaveBeenCalled()
        if (scenario === 'same') {
          expect(wrapper.get('img[alt="邀请小程序码"]').attributes('src')).toBe('blob:invite-test')
          expect(wrapper.text()).toContain('dummy-invite')
          expect(wrapper.text()).toContain('复制')
          await click(wrapper, '关闭')
        } else {
          expect(create).not.toHaveBeenCalled()
          expect(wrapper.html()).not.toMatch(/dummy-invite|dummy-rotated|dummy-raw|invite_code=|邀请小程序码/)
          expect(wrapper.text()).not.toMatch(/复制|重新生成|生成邀请码/)
          expect(wrapper.text()).toContain('重新读取')
        }
      } finally {
        URL.createObjectURL = previous
        URL.revokeObjectURL = previousRevoke
      }
    },
  )

  it('读取有效邀请后取码冲突，隐藏路径并提示核对老师端而非暗示历史身份冲突', async () => {
    data['/admin/teachers'].list[0].contact = { confirmed: true, auth_version: 4 }
    data[invitationPath] = validInvite
    http.getBlob.mockRejectedValueOnce({ status: 409, message: 'dummy-raw' })
    const wrapper = await openPage(Teachers)
    await click(wrapper, '邀请')
    expect(wrapper.text()).toContain('老师端')
    expect(wrapper.html()).not.toMatch(/历史身份冲突|dummy-invite|dummy-raw|重新生成|生成邀请码/)
    expect(wrapper.text()).toContain('重新读取')
  })

  it('二维码服务持续不可用时允许换发已核实的有效邀请', async () => {
    data['/admin/teachers'].list[0].contact = { confirmed: true, auth_version: 4 }
    data[invitationPath] = validInvite
    http.getBlob.mockRejectedValue({ status: 503 })
    http.post.mockImplementationOnce(async () => {
      data[invitationPath] = { ...validInvite, token: 'dummy-replaced' }
      return data[invitationPath]
    })
    const wrapper = await openPage(Teachers)
    await click(wrapper, '邀请')
    expect(wrapper.text()).toContain('dummy-invite')
    await click(wrapper, '重新生成')
    expect(http.post).toHaveBeenCalledTimes(1)
    expect(http.getBlob).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).not.toContain('dummy-invite')
    expect(wrapper.text()).toContain('dummy-replaced')
    expect(wrapper.text()).toContain('重新读取')
  })

  it('仅管理权限可展示有效邀请，二维码错误给出操作指引，权限失效后立即移除邀请', async () => {
    data['/admin/teachers'].list[0].contact = { confirmed: true, auth_version: 4 }
    data[invitationPath] = validInvite
    http.getBlob.mockRejectedValueOnce({ status: 503, message: 'dummy-raw' })
    const wrapper = await openPage(Teachers)
    await click(wrapper, '邀请')
    expect(http.getBlob).toHaveBeenCalledTimes(1)
    expect(http.getBlob.mock.calls[0][0]).toBe(teacherPath + '/invitation/qrcode')
    expect(wrapper.text()).toContain('联系平台')
    expect(wrapper.text()).not.toContain('dummy-raw')
    expect(wrapper.text()).toContain('dummy-invite')
    permissions.manage = false
    await flushPromises()
    expect(wrapper.html()).not.toContain('dummy-invite')
    expect(wrapper.text()).not.toContain('邀请')
  })

  it('邀请请求迟到且权限已被撤销时不再加载二维码', async () => {
    delete data['/admin/teachers'].list[0].contact
    const wrapper = await openPage(Teachers)
    let resolve!: (value: unknown) => void
    http.get.mockReturnValueOnce(new Promise(done => { resolve = done }))
    await click(wrapper, '邀请')
    permissions.manage = false
    await flushPromises()
    resolve({ token: 'dummy-invite', status: 1, expires_at: '2099-01-01T12:00:00Z' })
    await flushPromises()
    expect(http.getBlob).not.toHaveBeenCalled()
    expect(wrapper.text()).not.toContain('dummy-invite')
  })
})

describe('学生名册关联家长', () => {
  it.each([undefined, 8])('新增学生必须核对家长信息，可明确指定本园已有家长 %s', async existing => {
    const wrapper = await openPage(Students)
    await click(wrapper, '添加学生')
    await click(wrapper, '保存')
    expect(http.post).not.toHaveBeenCalled()
    const fill = (label: string, value: string) => wrapper.get('input[aria-label="' + label + '"]').setValue(value)
    await fill('学生姓名', '合成学生')
    await fill('家长姓名', '家长甲')
    await fill('家长手机号', '+86 138-0000-1234')
    const relation = wrapper.findAllComponents({ name: 'ElSelect' }).find(c => c.props('placeholder') === '请选择与学生的关系')
    relation!.vm.$emit('update:modelValue', 'mother')
    const date = wrapper.findComponent({ name: 'ElDatePicker' })
    date.vm.$emit('update:modelValue', '2022-03-01')
    if (existing) {
      await fill('本园家长 ID', '1.2')
      await click(wrapper, '保存')
      expect(http.post).not.toHaveBeenCalled()
      await fill('本园家长 ID', String(existing))
    }
    await click(wrapper, '保存')
    expect(http.post).toHaveBeenCalledTimes(1)
    expect(http.post.mock.calls[0][1].parents).toStrictEqual([{
      name: '家长甲', relation: 'mother', phone, is_primary: true,
      ...(existing ? { parent_user_id: 8 } : {}),
    }])
  })

  it('导入文件校验失败时提示核对模板，不能当作成员复核错误', async () => {
    const wrapper = await openPage(Students)
    http.raw.post.mockRejectedValueOnce({ status: 422, message: 'dummy-raw' })
    const upload = wrapper.findComponent({ name: 'ElUpload' })
    await upload.props('onChange')({ raw: new File(['dummy'], 'class.xlsx') })
    await flushPromises()
    expect(wrapper.text()).toContain('核对 Excel')
    expect(wrapper.text()).not.toMatch(/复核方式|dummy-raw/)
  })

  it('导入部分失败按行反馈，只提示操作方式，避免直接回显名单', async () => {
    const wrapper = await openPage(Students)
    const file = new File(['dummy'], 'class.xlsx')
    http.raw.post.mockResolvedValue({ data: {
      success_count: 1, fail_count: 2,
      fail_details: [
        { row: 2, name: '不应出现', reason: '请核对园内家长 ID' },
        { row: 4, name: '不应出现', reason: 'dummy-raw' },
      ],
    } })
    const upload = wrapper.findComponent({ name: 'ElUpload' })
    await upload.props('onChange')({ raw: file })
    await flushPromises()
    expect(http.raw.post).toHaveBeenCalledWith('/admin/students/import', expect.any(FormData), {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
    expect(http.raw.post.mock.calls[0][1].get('file').name).toBe(file.name)
    expect(wrapper.text()).toContain('第 2 行')
    expect(wrapper.text()).toContain('第 4 行')
    expect(wrapper.text()).toContain('第 6 列')
    expect(wrapper.text()).toContain('仅重试失败行')
    expect(wrapper.text()).not.toMatch(/不应出现|dummy-raw/)
  })
})
