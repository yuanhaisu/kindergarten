import test from "node:test"
import assert from "node:assert/strict"
import {app,install,login,setupPage} from "./helpers/dedicated.mjs"
import {homeInviteRow} from "../src/utils/teacher-home.mjs"
import {createTeacherLifecycle} from "../src/utils/dedicatedLifecycle.mjs"
const {hooks,nav,requests}=install()
const {teacherSession:s}=await import("../src/utils/dedicatedSession.mjs")
const {requestWithAuth}=await import("../src/api/http.js")
const {pickImages}=await import("../src/utils/media.js")
const {createMediaErrorHandler}=await import("../src/utils/mediaRefresh.js")
hooks.deregister()
const ready=()=>{s.clear();s.accept(login());s.consent("v2")}
test.beforeEach(()=>{
  ready()
  requests.length=nav.length=0
  globalThis.uni.navigateTo=o=>nav.push(o.url)
})

test("本园老师只可查本班绑定情况，不能复制学号，通知提醒留在本园回执",async()=>{
  let share
  globalThis.uni.setClipboardData=()=>assert.fail("student number")
  const home=setupPage("index/index",{
    school:app,teacherSession:s,watchModuleBoundary:()=>({}),entitlementModuleCodes:()=>[],homeTodoKey:()=>1,homeInviteRow,
    onShow(){},onPullDownRefresh(){},onShareAppMessage:handler=>{share=handler}
  },"copyStudentNo,roster,rosterRows,todoActionLabel,handleTodoAction,overview")
  home.overview.value={class_name:"PRIVATE"}
  home.roster.value=[{ id:7,name:"demo",student_no:"PRIVATE",bound_parent_count:1,primary_parent:{name:"PRIVATE"} }]
  assert.doesNotMatch(JSON.stringify(home.rosterRows.value),/PRIVATE/)
  home.copyStudentNo({studentNo:"PRIVATE",canCopy:true})
  assert.equal(home.todoActionLabel("share"),"查看回执")
  await home.handleTodoAction({reference_id:3},"share")
  assert.deepEqual(nav,["/pages/notice/index?id=3&tab=unread&from=02"])
  assert.deepEqual(share({from:"button"}),{title:"本园老师端",path:"/pages/auth/login",imageUrl:app.logo})
})

test("我的和全部功能均无切园入口，旧退出请求不清理新登录",async()=>{
  const more=setupPage("more/index",{school:app,hasModule:()=>true},"groups,go")
  assert.doesNotMatch(JSON.stringify(more.groups.value),/kindergartens|切换当前园所/)
  more.go("/pages/kindergartens/index")
  const profile=setupPage("profile/index",{school:app,teacherSession:s,getUser:()=>s.user,getToken:()=>s.token,
    getRefreshToken:()=>s.refreshToken,rawRequest:async()=>ready(),clearAuth:()=>s.clear()
  },"openPage,confirmLogout,kindergartenName")
  assert.equal(profile.kindergartenName.value,app.name)
  profile.openPage("/pages/kindergartens/index")
  await profile.confirmLogout()
  assert.equal(s.bound,true)
  assert.deepEqual(nav,[])
})

test("专属个人页退出后首次跳转失败可回前台重试，迟到失败不影响新登录",async t=>{
  const life=createTeacherLifecycle(s,uni,()=>assert.fail("退出后不再核对资料"))
  await life.show({})
  const attempts=[]
  t.mock.method(uni,"reLaunch",o=>attempts.push(o))
  let logouts=0
  const profile=setupPage("profile/index",{school:app,teacherSession:s,getUser:()=>s.user,getToken:()=>s.token,
    getRefreshToken:()=>s.refreshToken,rawRequest:async()=>{logouts++},clearAuth:()=>s.clear()
  },"confirmLogout")
  await profile.confirmLogout()
  assert.equal(s.token,"")
  attempts[0].fail?.()
  await life.show({})
  assert.deepEqual(attempts.map(o=>o.url),["/pages/auth/login","/pages/auth/login"])
  assert.equal(s.takeAutomatic(),false)
  assert.equal(logouts,1)
  ready()
  attempts[1].fail()
  assert.equal(s.retryAuthRedirect(uni),false)
  assert.equal(s.bound,true)
})

test("共享老师个人页退出继续返回工作台",async()=>{
  const profile=setupPage("profile/index",{school:null,teacherSession:null,getUser:()=>s.user,getToken:()=>s.token,
    getRefreshToken:()=>s.refreshToken,rawRequest:async()=>{},clearAuth:()=>s.clear()
  },"confirmLogout")
  await profile.confirmLogout()
  assert.deepEqual(nav,["/pages/index/index"])
})

test("消息只按当前会话和业务编号进入通知详情，忽略外部路径，不在旧页标记新会话已读",async()=>{
  const calls=[]
  const page=setupPage("messages/index",{teacherSession:s,markTeacherMessageRead:async(id,type)=>calls.push({id,type})},"openMessage")
  page.openMessage({id:14,type:"notice",action_path:"/pages/kindergartens/index"})
  page.openMessage({id:-1,type:"notice"})
  ready()
  page.openMessage({id:15,type:"notice"})
  assert.deepEqual(calls,[{id:14,type:"notice"}])
  assert.deepEqual(nav,["/pages/notice/index?id=14&view=detail"])
})

test("不把错编号通知、任务或错园的业务响应交给页面",async()=>{
  for(const [url,data] of [["/teacher/notices/3",{id:4}],["/teacher/tasks/3/detail",{task:{id:4}}],
    ["/teacher/messages",{kindergarten_id:99,list:[]}]]){
    const p=requestWithAuth({url})
    requests.at(-1).success({statusCode:200,data:{code:0,data}})
    await assert.rejects(p,{code:"INVALID_SCOPE"})
  }
})

test("换人后选图结果及旧签名的刷新失效",async()=>{
  let pending
  let loads=0
  globalThis.uni.chooseImage=o=>{pending=o}
  const files=pickImages()
  const reload=createMediaErrorHandler(async()=>{loads++},0)
  ready()
  pending.success({tempFilePaths:["private.jpg"]})
  assert.deepEqual(await files,[])
  await reload()
  assert.equal(loads,0)
})
