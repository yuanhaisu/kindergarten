import test from "node:test"
import assert from "node:assert/strict"
import { createTeacherSession } from "../src/utils/dedicatedSession.mjs"
import { createTeacherLifecycle } from "../src/utils/dedicatedLifecycle.mjs"
import { app,login,invite } from "./helpers/dedicated.mjs"

function setup(launch) {
  const s=createTeacherSession(app,()=>({appId:app.app_id,envVersion:"trial"}))
  const calls=[]
  const api={fetchCurrentUser:async()=>({data:login().user})}
  const runtime={reLaunch(options){calls.push(options.url);return launch?.(options)}}
  const lifecycle=createTeacherLifecycle(s, runtime,()=>api.fetchCurrentUser(),fn=>fn())
  return { s,calls,api,lifecycle }
}

test("断网跳登录同步抛错或拒绝后，复网和回前台可各恢复一次，不还原原会话",async()=>{
  let attempts=0
  const {s,calls,lifecycle}=setup(options=>{
    if (++attempts===1) throw new Error("reLaunch:fail synthetic")
    if (attempts===2) return Promise.reject(new Error("reLaunch:fail synthetic"))
    options.success?.()
    options.complete?.()
  })
  lifecycle.launch({path:"pages/auth/login"})
  await lifecycle.show({})
  s.accept(login())
  s.consent("v2")
  const before=s.version
  let cleared=0
  s.onTaskInvalidated(()=>{cleared++})
  lifecycle.network({isConnected:false})
  assert.equal(cleared,1)
  assert.equal(s.token,"")
  assert.throws(()=>s.requireReady(before),{code:"SESSION_CHANGED"})
  lifecycle.network({isConnected:false})
  await lifecycle.show({})
  assert.deepEqual(calls,["/pages/auth/login"])
  lifecycle.network({isConnected:true})
  await new Promise(resolve=>setImmediate(resolve))
  lifecycle.network({isConnected:true})
  assert.equal(calls.length,2)
  await lifecycle.show({})
  await lifecycle.show({})
  assert.deepEqual(calls,Array(3).fill("/pages/auth/login"))
  assert.equal(s.takeAutomatic(),false)
  assert.equal(s.bound,false)
})

test("旧门禁失败晚于匿名分享入口，不重复跳转或启动老师登录",async()=>{
  const attempts=[]
  const {s,calls,lifecycle}=setup(options=>{attempts.push(options)})
  lifecycle.launch({path:"pages/leave/index"})
  await lifecycle.show({})
  await lifecycle.show({path:"pages/auth/login",query:{id:"4"}})
  attempts[1].success()
  attempts[0].fail()
  attempts[0].complete()
  await lifecycle.show({})
  assert.equal(s.entry.taskId,4)
  assert.equal(s.takeAutomatic(),false)
  assert.deepEqual(calls,Array(2).fill("/pages/auth/login"))
})

test("冷启动和首个 onShow 只进入一次，热启动邀请和任务分别清除旧会话",async()=>{
  const {s,calls,lifecycle}=setup()
  const options={path:"pages/index/index",query:{scene:"invite_code%3D"+invite}}
  lifecycle.launch(options)
  await lifecycle.show(options)
  assert.equal(s.invite,invite)
  assert.equal(s.takeAutomatic(),true)
  assert.equal(s.takeAutomatic(),false)
  assert.deepEqual(calls,["/pages/auth/login"])
  s.accept(login())
  s.consent("v2")
  await lifecycle.show({path:"pages/auth/login",query:{id:"4"}})
  assert.equal(s.entry.taskId,4)
  assert.equal(s.token,"")
  assert.equal(s.takeAutomatic(),false)
  await lifecycle.show(options)
  assert.equal(s.invite,invite)
  assert.equal(calls.length,3)
})

test("匿名冷启动不重定向、不持有登录态，不因回前台而发老师身份请求",async()=>{
  const {s,calls,api,lifecycle}=setup()
  api.fetchCurrentUser=()=>assert.fail("anonymous")
  const options={path:"pages/auth/login",query:{id:"88"}}
  lifecycle.launch(options)
  await lifecycle.show(options)
  await lifecycle.show({})
  assert.equal(s.entry.taskId,88)
  assert.deepEqual(calls,[])
})

test("普通老师恢复时重新核实园所和账号，断网或身份失效即清除，迟到失败不覆盖新入口",async()=>{
  const {s,calls,api,lifecycle}=setup()
  lifecycle.launch({path:"pages/auth/login"})
  await lifecycle.show({})
  s.accept(login())
  s.consent("v2")
  await lifecycle.show({})
  assert.equal(s.user.id,9)
  api.fetchCurrentUser=async()=>({data:{...login().user,id:10}})
  await lifecycle.show({})
  assert.equal(s.user,null)
  assert.equal(calls.length,1)
  s.accept(login())
  s.consent("v2")
  api.fetchCurrentUser=async()=>{s.begin({path:"pages/auth/login",query:{id:"2"}});throw new Error("late")}
  await lifecycle.show({})
  assert.equal(s.entry.taskId,2)
  assert.equal(calls.length,1)
  s.clear()
  s.accept(login())
  s.consent("v2")
  lifecycle.network({isConnected:false})
  assert.equal(s.user,null)
  assert.equal(calls.length,2)
})

test("专属老师断网或换入口时关闭原生预览，基础库不支持时仍撤下原会话", async t=>{
  const original = globalThis.wx
  t.after(() => { globalThis.wx = original })
  const {s,lifecycle} = setup()
  let closed = 0
  globalThis.wx = { closePreviewImage(){ closed++ } }
  lifecycle.launch({path:"pages/auth/login"})
  await lifecycle.show({})
  s.accept(login())
  s.consent("v2")
  lifecycle.network({isConnected:false})
  assert.equal(closed,1)
  s.accept(login())
  s.consent("v2")
  await lifecycle.show({path:"pages/auth/login",query:{id:"33"}})
  assert.equal(closed,2)
  globalThis.wx.closePreviewImage = () => { throw new Error("unsupported") }
  s.clear()
  s.accept(login())
  s.consent("v2")
  lifecycle.network({isConnected:false})
  assert.equal(s.bound,false)
})
