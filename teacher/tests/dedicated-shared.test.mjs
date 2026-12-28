import test from "node:test"
import assert from "node:assert/strict"
import { install, login, invite } from "./helpers/dedicated.mjs"

const {requests,nav,storage,hooks}=install(null)
const {ensureLogin,silentLogin,toLoginError}=await import("../src/utils/login.js")
const {clearAuth}=await import("../src/utils/auth.js")
hooks.deregister()
const tick=()=>new Promise(resolve=>setImmediate(resolve))
const fail=(code)=>requests.at(-1).success({statusCode:Math.floor(code/100),data:{code,message:"private"}})

test("共享微信首次登录 401 不循环，绑定 401 不刷新或重放",async()=>{
  const first=ensureLogin()
  await tick()
  fail(40100)
  await assert.rejects(first,{code:40100})
  assert.equal(nav.length,0)
  storage.set("invite_code",invite)
  const next=silentLogin()
  await tick()
  requests.at(-1).success({statusCode:200,data:{code:0,data:login(false)}})
  await tick()
  assert.match(requests.at(-1).url,/bind-invite$/)
  fail(40100)
  await assert.rejects(next,{code:40100})
  assert.equal(storage.get("teacher_token"),undefined)
  assert.deepEqual(nav,["/pages/auth/login"])
  assert.equal(requests.length,3)
})

test("共享微信冲突只提示联系管理员，不泄露详情、不再自动重试",async()=>{
  requests.length=0
  clearAuth()
  const first=ensureLogin()
  await tick()
  requests.at(-1).success({statusCode:409,data:{code:40900,message:"private",source:"invite"}})
  let error
  await assert.rejects(first,err=>{
    assert.equal(err.code,40900)
    assert.doesNotMatch(JSON.stringify(err),/private/)
    error=toLoginError(err)
    return true
  })
  assert.match(error.detail,/联系园方管理员核实/)
  assert.doesNotMatch(JSON.stringify(error),/其他微信|private/)
  await assert.rejects(ensureLogin(),{code:40900})
  assert.equal(requests.length,1)
})
