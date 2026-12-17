import { it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed } from 'vue'
import Chart from '../../components/dashboard/LeaveReasonPieChart.vue'

it('按请假单计次，图例、提示框和空状态分别展示', async () => {
  vi.stubGlobal('computed', computed)
  try {
    const wrapper = mount(Chart, {
      props: { data: [{ name: '事假', value: 2 }, { name: '其他', value: 1 }], total: 3 },
      global: { stubs: {
        ClientOnly: { template: '<div><slot /></div>' },
        VChart: { props: ['option'], template: '<div>{{ option.tooltip.formatter }}</div>' },
      } },
    })
    expect(wrapper.text()).toContain('2次')
    expect(wrapper.text()).toContain('67%')
    expect(wrapper.text()).toContain('{c}次')
    await wrapper.setProps({ data: [], total: 0 })
    expect(wrapper.text()).toContain('近 30 天没有已批准的请假单')
    wrapper.unmount()
  } finally {
    vi.unstubAllGlobals()
  }
})
