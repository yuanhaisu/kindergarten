import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { configureDedicatedPages, inspectDedicatedPages } from './routes.mjs'

const base = ['pages/index/index', 'pages/auth/login', 'pages/profile/index']
const shared = ['pages/kindergartens/index', 'pages/auth/bind']
function fixture(t) {
  const src = mkdtempSync(join(tmpdir(), 'dmp-entries-'))
  t.after(() => rmSync(src, { recursive: true, force: true }))
  const view = join(src, 'pages/profile')
  mkdirSync(view, { recursive: true })
  writeFileSync(join(view, 'index.vue'), '<template>shared</template>')
  writeFileSync(join(view, 'dedicated.vue'), '<template>single school</template>')
  return { src, view, pages: [...base, ...shared].map(path => ({ path })) }
}

test('专属包保持我的原路由及底栏，移除切园与学号入口', t => {
  const { src, view, pages } = fixture(t)
  const config = { pages, tabBar: { list: [{ pagePath: base[2] }] } }
  configureDedicatedPages(src, config)
  assert.deepEqual(config.pages.map(p => p.path), base)
  assert.equal(config.tabBar.list[0].pagePath, base[2])
  assert.equal(readFileSync(join(view, 'index.vue'), 'utf8'), '<template>single school</template>')
})

test('缺失、重复、错误挂载或专属页面缺失时不能生成共享替代包', t => {
  const { src, view, pages } = fixture(t)
  assert.throws(() => configureDedicatedPages(src, { pages: pages.slice(0, -1) }))
  assert.throws(() => configureDedicatedPages(src, { pages: [...pages, pages[0]] }))
  assert.throws(() => configureDedicatedPages(src, { pages, tabBar: { list: [{ pagePath: shared[0] }] } }))
  rmSync(join(view, 'dedicated.vue'))
  assert.throws(() => configureDedicatedPages(src, { pages }))
  assert.equal(readFileSync(join(view, 'index.vue'), 'utf8'), '<template>shared</template>')
})

test('验证已编译页面和实际文件，不允许把共享入口藏进分包或保留在产物目录', () => {
  const main = { pages: base, tabBar: { list: [{ pagePath: base[2] }] } }
  const names = base.flatMap(path => [path + '.js', path + '.wxml'])
  inspectDedicatedPages(main, names)
  for (const path of shared) {
    assert.throws(() => inspectDedicatedPages({ ...main, pages: [...base, path] }, names))
    assert.throws(() => inspectDedicatedPages(main, [...names, path + '.js']))
    for (const key of ['subPackages', 'subpackages']) {
      assert.throws(() => inspectDedicatedPages({ ...main, [key]: [{ root: 'pages', pages: [path.slice(6)] }] }, names))
    }
  }
  assert.throws(() => inspectDedicatedPages(main, names.slice(0, -1)))
  assert.throws(() => inspectDedicatedPages({ ...main, pages: base.slice(1) }, names))
})

test('老师包删除共享切园，首屏、个人页和任务路由完整且无分包残留', t => {
  const { src, view } = fixture(t)
  const paths = [...base, 'pages/tasks/detail', 'pages/tasks/create', 'pages/more/index']
  const pages = [...paths, shared[0]].map(path => ({ path }))
  const config = { pages }
  configureDedicatedPages(src, config, 'teacher')
  assert.deepEqual(config.pages.map(p => p.path), paths)
  assert.equal(readFileSync(join(view, 'index.vue'), 'utf8'), '<template>shared</template>')
  const names = paths.flatMap(path => [path + '.js', path + '.wxml'])
  inspectDedicatedPages({ pages: paths }, names, 'teacher')
  assert.throws(() => inspectDedicatedPages({ pages: paths.slice(0, -1) }, names, 'teacher'))
  assert.throws(() => inspectDedicatedPages({ pages: [...paths, shared[0]] }, names, 'teacher'))
  assert.throws(() => inspectDedicatedPages({ pages: paths }, [...names, shared[0] + '.wxml'], 'teacher'))
  assert.throws(() => configureDedicatedPages(src, { pages }, 'guest'))
})
