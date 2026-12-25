// Run manually only with the local test project from ./probe. No login or navigation.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { realpathSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs'
import { resolve, relative, dirname, basename, join, sep, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import { verify, sha } from './evidence.mjs'

const root = realpathSync(fileURLToPath(new URL('../../_verify/', import.meta.url)))
const [input, output] = process.argv.slice(2)
assert(input && output, 'Usage: node capture.mjs _verify/probe2/dist _verify/new-captures')
const dist = realpathSync(input)
const out = join(realpathSync(dirname(resolve(output))), basename(resolve(output)))
for (const dir of [dist, out]) {
  const sub = relative(root, dir)
  assert(sub && !isAbsolute(sub) && !sub.startsWith('..'), 'local _verify directory required')
}
assert(!out.startsWith(dist + sep) && out !== dist)
const route = 'pages/probe/index'
const read = name => readFileSync(join(dist, name))
assert.deepEqual(JSON.parse(read('app.json')).pages, [route])
const registration = JSON.parse(read(route + '.json')).usingComponents
const plan = [
  ['classic','ClassicHome','muted','rgb(249,115,22)'],
  ['forest','ForestHome','pine','rgb(57,125,84)']
]
for (const [kit, name, folder] of plan) {
  assert(registration[kit + '-home']?.endsWith('components/' + name), name)
  const src = new URL('../../parent/src/static/icons/dna/' + folder + '/icon-home.png', import.meta.url)
  assert.deepEqual(read('static/' + kit + '.png'), readFileSync(src))
}
function digest() {
  const files = readdirSync(dist, { recursive: true, withFileTypes: true })
  assert(!files.some(f => f.isSymbolicLink()))
  const paths = files.filter(f => f.isFile() && !/^project(\.private)?\.config\.json$/.test(f.name))
    .map(f => relative(dist, join(f.parentPath, f.name)).split(sep).join('/')).sort()
  return sha(JSON.stringify(paths.map(path => [path, sha(read(path))])))
}
const build = digest()
const require = createRequire(import.meta.url)
const automator = require(join(root, 'dna-tools/node_modules/miniprogram-automator'))
mkdirSync(out)
const mini = await automator.connect({ wsEndpoint: 'ws://127.0.0.1:9718' })
const expected = []
async function current() {
  const page = await mini.currentPage()
  assert.equal(page.path, route)
  assert.equal(await (await page.$('.probe-id')).text(), 'P2 isolated kit probe v1')
  return page
}
async function observe(index) {
  const [kit, component, , color] = plan[index % 2]
  const page = await current()
  const host = await page.$('[u-i]')
  const tile = await host.$('.tile')
  const icon = await host.$('.icon')
  const asset = '/static/' + kit + '.png'
  const outer = await host.outerWxml()
  assert(outer.startsWith('<components/' + component + ' ') || outer.startsWith('<components/' + component + '>'), outer.slice(0,120))
  assert.equal(await tile.text(), component)
  assert.equal((await tile.style('color')).replaceAll(' ', ''), color)
  assert.equal((await (await page.$('.tile')).style('color')).replaceAll(' ', ''), 'rgb(0,0,255)')
  assert.equal(await icon.attribute('src'), asset)
  return { kit, component, color, asset }
}

try {
  for (let index = 0; index < 3; index++) {
    await wait(600)
    const actual = await observe(index)
    const capture = index + '-' + actual.kit + '.png'
    const bytes = Buffer.from(await mini.screenshot(), 'base64')
    assert.equal(bytes.subarray(1,4).toString(), 'PNG')
    assert.deepEqual(await observe(index), actual)
    writeFileSync(join(out, capture), bytes, { flag: 'wx' })
    expected.push({
      probeOnly: true, syntheticFields: ['page','revision','version','state'], surface: 'parent', route, page: '01-home', state: index === 2 ? 'returned' : 'ready',
      build, requested: plan[index % 2][0], effective: actual.kit, version: '1',
      revision: index + 1, component: actual.component, fallback: false,
      profile: sha(JSON.stringify(actual)), assets: sha(read(actual.asset.slice(1))),
      image: sha(bytes), capture
    })
    console.log(index, actual)
    if (index < 2) await (await (await current()).$('button')).tap()
  }
} finally {
  mini.disconnect()
}
assert.equal(digest(), build, 'build changed during capture')
assert.notEqual(expected[0].image, expected[1].image)
const images = new Map(expected.map(row => [row.capture, readFileSync(join(out, row.capture))]))
const manifest = { build, targets: structuredClone(expected) }
verify(manifest, expected, images, build)
const swapped = new Map(images)
const [a,b] = expected
swapped.set(a.capture, images.get(b.capture))
swapped.set(b.capture, images.get(a.capture))
const bad = structuredClone(manifest)
for (const row of bad.targets) row.image = sha(swapped.get(row.capture))
assert.throws(() => verify(bad, expected, swapped, build), /capture mismatch/)
writeFileSync(join(out,'reference.json'), JSON.stringify(expected,null,2), { flag: 'wx' })
writeFileSync(join(out,'manifest.json'), JSON.stringify(manifest,null,2), { flag: 'wx' })
console.log('Verified isolated sample and rejected recounted swapped captures.', build)
