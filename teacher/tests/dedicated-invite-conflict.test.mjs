import test from "node:test"
import assert from "node:assert/strict"
import {install,invite,login,setupPage} from "./helpers/dedicated.mjs"
import {loadSfcSetup} from "./helpers/sfc-setup.mjs"
import {captureInviteCode} from "../src/utils/inviteScene.mjs"

const {requests,nav,storage,hooks}=install(null)
const flow=await import("../src/utils/login.js")
const {getUser}=await import("../src/utils/auth.js")
hooks.deregister()
const tick=()=>new Promise(resolve=>setImmediate(resolve))

test("共享邀请绑定冲突只从新的热启动邀请恢复同页手动登录",async()=>{
  let wake
  const appFile=new URL("../src/App.vue",import.meta.url)
  loadSfcSetup(appFile,{uni,imports:{
    "@dcloudio/uni-app":{onLaunch(){},onShow:fn=>{wake=fn}},
    "@/utils/login":flow,"@/utils/auth":{getUser},"@/utils/inviteScene.mjs":{captureInviteCode}
  }}).setup()
  storage.set("invite_code",invite)
  const attempt=flow.ensureLogin()
  await tick()
  requests[0].success({statusCode:200,data:{code:0,data:login(false)}})
  await tick()
  assert.match(requests.at(-1).url,/bind-invite$/)
  requests.at(-1).success({statusCode:409,data:{code:40900,message:"private",source:"wechat"}})
  await assert.rejects(attempt,error=>{
    assert.equal(error.code,40900)
    assert.equal(flow.toLoginError(error).title,"该教师账号已绑定其他微信")
    assert.doesNotMatch(JSON.stringify(error),/private/)
    return true
  })
  const page=setupPage("auth/login",{...flow,teacherSession:null,getUser},
    "stage,loginError,handleWxLogin,toggleAgreed")
  await page.load()
  assert.equal(page.stage.value,"conflict")
  assert.equal(page.loginError.value.title,"该教师账号已绑定其他微信")
  assert.match(page.loginError.value.detail,/联系园方管理员/)
  await page.handleWxLogin()
  assert.equal(requests.length,2)
  assert.equal(storage.has("invite_code"),false)

  const replacement="fedcba9876543210"
  storage.set("invite_code",replacement)
  wake({query:{}})
  await tick()
  assert.equal(page.stage.value,"conflict")
  await assert.rejects(flow.ensureLogin(),{code:40900})
  wake({query:{invite_code:invite}})
  await tick()
  assert.equal(page.stage.value,"conflict")
  await page.handleWxLogin()
  assert.equal(requests.length,2)

  wake({query:{scene:`invite_code%3D${replacement}`}})
  await tick()
  assert.equal(page.stage.value,"login")
  await assert.rejects(flow.ensureLogin(),{code:40900})
  await assert.rejects(flow.silentLogin(),{code:40900})
  await page.handleWxLogin()
  assert.equal(requests.length,2)

  page.toggleAgreed()
  const recovery=page.handleWxLogin()
  await tick()
  assert.match(requests[2]?.url,/login\/wechat$/)
  requests[2].success({statusCode:200,data:{code:0,data:login(false)}})
  await tick()
  assert.deepEqual(requests[3]?.data,{invite_code:replacement})

  const latest="ffeeddccbbaa9988"
  wake({path:"pages/auth/login",query:{invite_code:latest}})
  await page.handleWxLogin()
  assert.equal(requests.length,4,"新入口取消上一轮勾选")
  page.toggleAgreed()
  const latestRecovery=page.handleWxLogin()
  await tick()
  assert.match(requests[4]?.url,/login\/wechat$/)
  requests[4].success({statusCode:200,data:{code:0,data:login(false)}})
  await tick()
  assert.deepEqual(requests[5]?.data,{invite_code:latest})
  requests[3].success({statusCode:409,data:{code:40900,message:"old response"}})
  await recovery
  assert.equal(page.stage.value,"login")
  assert.equal(storage.get("invite_code"),latest)
  assert.equal(storage.get("teacher_token"),"pending")
  await page.handleWxLogin()
  assert.equal(requests.length,6,"旧响应不能提前解锁新请求")
  requests[5].success({statusCode:200,data:{code:0,data:login()}})
  await latestRecovery
  assert.equal(storage.has("invite_code"),false)
  assert.equal(nav.at(-1),"/pages/index/index")
  page.unload()
})
