import test from "node:test"
import assert from "node:assert/strict"
import {install,invite,login,setupPage} from "./helpers/dedicated.mjs"

const {requests,storage,hooks}=install(null)
const flow=await import("../src/utils/login.js")
const {getUser}=await import("../src/utils/auth.js")
hooks.deregister()
const tick=()=>new Promise(resolve=>setImmediate(resolve))

test("共享邀请在绑定阶段已被其他微信占用，静默登录和页面重载都保留准确提示",async()=>{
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
  const page=setupPage("auth/login",{...flow,teacherSession:null,getUser},"stage,loginError,handleWxLogin")
  await page.load()
  assert.equal(page.stage.value,"conflict")
  assert.equal(page.loginError.value.title,"该教师账号已绑定其他微信")
  assert.match(page.loginError.value.detail,/联系园方管理员/)
  await page.handleWxLogin()
  assert.equal(requests.length,2)
  assert.equal(storage.has("invite_code"),false)
})
