import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sha } from './evidence.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, '../..')
const source = join(here, 'lab')
const extra = {
  'components/DnaCard.vue': 'parent/src/dna/DnaCard.vue',
  'uni.scss': 'shared-design-tokens/build/scss/tokens-parent.scss',
  'static/classic.png': 'parent/src/static/icons/dna/muted/icon-home.png',
  'static/forest.png': 'parent/src/static/icons/dna/pine/icon-home.png'
}
export function localDir(path) {
  const root = realpathSync(join(repo, '_verify'))
  const dir = realpathSync(path)
  const rel = relative(root,dir)
  assert(rel && !isAbsolute(rel) && !rel.startsWith('..'), 'use a subdirectory of _verify')
  return dir
}

export function files(dir) {
  const entries = readdirSync(dir,{ withFileTypes:true, recursive:true })
  assert(!entries.some(e => e.isSymbolicLink()), 'links not allowed')
  return Object.fromEntries(entries.filter(e => e.isFile()).map(e => {
    const path = join(e.parentPath, e.name)
    return [relative(dir,path).split(sep).join('/'), readFileSync(path)]
  }))
}

export function digest(map) {
  return sha(JSON.stringify(Object.keys(map).sort().map(name => [name,sha(map[name])])))
}
function origins() {
  const result = files(source)
  for (const [name, path] of Object.entries(extra)) result[name] = readFileSync(join(repo,path))
  return result
}
function prepare(dir) {
  const src = join(dir,'src')
  assert.equal(realpathSync(src), src)
  const input = files(src)
  assert.deepEqual(Object.keys(input), ['manifest.json'])
  const marker = 'lab-' + randomUUID()
  const staged = { ...origins(), 'marker.js': Buffer.from('export const marker = ' + JSON.stringify(marker)) }
  for (const [name,bytes] of Object.entries(staged)) {
    const path = join(src,name)
    mkdirSync(dirname(path),{recursive:true})
    writeFileSync(path,bytes,{flag:'wx'})
  }
  writeFileSync(join(dir,'input.json'),JSON.stringify({marker,input:digest({...staged,...input})}),{flag:'wx'})
}

export function inspect(dir) {
  const src = join(dir,'src')
  const dist = join(dir,'dist')
  for (const path of [src,dist]) assert.equal(realpathSync(path), path)
  const ref = JSON.parse(readFileSync(join(dir,'input.json')))
  assert.match(ref.marker, /^lab-[a-f0-9-]{36}$/)
  const sourceFiles = files(src)
  assert.equal(digest(sourceFiles),ref.input,'staged input changed')
  for (const [name,data] of Object.entries(origins())) assert.deepEqual(sourceFiles[name],data,name)
  const output = files(dist)
  delete output['project.config.json']
  delete output['project.private.config.json']
  assert.deepEqual(JSON.parse(output['app.json']).pages,['pages/probe/index','pages/cache/index'])
  assert(Object.entries(output).some(([name,data]) => name.endsWith('.js') && data.includes(ref.marker)), 'wrong build marker')
  for (const name of ['static/classic.png','static/forest.png']) assert.deepEqual(output[name],sourceFiles[name])
  return { marker:ref.marker, input:ref.input, build:digest(output) }
}
export function verifyBinding(reference, actual, marker) {
  assert.deepEqual(actual,reference,'input or build mismatch')
  assert.equal(marker, reference.marker,'runtime marker mismatch')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2]
  const dir = localDir(process.argv[3])
  if (mode === 'prepare') prepare(dir)
  else {
    assert.equal(mode,'seal')
    const binding = inspect(dir)
    writeFileSync(join(dir,'binding.json'),JSON.stringify(binding),{flag:'wx'})
    console.log(binding)
  }
}
