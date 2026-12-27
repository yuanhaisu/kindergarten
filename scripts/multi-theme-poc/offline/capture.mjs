// Local-only evidence. Never start the IDE or import production pages in a browser.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { launchChrome } from '../../../docs/design-previews/2026-11-13-parent-dna-opendesign/_shared/lib/cdp.mjs'
import { build, folder, hashes, canonical, sha } from './export.mjs'
import { label } from './specimens.mjs'
import { checkFrame, checkPng, expectedTrace, shotName, viewports, signature, verify } from './proof.mjs'
import { inspectDocument, exercise } from './inspect.mjs'

const [name,mode] = process.argv.slice(2)
assert(!mode || mode==='--smoke','expected run name [--smoke]')
const out=folder(name)
const write=(name,value)=>writeFileSync(join(out,name),value,{flag:'wx'})
const inputs=signature()
const {dir,list,files}=build(out)
mkdirSync(join(out,'shots'))
const scope=mode?'smoke':'offline-only'
const frames={}, errors=[]
const driver=await launchChrome({extraArgs:['--disable-background-networking','--disable-sync','--disable-extensions','--hide-scrollbars']})
const at=Date.now()
try {
  const {send}=driver
  const browser=(await send('Browser.getVersion')).product
  await send('Page.enable')
  await send('Network.enable')
  await send('Network.setBlockedURLs',{urls:['http://*','https://*','ws://*','wss://*']})
  await driver.setViewport({width:1360,height:1100,mobile:false,deviceScaleFactor:1})
  await driver.navigate(pathToFileURL(join(dir,'index.html')).href)
  const environment={platform:process.platform,arch:process.arch,
    language:await driver.evaluate('navigator.language'),scale:await driver.evaluate('devicePixelRatio')}
  for(const [page,state,masked] of [['home','BP-01',false],['home','BP-01',true],
    ['growth','readOnly',true],['home','BP-01',false]]) {
    await driver.evaluate(`(() => {
      document.getElementById('page').value='${page}'
      document.getElementById('state').value='${state}'
      const toggle=document.getElementById('blind')
      if (toggle.checked!==${masked}) toggle.click()
      else document.querySelector('form').dispatchEvent(new Event('change'))
    })()`)
    const expected=list.filter(f=>f.page===page&&f.state===state).map(f=>pathToFileURL(join(dir,label(f)+'.html')).href)
    const links=expected.map(url=>url+(masked?'#mask':''))
    for (const selector of ['a','iframe']) {
      const urls=await driver.evaluate(`[...document.querySelectorAll('main ${selector}')].map(el=>el.href||el.src)`)
      assert.deepEqual(urls,links,'incorrect gallery links or brand mask')
    }
    let actual=[]
    for(let i=0;i<40;i++) {
      const {frameTree}=await send('Page.getFrameTree')
      actual=frameTree.childFrames?.map(child=>child.frame.url)??[]
      if(actual.length===expected.length && expected.every(url=>actual.includes(url))) break
      await delay(50)
    }
    assert.deepEqual(actual.sort(),expected.sort(),'gallery frames not loaded')
  }
  for(const [width,height] of viewports) {
    await driver.setViewport({width,height,mobile:false,deviceScaleFactor:1})
    for (const f of list) {
      if (mode && !(width===390 && f.state==='BP-01' || width===320 && f.state==='combined')) continue
      const file=shotName(f,width,height)
      try {
        await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:0,y:0})
        await driver.navigate(pathToFileURL(join(dir,label(f)+'.html')).href)
        const observed=await driver.evaluate('('+inspectDocument.toString()+')()')
        const png=Buffer.from(await driver.screenshot({format:'png',captureBeyondViewport:false}),'base64')
        write('shots/'+file,png)
        const row={fixture:canonical(f),sha:sha(png),observed}
        frames[file]=row
        checkPng(png,width,height)
        checkFrame(f,observed,width,height)
        if(width===390 && f.state==='BP-01' && f.brand) {
          const position=()=>driver.evaluate("document.querySelector('[data-fact=child]').getBoundingClientRect().top")
          const before=await position()
          for(const hash of ['mask','']) {
            await driver.evaluate("location.hash='"+hash+"'")
            assert.equal(await driver.evaluate("getComputedStyle(document.querySelector('.brand')).visibility"),
              hash?'hidden':'visible','incorrect mask visibility')
            assert.equal(await position(),before,'mask shifted layout')
          }
        }
        if (expectedTrace(f,width))
          row.intents=await exercise(driver,f)
        assert.deepEqual(row.intents,expectedTrace(f,width))
      } catch(e) {
        errors.push({file,error:String(e.message).slice(0,300)})
      }
    }
    console.log(width,'frames',Object.keys(frames).length,'issues',errors.length)
  }
  const summary={schema:2,scope,inputs,browser,environment,run:randomUUID(),files,frames,errors}
  if (errors.length) {
    write('failed.json',JSON.stringify(summary,null,2))
    console.error(errors.slice(0,5))
    throw new Error('incomplete capture, see failed.json')
  }
  assert.equal(inputs,signature(),'inputs changed during run')
  assert.deepEqual(hashes(dir),files)
  const raw=JSON.stringify(summary,null,2)
  write('manifest.json',raw)
  if (!mode) verify(out,sha(raw))
  console.log(scope, name,'durationMs',Date.now()-at,'reference',sha(raw))
} finally {
  await driver.send('Browser.close',{},1500).catch(()=>{})
  await delay(1800)
  await driver.close()
}
