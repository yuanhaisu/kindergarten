import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { aliases, longName, pressures, ratio, sample, specimenBrand, tokenSheet } from './offline/brand.mjs'
import { expectedTrace, checkFrame, checkPng, pinnedRun } from './offline/proof.mjs'
import { build, folder, hashes, root, sha } from './offline/export.mjs'
import { filters, label, matrix, required, shortcuts, specimen } from './offline/specimens.mjs'
import { render } from './offline/views.mjs'
import { differences } from './offline/regression.mjs'

function temporary(t) {
  const base=realpathSync(tmpdir())
  const path=mkdtempSync(join(base,'mt-case-'))
  t.after(()=>{
    assert.equal(dirname(realpathSync(path)),base)
    rmSync(path,{recursive:true})
  })
  return path
}

test('TC-MT-0016 semantic aliases use only the shared DNA and all specimen variables resolve',()=>{
  const sheet=tokenSheet()
  const dna=JSON.parse(readFileSync(join(root,'shared-design-tokens/tokens.json'))).shared.color.identity.dna
  for(const [key,name] of Object.entries(aliases)) {
    assert(sheet.includes('--'+key+': '+dna[name].value+';'))
  }
  const style=readFileSync(new URL('offline/specimen.css',import.meta.url),'utf8')
  assert.doesNotMatch(style,/(?:padding|gap|margin|width|height|inset):[^;}]*var\(--type-/)
  assert.doesNotMatch(style, /#[\da-f]{3,8}\b|rgba?\(|hsl\(|url\(|@import/i)
  const html=render(specimen('C','BP-01','home'))
  const complete=style+sheet+html
  for(const [,key] of complete.matchAll(/var\((--[\w-]+)/g)) {
    assert(complete.includes(key+':'),key)
  }
  assert.equal(ratio('#000000','#FFFFFF'),21)
  assert.equal(ratio('#123456','#123456'),1)
  assert.throws(()=>ratio('#abc','#123456'))
})

test('TC-MT-0016 colors cannot change actions, danger, unread, background or text roles',()=>{
  const valid=specimenBrand({...sample,primary:' 315e48 '})
  assert.equal(valid.tone,'#315E48')
  const cases=[
    ['#F4FFF3','low-contrast'],['#0000FF','review-saturation'],['#9B121F','reserved-red'],
    ['#fff','malformed'],['#123456;display:none','malformed'],[{},'malformed'],[null,'malformed']
  ]
  const ink=tokenSheet().match(/--ink: ([^;]+);/)[1]
  for(const [primary,reason] of cases) {
    const brand=specimenBrand({...sample,primary})
    assert.equal(brand.check.reason,reason)
    assert.equal(brand.tone,ink)
  }
  assert.throws(()=>specimenBrand({...sample,route:'x'}))
  assert.throws(()=>specimenBrand({...sample,name:'\u202e'}))
  assert.throws(()=>specimenBrand({...sample,name:' '}))
  assert.equal(specimenBrand(null),null)
  const f=specimen('B','BP-02','home')
  assert(render(f).includes(longName))
  f.brand=specimenBrand({...sample,name:'<script onload="unexpected()">&'})
  assert(render(f).includes('&lt;script onload=&quot;unexpected()&quot;&gt;&amp;'))
})

test('TC-MT-0016 image roles, resolution, aspect, revocation and missing content are independent',()=>{
  for(const bad of ['__proto__','constructor','toString','../','data:image/svg+xml,','external','blocked']) {
    const f=specimenBrand({...sample,logo:bad,cover:bad})
    assert.equal(f.logo,null)
    assert.equal(f.cover,null)
  }
  for(const [name,values] of Object.entries({
    logo:['damaged','sliver','grove'],cover:['restricted','expired','thumbnail','acorn']
  })) {
    for(const value of values) assert.equal(specimenBrand({...sample,[name]:value})[name],null)
  }
  for(const key of ['cover','logo']) assert.throws(()=>specimenBrand({...sample,[key]:['acorn']}))
  const standard=specimen('C','BP-01','growth')
  assert.deepEqual(specimen('C','BP-09','growth').records,standard.records)
  assert.equal(specimen('C','BP-09','home').brand.cover,null)
  const noPhotos=specimen('C','noPhotos','growth')
  assert(noPhotos.records.every(r=>!r.media.length))
  assert.equal(noPhotos.brand.cover,'grove')
  standard.records[0].media.pop()
  assert.equal(specimen('B','BP-01','growth').records[0].media.length,2)
})

test('TC-MT-0017 every B/C pair has matching business facts and actions, including blocked states',()=>{
  const rows=matrix()
  assert.equal(new Set(rows.map(label)).size,rows.length)
  const cases=new Set(rows.map(r=>r.state))
  for (let i=1;i<=13;i++) assert(cases.has('BP-'+String(i).padStart(2,'0')))
  assert.deepEqual(cases,new Set(Object.keys(pressures)))
  for (const f of rows) {
    if(f.key!=='C') {
      const other=rows.find(r=>r.key==='C' && r.page===f.page && r.state===f.state)
      assert(other)
      assert.deepEqual(required(f),required(other))
      assert.deepEqual(expectedTrace(f,390),expectedTrace(other,390))
      if(f.key==='B') assert.deepEqual(f.brand,other.brand)
    }
    const html=render(f)
    const values=key=>[...html.matchAll(new RegExp('data-'+key+'="([^"]+)"','g'))].map(match=>match[1]).sort()
    assert.deepEqual(values('intent'),required(f).actions.sort(),label(f))
    assert.deepEqual(values('fact'),required(f).facts.sort(),label(f))
    if(f.mode!=='ready') {
      assert(!('records' in f || 'child' in f || 'task' in f || 'notice' in f))
      assert.doesNotMatch(html,/flowers\.png|雪人|小一班|书签|乐乐/)
    }
  }
  const dense=specimen('C','BP-12','growth').records
  assert.equal(dense.length,80)
  const stamps=dense.map(row=>row.date+' '+row.time)
  assert.deepEqual(stamps,stamps.toSorted().reverse())
  for (const key of ['B','C']) {
    const home=specimen(key,'BP-11','home')
    assert(required(home).actions.includes('empty-growth') && home.task)
    assert(required(specimen(key,'BP-11','growth')).actions.includes('empty-class-album'))
    assert(!required(specimen(key,'noTask','home')).actions.includes('task-detail'))
    assert(!required(specimen(key,'readOnly','growth')).actions.includes('like-1'))
    assert(render(specimen(key,'overflow','home')).includes('99+'))
    assert(!expectedTrace(specimen(key,'noPhotos','growth'),390).includes('photo-1-0'))
  }
})

test('TC-MT-0017 compare the specimen catalog with the actual parent entrypoints',()=>{
  // An independent drift alarm for the current static declarations. Changing
  // the source shape requires a manual contract review, never guessed labels.
  const page=key=>readFileSync(join(root,'parent/src/pages',key,'index.vue'),'utf8')
  const home=page('index'), growth=page('growth')
  const services=home.match(/const quickActions\s*=\s*computed\(\(\)\s*=>\s*\[([\s\S]*?)\]\)/)?.[1]
  const choices=growth.match(/const FILTERS\s*=\s*\[([\s\S]*?)\]/)?.[1]
  assert(services && choices,'review changed action declarations')
  const actions=[...services.matchAll(/key:\s*"([^"]+)",\s*title:\s*"([^"]+)"/g)]
  assert.deepEqual(actions.map(([,key,title])=>[key,title]),shortcuts)
  assert.deepEqual([...choices.matchAll(/label:\s*"([^"]+)"/g)].map(match=>match[1]),filters)
  for(const [name,source,caption] of [
    ['home',home,'看看成长时光'],['growth',growth,'看看班级相册']
  ]) {
    assert(source.includes('action-text="'+caption+'"'))
    assert(render(specimen('B','BP-11',name)).includes(caption))
    assert(render(specimen('C','BP-11',name)).includes(caption))
  }
  assert(services.includes('pending_tasks') && services.includes('pending_confirm_count'))
})

test('TC-MT-0017 wrong school, disabled content, late private text, media and fallback cannot pass',()=>{
  const f=specimen('B','BP-13','growth')
  const media=['home','growth','pickup','profile'].map(id=>'assets/'+id+'.svg')
  const reference={
    component:'GrowthFeed',kit:'classic@1',state:'BP-13',school:'creek',identity:null,current:['tab-growth'],
    name:'松果溪幼儿园',tone:'#315E48',logo:'acorn',logoBox:[64,64],cover:null,structure:null,
    width:390,height:844,text:'松果溪幼儿园\n成长时光未开通\n本园暂未开通成长记录功能，请联系园所老师。',
    captions:{'tab-home':'首页','tab-growth':'成长','tab-pickup':'接送','tab-profile':'我的'},
    badges:{},records:[],media,drawings:['acorn'],facts:['locked'],actions:required(f).actions.sort(),
    issues:[],minContrast:9.5,coordinates:{},accessed:[...media].sort()
  }
  const check=patch=>checkFrame(f,{...reference,...patch},390,844)
  check({})
  for (const patch of [
    {school:'oak'},{kit:'forest@1'},{component:'GrowthTimeline'},{structure:'GrowthFeed'},
    {text:reference.text+'出现了其他人的记录'},{media:[...media,'assets/flowers.png']},
    {accessed:[...reference.accessed,'hidden.png']},{drawings:['acorn','grove']},
    {records:[{story:'禁止的记录'}]},{actions:[...reference.actions,'like-1']},
    {badges:{'quick-task':'1'}},{logoBox:[65,64]},{minContrast:4.49},{height:823}
  ]) assert.throws(()=>check(patch))
})

test('TC-MT-0017 a repeated name in the story cannot mask a different child in the header',()=>{
  const f=specimen('C','noPhotos','growth')
  f.records=f.records.slice(0,1)
  const first=f.records[0]
  const media=['home','growth','pickup','profile'].map(id=>'assets/'+id+'.svg')
  const seen={
    component:'GrowthTimeline',kit:'forest@1',state:'noPhotos',school:'creek',current:['tab-growth'],
    name:'松果溪幼儿园',tone:'#315E48',logo:'acorn',logoBox:[64,64],cover:null,structure:'GrowthTimeline',
    width:390,height:844,identity:'乐乐 · 小一班',
    text:'松果溪幼儿园 乐乐 · 小一班 成长时光 成长相册 班级相册 全部 本月 有照片 只看孩子 '+
      '今天 · 11 月 12 日 '+first.body+' 陈老师 · 10:20 2条评论 点赞 已经到底了',
    captions:{'tab-home':'首页','tab-growth':'成长','tab-pickup':'接送','tab-profile':'我的',
      album:'成长相册','class-album':'班级相册','filter-0':'全部','filter-1':'本月',
      'filter-2':'有照片','filter-3':'只看孩子','detail-1':first.body,
      'discussion-1':'2条评论','like-1':'为第 1 则记录点赞'},
    records:[{id:'record-1',stamp:'今天 · 11 月 12 日',story:first.body,author:'陈老师 · 10:20',
      media:[],feedback:'2条评论',locked:false}],
    badges:{},media,drawings:['acorn'],facts:['child','record-1'],actions:required(f).actions.sort(),
    issues:[],minContrast:5,coordinates:{},accessed:[...media].sort()
  }
  const check=patch=>checkFrame(f,{...seen,...patch},390,844)
  check({})
  const other=seen.text.replace('乐乐','小禾')
  assert(other.includes('乐乐'))
  assert.throws(()=>check({text:other}),/page content/)
  assert.throws(()=>check({identity:'小禾 · 小一班'}),/identity/)
  assert.throws(()=>check({text:seen.text+'其他班级内容'}),/page content/)
})

test('TC-MT-0018 deterministic export has no remote locations or runtime import and refuses overwrite',t=>{
  const path=temporary(t)
  const a=build(path)
  assert.throws(()=>build(path))
  assert.throws(()=>folder('../other'))
  const b=build(temporary(t))
  assert.deepEqual(a.files,b.files)
  for (const name of Object.keys(a.files).filter(file=>file.endsWith('.html'))) {
    const html=readFileSync(join(a.dir,name),'utf8')
    assert.match(html,/default-src 'none'/)
    assert.doesNotMatch(html,/(?:src|href|action)="(?:https?:|data:|\/\/|javascript:)/)
  }
  for (const name of ['intent.js','gallery.js']) {
    const source=readFileSync(join(a.dir,name),'utf8')
    assert.doesNotMatch(source,/import\(|XMLHttpRequest|fetch\(|localStorage|sessionStorage|WebSocket/)
  }
})

test('TC-MT-0018 independently retained manifest digest rejects swapped and rehashed images',t=>{
  const dir=temporary(t)
  for(const part of ['shots','site']) mkdirSync(join(dir,part))
  const png=id=>readFileSync(join(root,'scripts/dna-run/fixtures/'+id+'.png'))
  const a=png('flowers'), b=png('snowman')
  assert.throws(()=>checkPng(a.subarray(0,24),a.readUInt32BE(16),a.readUInt32BE(20)))
  assert.notEqual(sha(a),sha(b))
  function save(images) {
    const report={schema:2,scope:'offline-only',inputs:sha('test'),run:'01234567-89ab-4abc-bdef-0123456789ab',
      browser:'Chrome/142.0',environment:{platform:'test',arch:'x64',language:'zh-CN',scale:1},
      files:hashes(join(dir,'site')),frames:{},errors:[]}
    images.forEach((bytes,i)=>{
      const name='sample-'+i+'.png'
      writeFileSync(join(dir,'shots',name),bytes)
      report.frames[name]={observed:{width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)},sha:sha(bytes)}
    })
    const raw=JSON.stringify(report)
    writeFileSync(join(dir,'manifest.json'),raw)
    return sha(raw)
  }
  const digest=save([a,b])
  pinnedRun(dir,digest)
  writeFileSync(join(dir,'shots','sample-0.png'),b)
  assert.throws(()=>pinnedRun(dir,digest))
  save([b,a])
  assert.throws(()=>pinnedRun(dir,digest),/reference mismatch/)
  assert.equal(save([a,b]),digest)
  writeFileSync(join(dir,'shots','extra.png'),a)
  assert.throws(()=>pinnedRun(dir,digest))
  writeFileSync(join(dir,'site','extra.txt'),'extra')
  assert.throws(()=>pinnedRun(dir,digest),/site changed/)
})

test('TC-MT-0018 compare keeps sample, operation and pixel differences separate from capture time',()=>{
  const frame={sha:'a',fixture:'f',observed:{ready:15,width:390},intents:['retry']}
  const original={frames:{'one.png':frame},browser:'same',environment:{scale:1},inputs:'x'}
  const next=structuredClone(original)
  const row=next.frames['one.png']
  row.observed.ready=50
  const compare=()=>differences(original,next,()=>2)
  assert.equal(compare().exact,1)
  row.sha='b'
  row.fixture='g'
  row.observed.width=381
  row.intents=[]
  assert.deepEqual(compare().changes,[{file:'one.png',reason:'fixture+observation+interaction+pixels',changedPixels:2}])
  next.inputs='y'
  assert.equal(compare().sameInputs,false)
  next.environment.scale=2
  assert.throws(compare,/environment/)
  next.environment.scale=1
  next.browser='other'
  assert.throws(compare,/browser/)
})
