import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { sha } from './evidence.mjs'
import { compareImpact, inspectImpact } from './offline/impact.mjs'

const home = 'parent/src/pages/index/index.vue'
const growth = 'parent/src/pages/growth/index.vue'
const scss = 'shared-design-tokens/build/scss/tokens-parent.scss'
const css = 'shared-design-tokens/build/css/tokens-parent.css'
const logo = 'parent/src/static/leaf.svg'
const card = 'parent/src/components/Card.vue'

test('parent pilot traces page imports, global tab bar, distributed sources and design tokens', () => {
  const report = inspectImpact()
  for (const key of ['copies','packages','nativeColors','limits']) {
    const tampered = {...report, [key]:{}}
    assert.throws(()=>compareImpact(tampered,report),/changed impact details/)
    assert.throws(()=>compareImpact(report,tampered),/changed impact details/)
  }
  for (const [id,entry] of [['01-home',home],['11-growth',growth]]) {
    const page = report.pages[id]
    assert.equal(page.entry,entry)
    assert(page.components.includes('parent/src/dna/DnaPage.vue'))
    assert(page.files.includes('parent/src/dna/navigationLayout.js'))
    assert(page.files.includes('parent/src/custom-tab-bar/index.wxss'))
    assert(page.files.includes(css) && page.files.includes(scss))
    assert(page.styles[entry].uses.some(row=>row.name==='color-identity-dna-pine'))
    assert(page.styles[entry].literals.length > 0)
    assert(page.styles[entry].fixedProps.some(row=>row.prop==='max-width'))
    assert(report.graph[entry].runtime.length > 0)
  }
  assert.deepEqual(report.staleTokens,[])
  assert.equal(report.dictionary['color-identity-dna-pine'].origin,'shared.color.identity.dna.pine')
  assert.equal(report.copies['parent/src/components/PageShell.vue'],'shared-ui/PageShell.vue')
  assert(report.graph['shared-ui/PageShell.vue'].consumers.includes('pages/feedback/index'))
  assert(!report.pages['11-growth'].files.includes('parent/src/static/icons/dna-home/icon-task.svg'))
  assert(report.pages['01-home'].files.includes('parent/src/static/icons/dna-home/icon-task.svg'))
})

function sample(t) {
  const tmp = resolve(tmpdir())
  const root = mkdtempSync(join(tmp,'theme-impact-'))
  t.after(()=>{
    assert.equal(dirname(root),tmp)
    rmSync(root,{ recursive:true })
  })
  const write = (file, content='') => {
    const path = join(root,file)
    mkdirSync(dirname(path),{recursive:true})
    writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content))
  }
  for (const file of ['parent/src/main.js','parent/src/manifest.json','parent/package-lock.json','parent/vite.config.js',
      'scripts/sync-ui.js','scripts/build-theme-css.mjs','scripts/ensure-urlcheck.mjs','scripts/check-miniapp-endpoints.mjs',
      'shared-design-tokens/package-lock.json','shared-design-tokens/sd.config.js','shared-design-tokens/themes.json',
      'shared-design-tokens/build/css/themes.css','shared-ui/Card.vue',card,logo]) write(file)
  for (const ext of ['js','json','wxml','wxss']) write('parent/src/custom-tab-bar/index.'+ext)
  const paths = ['pages/index/index','pages/growth/index']
  write('parent/src/pages.json',{pages:paths.map(path=>({path})),globalStyle:{},
    tabBar:{custom:true,list:paths.map(pagePath=>({pagePath}))}})
  write('parent/package.json',{dependencies:{vue:'3'}})
  write('shared-design-tokens/package.json',{exports:{'./tokens-parent':'./tokens-parent.scss','./tokens-parent.css':'./tokens-parent.css'}})
  write('shared-design-tokens/tokens.json',{shared:{color:{ink:{value:'#fff'}}},parent:{color:{ink:{value:'#123'}}}})
  write(css,':root {\n  --color-ink: #123;\n}')
  write(scss,'$color-ink: #123;')
  write('shared-design-tokens/tokens-parent.scss','@import "./build/scss/tokens-parent.scss";')
  write('shared-design-tokens/tokens-parent.css','@import "./build/css/tokens-parent.css";')
  write('parent/src/uni.scss','@import "kindergarten-design-tokens/tokens-parent";')
  write('parent/src/App.vue','<style>\n@import "kindergarten-design-tokens/tokens-parent.css";\n</style>')
  write(home,'<script setup>\nimport Card from "@/components/Card.vue"\n</script>\n<image src="/static/leaf.svg"/>')
  write(growth,'<style>\n.a {color:$color-ink; padding:4rpx 2rpx}\n</style>')
  return { write, inspect:()=>inspectImpact(root) }
}

test('local changes, retired imports and common token changes have distinct consumer sets', t=>{
  const {write, inspect} = sample(t)
  const before = inspect()
  assert.equal(before.dictionary['color-ink'].origin,'parent.color.ink')
  assert.equal(compareImpact(before,inspect()).requiresFreshBuild,false)
  write(logo,'updated')
  assert.deepEqual(compareImpact(before,inspect()).direct,['01-home'])
  write(home,'')
  const removed = compareImpact(before,inspect())
  assert.deepEqual(removed.changed.find(row=>row.file===card).routes,['pages/index/index'])
  write(css,':root {\n  --color-ink: #123;\n}\n')
  assert.deepEqual(compareImpact(before,inspect()).direct,['01-home','11-growth'])
  write(css,'  --color-ink: #789;')
  write(scss,'$color-ink: #789;')
  write('shared-design-tokens/tokens.json',{shared:{},parent:{color:{ink:{value:'#789'}}}})
  assert.deepEqual(compareImpact(before,inspect()).tokenChanges,[{name:'color-ink',targets:['11-growth']}])
  const stale = structuredClone(before)
  stale.pages['11-growth'].used = []
  assert.throws(()=>compareImpact(stale,inspect()),/changed page attribution/)
  before.graph[home].consumers = []
  assert.throws(()=>compareImpact(before,inspect()),/changed impact graph/)
})

test('outdated evidence cannot masquerade as a current analysis', t=>{
  const current = sample(t).inspect()
  const old = structuredClone(current)
  old.hashes.analyzer = sha('prior analyzer')
  old.build = sha(JSON.stringify(old.hashes))
  const result = compareImpact(old,current)
  assert.deepEqual(result.flags,['analyzer'])
  assert.equal(result.requiresFreshBuild,true)
  assert.throws(()=>compareImpact(old,old),/stale impact analyzer/)
  assert.throws(()=>compareImpact({...current,schema:1},current),/invalid impact snapshot/)
})

test('a changed input outside the explicit graph still requires a new build', t=>{
  const {write, inspect} = sample(t)
  const before = inspect()
  write('parent/src/static/not-imported.svg','new')
  const result = compareImpact(before,inspect())
  assert.deepEqual(result.direct,[])
  assert(result.flags.includes('source') && result.requiresFreshBuild)
  write('scripts/sync-ui.js','new')
  assert(compareImpact(before,inspect()).flags.includes('pipeline'))
})

test('missing assets, duplicate candidates, unknown tokens, stale generated files and stale copies stop inspection', t=>{
  const {write, inspect} = sample(t)
  for (const ref of ['/static/gone.svg','@/static/absent.svg','./absent.svg','../../static/absent.svg']) {
    write(home,'<image src="'+ref+'"/>')
    assert.throws(inspect,/unresolved or ambiguous/)
  }
  write(home,'<image src="../../static/leaf.svg"/>')
  assert(inspect().pages['01-home'].files.includes(logo))
  write(home,'import Something from "@/utils/change"')
  write('parent/src/utils/change.js')
  write('parent/src/utils/change.mjs')
  assert.throws(inspect,/unresolved or ambiguous/)
  write(home,'<style>\n.a{ color:$unknown }\n</style>')
  assert.throws(inspect,/undeclared token/)
  write(home,'')
  write(scss,'$color-ink: #456;')
  assert.throws(inspect,/CSS \/ SCSS drift/)
  write(css,'  --color-ink: #456;')
  assert.throws(inspect,/stale color token/)
  write(css,'  --color-ink: #123;')
  write(scss,'$color-ink: #123;')
  write(card,'stale')
  assert.throws(inspect,/stale distributed copy/)
})

test('a source-only spacing change affects both targets while CSS and SCSS are stale', t=>{
  const {write, inspect} = sample(t)
  function spacing(value) {
    write('shared-design-tokens/tokens.json',{shared:{
      spacing:{md:{value,attributes:{unit:'spacing'}}},
      component:{gap:{value:'{spacing.md}'}}
    },parent:{}})
  }
  spacing(8)
  write(css,'  --spacing-md: 16rpx;\n  --component-gap: 16rpx;')
  write(scss,'$spacing-md: 16rpx;\n$component-gap: 16rpx;')
  write(home,'<style>\n.a {gap:$spacing-md}\n</style>')
  write(growth,'<style>\n.b {padding:$spacing-md;gap:$component-gap}\n</style>')
  const before = inspect()
  assert.deepEqual(before.staleTokens,[])
  spacing(28)
  const stale = inspect()
  assert.deepEqual(stale.dictionary['spacing-md'],{
    origin:'shared.spacing.md',sourceValue:28,unit:'spacing',expected:'56rpx',value:'16rpx'
  })
  const diff = compareImpact(before,stale)
  assert.deepEqual(diff.direct,['01-home','11-growth'])
  assert.deepEqual(diff.tokenChanges,[{name:'component-gap',targets:['11-growth']},
    {name:'spacing-md',targets:['01-home','11-growth']}])
  assert.deepEqual(diff.staleTokens,['spacing-md','component-gap'])
  assert.equal(compareImpact(stale,stale).requiresFreshBuild,true)
})
