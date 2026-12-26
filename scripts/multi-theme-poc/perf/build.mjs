import { cpSync, mkdirSync, readFileSync, writeFileSync, symlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { files, digest } from '../lab-build.mjs'
import { checkEndpoints } from '../../check-miniapp-endpoints.mjs'
import { growthPatches } from './growth.mjs'
import { runtimePatches } from './runtime.mjs'
const runtimeControls = process.argv[4] === '--runtime'
const growthBreakdown = process.argv[3] === '--growth'
assert(process.argv.length === 3 || (growthBreakdown && process.argv.length === (runtimeControls ? 5 : 4)))
const require = createRequire(import.meta.url)
const git = (...args) => execFileSync('git',args,{encoding:'utf8'}).trim()
assert.match(process.argv[2] ?? '', /^[1-9]\d{0,2}$/)
const root='_verify/p2-timing/b'+process.argv[2], src=root+'/parent/src/'
const batch=Number(process.argv[2])
assert(Number.isInteger(batch)&&batch>0&&batch<256)
assert.equal(git('status','--porcelain','--','parent','shared-ui','shared-design-tokens','website/content/site.ts'),'','dirty inputs')
mkdirSync('_verify/p2-timing',{recursive:true})
mkdirSync(root)
cpSync('parent/src',src,{recursive:true})
for(const name of Object.keys(files('shared-ui')).filter(n=>!n.includes('/') && n.endsWith('.vue'))){
 cpSync('shared-ui/'+name,src+'components/'+name)
}
cpSync('website/content/site.ts',root+'/website/content/site.ts')
symlinkSync(resolve('parent/node_modules'),root+'/parent/node_modules','junction')
function patch(file, changes){
 let s=readFileSync(src+file,'utf8').replaceAll('\r\n','\n')
 for(const [a,b] of changes){
  assert.equal(s.split(a).length,2,a)
  s=s.replace(a,()=>b)
 }
 writeFileSync(src+file,s)
}
writeFileSync(src+'lab-clock.js','export const clock = {launch:0}')
patch('App.vue',[['<script setup>',"<script setup>\nimport { clock as labClock } from '@/lab-clock.js'"],['onLaunch((options) => {','onLaunch((options) => {\n  labClock.launch = Date.now()']])
patch('custom-tab-bar/index.js',[['const index = Number(e.currentTarget.dataset.index)','const index = Number(e.currentTarget.dataset.index)\n      getApp().globalData.labTap = { index, at:Date.now() }']])
for(const [id,name] of ['index','growth'].entries()){
 const code=`
import { clock as labClock } from '@/lab-clock.js'
import { nextTick as labTick, ref as labRef } from 'vue'
import { onHide as labHide } from '@dcloudio/uni-app'
const labRows=labRef([])
const labAnchor=labRef(0)
let labId=0
labHide(()=>{labId=0;labRows.value=[]})
function labStart(){
 const start=Date.now()
 const g=getApp().globalData
 const seq=g.labSeq=(g.labSeq||0)+1
 const tap=g.labTap
 g.labTap=null
 labId=seq
 labRows.value=[]
 return {seq,start,launch:labClock.launch,tap:tap?.index===${id}?tap.at:null}
}
function labFinish(t,request){
 const data=Date.now()
 if(!t || t.seq!==labId || t.seq>255 || !t.launch)return
 labAnchor.value=t.seq
 labTick(()=>wx.nextTick(()=>{
  wx.createSelectorQuery().select('#mt-anchor-'+t.seq).boundingClientRect(rect=>{
   const now=Date.now()
   if(!rect||!rect.width||t.seq!==labId||request!==loadSeq||loading.value)return
   const elapsed=now-t.start
   const ready=data-t.start
   const start=t.start-t.launch
   const tap=t.tap?now-t.tap:65535
   if(start<0||ready<0||elapsed<ready||elapsed>=65535||tap<elapsed||tap>65535)return
   function line(m,a,b){
    return [m,${batch},t.seq,${id+1},a>>8,a&255,b>>8,b&255].map(v=>
      ('00000000'+v.toString(2)).slice(-8)).join('').split('').map(bit=>bit==='1'?'#ff00ff':'#00ffff')
   }
   labRows.value=[line(167,Math.min(65535,start),elapsed),line(184,ready,tap)]
  }).exec()
 }))
}
`
 const ui=`  <view :id="'mt-anchor-'+labAnchor" style="position:fixed;top:18px;left:0;width:100vw;z-index:9999;pointer-events:none">
    <view v-for="(row,r) in labRows" :key="r" style="display:flex;height:12px;width:100vw">
      <view v-for="(bg,k) in row" :key="k" :style="{backgroundColor:bg}" style="width:1.5625vw;height:12px"/>
    </view>
  </view>`
 patch('pages/'+name+'/index.vue',[
 ['<script setup>','<script setup>'+code],
 ['  </DnaPage>','  </DnaPage>\n'+ui],
 ...(id?[
 ['async function loadData() {','async function loadData(labTicket) {'],
 ['  syncTabBar(1)\n  loadData()','  const labTicket=labStart()\n  syncTabBar(1)\n  loadData(labTicket)'],
 ['    hasLoaded.value = true\n    uni.setNavigationBarTitle','    hasLoaded.value = true\n    labFinish(labTicket,seq)\n    uni.setNavigationBarTitle']
 ]:[
 ['  await consumeEntryScene()\n  await loadHome()','  const labTicket=labStart()\n  await consumeEntryScene()\n  await loadHome({labTicket})'],
 ['    hasLoaded.value = true\n  } catch','    hasLoaded.value = true\n    labFinish(options?.labTicket,seq)\n  } catch']
 ])])
}
if (growthBreakdown) patch('pages/growth/index.vue', growthPatches)
if (runtimeControls) for (const page of ['index','growth']) patch('pages/'+page+'/index.vue',runtimePatches(page))
const input = digest(files(src))
const dist = resolve(root,'dist')
execFileSync(process.execPath,['node_modules/@dcloudio/vite-plugin-uni/bin/uni.js','build','-p','mp-weixin','--mode','test'],{
 cwd:'parent',stdio:'inherit',env:{...process.env,UNI_INPUT_DIR:resolve(src),UNI_OUTPUT_DIR:dist}
})
assert.equal(input,digest(files(src)))
execFileSync(process.execPath,['scripts/ensure-urlcheck.mjs',dist])
checkEndpoints(require(dist+'/config/env.js').config,'test')
const project=require(dist+'/project.config.json')
assert.equal(project.setting.urlCheck,true)
assert.equal(project.appid,require(resolve('parent/src/manifest.json'))['mp-weixin'].appid)
for(const page of ['index','growth']){
 const js=readFileSync(dist+'/pages/'+page+'/index.js','utf8')
 assert(js.includes('mt-anchor-') && js.includes('labTap'))
}
const record={
 protocol:1,batch,growthBreakdown,...(runtimeControls ? { runtimeControls } : {}),sha:git('rev-parse','HEAD'),input,build:digest(files(dist)),
 node:process.version,compiler:require(resolve('parent/node_modules/@dcloudio/vite-plugin-uni/package.json')).version,
 lock:digest({'parent/package-lock.json':readFileSync('parent/package-lock.json')})
}
writeFileSync(root+'/binding.json',JSON.stringify(record,null,2),{flag:'wx'})
console.log(root,record)
