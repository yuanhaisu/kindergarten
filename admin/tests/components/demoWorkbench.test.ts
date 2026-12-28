import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { computed, onMounted, ref } from 'vue'
import DemoStorybook from '../../components/platform/DemoStorybook.vue'
import DemoWorkbench from '../../components/platform/DemoWorkbench.vue'

const { post, confirm } = vi.hoisted(() => ({ post: vi.fn(), confirm: vi.fn() }))
vi.mock('~/composables/usePlatformHttp', () => ({ usePlatformHttp: () => ({ post }) }))
vi.mock('element-plus', () => ({ ElMessageBox: { confirm } }))
const report = { School: '测试园', Revision: 3, Checks: [], History: [], Leave: false, Notice: true, Task: true }
const show = () => mount(DemoWorkbench, {
  global: { stubs: { ElAlert: true, ElTag: true, ElButton: { template: '<button><slot/></button>' } } },
})
beforeEach(() => {
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('onMounted', onMounted)
  post.mockResolvedValue(report)
})
afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks() })

it('requires confirmation and sends only the selected scene with its revision', async () => {
  const wrapper = show()
  await flushPromises()
  const restore = wrapper.findAll('button').find(b => b.text() === '恢复此场景')!
  confirm.mockRejectedValueOnce('cancel')
  await restore.trigger('click')
  await flushPromises()
  expect(post).toHaveBeenCalledTimes(1)
  confirm.mockResolvedValueOnce('confirm')
  await restore.trigger('click')
  await flushPromises()
  expect(post).toHaveBeenLastCalledWith('/platform/demo', { action: 'leave', revision: 3 })
})

it('hides all maintenance actions during a presentation', async () => {
  post.mockResolvedValueOnce({ ...report, Until: '2026-12-19T02:00:00+08:00' })
  const wrapper = show()
  await flushPromises()
  expect(wrapper.findAll('button').map(b => b.text())).toEqual(['重新检查', '结束演示'])
})

it('discards stale controls after a conflict and allows recheck', async () => {
  post.mockRejectedValueOnce(new Error('请重新检查'))
  const wrapper = show()
  await flushPromises()
  expect(wrapper.get('[role=alert]').text()).toContain('重新检查')
  await wrapper.get('button').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('测试园')
})

it('guides the two Taoyuan families through different scenes and refreshes the template', async () => {
  post.mockResolvedValueOnce({ ...report, Template: 'taoyuan' })
  post.mockResolvedValueOnce({ ...report, Template: 'link' })
  const wrapper = show()
  await flushPromises()
  expect(wrapper.text()).toContain('桃园样板')
  expect(wrapper.get('details').text()).toContain('周小宇妈妈 13900003002')
  expect(wrapper.get('details').text()).toContain('七日成长记录仅小满家长可看')
  const scenes = wrapper.findAll('article')
  expect(scenes[0].text()).toContain('小宇妈妈申请下一个在园日的整天假')
  expect(scenes[1].get('h3').text()).toBe('绘本地图分享日')
  expect(scenes[2].get('h3').text()).toBe('画一张家里的地图')
  expect(scenes[2].text()).toContain('林小满妈妈提交家庭地图')
  expect(wrapper.text()).not.toContain('小满的请假')

  await wrapper.get('button').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('四端联动')
  expect(wrapper.text()).toContain('小满的请假')
  expect(wrapper.text()).toContain('自然角通知')
  expect(wrapper.text()).toContain('寻找叶片')
  expect(wrapper.text()).not.toContain('13900003002')
  expect(wrapper.text()).not.toContain('地图')
})

it('distinguishes unconfirmed artwork and a pending submission from completed examples', async () => {
  const base = { ...report, Template: 'taoyuan' }
  post.mockResolvedValueOnce({ ...base, Rehearsal: { GrowthReady: true, VisibleImages: 0, Submissions: 2, Pending: 1 } })
  post.mockResolvedValueOnce({ ...base, Rehearsal: { GrowthReady: true, VisibleImages: 2, Submissions: 2, Pending: 0 } })
  const wrapper = show()
  await flushPromises()
  const summary = () => wrapper.get('[aria-label="两班教学样本"]').text()
  expect(summary()).toContain('可见插图 0/2')
  expect(summary()).toContain('待回应 1 条')
  expect(summary()).toContain('给玩具找个家')
  await wrapper.get('button').trigger('click')
  await flushPromises()
  expect(summary()).toContain('可见插图 2/2')
  expect(summary()).toContain('两班示例已回应')
  expect(summary()).not.toContain('逐张核对')
  await wrapper.get('button').trigger('click')
  await flushPromises()
  expect(wrapper.find('[aria-label="两班教学样本"]').exists()).toBe(false)
})
it('isolates the portrait cast and does not imply approval of the pictures', async () => {
  post.mockResolvedValueOnce({ ...report, Template: 'portrait', Rehearsal: { GrowthReady: true, VisibleImages: 0, Submissions: 2, Pending: 1 } })
  const wrapper = show()
  await flushPromises()
  expect(wrapper.text()).toContain('已登记 12 条活动及配图')
  expect(wrapper.text()).toContain('小满爸爸 13900003002')
  expect(wrapper.text()).toContain('待回应 1 条')
  expect(wrapper.text()).not.toContain('七日成长')
  expect(wrapper.text()).not.toContain('周小宇妈妈')
  expect(wrapper.text()).not.toContain('可见插图')
  expect(wrapper.text()).toContain('家庭内容未核验')
})

it('separates loaded records from family visibility and refreshes both tables', async () => {
  const coverage = {
    Total: 120, Checked: 119, WithPosts: 20, WithPhotos: 0,
    Classes: [{ Name: '测试中班', Total: 20, Checked: 19, WithPosts: 19, WithPhotos: 0 }],
    Core: [{ Key: 'K6', Checked: false, Individual: 0, Shared: 0, Photos: 0 }],
    Gaps: ['缺少主家长绑定'],
  }
  const sample = { ...report, Template: 'portrait', Rehearsal: { GrowthReady: true, Coverage: coverage } }
  post.mockResolvedValueOnce(sample)
  post.mockResolvedValueOnce({ ...sample, Rehearsal: { GrowthReady: true, Coverage: {
    ...coverage, Checked: 120, WithPosts: 120, WithPhotos: 6, Gaps: [],
    Core: [{ Key: 'K6', Checked: true, Individual: 4, Shared: 3, Photos: 1 }],
  } } })
  const w = show()
  await flushPromises()
  expect(w.text()).toContain('暂不建议对客演示')
  expect(w.text()).toContain('锁定内部试演')
  expect(w.text()).toContain('缺少主家长绑定')
  expect(w.text()).toContain('119/120')
  expect(w.findAll('table')[0].text()).toContain('测试中班')
  expect(w.findAll('table')[1].text()).toContain('阿禾未核验')
  await w.get('button').trigger('click')
  await flushPromises()
  expect(w.text()).toContain('家庭内容检查通过，真机体验待核对')
  expect(w.text()).not.toContain('缺少主家长绑定')
  expect(w.findAll('table')[1].text()).toContain('阿禾431')
})

it('distinguishes dedicated registration, reviewed assets and reply recovery from actual app acceptance', async () => {
  const local = {
    ...report, Template: 'portrait',
    Identity: { Channel: 'dedicated', RosterReady: true, PairRegistered: false, PendingContacts: 196 },
    Assets: { Avatars: 13, Scenes: 13, Solo: 9, Group: 4, MissingSolo: [] },
    Rehearsal: { GrowthReady: true, ReplyReady: false, CopyPending: 2 },
  }
  post.mockResolvedValueOnce(local)
    .mockResolvedValueOnce({ ...local, Revision: 4, Rehearsal: { ...local.Rehearsal, ReplyReady: true, ReplyTitle: '试试纸筒' } })
    .mockResolvedValueOnce({ ...local, Revision: 5, Identity: { ...local.Identity, PairRegistered: true }, Rehearsal: { ...local.Rehearsal, CopyPending: 0, CopyPreserved: 1 } })
  const w = show()
  await flushPromises()
  expect(w.text()).toContain('尚未登记')
  expect(w.text()).toContain('9 张单人照')
  expect(w.text()).toContain('已登记 13 条活动')
  expect(w.text()).toContain('可更新 2 条原始图注')
  confirm.mockResolvedValue('confirm')
  await w.findAll('article').find(a => a.text().includes('小满爸爸'))!.get('button').trigger('click')
  await flushPromises()
  expect(post).toHaveBeenLastCalledWith('/platform/demo', { action: 'reply', revision: 3 })
  expect(w.text()).toContain('试试纸筒')
  await w.get('[aria-label="演示环境核对"] button').trigger('click')
  await flushPromises()
  expect(post).toHaveBeenLastCalledWith('/platform/demo', { action: 'refresh', revision: 4 })
  expect(w.text()).toContain('已登记，业务未开放')
  expect(w.text()).toContain('已保留 1 条现场改稿')
  post.mockResolvedValueOnce({ ...local, Identity: { ...local.Identity, PairRegistered: true, BusinessOpen: true } })
  await w.get('button').trigger('click')
  await flushPromises()
  expect(w.text()).toContain('平台开关已开，双端可用性待验')
})

it('keeps the old sample distinct and hides updates during rehearsal', async () => {
  post.mockResolvedValueOnce({ ...report, Template: 'portrait', Identity: { Channel: 'shared' }, Until: '2026-12-29T10:00:00+08:00' })
  const w = show()
  await flushPromises()
  expect(w.text()).toContain('旧版共享样板')
  expect(w.text()).not.toContain('更新样板内容')
  expect(w.text()).not.toContain('恢复此场景')
})

it('opens the rehearsal book on demand and recovers from a missing photo without a fallback', async () => {
  const w = mount(DemoStorybook, {
    props: {
      names: { K1: '小满', K2: '可可' },
      slides: [
        { Key: 'D01', Title: '试着放手', Body: '第一天', Image: '/first.png', Children: ['K1'] },
        { Key: 'D02', Title: '你也来试试', Body: '第二天', Image: '/next.png', Children: ['K1', 'K2'] },
      ],
    },
    global: { stubs: { ElButton: { template: '<button><slot/></button>' } } },
  })
  const dialog = w.get('dialog')
  const modal = vi.fn()
  Object.assign(dialog.element, { showModal: modal, close: vi.fn() })
  expect(w.find('img').exists()).toBe(false)
  await w.get('button').trigger('click')
  await flushPromises()
  expect(modal).toHaveBeenCalledOnce()
  expect(w.get('img').attributes('src')).toBe('/first.png')
  await dialog.trigger('keydown.right')
  expect(w.text()).toContain('小满、可可')
  expect(w.text()).toContain('合影仅作试讲')
  expect(w.get('img').attributes('src')).toBe('/next.png')
  await w.get('img').trigger('error')
  expect(w.get('[role="alert"]').text()).toContain('重新检查素材')
  expect(w.find('img').exists()).toBe(false)
  await w.findAll('button').find(b => b.text() === '回到开头')!.trigger('click')
  expect(w.get('img').attributes('src')).toBe('/first.png')
  await dialog.trigger('close')
  expect(w.find('img').exists()).toBe(false)
})

it('restricts a mismatched locked garden to diagnosis and ending the rehearsal', async () => {
  post.mockResolvedValueOnce({ ...report, Template: 'portrait', BrandMismatch: true, Checks: ['品牌待核对'], Until: '2026-12-29T12:00:00+08:00' })
  const w = show()
  await flushPromises()
  expect(w.text()).toContain('品牌待核对')
  expect(w.text()).not.toContain('桃园')
  expect(w.findAll('button').map(b => b.text())).toEqual(['重新检查', '结束内部试演'])
  await w.findAll('button')[1].trigger('click')
  await flushPromises()
  expect(post).toHaveBeenLastCalledWith('/platform/demo', { action: 'end', revision: 3 })
})

it('names the current leave case and warns about expired requests independently from the task family', async () => {
  post.mockResolvedValueOnce({ ...report, Template: 'portrait', Leave: true, MonthlyClasses: 6,
    LeavePreview: { Child: 'K3', Date: '2026-12-30', Expired: 1 }, Rehearsal: { GrowthReady: true } })
  const w = show()
  await flushPromises()
  const scene = w.findAll('article').find(a => a.text().includes('请假审批'))!
  expect(scene.text()).toContain('米粒 · 2026-12-30')
  expect(scene.text()).toContain('有 1 条已过期')
  expect(scene.text()).not.toContain('小满')
  expect(w.text()).toContain('本月已有 6/6 个班发布班级动态')
})
