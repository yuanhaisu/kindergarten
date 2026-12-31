import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { computed, onMounted, reactive, ref, watch } from 'vue'
import type { GardenCalendarEventItem } from '~/types/api'
import Page from '~/pages/calendar/index.vue'

const api = vi.hoisted(() => ({
  listGardenEvents: vi.fn(),
  createGardenEvent: vi.fn(),
  deleteGardenEvent: vi.fn(),
  updateGardenEvent: vi.fn(),
}))
vi.mock('~/api/calendar', () => api)
vi.mock('~/api/dict', () => ({
  listDictTypes: async () => ({ list: [] }),
  listDictItems: vi.fn(),
}))

beforeEach(() => {
  vi.setSystemTime(new Date(2026, 7, 18, 12))
  for (const [name, value] of Object.entries({ computed, onMounted, reactive, ref, watch })) {
    vi.stubGlobal(name, value)
  }
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function event(
  id: number,
  event_type: string,
  color: string,
  fields: Partial<GardenCalendarEventItem> = {},
): GardenCalendarEventItem {
  return {
    id, event_type, color, event_type_label: event_type,
    title: '事件 ' + id, description: '', scope: 'kindergarten', status: 'draft',
    event_date: '2026-08-18', is_all_day: false, start_time: '09:00', end_time: null,
    location: '', ...fields,
  }
}

it('按日期保持前三个首次出现的类型和颜色，并在筛选或翻月后更新月份色点', async () => {
  const duplicate = event(2, 'outdoor', '#ff0000')
  const art = event(3, 'art', '#00aa00', { is_all_day: true })
  const sports = event(4, 'sports', '#0000ff')
  const music = event(5, 'music', '#ffa500')
  const adjacent = event(6, 'art', '#ff00ff', { event_date: '2026-09-01' })
  api.listGardenEvents
    .mockResolvedValueOnce({ list: [event(1, 'outdoor', '', { status: 'published' }), duplicate, art, sports, music, adjacent] })
    .mockResolvedValueOnce({ list: [duplicate, art, sports] })
    .mockResolvedValueOnce({ list: [adjacent] })

  const page = mount(Page, { global: {
    directives: { loading: () => {} },
    stubs: {
      ElCard: { template: '<div><slot name="header" /><slot /></div>' },
      ElRadioGroup: {
        template: '<button data-filter @click="$emit(\'update:modelValue\', \'draft\'); $emit(\'change\')">草稿</button>',
      },
      ElCalendar: {
        template: '<div><slot name="date-cell" :data="{ day: \'2026-08-18\' }" />'
          + '<slot name="date-cell" :data="{ day: \'2026-09-01\', type: \'next-month\' }" />'
          + '<button data-next @click="$emit(\'update:modelValue\', new Date(2026, 8, 1))">下个月</button></div>',
      },
      ElButton: true,
      ElDialog: true,
    },
  } })
  const dots = (index: number) => page.findAll('.cal-cell')[index].findAll('.cal-dot').map((dot) => {
    const element = dot.element as HTMLElement
    return [dot.classes().includes('is-unknown'), element.style.backgroundColor]
  })

  try {
    await flushPromises()
    expect(dots(0)).toEqual([[true, ''], [false, 'rgb(0, 170, 0)'], [false, 'rgb(0, 0, 255)']])
    expect(dots(1)).toEqual([[false, 'rgb(255, 0, 255)']])
    expect(page.findAll('.event-title').map((title) => title.text())).toEqual(['事件 3', '事件 1', '事件 2', '事件 4', '事件 5'])

    await page.get('[data-filter]').trigger('click')
    await flushPromises()
    expect(api.listGardenEvents).toHaveBeenLastCalledWith({ start: '2026-07-01', end: '2026-09-30', status: 'draft' })
    expect(dots(0)).toEqual([[false, 'rgb(255, 0, 0)'], [false, 'rgb(0, 170, 0)'], [false, 'rgb(0, 0, 255)']])
    expect(dots(1)).toEqual([])

    await page.get('[data-next]').trigger('click')
    await flushPromises()
    expect(api.listGardenEvents).toHaveBeenLastCalledWith({ start: '2026-08-01', end: '2026-10-31', status: 'draft' })
    expect(dots(0)).toEqual([])
    expect(dots(1)).toEqual([[false, 'rgb(255, 0, 255)']])
    expect(page.get('.event-title').text()).toBe('事件 6')
  } finally {
    page.unmount()
  }
})
