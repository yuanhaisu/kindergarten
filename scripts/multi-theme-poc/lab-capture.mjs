// Local test project only. The marker detects stale projects, not a malicious compiler.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { localDir, inspect, verifyBinding } from './lab-build.mjs'
import { sha, verify } from './evidence.mjs'

const dir = localDir(process.argv[2])
const name = process.argv[3]
assert.match(name,/^[A-Za-z0-9_-]+$/)
const out = join(dir,name)
const ref = JSON.parse(readFileSync(join(dir,'binding.json')))
verifyBinding(ref,inspect(dir),ref.marker)
const require = createRequire(import.meta.url)
const automator = require('../../_verify/dna-tools/node_modules/miniprogram-automator')
mkdirSync(out)
const mini = await automator.connect({ wsEndpoint:'ws://127.0.0.1:9718' })
const route = 'pages/probe/index'
const cache = 'pages/cache/index'
const expected = []
const color = async (el,property='color') => (await el.style(property)).replaceAll(' ','')
const current = async (path=route) => {
  const page = await mini.currentPage()
  assert.equal(page.path,path)
  const marker = await (await page.$('.marker')).text()
  assert.equal(marker,ref.marker,'runtime marker mismatch')
  return page
}
async function tap(container,selector) {
  const button = await container.$(selector)
  assert(button,selector)
  await button.tap()
  await wait(550)
}
async function inspectPage(kit, visits) {
  const page = await current()
  const forest = kit === 'forest'
  const component = forest ? 'ForestHome' : 'ClassicHome'
  const brand = forest ? 'rgb(57,125,84)' : 'rgb(249,115,22)'
  const host = await page.$('[u-i]')
  const outer = await host.outerWxml()
  assert(outer.startsWith('<components/' + component + ' ') || outer.startsWith('<components/' + component + '>'),outer.slice(0,100))
  const tile = await host.$('.tile')
  assert.equal(await tile.text(),component)
  assert.equal(await color(tile), brand)
  assert.equal(await color(await page.$('.tile')),'rgb(0,0,255)')
  const dna = (await page.$$('[u-i]'))[1]
  assert(dna,'DnaCard')
  assert((await dna.outerWxml()).startsWith('<components/DnaCard'))
  assert(await dna.$('.dna-card'))
  const slot = await page.$('.slot') ?? await dna.$('.slot')
  assert(slot,'DNA slot')
  assert.equal(await slot.text(),forest ? 'Leaf' : 'Sun')
  assert.equal(await color(slot), brand)
  assert.equal(await color(await page.$('.nested-label')),brand,'nested variable')
  const rows = await page.$$('.row')
  assert.equal(rows.length,forest ? 120 : 80)
  const list = { length: rows.length, samples: [] }
  for (const i of [0,rows.length / 2,rows.length - 1]) {
    const label = await rows[i].text()
    assert.equal(label, (forest ? 'leaf' : 'star') + i)
    assert.equal(await color(rows[i]),brand)
    list.samples.push(label)
  }
  if (forest) assert.equal(await (await host.$('.failed')).text(),'fallback')
  assert.equal(await (await host.$('.loaded')).text(),'ready')
  const asset = '/static/' + kit + '.png'
  assert.equal(await (await host.$('.icon')).attribute('src'),asset)
  assert.equal(await (await host.$('.local')).text(),'0','remount counter')
  assert.equal(await (await page.$('.visits')).text(),String(visits),'cached page visits')
  return { component, kit, brand, asset, imageFallback:forest, list, visits }
}
async function capture(kit,visits,state) {
  const actual = await inspectPage(kit,visits)
  let bytes
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      bytes = Buffer.from(await mini.screenshot(),'base64')
      break
    } catch (error) {
      if (attempt === 3 || !error.message.includes('timeout waiting for automator response')) throw error
      console.warn(state, 'screenshot timeout', attempt)
      await wait(800)
      assert.deepEqual(await inspectPage(kit,visits),actual)
    }
  }
  assert.equal(bytes.subarray(1,4).toString(),'PNG')
  assert.deepEqual(await inspectPage(kit,visits),actual)
  const file = state + '.png'
  writeFileSync(join(out,file),bytes,{flag:'wx'})
  expected.push({
    probeOnly:true, syntheticFields:['page','revision','version'], surface:'parent', route,
    ...ref, page:'01-home', state, requested:kit, effective:actual.kit,
    component:actual.component, version:'1', revision:expected.length+1, fallback:false,
    profile:sha(JSON.stringify(actual)), assets:sha(readFileSync(join(dir,'dist',actual.asset.slice(1)))),
    image:sha(bytes), capture:file
  })
  console.log(state,actual)
}
try {
  const page = await current()
  await capture('classic',1,'initial')
  const host = await page.$('[u-i]')
  await tap(host,'.local')
  assert.equal(await (await host.$('.local')).text(),'1')
  await tap(page,'.toggle')
  await capture('forest',1,'switched')
  await tap(page,'.overlay')
  const mask = await page.$('.mask')
  assert(mask)
  assert.equal(await color(mask,'background-color'),'rgb(57,125,84)')
  await tap(page,'.close')
  assert.equal(await page.$('.mask'),null)
  await tap(page,'.next')
  const other = await current(cache)
  assert.equal(await (await other.$('.kit')).text(),'Forest')
  await tap(other,'.toggle')
  assert.equal(await (await other.$('.kit')).text(),'Classic')
  await tap(other,'.back')
  await capture('classic',2,'returned')
  const running = await current()
  verifyBinding(ref,inspect(dir),await (await running.$('.marker')).text())
} finally {
  mini.disconnect()
}
assert.notEqual(expected[0].image,expected[1].image)
const images = new Map(expected.map(row => [row.capture,readFileSync(join(out,row.capture))]))
const manifest = { build:ref.build, targets:structuredClone(expected) }
verify(manifest,expected,images,ref.build)
const [first,second] = expected
const swapped = new Map(images)
swapped.set(first.capture,images.get(second.capture))
swapped.set(second.capture,images.get(first.capture))
const bad = structuredClone(manifest)
for (const row of bad.targets) row.image = sha(swapped.get(row.capture))
assert.throws(() => verify(bad,expected,swapped,ref.build),/capture mismatch/)
writeFileSync(join(out,'reference.json'),JSON.stringify(expected,null,2),{flag:'wx'})
writeFileSync(join(out,'manifest.json'),JSON.stringify(manifest,null,2),{flag:'wx'})
console.log('Isolated capture complete. Swapped evidence rejected.',ref.build)
