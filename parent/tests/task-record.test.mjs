import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

import {
  buildNewCheckinPayload,
  buildVersionedPayload,
  canResubmitCheckin,
  isRecordTask,
  submissionMode,
  submissionError,
  taskStatus
} from "../src/utils/taskRecord.mjs"

const recordTask = {
  recognition_ritual: "sticker",
  allow_public: false,
  star_scope: "task",
  star_goal: 0
}

test("只有精确记录型谓词的任务进入 C5 家长页面", () => {
  assert.equal(isRecordTask(recordTask), true)
  assert.equal(isRecordTask({ ...recordTask, allow_public: true }), false)
  assert.equal(isRecordTask({ ...recordTask, recognition_ritual: "voice" }), false)
  assert.equal(isRecordTask({ ...recordTask, recognition_ritual: "class_star" }), false)
  assert.equal(isRecordTask({ ...recordTask, star_scope: "class" }), false)
  assert.equal(isRecordTask({ ...recordTask, star_goal: 1 }), false)
  assert.equal(isRecordTask(null), false)
})

const TODAY = "2026-12-04"
const baseTask = {
  ...recordTask,
  id: 1,
  status: 1,
  start_date: "2026-12-01",
  end_date: "2026-12-10",
  frequency: "daily",
  allow_late_submission: false,
  submitted_current_period: false,
  responded: false,
  current_checkin: null
}

test("任务状态覆盖提交、回应、结束、撤回与补交", () => {
  const cases = [
    [baseTask, "待提交", "todo"],
    [{ ...baseTask, submitted_current_period: true }, "等老师看到", "wait"],
    [{ ...baseTask, submitted_current_period: true, responded: true }, "老师已回应", "reply"],
    [{ ...baseTask, status: 0 }, "已结束·未提交", "ended"],
    [{ ...baseTask, status: 0, submitted_current_period: true }, "已结束·未回应", "ended"],
    [{ ...baseTask, status: 0, submitted_current_period: true, responded: true }, "已结束·已回应", "ended"],
    [{ ...baseTask, current_checkin: { withdrawn: true } }, "已撤回", "withdrawn"],
    [{ ...baseTask, current_checkin: { date: "2026-12-03", withdrawn: true } }, "待提交", "todo"],
    [{ ...baseTask, start_date: "2026-12-05" }, "未开始", "muted"],
    [{ ...baseTask, end_date: "2026-12-03", allow_late_submission: true }, "可补交", "late"],
    [{
      ...baseTask,
      end_date: "2026-12-03",
      allow_late_submission: true,
      submitted_current_period: true,
      current_checkin: { date: "2026-12-04", withdrawn: false }
    }, "已补交·等老师看到", "late"],
    [{
      ...baseTask,
      end_date: "2026-12-03",
      allow_late_submission: true,
      submitted_current_period: true,
      responded: true,
      current_checkin: { date: "2026-12-04", withdrawn: false }
    }, "已补交·已回应", "reply"]
  ]

  for (const [task, label, tone] of cases) {
    assert.deepEqual(taskStatus(task, TODAY), { label, tone })
  }
})

test("同周期重交只复用原提交，跨周期回落普通提交", () => {
  const withdrawn = { date: "2026-12-04", withdrawn: true, version: 2 }
  const daily = { ...baseTask, current_checkin: withdrawn }
  assert.equal(canResubmitCheckin(daily, TODAY), true)
  assert.equal(canResubmitCheckin({ ...daily, current_checkin: { ...withdrawn, date: "2026-12-03" } }, TODAY), false)
  assert.equal(canResubmitCheckin({ ...daily, status: 0 }, TODAY), false)
  assert.equal(canResubmitCheckin({ ...daily, start_date: "2026-12-05" }, TODAY), false)
  assert.equal(canResubmitCheckin({ ...daily, recognition_ritual: "voice" }, TODAY), false)

  const weekly = { ...baseTask, frequency: "weekly", current_checkin: { ...withdrawn, date: "2026-11-29" } }
  assert.equal(canResubmitCheckin(weekly, TODAY), true)
  assert.equal(canResubmitCheckin({ ...weekly, current_checkin: { ...withdrawn, date: "2026-11-27" } }, TODAY), false)

  const once = { ...baseTask, frequency: "once", current_checkin: { ...withdrawn, date: "2026-12-02" } }
  assert.equal(canResubmitCheckin(once, TODAY), true)
  assert.equal(canResubmitCheckin({ ...once, allow_late_submission: true, end_date: "2026-12-03" }, TODAY), true)
})

test("详情写模式区分普通提交、补交、修改与同周期重交", () => {
  assert.equal(submissionMode(baseTask, TODAY), "new")
  assert.equal(submissionMode({ ...baseTask, end_date: "2026-12-03", allow_late_submission: true }, TODAY), "late")
  assert.equal(submissionMode({
    ...baseTask,
    submitted_current_period: true,
    current_checkin: { withdrawn: false, version: 1 }
  }, TODAY), "modify")
  assert.equal(submissionMode({
    ...baseTask,
    current_checkin: { date: "2026-12-04", withdrawn: true, version: 2 }
  }, TODAY), "resubmit")
  assert.equal(submissionMode({
    ...baseTask,
    current_checkin: { date: "2026-12-03", withdrawn: true, version: 2 }
  }, TODAY), "new")
  assert.equal(submissionMode({ ...baseTask, status: 0 }, TODAY), null)
})

test("提交校验要求文字或图片至少一项，文字最多 200 字", () => {
  assert.equal(submissionError({ content: "  ", mediaFileId: 0 }), "写一句或添加一张照片后再提交")
  assert.equal(submissionError({ content: "字".repeat(201), mediaFileId: 0 }), "文字最多 200 字")
  assert.equal(submissionError({ content: "字".repeat(200), mediaFileId: 0 }), "")
  assert.equal(submissionError({ content: "", mediaFileId: 12 }), "")
  assert.equal(submissionError({ content: "记录", mediaFileId: -1 }), "照片参数无效")
})

test("版本写载荷正确表达媒体保留、清空、替换与版本号", () => {
  assert.deepEqual(buildNewCheckinPayload({ content: " 记录 ", mediaFileId: 0 }), { content: "记录" })
  assert.deepEqual(buildNewCheckinPayload({ content: "", mediaFileId: 12 }), { content: "", media_file_id: 12 })

  assert.deepEqual(buildVersionedPayload({
    content: "记录",
    mediaFileId: 12,
    originalMediaFileId: 12,
    mediaChanged: false,
    version: 2
  }), { content: "记录", version: 2 })

  assert.deepEqual(buildVersionedPayload({
    content: "记录",
    mediaFileId: 0,
    originalMediaFileId: 12,
    mediaChanged: true,
    version: 2
  }), { content: "记录", media_file_id: 0, version: 2 })

  assert.deepEqual(buildVersionedPayload({
    content: "记录",
    mediaFileId: 13,
    originalMediaFileId: 12,
    mediaChanged: true,
    version: 2
  }), { content: "记录", media_file_id: 13, version: 2 })

  assert.throws(() => buildVersionedPayload({ content: "记录", version: 0 }), /版本/)
})

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")

test("家长任务 API 封装覆盖 C5 修改、撤回、重交与分页历史", () => {
  const source = readFileSync(join(ROOT, "src/api/parent-task.js"), "utf8")
  assert.match(source, /export function updateCheckin\(/)
  assert.match(source, /export function withdrawCheckin\(/)
  assert.match(source, /export function resubmitCheckin\(/)
  assert.match(source, /export function fetchCheckinRevisions\(/)
  assert.match(source, /method: "PUT"/)
  assert.match(source, /method: "DELETE"/)
  assert.match(source, /\/resubmit\?student_id=/)
  assert.match(source, /\/parent\/tasks\/checkins\/\$\{[^}]+\}\/history/)
  assert.match(source, /data: \{ \.\.\.params, student_id: Number\(studentId\) \|\| 0 \}/)
})

test("A 页面不暴露禁用能力、旧入口或未实现阅读承诺", () => {
  for (const file of ["src/pages/tasks/index.vue", "src/pages/tasks/detail.vue"]) {
    const source = readFileSync(join(ROOT, file), "utf8")
    assert.doesNotMatch(source, /班级墙|星星|积分|公开|草稿|语音|任务墙|老师已阅|一键完成|打卡/)
    assert.doesNotMatch(source, /fetchPublicWall|requestPublicCheckin|cancelPublicCheckin|reactResponse|starJar|playVoice/)
  }
  const detail = readFileSync(join(ROOT, "src/pages/tasks/detail.vue"), "utf8")
  assert.match(detail, /maxlength="200"/)
  assert.match(detail, /老师会看到/)
})
