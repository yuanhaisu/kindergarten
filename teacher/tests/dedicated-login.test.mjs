import test from "node:test"
import assert from "node:assert/strict"
import { app, install, login } from "./helpers/dedicated.mjs"

const {requests,nav,storage,hooks} = install()
const {teacherSession:s} = await import("../src/utils/dedicatedSession.mjs")
const {silentLogin,ensureLogin,ensureConsent} = await import("../src/utils/login.js")
const {fetchParentTarget} = await import("../src/api/auth.js")
hooks.deregister()

test("专属登录不读取残留共享邀请码，只有本次协议及绑定核对后才能使用业务页", async()=>{
  storage.set("invite_code","old")
  s.clear()
  await assert.rejects(ensureLogin())
  assert.equal(requests.length,0)
  const p=silentLogin()
  await new Promise(resolve=>setImmediate(resolve))
  requests[0].success({statusCode:200,data:{code:0,data:login(false)}})
  await p
  assert.equal(storage.get("invite_code"),"old")
  assert.equal(storage.size,1)
  assert.equal(requests.length,1)
  assert.equal(await ensureConsent(),false)
  await assert.rejects(ensureLogin())
  assert.equal(nav.length,0)
  s.clear()
  s.accept(login())
  s.consent("v2")
  assert.equal(await ensureLogin(),true)
})

test("匿名中转严格只读 GET，既不调用微信登录也不接纳缺少正确响应包络的服务端",async()=>{
  requests.length=0
  s.begin({path:"pages/auth/login",query:{id:"8"}})
  globalThis.uni.login = ()=>assert.fail("anonymous")
  await assert.rejects(silentLogin(),{code:"INVALID_SCOPE"})
  const identity=s.identity()
  await assert.rejects(fetchParentTarget({...identity, id:8}))
  assert.equal(requests.length,0)
  const p = fetchParentTarget(identity)
  assert.equal(requests[0].method,"GET")
  assert.match(requests[0].url,/\/public\/miniapps\/parent-target$/)
  assert.equal(requests[0].header.Authorization,undefined)
  assert.deepEqual(requests[0].data,identity)
  requests[0].success({statusCode:200,data:{parent_app_id:app.peer_app_id}})
  await assert.rejects(p)
  for(const statusCode of [200,201]) {
    const result=fetchParentTarget(identity)
    requests.at(-1).success({statusCode,data:{code:0,data:{parent_app_id:app.peer_app_id}}})
    if (statusCode===200) assert.equal((await result).data.parent_app_id,app.peer_app_id)
    else await assert.rejects(result)
  }
})
