// Local build comparison only. Never run or publish these modified copies.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import assert from 'node:assert/strict'

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const json = path => JSON.parse(readFileSync(path, 'utf8'))
const poc = 'scripts/multi-theme-poc'
const kinds = ['js', 'wxss', 'wxml', 'json']

export function inventory(dir) {
  const files = Object.create(null)
  for (const item of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!item.isFile()) continue
    const path = join(item.parentPath, item.name)
    const name = path.slice(dir.length + 1).replaceAll('\\', '/')
    const data = readFileSync(path)
    const ext = extname(name).slice(1)
    const type = name.startsWith('static/') ? 'assets' : kinds.includes(ext) ? ext : 'other'
    const normalized = type === 'wxss'
      ? data.toString().replace(/^\/\/ Generated on [A-Z][a-z]{2}, \d\d [A-Z][a-z]{2} \d{4} \d\d:\d\d:\d\d GMT$/gm, '// Generated on <time>')
      : data
    files[name] = { bytes: data.length, type, raw: hash(data), normalized: hash(normalized) }
  }
  return files
}

export function compare(before, after) {
  const changes = [], delta = { total: 0 }
  for (const name of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
    const a = before[name], b = after[name]
    if (a?.raw === b?.raw) continue
    const bytes = (b?.bytes ?? 0) - (a?.bytes ?? 0)
    const type = (b ?? a).type
    delta.total += bytes
    delta[type] = (delta[type] ?? 0) + bytes
    changes.push({ name, bytes, normalizedChange: a?.normalized !== b?.normalized })
  }
  return { changes, delta }
}

function experiment() {
  mkdirSync('_verify', { recursive: true })
  const root = mkdtempSync(resolve('_verify/size-'))
  const src = join(root, 'parent/src')
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
  const inputs = ['parent', 'shared-ui', 'shared-design-tokens', 'website/content/site.ts']
  assert.equal(git('status', '--porcelain', '--', ...inputs), '', 'Use clean build inputs')
  const context = () => Object.fromEntries([
    'parent/vite.config.js', 'parent/.env.production', 'parent/package.json',
    'parent/package-lock.json', 'website/content/site.ts',
    'shared-design-tokens/build/scss/tokens-parent.scss', poc + '/benchmark.mjs', poc + '/registry.mjs'
  ].map(file => [file, hash(readFileSync(file))]))
  const report = {
    context: context(),
    sha: git('rev-parse', 'HEAD'), node: process.version, mode: 'production',
    compiler: json('parent/node_modules/@dcloudio/vite-plugin-uni/package.json').version,
    lock: hash(readFileSync('parent/package-lock.json')), builds: {}
  }
  cpSync('parent/src', src, { recursive: true })
  cpSync('website/content/site.ts', join(root, 'website/content/site.ts'))
  symlinkSync(resolve('parent/node_modules'), join(root, 'parent/node_modules'), 'junction')
  for (const f of readdirSync('shared-ui').filter(f => f.endsWith('.vue'))) {
    cpSync(join('shared-ui', f), join(src, 'components', f))
  }
  const page = join(src, 'pages/index/index.vue')
  const original = readFileSync(page, 'utf8')
  const env = { ...process.env, NODE_ENV: 'production', UNI_INPUT_DIR: src }
  console.log(root)
  for (const id of ['A1', 'A2', 'B', 'C']) {
    if (id === 'B') {
      cpSync(poc + '/registry.mjs', join(src, 'registry.mjs'))
      const main = join(src, 'main.js')
      writeFileSync(main, 'import { presentation } from "./registry.mjs"\n' +
        readFileSync(main, 'utf8').replace('return {', 'app.config.globalProperties.$kit = presentation(uni.getStorageSync("lab-kit")) || presentation("classic@1")\n  return {'))
    }
    if (id === 'C') {
      cpSync(poc + '/probe/components', join(src, 'kit'), { recursive: true })
      for (const [name, icon] of [['classic', 'muted'], ['forest', 'pine']]) {
        cpSync(join(src, 'static/icons/dna', icon, 'icon-home.png'), join(src, 'static', name + '.png'))
      }
      writeFileSync(page, original.replace('<script setup>', `<script setup>
import ClassicHome from "../../kit/ClassicHome.vue"
import ForestHome from "../../kit/ForestHome.vue"`).replace('<view class="home-head">', `<ForestHome v-if="$kit.home === 'ForestHome'" />
    <ClassicHome v-else />
    <view class="home-head">`))
    }
    const out = join(root, id)
    const snapshot = () => hash(JSON.stringify(inventory(src)))
    const source = snapshot()
    execFileSync(process.execPath, ['node_modules/@dcloudio/vite-plugin-uni/bin/uni.js', 'build', '-p', 'mp-weixin'], {
      cwd: 'parent', env: { ...env, UNI_OUTPUT_DIR: out }, stdio: 'inherit'
    })
    assert.equal(snapshot(), source)
    assert.deepEqual(context(), report.context)
    const files = inventory(out)
    const app = json(join(out, 'app.json'))
    const entries = { pages: app.pages, packages: app.subPackages ?? app.subpackages ?? [] }
    const total = Object.values(files).reduce((sum, f) => sum + f.bytes, 0)
    const sizes = { main: 0 }
    for (const [path, file] of Object.entries(files)) {
      const group = entries.packages.find(p => path.startsWith(p.root.replace(/\/$/, '') + '/'))?.root ?? 'main'
      sizes[group] = (sizes[group] ?? 0) + file.bytes
    }
    report.builds[id] = { source, files, entries, sizes, total }
    console.log(id, total)
    if (id !== 'A1') assert.deepEqual(entries, report.builds.A1.entries)
    if (id === 'B' || id === 'C') {
      const code = Object.keys(files).filter(f => files[f].type === 'js').map(f => readFileSync(join(out, f), 'utf8')).join('\n')
      for (const token of ['lab-kit', 'classic@1', 'forest@1', 'GrowthTimeline']) assert.ok(code.includes(token), token)
    }
    if (id === 'C') {
      const usage = json(join(out, 'pages/index/index.json')).usingComponents
      for (const name of ['ClassicHome', 'ForestHome']) {
        assert.ok(Object.values(usage).some(path => path.endsWith('kit/' + name)))
        for (const ext of kinds) assert.ok(files['kit/' + name + '.' + ext])
        assert.ok(files['static/' + name.replace('Home', '').toLowerCase() + '.png'])
      }
    }
  }
  const { A1, A2, B, C } = report.builds
  report.noise = compare(A1.files, A2.files)
  report.resolver = compare(A2.files, B.files)
  report.components = compare(B.files, C.files)
  writeFileSync(join(root, 'report.json'), JSON.stringify(report, null, 2))
  console.log(report.noise, report.resolver.delta, report.components.delta)
  assert.equal(A1.source, A2.source)
  assert.ok(!report.noise.changes.some(f => f.normalizedChange), 'Unexplained baseline drift')
}

if (import.meta.main) experiment()
