import test from "node:test"
import assert from "node:assert/strict"
import { app, login, install } from "./helpers/dedicated.mjs"

const {hooks}=install()
const {teacherSession:s}=await import("../src/utils/dedicatedSession.mjs")
const {prepareTaskSharePoster,saveTaskSharePoster,buildTaskSharePayload,
  buildParentTaskNavigation,TASK_SHARE_ILLUSTRATION}=await import("../src/utils/task-share.mjs")
hooks.deregister()

const card={task_id:77,page:"pages/tasks/detail",scene:"t=77",env_version:"trial",
  parent_app_id:app.peer_app_id,image_base64:"iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB"}
const options={ taskId:77, task:{id:77,title:"PRIVATE",requirements:["PRIVATE"],target_student_id:555,
  target_student:{name:"PRIVATE"}, start_date:"2030-01-01",end_date:"2030-03-31"},
  className:"PRIVATE",targetStudentName:"PRIVATE",parentCount:99,canvasId:"demo",palette:{},
  fetchShareCard:async id=>({code:0,data:{...card}}) }
const data = {taskId:77,title:"PRIVATE",requirements:["PRIVATE"],targetStudentId:555}
const writes=[],saves=[],removed=[],text=[],images=[]
globalThis.wx.env={ USER_DATA_PATH:"user" }
globalThis.wx.getFileSystemManager=()=>({
  writeFile(options){writes.push(options.filePath);options.success()},
  unlink(options){removed.push(options.filePath);options.success()}
})
globalThis.wx.createCanvasContext=()=>({
  setFillStyle(){},setFontSize(){},setTextAlign(){},fillRect(){},
  fillText(value){text.push(value)},drawImage(path){images.push(path)},measureText(){return {width:20}},
  draw(_reserve,done){done()}
})
globalThis.wx.canvasToTempFilePath=options=>options.success({tempFilePath:"generated.png"})
globalThis.uni.saveImageToPhotosAlbum=options=>{saves.push(options.filePath);options.success()}
test.beforeEach(()=>{
  s.clear()
  s.accept(login())
  s.consent("v2")
  writes.length=saves.length=removed.length=text.length=images.length=0
})

test("专属海报和微信转发使用通用文字、公用插画和任务编号，不含任何任务内容或个人资料",async()=>{
  const poster=await prepareTaskSharePoster(options)
  assert.equal(poster.filePath,"generated.png")
  assert.deepEqual(removed,writes)
  assert.deepEqual(images,[TASK_SHARE_ILLUSTRATION,writes[0]])
  assert.match(text.join("|"),/亲子任务/)
  assert.doesNotMatch(text.join("|"),/PRIVATE|99|2030|555|班级|要求/)
  const share=buildTaskSharePayload({...data,poster})
  const {promise,...initial}=share
  assert.deepEqual(initial,{title:"本园老师端",path:"/pages/auth/login",imageUrl:TASK_SHARE_ILLUSTRATION})
  assert.deepEqual(await promise,{title:"亲子任务",path:"/pages/auth/login?id=77",imageUrl:TASK_SHARE_ILLUSTRATION})
  assert.throws(()=>buildParentTaskNavigation(data))
  await saveTaskSharePoster(options)
  assert.deepEqual(saves,["generated.png"])
  assert.deepEqual(removed,writes)
})

test("目标、任务、路径、场景、版本或图片异常均不展示入口，不写码或保存",async()=>{
  for(const invalid of [{parent_app_id:"other"},{parent_app_id:""},{page:"pages/tasks/detail?id=77"},
    {task_id:55},{scene:"t=77&student_id=555"},{env_version:"release"},{image_base64:"bad"},{title:"PRIVATE"}]) {
    await assert.rejects(saveTaskSharePoster({...options,fetchShareCard:async()=>({code:0,data:{...card,...invalid}})}))
  }
  assert.equal(saves.length+writes.length,0)
})

test("错任务、缺少授权海报及旧会话都不提供任务入口，拒绝平台自动截取当前页",async()=>{
  const poster=await prepareTaskSharePoster(options)
  for(const input of [data,{...data,taskId:3,poster},{...data,poster:{filePath:"private.png"}}]) {
    const payload=buildTaskSharePayload(input)
    assert.doesNotMatch(payload.path,/id=|tasks/)
    assert.equal(payload.imageUrl,TASK_SHARE_ILLUSTRATION)
    assert.doesNotMatch(JSON.stringify(payload),/private|555/i)
  }
  s.clear()
  assert.doesNotMatch(buildTaskSharePayload({...data,poster}).path,/id=/)
})

test("队列或生成中换身份不得沿用旧任务发请求、写二维码或保存", async()=>{
  let count=0
  const stale=saveTaskSharePoster({...options,fetchShareCard:async()=>{count++;return {code:0,data:card}}})
  s.clear()
  await assert.rejects(stale)
  assert.equal(count,0)
  s.accept(login())
  s.consent("v2")
  await assert.rejects(saveTaskSharePoster({...options,fetchShareCard:async()=>{s.clear();return {code:0,data:card}}}))
  assert.equal(writes.length+saves.length,0)
})

test("分享接口明确返回任务不存在时同步撤下该任务，家长端配置故障不影响老师端", async()=>{
  const lost=[]
  const stop=s.onTaskInvalidated(id=>lost.push(id))
  for (const code of [40900,50300,40400]) {
    await assert.rejects(prepareTaskSharePoster({...options,fetchShareCard:async()=>{throw {code}}}))
  }
  stop()
  assert.deepEqual(lost,[77])
  assert.equal(writes.length+saves.length,0)
})

test("同一会话中任务撤权时不再写码，已完成合成的海报也不得开始保存", async t=>{
  let allowed=true
  const current=()=>allowed
  await assert.rejects(saveTaskSharePoster({...options,current,fetchShareCard:async()=>{
    allowed=false
    return {code:0,data:card}
  }}))
  assert.equal(writes.length+saves.length,0)
  allowed=true
  t.mock.method(globalThis.wx,"canvasToTempFilePath",o=>{
    allowed=false
    o.success({tempFilePath:"old.png"})
  })
  await assert.rejects(saveTaskSharePoster({...options,current}))
  assert.equal(writes.length,1)
  assert.deepEqual(removed,writes)
  assert.equal(saves.length,0)
})

test("海报就绪后停用家长端，每次转发重新核对，停用期间不提供任务入口", async()=>{
  let active=true
  let requests=0
  const poster=await prepareTaskSharePoster({...options,fetchShareCard:async id=>{
    requests++
    assert.equal(id,77)
    if(!active) throw {code:40900}
    return {code:0,data:card}
  }})
  const safe={title:"本园老师端",path:"/pages/auth/login",imageUrl:TASK_SHARE_ILLUSTRATION}
  const permitted={title:"亲子任务",path:"/pages/auth/login?id=77",imageUrl:TASK_SHARE_ILLUSTRATION}
  active=false
  const {promise:blocked,...initial}=buildTaskSharePayload({...data,poster})
  assert.deepEqual(initial,safe)
  assert.deepEqual(await blocked,safe)
  s.requireReady()
  active=true
  const {promise:retried,...next}=buildTaskSharePayload({...data,poster})
  assert.deepEqual(next,safe)
  assert.deepEqual(await retried,permitted)
  assert.equal(requests,3)
  assert.equal(writes.length,1)
  assert.equal(saves.length,0)
})

const fallback={title:"本园老师端",path:"/pages/auth/login",imageUrl:TASK_SHARE_ILLUSTRATION}

async function pendingShare() {
  const requests=[]
  let live=true
  const poster=await prepareTaskSharePoster({...options,current:()=>live,fetchShareCard:async (id,flags)=>{
    assert.equal(id,77)
    assert.deepEqual(flags,{silent:true})
    if (!requests.length) {
      requests.push(null)
      return {code:0,data:card}
    }
    const item=Promise.withResolvers()
    requests.push(item)
    return item.promise
  }})
  function send() {
    const {promise,...initial}=buildTaskSharePayload({...data,poster})
    assert.deepEqual(initial,fallback)
    return {result:promise,reply:requests.at(-1)}
  }
  return {send,dispose(){live=false}}
}

test("转发复核中换身份、页面失效或被下次转发取代时，不再提供旧任务入口",async()=>{
  for (const change of ["superseded","disposed","relogin"]) {
    const {send,dispose}=await pendingShare()
    const prior=send()
    if(change==="superseded") {
      const next=send()
      next.reply.resolve({code:0,data:card})
      assert.equal((await next.result).path,"/pages/auth/login?id=77")
    }else if(change==="disposed") {
      dispose()
    }else{
      s.clear()
      s.accept(login())
      s.consent("v2")
    }
    prior.reply.resolve({code:0,data:card})
    assert.deepEqual(await prior.result,fallback)
  }
  assert.equal(writes.length,3)
})

test("转发时复核整个响应，错园、错任务、错环境和额外资料均不给入口",async()=>{
  const {send}=await pendingShare()
  for(const response of [
    {code:50300,data:card},
    ...[{parent_app_id:"other"},{task_id:11},{env_version:"release"},
      {scene:"t=11"},{title:"PRIVATE"},{image_base64:"bad"},{page:"pages/tasks/all"}]
      .map(delta=>({code:0,data:{...card,...delta}}))
  ]) {
    const {result,reply}=send()
    reply.resolve(response)
    assert.deepEqual(await result,fallback)
  }
  assert.equal(writes.length,1)
  assert.equal(saves.length,0)
  s.requireReady()
})

test("仅最新且仍在当前页的 404 可以撤下任务，配对故障或过期响应不能撤下任务",async t=>{
  const lost=[]
  t.after(s.onTaskInvalidated(id=>lost.push(id)))
  const {send}=await pendingShare()
  const expired=send()
  for(const code of [40900,50300]){
    const {result,reply}=send()
    reply.reject({code})
    assert.deepEqual(await result,fallback)
    s.requireReady()
  }
  expired.reply.reject({code:40400})
  assert.deepEqual(await expired.result,fallback)
  assert.deepEqual(lost,[])
  const active=send()
  active.reply.reject({code:40400})
  assert.deepEqual(await active.result,fallback)
  assert.deepEqual(lost,[77])
})

test("转发复核超时先返回通用内容，迟到的成功和任务失效都不得再生效",async t=>{
  const lost=[]
  t.after(s.onTaskInvalidated(id=>lost.push(id)))
  const {send}=await pendingShare()
  t.mock.timers.enable({apis:["setTimeout"]})
  for(const success of [true,false]) {
    const {result,reply}=send()
    t.mock.timers.tick(2201)
    assert.deepEqual(await result,fallback)
    if(success) reply.resolve({code:0,data:card})
    else reply.reject({code:40400})
    await new Promise(resolve=>setImmediate(resolve))
  }
  assert.deepEqual(lost,[])
  assert.equal(writes.length,1)
  s.requireReady()
})
