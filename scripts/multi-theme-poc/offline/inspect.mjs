// Executed inside the static file only. No cookies, network, browser storage or page data APIs.
export async function inspectDocument() {
  await document.fonts.ready
  const all = q => [...document.querySelectorAll(q)]
  const one = q => document.querySelector(q)
  const buttons = all('button[data-intent]')
  const issues = new Set()
  const links = []
  const box = el => el.getBoundingClientRect()
  const visible = element => {
    for(let el=element;el;el=el.parentElement) {
      const s=getComputedStyle(el)
      if (s.visibility!=='visible'||+s.opacity===0||s.display==='none') return false
    }
    return box(element).width>0 && box(element).height>0
  }
  for (const img of document.images) {
    try {await img.decode()} catch {issues.add('broken-image')}
    if (!img.naturalWidth || !visible(img)) issues.add('missing-image')
    links.push(img.getAttribute('src'))
  }
  if (document.documentElement.scrollWidth>innerWidth) issues.add('horizontal-overflow')
  const coordinates = Object.create(null)
  const nav = box(one('nav'))
  const yMax = Math.max(0,document.documentElement.scrollHeight-innerHeight)
  const actionIds = []
  for (const el of buttons) {
    const rect=box(el)
    const id=el.dataset.intent
    const inTab = !!el.closest('nav')
    const accessibleName=el.ariaLabel || el.textContent.trim()
    if (!visible(el) || !accessibleName) issues.add('invisible-or-unnamed:'+id)
    if (el.disabled) issues.add('disabled-intent:'+id)
    if (rect.width<43.9 || rect.height<43.9) issues.add('small-target:'+id)
    if (!inTab && rect.bottom>nav.top+yMax+1) issues.add('under-tab:'+id)
    if (rect.left<-.5 || rect.right>innerWidth+.5) issues.add('outside:'+id)
    if (['quick-notice','task-detail','filter-0','detail-1','like-1'].includes(id))
      coordinates[id]=[Math.round(rect.y),Math.round(rect.bottom),Math.ceil(nav.top)]
    actionIds.push(id)
  }
  const facts=all('[data-fact]').map(el=>{
    if (!visible(el)||!el.textContent.trim()) issues.add('missing:'+el.dataset.fact)
    return el.dataset.fact
  })
  // All specimen text sits on opaque, flat backgrounds. Flag any future exception.
  let minContrast=Infinity
  const lum = css => {
    const [r,g,b]=css.match(/[\d.]+/g).map(n=>Number(n)/255)
      .map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4)
    return .2126*r+.7152*g+.0722*b
  }
  const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT)
  const range=document.createRange()
  while (walker.nextNode()) {
    const node=walker.currentNode
    const el=node.parentElement
    if (!node.textContent.trim() || el.closest('dialog,output,svg,script')) continue
    if (!visible(el)) issues.add('hidden-text:'+el.className)
    range.selectNodeContents(node)
    for (const r of range.getClientRects()) {
      if (r.left<-.5 || r.right>innerWidth+.5) issues.add('text-overflow:'+el.className)
    }
    let bg
    for (let p=el;p;p=p.parentElement) {
      const style=getComputedStyle(p)
      if(style.backgroundImage!=='none') issues.add('image-behind-text')
      if(style.backgroundColor!=='rgba(0, 0, 0, 0)') {bg=style.backgroundColor;break}
    }
    const fg=getComputedStyle(el).color
    if (!bg || !fg.startsWith('rgb(') || !bg.startsWith('rgb(')) {
      issues.add('unknown-contrast:'+el.className)
      continue
    }
    const [lo,hi]=[lum(bg),lum(fg)].sort((a,b)=>a-b)
    const ratio=(hi+.05)/(lo+.05)
    minContrast=Math.min(minContrast,ratio)
    if (ratio<4.5) issues.add('contrast:'+el.className+' '+ratio.toFixed(2))
  }
  const kind = one('.journey')?'ForestHome':one('.stack')?'ClassicHome':
    one('.timeline')?'GrowthTimeline':one('.feed')?'GrowthFeed':null
  const img=one('.brand svg')
  const viewBox=img?.viewBox.baseVal
  const logo=img?.dataset.art||null
  const order=all('main [data-intent]').slice(0,14).map(el=>el.dataset.intent)
  const mark=one('.brand')
  const records=all('[data-fact^="record-"]').map(el=>({
    id:el.dataset.fact,
    stamp:el.querySelector('time').innerText,
    story:el.querySelector('.story').innerText,
    author:el.querySelector('footer span').innerText,
    media:[...el.querySelectorAll('.pictures img')].map(img=>img.getAttribute('src')),
    feedback:el.querySelector('[data-intent^="discussion-"]').innerText,
    locked:!!el.querySelector('footer button:disabled')
  }))
  const badges=Object.fromEntries(all('.quick b').map(el=>[el.closest('button').dataset.intent,el.innerText]))
  const captions=Object.fromEntries(buttons.map(el=>[el.dataset.intent,
    el.getAttribute('aria-label') || el.innerText.replace(/\s+/g,'')]))
  return {component:document.body.dataset.component,kit:document.documentElement.dataset.kit,
    state:document.body.dataset.state,school:document.body.dataset.school,
    name:one('.brand strong')?.textContent||null, tone:mark?.style.getPropertyValue('--brand')||null,
    logo, logoBox:img ? [viewBox.width,viewBox.height] : null,
    cover:one('.garden > svg')?.dataset.art||null,
    structure:kind, order, width:innerWidth,height:innerHeight, text:one('main').innerText,
    identity:one('.identity h2, .record-head header p')?.innerText??null,
    current:all('nav [aria-current="page"]').map(el=>el.dataset.intent),
    captions, badges, records, media:all('img').map(img=>img.getAttribute('src')),
    drawings:all('svg').map(el=>el.dataset.art),
    facts:facts.sort(),actions:actionIds.sort(),issues:[...issues],minContrast:+minContrast.toFixed(3),
    coordinates,accessed:[...new Set(links)].sort(),ready:Math.round(performance.now())}
}

export async function exercise(browser, f) {
  const {send,evaluate}=browser
  const events=[]
  const query=async(test, message)=>{
    const value=await evaluate(test)
    if (!value) throw new Error(message)
  }
  async function tap(id, closing=false) {
    const selector=closing?'dialog button':'[data-intent="'+id+'"]'
    const point=await evaluate(`(()=>{
      const el=document.querySelector('${selector}')
      el.scrollIntoView({block:'center'})
      const b=el.getBoundingClientRect(), x=b.left+b.width/2, y=b.top+b.height/2
      return el.contains(document.elementFromPoint(x,y)) ? {x,y} : null
    })()`)
    if (!point) throw new Error('unreachable '+id)
    for (const type of ['mousePressed','mouseReleased'])
      await send('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...point})
    if (!closing) {
      await query('document.querySelector("output").dataset.last==='+JSON.stringify(id),'missed intent '+id)
      events.push(id)
    }
  }
  if (f.mode==='ready' && f.page==='home') {
    await tap('quick-notice')
    if (f.task) await tap('task-detail')
    if (f.multi) await tap('child-2')
    if (f.notice) await tap('notice-detail')
    if (f.records.length) await tap('growth-detail')
    if (!f.notice && !f.records.length) await tap('empty-growth')
  }
  if (f.mode==='ready' && f.page==='growth') {
    await tap('album')
    await tap('class-album')
  }
  if (f.mode==='ready' && f.page==='growth' && f.records.length) {
    const predicates=[()=>true,r=>r.day!=='上月',r=>r.media.length>0,r=>r.individual]
    for(const choice of [1,2,3,0]) {
      await tap('filter-'+choice)
      const shown=f.records.filter(predicates[choice]).map(r=>'record-'+r.id)
      await query("JSON.stringify([...document.querySelectorAll('[data-month]:not([hidden])')].map(el=>el.dataset.fact))==="+JSON.stringify(JSON.stringify(shown)),'wrong records for filter '+choice)
      await query("document.querySelector('[data-intent=filter-"+choice+"]').getAttribute('aria-pressed')==='true'",'incorrect active filter')
    }
    for (const [index,name] of f.records[0].media.entries()) {
      await tap('photo-1-'+index)
      await query('document.querySelector("dialog[open] div>img")?.getAttribute("src")==='+JSON.stringify('assets/'+name+'.png'),'wrong image in viewer')
      await tap('close',true)
      await query('!document.querySelector("dialog[open]")','viewer stuck')
    }
    await tap('discussion-1')
    if (!f.readOnly) await tap('like-1')
    else await query('!!document.querySelector("article button:disabled")','read-only control missing')
    await tap('detail-'+f.records.at(-1).id)
  }
  if (f.mode==='ready' && f.page==='growth' && !f.records.length) await tap('empty-class-album')
  if (f.mode==='error') await tap('retry')
  if (f.mode==='guide') await tap('bind')
  return events
}
