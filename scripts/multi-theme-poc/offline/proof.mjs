import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { art } from './brand.mjs'
import { canonical, hashes, sha, sources } from './export.mjs'
import { inspectImpact } from './impact.mjs'
import { matrix, label, required, tabs, shortcuts, filters } from './specimens.mjs'

export const viewports = [[390,844],[320,700],[430,932]]
export const shotName=(f,w,h)=>label(f)+'-'+w+'x'+h+'.png'
export function signature() {
  const parent=inspectImpact()
  assert.deepEqual(parent.staleTokens,[],'rebuild token outputs before capture')
  return canonical({source:sources(),parent:parent.build})
}

const compact=text=>text.replace(/\s+/g,'')
const blockedText={
  locked:'成长时光未开通 本园暂未开通成长记录功能，请联系园所老师。',
  loading:'正在加载… 请稍候。',
  error:'暂时没能加载 请检查网络后再试。 重新加载',
  guide:'绑定孩子以查看在园信息 手机号已验证。请用班级老师提供的学号绑定孩子，绑定后即可查看通知、成长与接送。 去绑定孩子'
}
const file=key=>'assets/'+key+'.png'
const icons=items=>items.map(([id])=>'assets/'+id+'.svg')
function checkContent(f, observed, cover) {
  const home=f.mode==='ready' && f.page==='home'
  const growth=f.mode==='ready' && f.page==='growth'
  const rows=growth ? f.records : []
  const b=f.brand
  const brandText=b ? (b.logo?'':Array.from(b.name)[0])+b.name : ''
  const text=[brandText]
  assert.deepEqual(observed.current,['tab-'+f.page],'wrong selected tab')
  assert.equal(observed.identity,home ? f.child : growth ? f.child+' · '+f.group : null,'wrong child identity')
  const media=[...home ? icons(shortcuts) : [],...rows.flatMap(r=>r.media.map(file)),...icons(tabs)]
  assert.deepEqual(observed.media,media,'missing, extra or incorrect picture')
  assert.deepEqual(observed.accessed,[...new Set(media)].sort())
  assert.deepEqual(observed.drawings,[f.brand?.logo,cover].filter(Boolean),'wrong drawing')
  const badges={}
  const captions=Object.fromEntries(tabs.map(([id,name])=>['tab-'+id,name]))
  if (home) {
    for(const [id,name] of shortcuts) {
      const n=f.badges[id]
      if(n) badges['quick-'+id]=n>99?'99+':String(n)
      captions['quick-'+id]=(badges['quick-'+id]||'')+name
    }
    captions.updates='全部'
    if(f.multi) Object.assign(captions,{'child-1':f.child,'child-2':'小禾'})
    if(f.task) captions['task-detail']='去提交'
    if(f.notice) captions['notice-detail']=compact('通知 · 未读'+f.notice.title+f.notice.body+'林老师 · 今天 08:30')
    const first=f.records[0]
    if(first) captions['growth-detail']=compact('成长记录'+first.body+first.author+' · '+first.day+' '+first.time)
    if(!f.notice && !f.records.length) captions['empty-growth']='看看成长时光'
    text.push('11 月 12 日 · 周四','早上好，'+f.relation,f.key==='C'?'':f.child[0],
      f.child,f.group+' · '+f.relation,f.attendance)
    if(f.multi) text.push(f.child,'小禾')
    text.push(...shortcuts.map(([id])=>captions['quick-'+id]))
    if(f.task) text.push('今晚一件事',f.task.title,f.task.body,f.task.status,'去提交')
    text.push('最新动态','全部')
    if(f.notice) text.push(captions['notice-detail'])
    if(first) text.push(captions['growth-detail'])
    if(!f.notice && !first) text.push('暂无最新动态','老师发布的在园动态会显示在这里。','看看成长时光')
  } else if (growth) {
    captions.album='成长相册'
    captions['class-album']='班级相册'
    text.push(f.child+' · '+f.group,'成长时光','成长相册','班级相册')
    if(f.readOnly) text.push('成长记录已到期','历史内容仍可查看，暂不可点赞或评论，请联系园所管理员续费。')
    if(rows.length) text.push(...filters)
    else text.push('还没有成长记录','老师记录下孩子在园的瞬间后，会出现在这里。','看看班级相册')
    if(!rows.length) captions['empty-class-album']='看看班级相册'
    else filters.forEach((name,i)=>captions['filter-'+i]=name)
    for (const r of rows) {
      captions['detail-'+r.id]=compact(r.body)
      captions['discussion-'+r.id]=r.comments ? r.comments+'条评论' : '评论'
      text.push(r.day+' · '+r.date,r.body,r.author+' · '+r.time,captions['discussion-'+r.id],f.readOnly?'仅可查看':'点赞')
      if(!f.readOnly) captions['like-'+r.id]='为第 '+r.id+' 则记录点赞'
      r.media.forEach((_,i)=>captions['photo-'+r.id+'-'+i]='查看第 '+r.id+' 则记录的第 '+(i+1)+' 张照片')
    }
    if (rows.length) text.push('已经到底了')
  } else {
    if(f.mode==='error') captions.retry='重新加载'
    if(f.mode==='guide') captions.bind='去绑定孩子'
    assert(Object.hasOwn(blockedText,f.mode))
    text.push(blockedText[f.mode])
  }
  assert.deepEqual(observed.captions,captions,'operation has wrong label or content')
  assert.deepEqual(observed.badges,badges,'incorrect counter')
  assert.deepEqual(observed.records,rows.map(r=>({
    id:'record-'+r.id, stamp:r.day+' · '+r.date, story:r.body, author:r.author+' · '+r.time,
    media:r.media.map(file), feedback:captions['discussion-'+r.id], locked:f.readOnly
  })),'record order, ownership or read-only state changed')
  assert.equal(compact(observed.text),compact(text.join('')),'missing, misplaced or extra page content')
}

export function expectedTrace(f,width) {
  if(width!==390 && !['BP-01','combined','BP-12'].includes(f.state)) return undefined
  if(f.mode==='error') return ['retry']
  if(f.mode==='guide') return ['bind']
  if(f.mode!=='ready') return []
  if(f.page==='home') return ['quick-notice',...f.task?['task-detail']:[],
    ...f.multi?['child-2']:[],...f.notice?['notice-detail']:[],...f.records.length?['growth-detail']:[],
    ...!f.notice&&!f.records.length?['empty-growth']:[]]
  const albums=['album','class-album']
  if(!f.records.length) return [...albums,'empty-class-album']
  return [...albums,'filter-1','filter-2','filter-3','filter-0',
    ...f.records[0].media.map((_,i)=>'photo-1-'+i),
    'discussion-1',...f.readOnly?[]:['like-1'],'detail-'+f.records.at(-1).id]
}
export function checkFrame(f, observed, width, height) {
  assert(observed,'failed to inspect document')
  assert.deepEqual(observed.issues,[])
  assert.equal(observed.width,width)
  assert.equal(observed.height,height)
  assert(observed.minContrast>=4.5 && Number.isFinite(observed.minContrast))
  for (const prop of ['state','school','kit','component']) assert.equal(observed[prop],f[prop],prop)
  const expected = required(f)
  assert.deepEqual(observed.actions,expected.actions.sort(),'operations changed')
  assert.deepEqual(observed.facts,expected.facts.sort(),'mandatory content changed')
  const task=observed.coordinates['task-detail']
  if (expected.actions.includes('task-detail')) {
    assert(task && task[0]>=0 && task[1]<=task[2], 'task not fully visible before scrolling')
  }
  const brand=f.brand
  assert.equal(observed.name,brand?.name??null)
  assert.equal(observed.tone,brand?.tone??null)
  assert.equal(observed.logo,brand?.logo??null)
  if (brand?.logo) {
    const {width:w,height:h}=art[brand.logo]
    assert.deepEqual(observed.logoBox,[w,h])
  }
  const show=f.mode==='ready'
  const cover=show && f.page==='home' && f.key==='C' ? brand.cover : null
  assert.equal(observed.cover,cover)
  const hasLayout = show && (f.page==='home' || f.records.length>0)
  assert.equal(observed.structure,hasLayout ? f.component : null,'wrong layout or accidental fallback')
  checkContent(f,observed,cover)
}

export function checkPng(bytes,width,height) {
  for (const size of [width,height]) assert(Number.isInteger(size) && size>0 && size<=4096)
  assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a','bad PNG')
  assert.equal(bytes.readUInt32BE(16),width)
  assert.equal(bytes.readUInt32BE(20),height)
  const parsed=PNG.sync.read(bytes,{checkCRC:true})
  assert.equal(parsed.data.length,width*height*4,'incomplete pixel data')
}

// A stored older run may be inspected for pixel differences, never promoted to current.
export function pinnedRun(dir, trustedDigest) {
  assert.match(trustedDigest,/^[0-9a-f]{64}$/)
  const raw=readFileSync(join(dir,'manifest.json'))
  assert.equal(sha(raw),trustedDigest,'reference mismatch')
  const report=JSON.parse(raw)
  assert.equal(report.schema,2)
  assert.equal(report.scope,'offline-only')
  assert.deepEqual(report.errors,[])
  assert.match(report.run,/^[a-f0-9-]{36}$/)
  assert.match(report.browser,/^(?:Headless)?Chrome\/[\d.]+$/)
  assert(report.environment?.platform && report.environment.arch && report.environment.language)
  assert.equal(report.environment.scale,1)
  assert(Object.keys(report.frames).length>0)
  assert.match(report.inputs,/^[a-f0-9]{64}$/)
  assert.deepEqual(report.files,hashes(join(dir,'site')),'site changed')
  const wanted={}
  for (const [filename,row] of Object.entries(report.frames)) {
    assert.match(filename,/^[a-zA-Z0-9-]+\.png$/)
    const bytes=readFileSync(join(dir,'shots',filename))
    checkPng(bytes,row.observed.width,row.observed.height)
    wanted[filename]=sha(bytes)
    assert.equal(row.sha,wanted[filename],'image changed '+filename)
  }
  assert.deepEqual(hashes(join(dir,'shots')),wanted)
  return report
}

export function verify(dir, trustedDigest) {
  const report=pinnedRun(dir,trustedDigest)
  assert.equal(report.inputs,signature(),'stale inputs')
  const todo=matrix()
  assert.equal(Object.keys(report.frames).length,viewports.length*todo.length)
  for(const [w,h] of viewports) for(const f of todo) {
    const row=report.frames[shotName(f,w,h)]
    assert(row,'missing frame')
    assert.equal(row.fixture,canonical(f))
    assert.deepEqual(row.intents,expectedTrace(f,w),'operation trace changed')
    checkFrame(f,row.observed,w,h)
  }
  return report
}
