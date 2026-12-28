// Local opt-in UI check. Only open editions you generated yourself.
const assert = require('node:assert/strict')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('playwright-core')

async function check() {
  assert.ok(process.argv[2]?.endsWith('.html'), 'Pass the local replay HTML file')
  const file = pathToFileURL(path.resolve(process.argv[2])).href
  const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-background-networking', '--no-first-run'] })
  try {
    const context = await browser.newContext({ offline: true, serviceWorkers: 'block', locale: 'zh-CN' })
    const page = await context.newPage()
    let failures = 0
    page.on('pageerror', () => { failures++ })
    page.on('request', req => {
      if (req.url() !== file && !req.url().startsWith('data:')) failures++
    })
    page.setDefaultTimeout(5000)
    const click = selector => page.locator(selector).click()
    const text = selector => page.locator(selector).textContent()
    const select = index => page.locator('nav button').nth(index).click()
    const verify = async (width, scene) => {
      await page.locator('#logo,main img').evaluateAll(items => Promise.all(items.map(x => x.decode())))
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'horizontal overflow '+width+' '+scene)
      assert.equal(await page.locator('nav button[aria-current=step]').count(), 1)
      assert.equal(await page.locator('h1').count(), 1)
      assert.ok((await text('footer')).includes('微信真机待验'))
      assert.equal(failures, 0)
    }
    for (const [width,height] of [[1440,940],[1280,720],[1024,768],[861,720],[768,1024],[390,844],[320,640]]) {
      await page.setViewportSize({width,height})
      await page.goto(file)
      await verify(width,'cover')
      assert.equal(await page.locator('#hero').evaluate(img => img.naturalWidth / img.naturalHeight), 1.5)
      await page.focus('#zoom')
      await page.keyboard.press('Enter')
      await page.locator('dialog[open] img').evaluate(img => img.decode())
      await page.keyboard.press('Escape')
      await page.waitForSelector('dialog img:not([src])',{state:'attached'})
      await click('#next')
      await verify(width,'family')
      assert.equal(await page.locator('#observation').isVisible(), false)
      await click('#unfold')
      assert.match(await text('#observation'), /对折/)
      await verify(width,'unfold')
      await click('#next')
      await click('.option:first-child')
      const comment = await text('#feedback')
      await click('.option:last-child')
      assert.notEqual(await text('#feedback'), comment)
      await verify(width,'teacher')
      await click('#next')
      assert.match(await text('#unread'), /有新回应/)
      assert.match(await text('.quote'), /对折/)
      await click('#mark')
      assert.match(await text('#unread'), /已读回应/)
      await verify(width,'reread')
      await click('#next')
      assert.equal(await text('#waiting'),'0')
      await click('#back')
      assert.match(await text('#unread'), /已读回应/)
      await click('#back')
      assert.equal(await text('#feedback') === comment, false)
      assert.equal(await text('.option[aria-pressed=true]'), '你把毛巾对折了')
      await click('#back')
      assert.equal(await page.locator('#observation').isVisible(),true)
      await select(4)
      const expected = [['0','0','0','—'],['1','0','1','0%'],['1','1','0','100%']]
      for (const i of [1,2,0]) {
        await page.locator('.tabs button').nth(i).click()
        const actual = await Promise.all(['#submissions','#responded','#waiting','#rate'].map(text))
        assert.deepEqual(actual,expected[i])
        assert.equal(await page.locator('main img,dialog [src],#kit,script').count(),0)
        await click('summary')
        const personal = await page.evaluate(() => /小满|林老师|周老师|爸爸|对折|书架前|地垫/.test(document.body.innerHTML))
        assert.equal(personal,false,'director should not display family details')
        await verify(width,'director'+i)
      }
      await click('#again')
      await select(3)
      assert.match(await text('#unread'), /有新回应/)
      await click('#back')
      assert.equal(await page.locator('.option[aria-pressed=true]').count(),0)
      await click('#restart')
      await select(1)
      assert.equal(await page.locator('#observation').isVisible(),false)
      await page.reload()
      assert.equal(await page.locator('#hero').count(),1)
      assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length),0)
      assert.equal(failures,0)
      console.log('PASS',width,'offline · five scenes · compare · director · restart')
    }
  } finally {
    await browser.close()
  }
}
check().catch(error => {
  console.error('Replay check failed:', error.message.split('\n')[0].slice(0,120))
  process.exitCode = 1
})
