import test from "node:test"
import assert from "node:assert/strict"
import * as vue from "vue"
import {compileScript, compileTemplate, parse} from "vue/compiler-sfc"
import { readFileSync } from "node:fs"
import {install,app,login} from "./helpers/dedicated.mjs"
import {loadSfcSetup} from "./helpers/sfc-setup.mjs"

const {hooks,requests,storage,nav,runtime}=install()
const auth = await import("../src/utils/auth.js")
const authApi = await import("../src/api/auth.js")
const consent = await import("../src/api/consent.js")
const loginApi = await import("../src/utils/login.js")
const session = await import("../src/utils/dedicatedSession.mjs")
const gate = await import("../src/utils/dedicatedGate.mjs")
const brand = await import("../src/utils/dedicatedBrand.mjs")
const lifecycle = await import("../src/utils/dedicatedLifecycle.mjs")
hooks.deregister()
const tick=()=>new Promise(resolve=>setImmediate(resolve))
test.beforeEach(() => {
  session.teacherSession.clear()
  requests.length = nav.length = 0
  globalThis.uni.login = o => o.success({code:"demo"})
})

function mountRoot(teacherSession) {
  const source = readFileSync(new URL("../src/main.js",import.meta.url),"utf8")
    .replace(/^import.*$/gm,"").replace("export function createApp","function createApp")
  const runtime={}
  const bindings={
    teacherSession,App:{setup(){runtime.shared=true}},
    createSSRApp:root=>({ mount(){root.setup()},mixin(m){runtime.mixin=m} }),
    onLaunch:fn=>{runtime.launch=fn}, onShow:fn=>{runtime.show=fn},
    ...authApi,...lifecycle
  }
  const factory = new Function(...Object.keys(bindings),source+"\nreturn createApp()")
  factory(...Object.values(bindings)).app.mount()
  return runtime
}

function mountLogin(name = "login") {
  const events={}
  const file = new URL("../src/pages/auth/" + name + ".vue",import.meta.url)
  const {component}=loadSfcSetup(file,{imports:{
    vue, "@dcloudio/uni-app":{onLoad:fn=>{events.load=fn},onUnload:fn=>{events.unload=fn}},
    "@/api/auth":authApi,"@/api/consent":consent,"@/utils/login":loginApi,"@/utils/auth":auth,
    "@/utils/dedicatedSession.mjs":session,"@/utils/dedicatedGate.mjs":gate,"@/utils/dedicatedBrand.mjs":brand,
    "@/config/env":{default:{dedicated:true}},"@/components/BrandBlock.vue":{default:{}}
  },uni:globalThis.uni})
  const page = component.setup({},{expose(){}})
  const {descriptor} = parse(readFileSync(file,"utf8"))
  const {code} = compileTemplate({id:name, filename:file.pathname, source:descriptor.template.content,
    compilerOptions:{mode:"function",bindingMetadata:compileScript(descriptor,{id:name}).bindings}})
  const render = new Function("Vue",code)(vue)
  const tree = () => render({},[],{},vue.proxyRefs(page))
  function nodes(predicate, node=tree()) {
    return [...(predicate(node) ? [node] : []), ...(Array.isArray(node.children)
      ? node.children.flatMap(child => nodes(predicate,child)) : [])]
  }
  return {events,page,nodes}
}

test("邀请进入同意页读取失败可主动重读，核实前没有同意操作，不重复消费邀请", async () => {
  const {teacherSession:s} = session
  s.begin({query:{invite_code:"0123456789abcdef"}})
  s.accept(login(false))
  const {events,page,nodes} = mountLogin("consent")
  const button = () => nodes(node => node.type === "button")[0]
  const agree = () => nodes(node => node.props?.class === "agree-row")[0]
  events.load()
  requests[0].success({statusCode:503,data:{code:50300,message:"PRIVATE"}})
  await tick()
  assert.match(button().children, /重新读取/)
  assert.doesNotMatch(page.error.value, /PRIVATE/)
  assert.equal(agree(), undefined)
  button().props.onClick()
  assert.equal(button().props.disabled,true)
  await page.submit()
  assert.deepEqual(requests.map(r => r.method), ["GET","GET"])
  requests[1].success({statusCode:200,data:{code:0,data:{policy_version:"v2",consented:false}}})
  await tick()
  assert.equal(button().children,"同意并继续")
  assert.equal(page.agreed.value,false)
  agree().props.onClick()
  button().props.onClick()
  assert.equal(requests[2].method,"POST")
  assert.deepEqual(requests[2].data,{policy_version:"v2"})
  assert.equal(s.invite,"0123456789abcdef")
  requests[2].success({statusCode:400,data:{code:40030}})
  await tick()
  assert.equal(page.agreed.value,false)
  assert.equal(page.versionLabel.value,"")
  requests[3].success({statusCode:200,data:{code:0,data:{policy_version:"v3",consented:false}}})
  await tick()
  assert.match(page.error.value,/协议已更新/)
  assert.equal(agree(),undefined)
  await page.submit()
  assert.deepEqual(requests.map(r => r.method),["GET","GET","POST","GET"])
  assert.deepEqual(nav,[])
  events.unload()
})

test("拒绝同意后即使跳转失败也已退出，只可恢复登录门禁", async t => {
  const s = session.teacherSession
  s.accept(login())
  const {reLaunch, showModal} = uni
  t.after(() => { Object.assign(uni,{reLaunch, showModal}) })
  uni.showModal = options => options.success({confirm:true})
  uni.reLaunch = options => {
    nav.push(options.url)
    return Promise.reject(new Error("reLaunch:fail synthetic"))
  }
  const {events,page} = mountLogin("consent")
  page.decline()
  await tick()
  assert.equal(s.token,"")
  assert.equal(s.retryAuthRedirect(uni),true)
  assert.deepEqual(nav,Array(2).fill("/pages/auth/login"))
  assert.equal(requests.length,0)
  events.unload()
})

test("同意后返回被拒绝，仅重读状态恢复，不重复提交或显示平台错误", async t => {
  const s = session.teacherSession
  s.accept(login())
  const original = uni.reLaunch
  t.after(() => { uni.reLaunch = original })
  uni.reLaunch = options => {
    nav.push(options.url)
    if (nav.length === 1) return Promise.reject(new Error("reLaunch:fail synthetic"))
    options.success?.()
  }
  const {events,page} = mountLogin("consent")
  for (let i = 0; i < 2; i++) {
    const pending = i ? page.loadStatus() : events.load()
    await tick()
    requests[i].success({statusCode:200,data:{code:0,data:{policy_version:"v2",consented:true}}})
    await pending
    await tick()
    if (!i) {
      assert.match(page.error.value,/重新读取/)
      assert.doesNotMatch(page.error.value,/synthetic/)
      assert.equal(page.versionLabel.value,"")
      await page.submit()
      assert.equal(requests.length,1)
    }
  }
  assert.deepEqual(requests.map(r=>r.method), ["GET","GET"])
  assert.deepEqual(nav,Array(2).fill("/pages/auth/login"))
  events.unload()
})

test("同意页重读后的响应晚于会话切换，不显示旧协议、不提交、不跳转", async () => {
  const s = session.teacherSession
  s.accept(login(false))
  const {events,page} = mountLogin("consent")
  const load = events.load()
  requests[0].fail({errMsg:"request:fail timeout"})
  await load
  const pending = page.loadStatus()
  s.clear()
  s.accept(login())
  requests[1].success({statusCode:200,data:{code:0,data:{policy_version:"v2",consented:true}}})
  await pending
  await page.submit()
  assert.equal(page.error.value,"")
  assert.equal(page.versionLabel.value,"")
  assert.equal(requests.length,2)
  assert.deepEqual(nav,[])
  events.unload()
})

test("版本或业务入口被拒后显示固定更新和联系指引，不泄露错误、不再自动发起登录", async () => {
  const root = mountRoot(session.teacherSession)
  root.launch({path:"pages/auth/login"})
  const {events,page,nodes} = mountLogin()
  const load = events.load()
  await tick()
  requests[0].success({statusCode:403,data:{code:40300,message:"PRIVATE"}})
  await load
  assert.match(page.loginError.value.detail,/更新.*联系园方/)
  assert.doesNotMatch(JSON.stringify(page.loginError.value),/PRIVATE|稍后重试/)
  assert.equal(nodes(node => node.type === "button").length,0)
  page.agreed.value = true
  await page.handleWxLogin()
  assert.equal(requests.length,1)
  assert.deepEqual(nav,[])
  events.unload()
})

test("协议换版后在原专属登录页主动核对本园身份，并在同意页独立勾选新版", async () => {
  const root = mountRoot(session.teacherSession)
  const entry = {path:"pages/auth/login"}
  root.launch(entry)
  await root.show(entry)
  const {events,page,nodes} = mountLogin()
  const loaded = events.load()
  const respond = (index,data) => requests[index].success({statusCode:200,data:{code:0,data}})
  await tick()
  respond(0,login())
  await tick()
  respond(1,{policy_version:"v3",consented:false})
  await loaded
  const button = () => nodes(node => node.type === "button")[0]
  assert.equal(page.stage.value,"policy")
  assert.match(button()?.children?.at(-1)?.children || "",/重新核对/)
  assert.equal(session.teacherSession.token,"")
  assert.equal(page.agreed.value,false)
  await root.show(entry)
  assert.equal(requests.length,2)

  const pending = button().props.onClick()
  button().props.onClick()
  await tick()
  assert.match(requests[2]?.url,/login\/wechat$/)
  assert.deepEqual(requests[2]?.data,{...session.teacherSession.identity(),role:"teacher",code:"demo"})
  respond(2,{...login(),current_policy_version:"v3",token:"demo3"})
  await tick()
  assert.equal(requests[3]?.header.Authorization,"Bearer demo3")
  respond(3,{policy_version:"v3",consented:false})
  await pending
  assert.deepEqual(nav,["/pages/auth/consent"])
  events.unload()

  const consentPage = mountLogin("consent")
  const consentLoad = consentPage.events.load()
  respond(4,{policy_version:"v3",consented:false})
  await consentLoad
  assert.equal(consentPage.page.versionLabel.value,"版本 v3")
  const consentButton = consentPage.nodes(node => node.type === "button")[0]
  await consentButton.props.onClick()
  assert.equal(requests.length,5)
  assert.equal(session.teacherSession.consented,false)
  consentPage.nodes(node => node.props?.class === "agree-row")[0].props.onClick()
  const submission = consentButton.props.onClick()
  assert.deepEqual(requests[5]?.data,{policy_version:"v3"})
  respond(5,{})
  await submission
  consentPage.events.unload()
})

test("专属协议重核不消费旧邀请，离场或换入口后不接纳在途身份", async () => {
  const s = session.teacherSession
  const entry = {path:"pages/auth/login",query:{invite_code:"0123456789abcdef"}}
  for (const outcome of ["pending","unload","relay"]) {
    requests.length = nav.length = 0
    s.begin(entry)
    const {events,nodes} = mountLogin()
    const loaded = events.load()
    const respond = (index,data) => requests[index].success({statusCode:200,data:{code:0,data}})
    await tick()
    respond(0,login(false))
    await tick()
    respond(1,{policy_version:"v3",consented:false})
    await loaded
    const retry = nodes(node => node.type === "button")[0].props.onClick()
    await tick()
    if (outcome === "unload") events.unload()
    if (outcome === "relay") s.begin({path:"pages/auth/login",query:{id:"81"}})
    respond(2,{...login(false),current_policy_version:"v3"})
    await tick()
    if (outcome === "pending") {
      respond(3,{policy_version:"v3",consented:true})
      await retry
      assert.equal(requests.length,4)
      assert.match(requests[3].url,/\/common\/consent$/)
      assert.equal(s.invite,"")
    } else {
      await retry
      assert.equal(requests.length,3)
      assert.equal(s.token,"")
    }
    assert.deepEqual(nav,[])
    if (outcome !== "unload") events.unload()
  }
})

test("错包首帧和登录拒绝后只显示中性标志，正确本园包保留园标、名称与边饰", async t => {
  t.after(() => { runtime.appId = app.app_id })
  runtime.appId = app.peer_app_id
  const root = mountRoot(session.teacherSession)
  root.launch({path:"pages/auth/login"})
  const {events,page,nodes} = mountLogin()
  const logo = () => nodes(node => node.type === "image")[0]?.props
  const name = () => nodes(node => node.props?.class === "school-name")[0]?.children
  assert.equal(logo().src,"/static/logo.png")
  assert.equal(name(),"幼儿园老师端")
  await events.load()
  assert.equal(page.stage.value,"wrongApp")
  assert.equal(logo().src,"/static/logo.png")
  assert.equal(name(),"幼儿园老师端")
  assert.notEqual(logo().style.borderColor,app.color)
  assert.equal(requests.length,0)
  assert.deepEqual(nav,[])
  events.unload()
  runtime.appId = app.app_id
  const correct = mountLogin()
  const image = correct.nodes(node => node.type === "image")[0]
  assert.equal(image.props.src,app.logo)
  assert.equal(image.props.style.borderColor,app.color)
  assert.equal(correct.nodes(node => node.props?.class === "school-name")[0].children,app.name)
  correct.events.unload()
})

test("共享根组件保持原启动，专属匿名入口独立运行完整 Vue 登录页和真实请求封装", async()=>{
  const shared=mountRoot(null)
  assert.equal(shared.shared,true)
  assert.equal(shared.launch,undefined)
  const {teacherSession:s}=session
  s.accept(login())
  s.consent("v2")
  const root=mountRoot(s)
  assert.equal(root.shared,undefined)
  const anonymous={path:"pages/auth/login",query:{id:"81"}}
  const menus=[]
  const opened=[]
  globalThis.wx.hideShareMenu=options=>menus.push(options.menus)
  globalThis.wx.navigateToMiniProgram=options=>{opened.push(options);options.success()}
  globalThis.uni.login=()=>assert.fail("unexpected login")
  root.launch(anonymous)
  await root.show(anonymous)
  root.mixin.onShow()
  assert.deepEqual(menus,[["shareAppMessage","shareTimeline"]])
  const {events,page}=mountLogin()
  await events.load()
  assert.equal(s.token,"")
  assert.equal(page.stage.value,"relay")
  assert.equal(page.buttonLabel.value,"打开本园家长端")
  assert.equal(requests.length,0)
  const pending=page.handleWxLogin()
  await tick()
  assert.equal(requests.length,1)
  assert.equal(requests[0].header.Authorization,undefined)
  assert.deepEqual(requests[0].data,s.identity())
  requests[0].success({statusCode:200,data:{code:0,data:{parent_app_id:app.peer_app_id}}})
  await pending
  assert.deepEqual(opened.map(o=>o.path),["/pages/tasks/detail?id=81"])
  assert.equal(nav.length,0)
  assert.equal(storage.size,0)
  events.unload()
})

test("匿名中转被拒绝后留在本园入口，仅主动重试时重新核对目标，迟到拒绝不覆盖新入口", async t => {
  const s = session.teacherSession
  s.begin({path:"pages/auth/login",query:{id:"81"}})
  const original = wx.navigateToMiniProgram
  t.after(() => { wx.navigateToMiniProgram = original })
  const opened = []
  wx.navigateToMiniProgram = options => {
    opened.push([options.appId, options.path])
    if (opened.length === 2) s.begin({path:"pages/messages/index"})
    return Promise.reject(new Error("navigateToMiniProgram:fail synthetic"))
  }
  const {events,page} = mountLogin()
  await events.load()
  for (let i = 0; i < 2; i++) {
    const pending = page.handleWxLogin()
    await tick()
    assert.equal(requests.length, i + 1)
    assert.equal(requests[i].header.Authorization, undefined)
    requests[i].success({statusCode:200,data:{code:0,data:{parent_app_id:app.peer_app_id}}})
    await pending
    assert.equal(page.submitting.value,false)
    if (i === 0) {
      assert.equal(page.stage.value,"relay")
      assert.equal(page.loginError.value.title,"本园家长端暂不可用")
      assert.doesNotMatch(JSON.stringify(page.loginError.value),/synthetic/)
    }
  }
  assert.equal(page.loginError.value,null)
  assert.deepEqual(opened,Array(2).fill([app.peer_app_id,"/pages/tasks/detail?id=81"]))
  assert.equal(s.token,"")
  assert.deepEqual(nav,[])
  events.unload()
})

test("专属任务落地拒绝可主动重试，切换入口后忽略旧跳转失败", async t => {
  const s = session.teacherSession
  s.begin({path:"pages/tasks/detail",query:{id:"8"}})
  s.accept(login())
  const original = uni.reLaunch
  t.after(() => { uni.reLaunch = original })
  let late
  uni.reLaunch = options => {
    nav.push(options.url)
    if (nav.length === 1) return Promise.reject(new Error("reLaunch:fail synthetic"))
    late = options.fail
  }
  const {events,page} = mountLogin()
  const respond = async pending => {
    await tick()
    requests.at(-1).success({statusCode:200,data:{code:0,data:{policy_version:"v2",consented:true}}})
    await pending
    await tick()
  }
  await respond(events.load())
  assert.equal(page.stage.value,"login")
  assert.equal(page.loginError.value.title,"页面未打开")
  assert.doesNotMatch(JSON.stringify(page.loginError.value),/synthetic/)
  assert.equal(nav.length,1)
  page.agreed.value = true
  await respond(page.handleWxLogin())
  assert.deepEqual(nav,Array(2).fill("/pages/tasks/detail?id=8"))
  s.begin({path:"pages/messages/index"})
  late()
  assert.equal(page.loginError.value,null)
  assert.equal(s.entry.url,"/pages/messages/index")
  events.unload()
})

test("同一页面未授权或首次登录失效时停留在可恢复状态，不循环重试", async()=>{
  globalThis.uni.login=o=>o.success({code:"demo"})
  requests.length=0
  const root=mountRoot(session.teacherSession)
  root.launch({path:"pages/auth/login"})
  const {events,page}=mountLogin()
  const p=events.load()
  await tick()
  requests[0].success({statusCode:401,data:{code:40100}})
  await p
  assert.equal(page.stage.value,"login")
  assert.equal(page.submitting.value,false)
  assert.equal(page.agreed.value,false)
  await page.handleWxLogin()
  await tick()
  assert.equal(requests.length,1)
  assert.equal(nav.length,0)
  events.unload()
})
