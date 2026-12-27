import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { onMounted, reactive, ref, watch } from 'vue'
import ElementPlus from 'element-plus'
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
const error = vi.fn()
const warning = vi.fn()
let wrapper: ReturnType<typeof mount>

beforeAll(() => {
  stubResizeObserver()
  for (const [name, value] of Object.entries({ onMounted, reactive, ref, watch, usePagination })) {
    vi.stubGlobal(name, value)
  }
  vi.stubGlobal('useRoute', () => ({ query: {} }))
  vi.stubGlobal('ElMessage', { error, success: vi.fn(), warning })
  vi.stubGlobal('useHttp', () => ({
    get: async (url: string) => {
      if (url === '/admin/teachers') return { list: [teacher], total: 1 }
      if (url === '/admin/teachers/42') return { ...teacher }
      if (url === '/admin/classes') return { list: [{ id: 3, name: '小班' }] }
      throw new Error(url)
    },
    put,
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
  return field.get('input')
}

beforeEach(async () => {
  put.mockReset().mockResolvedValue({ id: teacher.id })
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
  await click('编辑')
})

afterEach(() => wrapper.unmount())

it('只改昵称时不把旧表单的手机号写回', async () => {
  await input('昵称').setValue('新昵称')
  await click('保存')
  expect(put).toHaveBeenCalledWith('/admin/teachers/42', {
    nickname: '新昵称', gender: 1, education: '本科', class_assignments: [{ class_id: 3, title: 'head' }],
  })
})

it('明确改号时带上打开详情时的原号，冲突后保留编辑内容并提示重新核对', async () => {
  const message = '手机号信息已过期，请重新打开编辑页核对后再保存。'
  put.mockRejectedValueOnce(new Error(message))
  await input('手机').setValue(' 13900000002 ')
  await click('保存')
  expect(put).toHaveBeenCalledWith('/admin/teachers/42', expect.objectContaining({
    phone: '13900000002', original_phone: teacher.phone,
  }))
  expect(error).toHaveBeenCalledWith(message)
  expect(input('手机').element.value.trim()).toBe('13900000002')
  await input('手机').setValue(teacher.phone)
  await click('保存')
  expect(put).toHaveBeenCalledTimes(2)
  expect(put.mock.calls[1][1]).not.toHaveProperty('phone')
  expect(put.mock.calls[1][1]).not.toHaveProperty('original_phone')
})

it('已填写的手机号不能被静默清空', async () => {
  await input('手机').setValue(' ')
  await click('保存')
  expect(put).not.toHaveBeenCalled()
  expect(warning).toHaveBeenCalledWith('请核对老师手机号。')
})
