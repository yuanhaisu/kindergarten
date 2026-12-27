import { mark, grove } from './drawings.mjs'
import { filters, shortcuts, tabs } from './specimens.mjs'

const esc = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const action = (id,body,cls='',atts='') =>
  `<button type="button" class="${cls}" data-intent="${id}" ${atts}>${body}</button>`
const icon = id => `<img width="24" height="24" src="assets/${id}.svg" alt="">`
const title = (name,heading) => `<header><p>${name}</p><h1>${heading}</h1></header>`

function brandBar(b) {
  if (!b) return ''
  return `<div class="brand" data-logo="${b.logo || 'neutral'}" style="--brand:${b.tone}">
    ${b.logo ? mark(b.logo) : '<span aria-hidden="true">'+esc(Array.from(b.name)[0])+'</span>'}
    <strong>${esc(b.name)}</strong></div>`
}

function tabBar(page) {
  return '<nav aria-label="底部导航">'+tabs.map(([key,name])=>
    action('tab-'+key,icon(key)+name,'',page===key?'aria-current="page"':'')).join('')+'</nav>'
}

const failed = {
  error:['暂时没能加载','请检查网络后再试。',action('retry','重新加载','primary')],
  loading:['正在加载…','请稍候。',''],
  guide:['绑定孩子以查看在园信息','手机号已验证。请用班级老师提供的学号绑定孩子，绑定后即可查看通知、成长与接送。',action('bind','去绑定孩子','primary')],
  locked:['成长时光未开通','本园暂未开通成长记录功能，请联系园所老师。','']
}
function message(id, head, desc, button='') {
  return `<section class="message" data-fact="${id}"><h2>${head}</h2><p>${desc}</p>${button}</section>`
}

function child(f, forest) {
  const name = `<div class="identity" data-fact="child">
    ${forest ? '' : '<i aria-hidden="true">'+f.child[0]+'</i>'}
    <div><h2>${f.child}</h2><p>${f.group} · ${f.relation}</p></div></div>`
  const note = `<p data-fact="attendance">${f.attendance}</p>`
  const picker = f.multi ? '<div class="children">'+action('child-1',f.child,'','aria-pressed="true"')+action('child-2','小禾','','aria-pressed="false"')+'</div>' : ''
  const head = title('11 月 12 日 · 周四','早上好，'+f.relation)
  if (!forest) return head+'<section class="child">'+name+note+'</section>'+picker
  return `<section class="journey"><div class="garden">${head}${f.brand.cover ? grove().replace('<svg ', '<svg preserveAspectRatio="xMidYMid slice" ') : ''}</div>
    <div class="child">${name}${note}</div></section>${picker}`
}

function quick(f) {
  return '<section class="quick" aria-label="常用服务">'+shortcuts.map(([key,name])=>{
    const count = f.badges[key]
    return action('quick-'+key,'<span>'+icon(key)+(count ? '<b>'+(count>99?'99+':count)+'</b>' : '')+'</span>'+name)
  }).join('')+'</section>'
}

function tonight(t) {
  if (!t) return ''
  return `<section class="task" data-fact="tonight"><p>今晚一件事</p>
    <h2>${t.title}</h2><p>${t.body}</p>
    <footer><span>${t.status}</span>${action('task-detail','去提交','primary')}</footer></section>`
}
function updates(f) {
  return `<section class="updates"><div class="row"><h2>最新动态</h2>${action('updates','全部','link')}</div>
    ${f.notice ? action('notice-detail','<span data-fact="unread">通知 · 未读</span><strong>'+f.notice.title+'</strong><span>'+f.notice.body+'</span><small>林老师 · 今天 08:30</small>','line') : ''}
    ${f.records.length ? action('growth-detail','<small>成长记录</small><strong>'+f.records[0].body+'</strong><small>'+f.records[0].author+' · '+f.records[0].day+' '+f.records[0].time+'</small>','line') : ''}
    ${!f.notice && !f.records.length ? message('empty','暂无最新动态','老师发布的在园动态会显示在这里。',action('empty-growth','看看成长时光','primary')) : ''}
  </section>`
}

function home(f) {
  const forest=f.kit==='forest@1'
  const start = child(f,forest)+quick(f)
  if (!forest) return '<div class="stack">'+start+tonight(f.task)+updates(f)+'</div>'
  return start+'<div class="daybook">'+tonight(f.task)+updates(f)+'</div>'
}

function photos(r, timeline) {
  if (!r.media.length) return ''
  return '<div class="pictures">'+r.media.map((key,i)=>{
    const picture = key==='snowman' ? '<img alt="" src="assets/snowman.png">' : '<img alt="" src="assets/flowers.png">'
    return action('photo-'+r.id+'-'+i,picture, timeline && !i ? 'lead' : '',
      'aria-label="查看第 '+r.id+' 则记录的第 '+(i+1)+' 张照片"')
  }).join('')+'</div>'
}

function record(r,f,timeline) {
  const text=action('detail-'+r.id,r.body,'story')
  const media=photos(r,timeline)
  const byline=`<footer><span>${r.author} · ${r.time}</span>
    ${action('discussion-'+r.id,r.comments ? r.comments+'条评论' : '评论','link')}
    ${f.readOnly?'<button disabled>仅可查看</button>':action('like-'+r.id,'点赞','link','aria-label="为第 '+r.id+' 则记录点赞"')}</footer>`
  const attributes=`data-fact="record-${r.id}" data-month="${r.day!=='上月'}" data-personal="${r.individual}"`
  const stamp=`<time><strong>${r.day}</strong> · ${r.date}</time>`
  if (timeline) return `<li ${attributes}>${stamp}<article>${media}${text}${byline}</article></li>`
  return `<article ${attributes}>${stamp}${text}${media}${byline}</article>`
}

function growth(f) {
  const timeline=f.kit==='forest@1'
  const top=`<div class="record-head" data-fact="child">
    ${title(f.child+' · '+f.group,'成长时光')}
    <div>${action('album','成长相册','link')}${action('class-album','班级相册','link')}</div></div>`
  const notice=f.readOnly?message('expired','成长记录已到期','历史内容仍可查看，暂不可点赞或评论，请联系园所管理员续费。'):''
  if (!f.records.length) return top+notice+message('empty','还没有成长记录','老师记录下孩子在园的瞬间后，会出现在这里。',action('empty-class-album','看看班级相册','primary'))
  const choices=filters.map((text,i)=>action('filter-'+i,text,'','aria-pressed="'+(i===0)+'"')).join('')
  const list=f.records.map(r=>record(r,f,timeline)).join('')
  return top+notice+'<section aria-label="筛选" class="filters">'+choices+'</section>'+
    (timeline ? '<ol class="timeline">'+list+'</ol>' : '<div class="feed">'+list+'</div>')+
    '<p class="end">已经到底了</p>'
}

export function render(f) {
  const content=f.mode==='ready' ? (f.page==='home' ? home(f) : growth(f)) : message(f.mode,...failed[f.mode])
  return `<!doctype html>
<html id="mask" lang="zh-CN" data-surface="parent" data-kit="${f.kit}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'">
<title>${f.page==='home'?'首页':'成长时光'} · 离线标本</title>
<link rel="stylesheet" href="tokens.css"><link rel="stylesheet" href="specimen.css">
<script src="intent.js" defer></script></head>
<body data-component="${f.component}" data-state="${f.state}" data-school="${f.school}">
<main>${brandBar(f.brand)}${content}</main>${tabBar(f.page)}
<output role="status" hidden></output>
<dialog aria-label="照片预览"><button type="button" aria-label="关闭">关闭</button><div></div></dialog>
</body></html>`
}
