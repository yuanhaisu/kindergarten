import test from "node:test"
import assert from "node:assert/strict"
import { app, login, invite, install } from "./helpers/dedicated.mjs"

const {requests,nav,storage,runtime,hooks} = install()
const http = await import("../src/api/http.js")
const auth = await import("../src/api/auth.js")
const {teacherSession:s} = await import("../src/utils/dedicatedSession.mjs")
const {getToken,getRefreshToken,getUser,clearAuth} = await import("../src/utils/auth.js")
const {loadEntitlements,getEntitlements} = await import("../src/utils/entitlements.js")
hooks.deregister()
const ready = () => {s.clear();s.accept(login());s.consent("v2")}
const business = () => http.requestWithAuth({url:"/teacher/messages"})
const send = (req, statusCode, data, code = 0) => req.success({statusCode,data:{code,data}})
test.beforeEach(() => {
  s.clear()
  requests.length=nav.length=0
  storage.clear()
  runtime.appId=app.app_id
})

test("专属登录使用微信应用与包内园所版本，匿名中转不允许登录、共享目录、刷新、切园或写入",async()=>{
  const p=auth.wxCodeLogin({code:"demo"})
  assert.deepEqual(requests[0].data,{app_id:app.app_id,role:"teacher",kindergarten_id:31,release_version:"v2",code:"demo"})
  send(requests[0],401,null,40100)
  await assert.rejects(p,{code:40100})
  assert.equal(nav.length,0)
  s.begin({path:"pages/auth/login",query:{id:"7"}})
  await assert.rejects(auth.wxCodeLogin({code:"demo"}))
  await assert.rejects(business())
  await assert.rejects(auth.switchKindergarten(3))
  await assert.rejects(auth.refreshToken("demo"))
  await assert.rejects(http.rawRequest({url:"/public/kindergartens/other"}))
  await assert.rejects(http.uploadFile({url:"/common/upload",filePath:"local"}))
  assert.equal(requests.length,1)
})

test("只有本次邀请能消费待绑定会话，失效时不得刷新或重试",async()=>{
  s.begin({query:{invite_code:invite}})
  s.accept(login(false))
  await assert.rejects(business())
  await assert.rejects(auth.bindInvite(invite))
  s.consent("v2")
  await assert.rejects(auth.bindInvite("unrelated"))
  const p=auth.bindInvite(invite)
  assert.equal(requests.length,1)
  assert.deepEqual(requests[0].data,{invite_code:invite})
  assert.equal(requests[0].header.Authorization,"Bearer pending")
  send(requests[0],401,null,40100)
  await assert.rejects(p,{code:40100})
  assert.equal(getToken(),"")
  assert.equal(s.invite,"")
  assert.deepEqual(nav,["/pages/auth/login"])
  assert.equal(requests.length,1)
})

test("专属凭证与授权只存在当前会话，退出后迟到读写上传与刷新全部无效",async()=>{
  storage.set("teacher_token","shared")
  storage.set("entitlement_cache","shared")
  ready()
  assert.equal(getToken(),"demo")
  assert.equal(getRefreshToken(),"demo")
  assert.deepEqual(getUser(),login().user)
  assert.equal(getEntitlements(),null)
  const pending = loadEntitlements()
  send(requests[0],200,{modules:["album"]})
  await pending
  assert.deepEqual(getEntitlements(),{modules:["album"]})
  const all = Promise.allSettled([business(),http.uploadFile({url:"/common/upload",filePath:"local"}),
    http.requestWithAuth({method:"POST",url:"/teacher/notices"})])
  clearAuth()
  for(const req of requests.slice(1)) send(req,200,{})
  for(const r of await all) assert.equal(r.reason.code,"SESSION_CHANGED")
  assert.equal(getToken(),"")
  assert.equal(getEntitlements(),null)
  assert.deepEqual([...storage.entries()],[["teacher_token","shared"],["entitlement_cache","shared"]])
  assert.equal(nav.length,0)
})

test("业务和上传的 401 只引导一次，不重放，40301 停止会话",async()=>{
  ready()
  const all = Promise.allSettled([business(),http.uploadFile({url:"/common/upload",filePath:"local"})])
  for (const req of requests) send(req,401,null,40100)
  assert.deepEqual((await all).map(r=>r.reason.code),[40100,"SESSION_CHANGED"])
  assert.deepEqual(nav,["/pages/auth/login"])
  assert.equal(requests.length,2)
  ready()
  const p = business()
  send(requests[2],403,null,40301)
  await assert.rejects(p,{code:40301})
  assert.equal(s.token,"")
  assert.deepEqual(nav,["/pages/auth/login","/pages/auth/login"])
})

test("专属失效跳登录被拒绝仍返回原错误，仅允许恢复登录，不重放业务", async t => {
  const original = uni.reLaunch
  t.after(() => { uni.reLaunch = original })
  for (const [status, code] of [[403, 40301], [401, 40100]]) {
    ready()
    const start = requests.length
    const routes = []
    uni.reLaunch = options => {
      routes.push(options.url)
      if (routes.length === 1) return Promise.reject(new Error("reLaunch:fail synthetic"))
      options.success()
    }
    const response = business()
    send(requests[start], status, null, code)
    await assert.rejects(response, { code })
    assert.equal(s.token, "")
    assert.deepEqual(routes, ["/pages/auth/login"])
    assert.equal(s.retryAuthRedirect(uni), true)
    assert.equal(s.retryAuthRedirect(uni), false)
    assert.deepEqual(routes, ["/pages/auth/login", "/pages/auth/login"])
    assert.equal(requests.length, start + 1)
  }
})

test("请求及回调均须复核真实微信应用，不接受授权头覆盖",async()=>{
  ready()
  await assert.rejects(http.requestWithAuth({url:"/teacher/messages",header:{authorization:"other"}}))
  const p=business()
  runtime.appId=app.peer_app_id
  send(requests[0],200,{})
  await assert.rejects(p,{code:"INVALID_APP"})
  await assert.rejects(business())
  assert.equal(requests.length,1)
})
