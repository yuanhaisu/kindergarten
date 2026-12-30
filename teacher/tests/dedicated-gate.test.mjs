import test from "node:test"
import assert from "node:assert/strict"
import { createTeacherSession } from "../src/utils/dedicatedSession.mjs"
import { createTeacherGate, parentNavigation } from "../src/utils/dedicatedGate.mjs"
import { app, login, invite } from "./helpers/dedicated.mjs"

function setup(bound=false) {
  const s = createTeacherSession(app,()=>({envVersion:"develop",appId:app.app_id}))
  const calls=[]
  const api = {
    async silentLogin(){ calls.push("login");s.accept(login(bound)) },
    async getConsentStatus(){calls.push("consent");return {data:{policy_version:"v2",consented:true}}},
    async bindInvite(code){calls.push(code);return {data:login(true)}}
  }
  return {s,calls,api,gate:createTeacherGate(s,api)}
}

test("首次核对协议后才可消费本园邀请，立即换用绑定结果再校验",async()=>{
  const {s,api,calls,gate}=setup()
  const status=api.getConsentStatus
  s.begin({query:{invite_code:invite}})
  api.getConsentStatus=async()=>({data:{policy_version:"v2",consented:false}})
  assert.equal((await gate.open()).stage,"consent")
  assert.deepEqual(calls,["login"])
  api.getConsentStatus=status
  assert.deepEqual(await gate.open(),{stage:"ready",url:"/pages/index/index"})
  assert.deepEqual(calls,["login","consent",invite,"consent"])
  assert.equal(s.user.id,9)
  assert.equal(s.invite,"")
  s.requireReady()
})

test("已绑定忽略邀请码，未绑定无邀请码、版本不一致与错误场景均不进入工作台",async()=>{
  const {s,calls,gate}=setup(true)
  s.begin({query:{invite_code:invite}})
  await gate.open()
  assert.deepEqual(calls,["login","consent"])
  const pending=setup()
  assert.equal((await pending.gate.open()).stage,"invite")
  pending.api.getConsentStatus=async()=>({data:{policy_version:"v3",consented:true}})
  assert.equal((await pending.gate.open()).stage,"policy")
  pending.s.begin({query:{scene:"wrong"}})
  assert.equal((await pending.gate.open()).stage,"invalid")
  assert.equal(pending.s.token,"")
})

test("绑定超时仅允许显式重试原操作，身份冲突不重试，换入口时拒绝旧结果",async()=>{
  const {s,api,calls,gate}=setup()
  s.begin({query:{invite_code:invite}})
  const bind=api.bindInvite
  api.bindInvite=async code=>{calls.push(code);throw {errMsg:"request:fail timeout"}}
  assert.equal((await gate.open()).stage,"timeout")
  api.bindInvite=bind
  assert.equal((await gate.open()).stage,"timeout")
  assert.equal((await gate.retry()).stage,"ready")
  assert.deepEqual(calls,["login","consent",invite,invite,"consent"])
  s.begin({query:{invite_code:invite}})
  api.bindInvite=async()=>{ throw {code:40900} }
  await assert.rejects(gate.open(),{code:40900})
  assert.equal(s.invite,"")
  await assert.rejects(gate.retry())
  s.begin({query:{invite_code:invite}})
  api.bindInvite=async()=>{s.clear();return {data:login(true)}}
  await assert.rejects(gate.open(),{code:"SESSION_CHANGED"})
  assert.equal(s.token,"")
})

test("匿名中转只能用当前包三项参数找同园目标，不登录、不发任务、不沿用旧结果",async()=>{
  const {s,calls,gate}=setup()
  s.begin({path:"pages/auth/login",query:{id:"77"}})
  assert.equal((await gate.open()).stage,"relay")
  assert.deepEqual(calls,[])
  const result = {code:0,data:{parent_app_id:app.peer_app_id}}
  const ok = await parentNavigation(s,async params=>{
    assert.deepEqual(params,{app_id:app.app_id,release_version:app.release_version,kindergarten_id:31})
    return result
  })
  assert.deepEqual(ok,{appId:app.peer_app_id,path:"/pages/tasks/detail?id=77",envVersion:"trial"})
  for(const data of [{}, {parent_app_id:"another"}, {...result.data,title:"extra"}]){
    await assert.rejects(parentNavigation(s,async()=>({code:0,data})))
  }
  await assert.rejects(parentNavigation(s,async()=>{s.clear();return result}),{code:"SESSION_CHANGED"})
  await assert.rejects(parentNavigation(s,async()=>result))
})

test("任务匿名中转在测试站统一跳体验版，生产只跳正式版，不沿用来源版本",async()=>{
  for(const [environment,envVersion,target] of [
    ["staging","develop","trial"],["staging","trial","trial"],["production","release","release"]
  ]){
    const source={...app,environment}
    const session=createTeacherSession(source,()=>({envVersion,appId:app.app_id,version:source.release_version}))
    session.begin({path:"pages/auth/login",query:{id:"77"}})
    const route=await parentNavigation(session,async()=>({code:0,data:{parent_app_id:app.peer_app_id}}))
    assert.deepEqual(route,{appId:app.peer_app_id,path:"/pages/tasks/detail?id=77",envVersion:target})
  }
})
