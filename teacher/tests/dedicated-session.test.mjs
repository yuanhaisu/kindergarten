import test from "node:test"
import assert from "node:assert/strict"
import { createTeacherSession, parseTeacherEntry } from "../src/utils/dedicatedSession.mjs"

const app = { environment: "staging", app_id: "wx0000000000000051", peer_app_id: "wx0000000000000052",
  kindergarten_id: 9, role: "teacher", release_version: "1.0" }
const account = { envVersion: "trial", appId: app.app_id, version: "" }
const invite = "0123456789abcdef"
const loggedIn = (roles = [{ role:"teacher", kindergarten_id: 9 }]) => ({
  token:"demo", refresh_token:"demo", current_policy_version:"v2", user:{ id:1, roles }
})

test("本包只能使用当前微信老师应用，正式版还需匹配真实版本", () => {
  const identity = { app_id:app.app_id, kindergarten_id:9, release_version:"1.0" }
  for (const envVersion of ["develop","trial"]) {
    assert.deepEqual(createTeacherSession(app, () => ({ ...account, envVersion })).identity(), identity)
  }
  const prod = {...app, environment:"production"}
  assert.deepEqual(createTeacherSession(prod, () => ({ ...account, envVersion:"release",version:"1.0" })).identity(), identity)
  for (const [spec, runtime] of [
    [app, { appId:app.peer_app_id }], [app,{ version:"9" }], [app,{envVersion:"release"}],
    [prod,{}], [prod,{envVersion:"release"}], [prod,{envVersion:"release",version:"2"}],
    [{ ...app, role:"parent" },{}], [{ ...app, peer_app_id:app.app_id },{}]
  ]) assert.throws(() => createTeacherSession(spec, () => ({ ...account,...runtime })).identity(), {code:"INVALID_APP"})
  assert.throws(() => createTeacherSession(app, () => {throw new Error("unsupported")}).identity(),{code:"INVALID_APP"})
})

test("待绑定、园所角色、同意、缓存和迟到请求以当前会话分开", () => {
  const s = createTeacherSession(app, () => account)
  s.begin({query:{invite_code:invite}})
  assert.equal(s.invite, invite)
  s.accept(loggedIn(null))
  assert.equal(s.bound,false)
  assert.throws(() => s.requireReady())
  assert.throws(() => s.accept(loggedIn([{role:"parent",kindergarten_id:9}]),true))
  assert.throws(() => s.accept(loggedIn([{role:"teacher",kindergarten_id:8}]),true))
  assert.throws(() => s.accept(loggedIn([]),true))
  s.consent("v2")
  assert.throws(() => s.requireReady())
  const prior = s.version
  s.accept(loggedIn(),true)
  assert.equal(s.invite,"")
  assert.equal(s.bound,true)
  assert.throws(() => s.requireReady())
  assert.throws(() => s.consent("v1"))
  s.consent("v2")
  s.requireReady()
  assert.throws(() => s.requireReady(prior),{code:"SESSION_CHANGED"})
  const active = s.version
  s.cache.setStorageSync("image","signed")
  s.begin({path:"pages/auth/login",query:{id:"35"}})
  assert.equal(s.user, null)
  assert.equal(s.token,"")
  assert.equal(s.cache.getStorageSync("image"),undefined)
  assert.throws(() => s.requireReady(active),{code:"SESSION_CHANGED"})
  assert.throws(() => s.accept(loggedIn()))
  assert.equal(s.entry.taskId,35)
})

test("邀请、老师通知/消息与匿名任务分开，匿名只接收原始任务编号", () => {
  const entry = (path,query) => parseTeacherEntry({path:"pages/"+path, query})
  assert.equal(entry("auth/login",{id:"35"}).taskId,35)
  assert.equal(entry("index/index",{scene:"invite_code%3D"+invite}).invite,invite)
  assert.equal(entry("auth/login",{invite_code:invite}).invite,invite)
  assert.equal(entry("notice/index",{id:"3"}).url,"/pages/notice/index?id=3&view=detail")
  assert.equal(entry("messages/index",{}).url,"/pages/messages/index")
  assert.equal(entry("leave/index",{}).url,"/pages/leave/index")
  assert.equal(entry("tasks/detail",{id:"3"}).url,"/pages/tasks/detail?id=3")
  for (const query of [{ id:"03" },{ id:"3",invite_code:invite },{ id:"3",student_id:"2" },
    { id:"1#2" },{ id:"3",from:"share" },{ scene:"invite_code%3D"+invite+"%26t%3D8" },
    { scene:"%E1" },{invite_code:"bad"},{ kindergarten_id:"1" },{id:"99999999999999999999"}]) {
    assert.equal(entry("auth/login",query).invalid,true)
  }
  assert.equal(entry("tasks/detail",{id:"3",from:"share"}).invalid,true)
  assert.equal(entry("kindergartens/index",{}).invalid,true)
  assert.equal(entry("notice/index",{id:"3",tab:"unread"}).invalid,true)
})
