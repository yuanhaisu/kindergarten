import { afterEach, expect, it, vi } from 'vitest'
import { computed, onMounted, reactive, ref, shallowRef } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import Recipes from '../../pages/diet/recipes/index.vue'

vi.mock('~/api/diet', () => ({
  deleteDietRecipe: vi.fn(),
  getDietFoods: vi.fn(),
  getDietRecipe: async () => ({
    name: '测试配方',
    items: Array.from({ length: 16 }, (_, index) => ({
      food_id: index + 1,
      food_name: `配料 ${index + 1}`,
      grams: 20,
    })),
  }),
  getDietRecipes: async () => ({ list: [{ id: 1 }], total: 1 }),
  mergeDietRecipes: vi.fn(),
  updateDietRecipe: vi.fn(),
}))

afterEach(() => vi.unstubAllGlobals())

it('retains selected food labels and restores the full menu when crossing the render limit', async () => {
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('onMounted', onMounted)
  vi.stubGlobal('reactive', reactive)
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('shallowRef', shallowRef)
  vi.stubGlobal('usePermission', () => ({ can: () => true }))
  vi.stubGlobal('usePagination', () => ({
    page: ref(1),
    pageSize: ref(20),
    total: ref(0),
    resetPage: vi.fn(),
  }))
  const wrapper = mount(Recipes, {
    global: {
      directives: { loading: () => {} },
      stubs: {
        ElCard: { template: '<section><slot name="header" /><slot /></section>' },
        SearchBar: true,
        DataTable: { template: '<div><slot /></div>' },
        ElTableColumn: { template: '<div><slot :row="{ id: 1 }" /></div>' },
        ElButton: { template: '<button><slot /></button>' },
        ElDialog: {
          props: ['modelValue', 'title'],
          template: '<section v-if="modelValue" :aria-label="title"><slot /><slot name="footer" /></section>',
        },
        ElForm: { template: '<div><slot /></div>' },
        ElFormItem: { template: '<div><slot /></div>' },
        ElSelect: {
          emits: ['focus', 'blur'],
          template: '<div data-food-select @focus="$emit(\'focus\')" @blur="$emit(\'blur\')"><slot /></div>',
        },
        ElOption: { props: ['label'], template: '<span data-food-option>{{ label }}</span>' },
        ElInput: true,
        ElInputNumber: true,
        ElDrawer: true,
      },
    },
  })

  try {
    await flushPromises()
    await wrapper.findAll('button').find(button => button.text() === '编辑')!.trigger('click')
    await flushPromises()
    const dialog = wrapper.get('[aria-label="编辑菜谱"]')
    const foodRows = () => dialog.findAll('[data-food-select]')
    const foodNames = () => foodRows().map(row => row.findAll('[data-food-option]').map(option => option.text()))
    const names = Array.from({ length: 16 }, (_, index) => `配料 ${index + 1}`)
    expect(foodNames()).toEqual(names.map(() => names))

    await dialog.findAll('button').find(button => button.text() === '添加食物')!.trigger('click')
    expect(foodNames()).toEqual([...names.map(name => [name]), []])

    await foodRows()[16].trigger('focus')
    expect(foodNames()).toEqual([...names.map(name => [name]), names])
    await foodRows()[16].trigger('blur')
    expect(foodNames()).toEqual([...names.map(name => [name]), []])

    await dialog.findAll('button').filter(button => button.text() === '移除')[16].trigger('click')
    expect(foodNames()).toEqual(names.map(() => names))
  } finally {
    wrapper.unmount()
  }
})
