import test from "node:test"
import assert from "node:assert/strict"
import {createTeacherSession} from "../src/utils/dedicatedSession.mjs"
import {resolveTeacherPreview} from "../src/utils/dedicatedPreview.mjs"
import {app,login} from "./helpers/dedicated.mjs"

const s=createTeacherSession(app,()=>({appId:app.app_id,envVersion:"trial"}))
const fresh="https://example.invalid/fresh.jpg"
const row={id:23,media_file_id:46,media_url:fresh,version:2}
test.beforeEach(()=>{s.clear();s.accept(login());s.consent("v2")})

test("通知附件仅使用同一通知内的最新签名，过期或删除的附件不能回落旧地址",async()=>{
  const file={id:8,file_url:"old"}
  const args={kind:"notice",objectId:5,row:file}
  const refresh=data=>resolveTeacherPreview(s,args,async()=>({data}))
  assert.equal(await refresh({id:5,attachments:[{id:8,file_url:fresh}]}),fresh)
  for (const data of [{id:6,attachments:[{id:8,file_url:fresh}]},{id:5,attachments:[]},
    {id:5,attachments:[{id:8,file_url:"http://example.invalid/bad"}]}]) await assert.rejects(refresh(data))
})

test("任务图片只跟随同一提交、版本、附件与历史记录，不接收撤回、换图或错任务响应",async()=>{
  const args={kind:"task",objectId:9,row:{...row,media_url:"old"}}
  const refresh=(value,id=9)=>resolveTeacherPreview(s,args,async()=>({data:{task:{id},checkins:{list:[value]}}}))
  assert.equal(await refresh(row),fresh)
  await assert.rejects(refresh(row,10))
  for (const change of [{id:33},{media_file_id:47},{version:3},{withdrawn_at:"deleted"}]) {
    await assert.rejects(refresh({...row,...change}))
  }
  const history={...args,kind:"history",checkinId:6}
  assert.equal(await resolveTeacherPreview(s,history,async()=>({data:{items:[{...row,check_in_id:6}]}})),fresh)
  await assert.rejects(resolveTeacherPreview(s,history,async()=>({data:{items:[{...row,check_in_id:8}]}})))
})

test("切换后到达的预览响应不能打开",async()=>{
  const args={kind:"notice",objectId:5,row:{id:8}}
  await assert.rejects(resolveTeacherPreview(s,args,async()=>{
    s.clear()
    return {data:{id:5,attachments:[{id:8,file_url:fresh}]}}
  }),{code:"SESSION_CHANGED"})
})
