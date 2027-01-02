import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { app, invite, login, setupPage, install } from "./helpers/dedicated.mjs"
import { createTeacherSession } from "../src/utils/dedicatedSession.mjs"
import { createTeacherGate,parentNavigation } from "../src/utils/dedicatedGate.mjs"
import { teacherBrand } from "../src/utils/dedicatedBrand.mjs"

const {nav,hooks}=install()
const {toLoginError,UNBOUND_LOGIN_ERROR}=await import("../src/utils/login.js")
hooks.deregister()

function setup(options = {},overrides={}) {
  nav.length=0
  const session=createTeacherSession(app,()=>({appId:app.app_id,envVersion:"develop"}))
  session.begin(options)
  const calls=[]
  const bindings = {
    teacherSession:session, school:teacherBrand(app), config:{dedicated:true}, createTeacherGate, parentNavigation,
    getLoginConflict:()=>null, toLoginError,UNBOUND_LOGIN_ERROR,
    silentLogin:async()=>{calls.push("login");session.accept(login(false))},
    getConsentStatus:async()=>({data:{policy_version:"v2",consented:true}}),
    bindInvite:async code=>{calls.push(code);return {data:login()}},
    fetchParentTarget:async()=>({code:0,data:{parent_app_id:app.peer_app_id}}),
    ...overrides
  }
  const page=setupPage("auth/login",bindings,"stage,submitting,handleWxLogin,loginError,buttonLabel,agreed")
  return {session,page,calls,bindings}
}

test("仅允许七种园标边饰和本地标志，正文沿用老师端 DNA",()=>{
  for (const color of ["#F97316","#FF8A3D","#E8A23A","#C36540","#5C7359","#173220","#3B82F6"]) {
    assert.equal(teacherBrand({...app,color}).color,color)
  }
  assert.equal(teacherBrand(null),null)
  assert.throws(()=>teacherBrand({...app,color:"red"}))
  assert.throws(()=>teacherBrand({...app,logo:"https://example.invalid/logo.png"}))
  const source=readFileSync(new URL("../src/pages/auth/login.vue",import.meta.url),"utf8")
  assert.match(source,/:src="school.logo"/)
  assert.match(source,/\{\{ school.name \}\}/)
  assert.match(source,/borderColor: school.color/)
})

test("匿名任务只显示打开本园家长端，没有静默登录、业务查询或泄露目标",async()=>{
  const {page,calls}=setup({path:"pages/auth/login",query:{id:"72"}})
  const opens=[]
  globalThis.wx.navigateToMiniProgram=o=>{opens.push(o);o.success()}
  await page.load()
  assert.equal(page.stage.value,"relay")
  assert.equal(page.buttonLabel.value,"打开本园家长端")
  assert.equal(opens.length,0)
  await page.handleWxLogin()
  assert.equal(opens.length,1)
  assert.equal(opens[0].appId,app.peer_app_id)
  assert.equal(opens[0].path,"/pages/tasks/detail?id=72")
  assert.deepEqual(calls,[])
  const bad=setup({path:"pages/auth/login",query:{id:"72"}},{fetchParentTarget:async()=>({data:{parent_app_id:"other"}})})
  await bad.page.load()
  await bad.page.handleWxLogin()
  assert.equal(opens.length,1)
  assert.match(bad.page.loginError.value.title,/暂不可用/)
  assert.deepEqual(bad.calls,[])
})

test("邀请先完成同意再绑定，拒绝、版本变更或迟到回调不进入工作台",async()=>{
  const {session,page,calls,bindings}=setup({query:{invite_code:invite}},
    {getConsentStatus:async()=>({data:{policy_version:"v2",consented:false}})})
  await page.load()
  assert.deepEqual(nav,["/pages/auth/consent"])
  assert.deepEqual(calls,["login"])
  let modal
  globalThis.uni.showModal=o=>{modal=o}
  const consent=setupPage("auth/consent",{...bindings,clearAuth:()=>session.clear(),
    recordConsent:async()=>{throw {code:40030}}},"agreed,decline,submit,loadStatus")
  await consent.loadStatus()
  consent.agreed.value=true
  await consent.submit()
  assert.equal(consent.agreed.value,false)
  consent.decline()
  session.clear()
  session.accept(login())
  modal.success({confirm:true})
  assert.equal(session.bound,true)
  assert.deepEqual(nav,["/pages/auth/consent"])
  const ok=setup({query:{invite_code:invite}})
  await ok.page.load()
  assert.deepEqual(ok.calls,["login",invite])
  assert.deepEqual(nav,["/pages/index/index"])
})

test("身份冲突和无效入口不自动重新发起绑定，错误提示不反射服务端信息",async()=>{
  const {page,calls}=setup({query:{invite_code:invite}},{bindInvite:async()=>{throw {code:40900,message:"private"}}})
  await page.load()
  assert.equal(page.stage.value,"conflict")
  assert.equal(page.loginError.value.title,"微信身份需要核实")
  assert.doesNotMatch(JSON.stringify(page.loginError.value),/private/)
  await page.handleWxLogin()
  assert.deepEqual(calls,["login"])
  const invalid=setup({query:{scene:"wrong"}})
  await invalid.page.load()
  assert.equal(invalid.page.stage.value,"invalid")
  await invalid.page.handleWxLogin()
  assert.equal(invalid.page.stage.value,"login")
  assert.deepEqual(invalid.calls,[])
})
