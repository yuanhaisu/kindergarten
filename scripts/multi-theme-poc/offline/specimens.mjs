import assert from 'node:assert/strict'
import { presentation } from '../registry.mjs'
import { pressures, sample, specimenBrand } from './brand.mjs'

export const pages = ['home', 'growth']
export const titles = { A:'经典参照', B:'经典 · 园所品牌', C:'自然探索' }
export const filters = ['全部','本月','有照片','只看孩子']
export const shortcuts = [['leave','请假'],['task','亲子任务'],['calendar','班级日历'],['notice','通知']]
export const tabs = [['home','首页'],['growth','成长'],['pickup','接送'],['profile','我的']]

const stories = [
  ['今天','11 月 12 日','10:20','乐乐把今天的画和冬天的作品摆在一起。她指着两张画说，花园里藏着四季。','陈老师',true,['flowers','snowman']],
  ['昨天','11 月 11 日','15:40','给小菜园浇水时，大家发现萝卜的叶子又长高了一点。','林老师',false,[]],
  ['上月','10 月 29 日','09:30','乐乐把花朵画进观察本，还给每朵花起了名字。','陈老师',true,['flowers']]
]

export function specimen(key, state, page) {
  assert(Object.hasOwn(titles,key) && Object.hasOwn(pressures,state) && pages.includes(page))
  const kit = key==='C' ? 'forest@1' : 'classic@1'
  const brand = specimenBrand(key==='A' ? null : {...sample,...pressures[state][1]})
  const fixture = {
    key, state, page, brand, kit, component:presentation(kit)[page],
    school:key==='A' ? 'default' : state==='alternate' ? 'oak' : 'creek',
    version:1, child:'乐乐', group:'小一班', relation:'妈妈',
    attendance:state==='leave' ? '今日已请假，签到待园长核对。' : '今天 已入园，07:52 到园。',
    task:{title:'做一张秋叶书签', body:'和乐乐挑一片喜欢的落叶，夹进书里。明天一起看看它的纹路。', status:'待提交 · 截止 11 月 13 日'},
    notice:{title:'周五秋游出发时间调整',body:'请在早上八点前到园，给孩子带好水壶和遮阳帽。'},
    records: stories.map(([day,date,time,body,author,individual,media],i)=>({
      id:i+1,day,date,time,body,author,individual,media:[...media],comments:i===0 ? 2 : 0
    })),
    readOnly:state==='readOnly', multi:state==='two', mode:'ready',
    badges:{notice:state==='overflow'?102:1,task:state==='noTask'?0:2}
  }
  if (['loading','error','guide'].includes(state) || (page==='growth' && state==='BP-13')) {
    fixture.mode = state==='BP-13' ? 'locked' : state
    for (const name of ['task','notice','child','attendance','records','group','relation','badges']) delete fixture[name]
    return fixture
  }
  if (state==='noTask') fixture.task=null
  if (state==='noPhotos') {
    for (const record of fixture.records) record.media = []
  }
  if (state==='BP-11') {
    // An empty update feed must not suppress the separate tonight task.
    fixture.records=[]
    fixture.notice=null
  }
  if (state==='BP-12') {
    fixture.records=Array.from({length:80}, (_,i)=>{
      const story=fixture.records[i%3]
      const dateGroup=fixture.records[Math.floor(i * 3/80)]
      const minutes=16*60-i
      return {...story,id:i+1,media:[...story.media],day:dateGroup.day,date:dateGroup.date,
        time:Math.floor(minutes/60)+':'+String(minutes%60).padStart(2,'0'),body:'第 '+(i+1)+' 则 · '+story.body}
    })
  }
  if (state==='BP-13') fixture.records=[]
  return fixture
}

// Independent of layout. Only statements supplied by this synthetic page may be emitted.
export function required(f) {
  const actions=tabs.map(([k])=>'tab-'+k)
  const facts=[]
  if (f.mode!=='ready') {
    if (f.mode==='error') actions.push('retry')
    if (f.mode==='guide') actions.push('bind')
    return {actions,facts:[f.mode]}
  }
  facts.push('child')
  if (f.page==='home') {
    facts.push('attendance')
    if (f.multi) actions.push('child-1','child-2')
    actions.push(...shortcuts.map(([key])=>'quick-'+key),'updates')
    if (f.task) {
      facts.push('tonight')
      actions.push('task-detail')
    }
    if (f.notice) {
      facts.push('unread')
      actions.push('notice-detail')
    }
    if (f.records.length) actions.push('growth-detail')
    if (!f.records.length && !f.notice) {
      facts.push('empty')
      actions.push('empty-growth')
    }
  } else {
    actions.push('album','class-album')
    if (f.readOnly) facts.push('expired')
    if (!f.records.length) {
      facts.push('empty')
      actions.push('empty-class-album')
    }
    else actions.push(...filters.map((_,i)=>'filter-'+i))
    for (const r of f.records) {
      facts.push('record-'+r.id)
      actions.push('detail-'+r.id,'discussion-'+r.id)
      if (!f.readOnly) actions.push('like-'+r.id)
      r.media.forEach((_,i)=>actions.push('photo-'+r.id+'-'+i))
    }
  }
  return {actions,facts}
}

export function matrix() {
  const list=[]
  for(const state of Object.keys(pressures)){
    for (const key of state==='BP-01' ? ['A','B','C'] : ['B','C']){
      for(const page of pages) {
        if (page==='home' && ['readOnly','noPhotos'].includes(state)) continue
        if (page==='growth' && ['two','leave','guide','noTask','overflow'].includes(state)) continue
        list.push(specimen(key,state,page))
      }
    }
  }
  return list
}
export function label(f) {
  return [f.key, f.school, f.state, f.page].join('-')
}
