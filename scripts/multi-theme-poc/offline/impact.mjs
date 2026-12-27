// P2 evidence only. Attribute static consumers separately from whole-build drift.
// This does not inspect credentials, load the app or produce a design lock.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join, posix, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { sha256File, sourceFingerprint, tokenFingerprint, sharedFingerprint } from '../../design-evidence.mjs'
import { sha } from '../evidence.mjs'

const repo = fileURLToPath(new URL('../../../', import.meta.url))
const src = 'parent/src/'
const tokens = 'shared-design-tokens/'
const targets = { '01-home':'pages/index/index', '11-growth':'pages/growth/index' }
const digest = rows => sha(JSON.stringify(rows))
const ordered = map => Object.fromEntries([...map.keys()].sort().map(key=>[key,map.get(key)]))
const unique = values => [...new Set(values)].sort()
const text = path => readFileSync(path, 'utf8').replaceAll('\r\n','\n')

// Bind the analysis implementation separately from the app's build pipeline.
// A previous implementation can be compared, but cannot stand in for a fresh run.
const analyzerDigest = () => digest([
  'scripts/multi-theme-poc/offline/impact.mjs', 'scripts/multi-theme-poc/evidence.mjs',
  'scripts/design-evidence.mjs', 'scripts/design-policy-input.mjs'
].map(file=>[file,sha256File(join(repo,file))]))

// Follow the current Style Dictionary merge order. Do not synthesize missing output.
function dictionary(read) {
  const raw = JSON.parse(read(tokens+'tokens.json'))
  const source = new Map()
  const tokenName = path=>path.join('-').replace(/([a-z0-9])([A-Z])/g,'$1-$2').toLowerCase()
  function visit(value, scope, path = []) {
    if (!Object.hasOwn(value, 'value')) {
      for (const [name, child] of Object.entries(value)) visit(child, scope, [...path, name])
      return
    }
    const key = tokenName(path)
    assert(!source.get(key)?.startsWith(scope+'.'), 'ambiguous token '+key)
    source.set(key, [scope,...path].join('.'))
  }
  for (const scope of ['shared','parent']) visit(raw[scope], scope)
  function variables(name, pattern) {
    const values = [...read(tokens+'build/'+name).matchAll(pattern)].map(([,k,v])=>[k,v])
    assert.deepEqual(values.map(([k])=>k).sort(), [...source.keys()].sort(), 'unexpected token names in '+name)
    return new Map(values)
  }
  const css = variables('css/tokens-parent.css', /^\s*--([\w-]+):\s*([^;]+);/gm)
  const scss = variables('scss/tokens-parent.scss', /^\$([\w-]+):\s*([^;]+);/gm)
  // Check known parent transforms and aliases without importing or executing the build.
  const fixedPx = new Set(['typography-font-size-h1','border-radius-full','component-badge-radius'])
  function valueAt(key, seen = new Set()) {
    assert(source.has(key) && !seen.has(key), 'missing or circular token '+key)
    seen.add(key)
    const origin = source.get(key)
    const {value:sourceValue,attributes} = origin.split('.').reduce((obj,part)=>obj[part],raw)
    const unit = attributes?.unit ?? null
    const alias = typeof sourceValue === 'string' && sourceValue.match(/^\{([^{}]+)\}$/)
    let expected
    if (alias) expected = valueAt(tokenName(alias[1].split('.')),seen).expected
    else if (Array.isArray(sourceValue)) expected = sourceValue.map(font=>"'"+font+"'").join(', ')
    else if (unit && typeof sourceValue === 'number') expected = fixedPx.has(key) ? sourceValue+'px' : sourceValue*2+'rpx'
    else expected = String(sourceValue)
    return { origin, sourceValue, unit, expected }
  }
  return Object.fromEntries([...source.keys()].map(key => {
    assert.equal(css.get(key), scss.get(key), 'CSS / SCSS drift: '+key)
    const row = valueAt(key)
    if (key.startsWith('color-')) assert.equal(row.expected,scss.get(key),'stale color token '+key)
    return [key, { ...row, value:scss.get(key) }]
  }))
}

function styleAudit(file, raw, definitions) {
  const uses = [], literals = [], fixedProps = []
  // Keep source line positions. Count one literal finding per property and line, not per digit.
  let inStyle = !file.endsWith('.vue')
  for (const [i,line] of raw.split('\n').entries()) {
    const number = i+1
    for (const [,prop,size] of line.matchAll(/\b([\w-]+)=["'](\d+r?px)["']/g)) fixedProps.push({ line:number, prop, size })
    if (line.includes('<style')) inStyle = true
    if (inStyle) {
      for (const [,kind,name] of line.matchAll(/(\$|var\(\s*--)([\w-]+)/g)) {
        if (!Object.hasOwn(definitions,name)) {
          throw Error('undeclared token '+name+' in '+file+':'+number)
        }
        uses.push({ line:number, name, kind:kind === '$' ? 'scss' : 'css' })
      }
      for (const [,prop,value] of line.matchAll(/(?:^|[;{])\s*([a-z-]+)\s*:\s*([^;}]+)/gi)) {
        const colors = value.match(/#[a-f0-9]{3,8}\b|(?:rgba?|hsla?)\([^)]*\)/gi)
        const sizes = value.match(/-?(?:\d*\.)?\d+r?px\b/gi)
        if (colors || sizes) literals.push({ line:number, prop, colors:colors || [], sizes:sizes || [] })
      }
    }
    if (line.includes('</style>')) inStyle = false
  }
  return { uses, literals, fixedProps }
}

// Narrow to this repository's explicit module imports, local style imports and static assets.
// Dynamic styles/media and bare packages stay visible as review boundaries.
function references(raw) {
  const refs = new Set(), runtime = []
  for (const [,ref] of raw.matchAll(/(?:^|;|<script[^>]*>)\s*(?:(?:import|export)\s+(?:[^;'"]*?\s+from\s+)?|@(?:import|use|forward)\s+)['"]([^'"]+)['"]/gm)) refs.add(ref)
  for (const [,ref] of raw.matchAll(/["'](@?\/static\/[\w./-]+)["']/g)) refs.add(ref)
  for (const [,ref] of raw.matchAll(/\s(?:src|poster)\s*=\s*["']([^"']+)["']/g)) {
    if (/^(?:\{\{|(?:https?|data|blob):|\/\/)/.test(ref)) continue
    refs.add(/^(?:@?\/|\.{1,2}\/)/.test(ref) ? ref : './'+ref)
  }
  for (const [,ref] of raw.matchAll(/url\(\s*['"]?([^'")\s]+)/g)) if (!ref.startsWith('data:')) refs.add(ref)
  for (const [i,line] of raw.split('\n').entries()) {
    if (/\b(?:import|require)\s*\(|:src=|:style=|src="\{\{|<component\b/.test(line)) runtime.push(i+1)
  }
  return { refs:[...refs].sort(), runtime }
}

export function inspectImpact(root = repo) {
  root = realpathSync(root)
  const pathsByName = new Map()
  function pathOf(file) {
    if (pathsByName.has(file)) return pathsByName.get(file)
    assert(!file.includes('\\') && !file.includes(':') && !file.startsWith('/') && !file.split('/').includes('..'), 'outside repository')
    const path = join(root,file)
    const actual = relative(root,realpathSync(path))
    assert(!isAbsolute(actual) && !actual.startsWith('..'), 'external link '+file)
    assert(statSync(path).isFile(), 'expected file '+file)
    pathsByName.set(file,path)
    return path
  }
  const read = file => text(pathOf(file))
  const hash = file => sha256File(pathOf(file))
  const dictionaryByName = dictionary(read)
  const manifest = JSON.parse(read(src+'pages.json'))
  assert(!manifest.subPackages && !manifest.subpackages && manifest.tabBar.custom === true, 'review route coverage')
  const tabPages = manifest.tabBar.list.map(row=>row.pagePath)
  for (const target of Object.values(targets)) assert(tabPages.includes(target), 'missing target tab '+target)
  const tokenPackage = JSON.parse(read(tokens+'package.json'))
  const shared = readdirSync(join(root,'shared-ui')).filter(name=>name.endsWith('.vue')).sort()
  assert(shared.length > 0, 'missing shared components')
  const copies = {}
  for (const name of shared) {
    const copy = src+'components/'+name
    const original = 'shared-ui/'+name
    assert.equal(hash(copy),hash(original),'stale distributed copy '+name)
    copies[copy] = original
  }
  const pipeline = [
    'parent/package.json','parent/package-lock.json','parent/vite.config.js',
    'scripts/sync-ui.js','scripts/build-theme-css.mjs','scripts/ensure-urlcheck.mjs','scripts/check-miniapp-endpoints.mjs',
    ...['package.json','package-lock.json','sd.config.js','themes.json','tokens.json'].map(file=>tokens+file)
  ]
  const global = ['main.js','App.vue','pages.json','manifest.json','uni.scss'].map(file=>src+file)
  const bar = ['js','json','wxml','wxss'].map(ext=>src+'custom-tab-bar/index.'+ext)
  const graph = new Map()
  const packages = new Set()
  const dependencies = JSON.parse(read('parent/package.json')).dependencies
  const resolved = new Map()
  function resolveFile(from, ref) {
    let base
    if (ref.startsWith('@/')) base = src+ref.slice(2)
    else if (ref.startsWith('/static/')) base = src+ref.slice(1)
    else if (ref.startsWith('.')) base = posix.join(posix.dirname(from),ref)
    else if (ref.startsWith('kindergarten-design-tokens/')) {
      const key = '.'+ref.slice(ref.indexOf('/'))
      assert(Object.hasOwn(tokenPackage.exports,key), 'missing token export '+key)
      base = posix.join(tokens,tokenPackage.exports[key])
    }
    else {
      assert(Object.hasOwn(dependencies,ref), 'unsupported import in '+from+': '+ref)
      packages.add(ref)
      return null
    }
    if (resolved.has(base)) return resolved.get(base)
    assert(!base.split('/').includes('..') && !isAbsolute(base), 'outside repository')
    const matches = [base, ...['.js','.mjs','.ts','.vue','.scss','.css','/index.js'].map(ext=>base+ext)]
      .filter(key=>existsSync(join(root,key)) && statSync(join(root,key)).isFile())
    assert.equal(matches.length,1,'unresolved or ambiguous dependency in '+from+': '+ref)
    resolved.set(base,matches[0])
    return matches[0]
  }
  function node(file) {
    if (graph.has(file)) return graph.get(file)
    const raw = /\.(vue|[mc]?js|ts|css|scss|wxss|wxml)$/.test(file)
      ? read(file).replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|^\s*\/\/[^\n]*/gm, s=>s.replace(/[^\n]/g,' ')) : ''
    const {refs,runtime} = references(raw)
    const edges = refs.map(ref=>resolveFile(file,ref)).filter(Boolean)
    if (copies[file]) edges.push(copies[file])
    const result = { hash:hash(file), edges:unique(edges), runtime, consumers:[] }
    graph.set(file,result)
    return result
  }
  const pages = {}
  for (const {path:route} of manifest.pages) {
    const entry = src+route+'.vue'
    const files = new Set([entry,...global,...(tabPages.includes(route) ? bar : [])])
    for (const file of files) {
      const record = node(file)
      record.consumers.push(route)
      for (const dep of record.edges) files.add(dep)
    }
    const id = Object.keys(targets).find(id=>targets[id] === route)
    if (!id) continue
    const list = [...files].sort()
    const components = list.filter(f=>f.endsWith('.vue') && f !== entry && f !== src+'App.vue')
    const styles = Object.fromEntries(list.filter(f=>f.startsWith(src) && /\.(vue|wxss)$/.test(f))
      .map(file=>[file,styleAudit(file,read(file).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,s=>s.replace(/[^\n]/g,' ')),dictionaryByName)]))
    const used = unique(Object.values(styles).flatMap(s=>s.uses.map(u=>u.name)))
    pages[id] = { entry, components, files:list, styles, used }
  }
  assert.deepEqual(Object.keys(pages).sort(),Object.keys(targets))
  const paths = ordered(graph)
  const tools = Object.fromEntries(pipeline.sort().map(file=>[file,hash(file)]))
  const staleTokens = Object.keys(dictionaryByName).filter(k=>dictionaryByName[k].expected !== dictionaryByName[k].value)
  const details = {
    staleTokens, copies, packages:[...packages].sort(),
    nativeColors:Object.fromEntries(['globalStyle','tabBar'].map(name=>[name,
      Object.fromEntries(Object.entries(manifest[name]).filter(([key])=>key.endsWith('Color') || key==='color'))])),
    limits:['Static imports only. Review runtime line numbers, remote assets, implicit components and package resolution.',
      'Literal sizes are review candidates, not violations. Check native chrome and programmatic styles separately.',
      'No compiled outputs, resolved style or release approval. A build change always requires fresh evidence.']
  }
  const hashes = {
    source:sourceFingerprint(root,'parent'), shared:sharedFingerprint(root,'parent'),
    tokens:tokenFingerprint(root,'parent'), pipeline:digest(tools),
    closure:digest(paths), vocabulary:digest(dictionaryByName), attribution:digest(pages),
    details:digest(details), analyzer:analyzerDigest()
  }
  return {
    schema:2, scope:'parent-static-review', hashes, build:digest(hashes),
    graph:paths, tools, pages, dictionary:dictionaryByName, ...details
  }
}

export function compareImpact(before,after) {
  for (const data of [before,after]) {
    assert(data.schema === 2 && data.scope === 'parent-static-review' && data.build === digest(data.hashes), 'invalid impact snapshot')
    for (const key of ['source','shared','tokens','pipeline','analyzer']) assert.match(data.hashes[key],/^[a-f0-9]{64}$/)
    assert.equal(data.hashes.closure,digest(data.graph),'changed impact graph')
    assert.equal(data.hashes.attribution,digest(data.pages),'changed page attribution')
    assert.equal(data.hashes.pipeline,digest(data.tools),'changed pipeline')
    assert.equal(data.hashes.vocabulary,digest(data.dictionary),'changed token mapping')
    const { staleTokens, copies, packages, nativeColors, limits } = data
    assert.equal(data.hashes.details,digest({staleTokens,copies,packages,nativeColors,limits}),'changed impact details')
    assert(Object.values(targets).every(route=>Object.hasOwn(data.graph,src+route+'.vue')), 'missing target')
  }
  assert.equal(after.hashes.analyzer,analyzerDigest(),'stale impact analyzer')
  const changed = []
  for (const file of unique([...Object.keys(before.graph),...Object.keys(after.graph)])) {
    const a = before.graph[file], b = after.graph[file]
    if (a?.hash === b?.hash) continue
    changed.push({ file, routes:unique([...(a?.consumers || []),...(b?.consumers || [])]) })
  }
  const flags = Object.keys(after.hashes).filter(key=>before.hashes[key] !== after.hashes[key])
  const impacted = changed.flatMap(row=>row.routes)
  const pipeline = unique([...Object.keys(before.tools),...Object.keys(after.tools)])
    .filter(file=>before.tools[file] !== after.tools[file])
  const tokenChanges = unique([...Object.keys(before.dictionary),...Object.keys(after.dictionary)])
    .filter(key=>JSON.stringify(before.dictionary[key]) !== JSON.stringify(after.dictionary[key]))
    .map(name=>({name, targets:Object.keys(targets).filter(id=>
      before.pages[id].used.includes(name) || after.pages[id].used.includes(name))}))
  const staleTokens = after.staleTokens
  const direct = Object.keys(targets).filter(id=>impacted.includes(targets[id])
    || tokenChanges.some(change=>change.targets.includes(id))
    || staleTokens.some(name=>after.pages[id].used.includes(name)))
  return { changed, pipeline, tokenChanges, staleTokens, flags, direct,
    requiresFreshBuild: !!flags.length || !!changed.length || !!staleTokens.length }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2)
  assert(args.length===0 || (args.length===2 && args[0]==='--against'), 'expected [--against previous.json]')
  const report = inspectImpact()
  const output = args.length ? compareImpact(JSON.parse(text(args[1])), report) : report
  console.log(JSON.stringify(output,null,2))
}
