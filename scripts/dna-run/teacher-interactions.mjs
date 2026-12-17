// Supplemental WeChat evidence only. Never updates acceptance locks or calls vision services.
import assert from 'node:assert/strict'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { base, build, hash, save } from './core.mjs'
import { connect, screenshot } from './live.mjs'

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

export function checkBox(box, viewport) {
  const { left, top, width, height } = box
  const right = viewport.width - left - width
  const bottom = viewport.height - top - height
  assert.ok(width > 0 && height > 0 && left >= 0 && top >= 0 && right >= 0,
    '控件超出可视区域')
  assert.ok(viewport.safeBottom >= 0 && bottom >= viewport.safeBottom, '控件进入底部安全区')
  return { ...box, right, bottom }
}

async function find(page, selector) {
  for (let i = 0; i < 30; i++) {
    const node = await page.$(selector)
    if (node) return node
    await wait(300)
  }
  throw Error(page.path + ' 找不到 ' + selector)
}

async function scene(mp, route) {
  await mp.callWxMethod('reLaunch', { url: '/' + route })
  await wait(2500)
  const page = await mp.currentPage()
  assert.equal(page.path, route)
  return page
}

async function visible(mp, node) {
  const viewport = await mp.evaluate(() => {
    const w = wx.getWindowInfo()
    return { width: w.windowWidth, height: w.windowHeight, safeBottom: w.screenHeight - w.safeArea.bottom }
  })
  // Automator offsets are viewport-relative, including after pageScrollTo.
  return { viewport, box: checkBox({ ...await node.offset(), ...await node.size() }, viewport) }
}

async function notices(mp, capture) {
  const page = await scene(mp, 'pages/notice/index')
  await find(page, '.notice-card')
  const before = Number(await page.scrollTop())
  await mp.callWxMethod('pageScrollTo', { scrollTop: 99999, duration: 0 })
  await wait(1200)
  const cards = await page.$$('.notice-card')
  const after = Number(await page.scrollTop())
  assert.ok(after > before, '请使用有足够通知可滚动的测试班级')
  await capture('notice-end', { count: cards.length, before, after, ...await visible(mp, cards.at(-1)) })
}

async function selection(mp, capture) {
  const list = await scene(mp, 'pages/growth/index')
  await find(list, '.record-card')
  const cards = await list.$$('.record-card')
  let photo
  for (const card of cards) {
    if (await card.$('.media-img')) { photo = card; break }
  }
  assert.ok(photo, '缺少可编辑的带图测试记录')
  await photo.tap()
  await wait(1500)
  const detail = await mp.currentPage()
  assert.equal(detail.path, 'pages/growth/detail')
  const edit = await find(detail, '.action-btn')
  assert.equal(await edit.text(), '编辑')
  await edit.tap()
  await wait(2000)
  const page = await mp.currentPage()
  assert.equal(page.path, 'pages/growth/create')
  if (!await page.$('.extra-body')) await (await find(page, '.extra-head')).tap()
  await find(page, '.extra-body')
  await mp.callWxMethod('pageScrollTo', { scrollTop: 99999, duration: 0 })
  await wait(900)
  let chip
  for (const item of await page.$$('.chip')) {
    if ((await item.text()).replace(/\s/g, '') === '1小时') chip = item
  }
  assert.ok(chip, '找不到午睡时长选项')
  const colors = async () => [await chip.style('color'), await chip.style('background-color')]
  const before = await colors()
  await capture('nap-before', { colors: before, ...await visible(mp, chip) })
  await chip.tap()
  try {
    await wait(700)
    const changed = await colors()
    assert.notDeepEqual(changed, before)
    await capture('nap-toggle', { colors: changed, ...await visible(mp, chip) })
  } finally {
    await chip.tap()
  }
  await wait(700)
  assert.deepEqual(await colors(), before, '再次点按后未恢复')
  await capture('nap-restored', { colors: before })
}

async function success(mp, capture) {
  // Block all requests while exercising the submit UI, including the simulated POST.
  await mp.mockWxMethod('request', function (o) {
    const url = o.url.split('?')[0]
    let data = { list: [], total: 0 }
    if (url.endsWith('/class/info')) data = { id: 91232, name: '验收班', marker: 'local-only' }
    if (url.endsWith('/common/entitlements')) data = { modules: ['growth'], module_states: { growth: { state: 'active', read_only: false } } }
    if (o.method === 'POST' && url.endsWith('/teacher/growth/logs')) data = { id: 900007 }
    return { statusCode: 200, data: { code: 0, message: 'ok', data } }
  })
  try {
    const page = await scene(mp, 'pages/growth/create')
    await (await find(page, '.note-input')).input('仅供本地验收，模拟发布')
    await wait(650)
    const marker = await mp.evaluate(() => new Promise(resolve => wx.request({
      url: 'https://test-api.nurtureplanet.cn/api/v1/teacher/class/info',
      success: r => resolve(r.data?.data?.marker), fail: () => resolve(null)
    })))
    assert.equal(marker, 'local-only', '请求未隔离，停止模拟发布')
    await (await find(page, '.btn-primary.btn-block')).tap()
    await find(page, '.success-title')
    await wait(700)
    const button = await find(page, '.btn-primary.btn-block')
    assert.equal((await button.text()).trim(), '查看记录')
    await capture('growth-success', { simulated: true, ...await visible(mp, button) })
    await (await find(page, '.success-link')).tap()
    assert.equal(await (await find(page, '.note-input')).value(), '')
  } finally {
    await mp.restoreWxMethod('request')
  }
}

async function main() {
  const session = build('teacher')
  const dir = path.join(base, 'teacher-interactions', new Date().toISOString().replaceAll(':', '-'))
  const { mp } = await connect(session, true)
  const results = []
  let errors = 0
  mp.on('exception', () => errors++)
  mp.on('console', e => { if (e.type === 'error') errors++ })
  async function capture(name, data) {
    const png = await screenshot(mp)
    save(path.join(dir, name + '.png'), png)
    results.push({ name, ...data, sha256: hash(png), capturedAt: new Date().toISOString() })
  }
  try {
    await notices(mp, capture)
    await selection(mp, capture)
    await success(mp, capture)
    assert.equal(errors, 0)
    assert.deepEqual(build('teacher'), session)
    save(path.join(dir, 'results.json'), { session, results, errors })
    console.log('三项本地补测通过', dir)
  } finally {
    try { await mp.callWxMethod('reLaunch', { url: '/pages/index/index' }) }
    finally { await mp.disconnect() }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
