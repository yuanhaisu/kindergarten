import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

import {
  buildNewCheckinPayload,
  buildVersionedPayload,
  businessDateFromTask,
  canResubmitCheckin,
  childLabelFromOverview,
  createTaskBindReturnRefresh,
  createTaskRequestGuard,
  currentTaskResponses,
  emptyTaskForm,
  historyResponse,
  historySupplements,
  isRecordTask,
  isTaskImageMedia,
  resolveTaskForm,
  responseTeacherName,
  submissionMode,
  submissionError,
  submissionTimestamp,
  taskDetailDisplayState,
  taskDetailLoadErrorDecision,
  taskListDisplayState,
  taskWaitingHelper,
  shouldShowHistory,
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

test("绑定孩子返回后只消费一次详情刷新机会", () => {
  const refresh = createTaskBindReturnRefresh()
  assert.equal(refresh.consume(7), false)
  refresh.mark()
  assert.equal(refresh.consume(0), false)
  assert.equal(refresh.consume(7), true)
  assert.equal(refresh.consume(7), false)
})

test("任务状态覆盖提交、回应、结束、撤回与补交", () => {
  const cases = [
    [baseTask, "待提交", "todo"],
    [{ ...baseTask, submitted_current_period: true }, "等老师看到", "wait"],
    [{ ...baseTask, submitted_current_period: true, responded: true }, "老师已回应", "reply"],
    [{ ...baseTask, status: 0 }, "已结束·未提交", "ended"],
    [{ ...baseTask, status: 0, current_checkin: { date: "2026-12-02", withdrawn: true, version: 2 } }, "已结束·未提交", "ended"],
    [{ ...baseTask, status: 0, submitted_current_period: true }, "已结束·老师未回应", "ended"],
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

test("截止后重交按真实版本历史识别补交，不依赖保留的首次日期", () => {
  const lateResubmitted = {
    ...baseTask,
    frequency: "once",
    end_date: "2026-12-03",
    allow_late_submission: true,
    submitted_current_period: true,
    current_checkin: {
      date: "2026-12-02",
      updated_at: "2026-12-04T03:00:00+08:00",
      version: 3,
      withdrawn: false
    },
    history_summary: [{
      version: 3,
      event_type: "resubmitted",
      event_at: "2026-12-04T03:00:00+08:00"
    }]
  }
  assert.deepEqual(taskStatus(lateResubmitted, TODAY), { label: "已补交·等老师看到", tone: "late" })
  assert.deepEqual(taskStatus({ ...lateResubmitted, responded: true }, TODAY), { label: "已补交·已回应", tone: "reply" })

  const { history_summary: _history, ...listShape } = lateResubmitted
  assert.deepEqual(taskStatus(listShape, TODAY), { label: "已补交·等老师看到", tone: "late" })
  assert.deepEqual(taskStatus({
    ...listShape,
    end_date: "2026-12-05",
    current_checkin: { ...listShape.current_checkin, updated_at: "2026-12-04T03:00:00+08:00" }
  }, TODAY), { label: "等老师看到", tone: "wait" })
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
  assert.equal(submissionMode({
    ...baseTask,
    end_date: "2026-12-03",
    allow_late_submission: true,
    current_checkin: { date: "2026-12-02", withdrawn: true, version: 2 }
  }, TODAY), "late")
  assert.equal(submissionMode({ ...baseTask, status: 0 }, TODAY), null)
})

test("管理端结束是补交与改撤的最终边界", () => {
  const endedByAdmin = {
    ...baseTask,
    status: 0,
    end_date: "2026-12-03",
    allow_late_submission: true,
    submitted_current_period: true,
    current_checkin: { date: "2026-12-04", withdrawn: false, version: 1 }
  }
  assert.equal(submissionMode(endedByAdmin, TODAY), null)
  assert.equal(canResubmitCheckin({ ...endedByAdmin, current_checkin: { date: TODAY, withdrawn: true, version: 2 } }, TODAY), false)
  assert.deepEqual(taskStatus(endedByAdmin, TODAY), { label: "已结束·老师未回应", tone: "ended" })
})

test("提交时间始终使用首次提交时间而非最近修改时间", () => {
  const checkin = {
    date: "2026-12-01",
    created_at: "2026-12-01T00:40:00Z",
    updated_at: "2026-12-06T01:05:00Z"
  }
  assert.equal(submissionTimestamp(checkin), "2026-12-01T00:40:00Z")
  assert.equal(submissionTimestamp({ created_at: "", updated_at: "2026-12-06T01:05:00Z" }), "")
  assert.equal(submissionTimestamp(null), "")
})

test("切孩子失败后重试不复用上一个孩子的表单与媒体", () => {
  const formA = {
    formContent: "孩子 A 的文字",
    formMediaId: 11,
    formMediaPreview: "https://cdn.example.com/a.jpg",
    originalMediaId: 11,
    mediaChanged: false,
    formError: ""
  }
  assert.deepEqual(emptyTaskForm(), {
    formContent: "",
    formMediaId: 0,
    formMediaPreview: "",
    originalMediaId: 0,
    mediaChanged: false,
    formError: ""
  })

  const taskB = {
    ...baseTask,
    submitted_current_period: true,
    current_checkin: {
      id: 20,
      content: "孩子 B 的文字",
      media_file_id: 22,
      media_url: "https://cdn.example.com/b.jpg",
      version: 1
    }
  }
  const next = resolveTaskForm({
    form: formA,
    task: taskB,
    mode: "modify",
    previousSid: 1,
    nextSid: 2,
    preserveForm: true
  })
  assert.equal(next.formContent, "孩子 B 的文字")
  assert.equal(next.formMediaId, 22)
  assert.equal(next.formMediaPreview, "https://cdn.example.com/b.jpg")
  assert.equal(next.originalMediaId, 22)
  assert.equal(next.mediaChanged, false)

  assert.deepEqual(resolveTaskForm({
    form: next,
    task: taskB,
    mode: "modify",
    previousSid: 2,
    nextSid: 2,
    preserveForm: true
  }), next)
})

test("legacy 音频不渲染为图片，也不预填到重交表单", () => {
  const audio = {
    media_file_id: 31,
    media_url: "https://cdn.example.com/uploads/task/2026/12/legacy.mp3?sign=abc"
  }
  const image = {
    media_file_id: 32,
    media_url: "https://cdn.example.com/uploads/task/2026/12/photo.jpeg?sign=abc"
  }
  assert.equal(isTaskImageMedia(audio), false)
  assert.equal(isTaskImageMedia(image), true)
  assert.equal(isTaskImageMedia({ ...audio, file_type: "audio" }), false)
  assert.equal(isTaskImageMedia({ ...image, file_type: "image" }), true)

  const form = resolveTaskForm({
    form: emptyTaskForm(),
    task: {
      ...baseTask,
      current_checkin: { id: 30, content: "保留文字", version: 2, withdrawn: true, ...audio }
    },
    mode: "resubmit",
    previousSid: 1,
    nextSid: 1,
    preserveForm: false
  })
  assert.equal(form.formContent, "保留文字")
  assert.equal(form.formMediaId, 0)
  assert.equal(form.formMediaPreview, "")
  assert.equal(form.originalMediaId, 0)
  assert.equal(form.mediaChanged, true)
  assert.deepEqual(buildVersionedPayload({
    content: form.formContent,
    mediaFileId: form.formMediaId,
    mediaChanged: form.mediaChanged,
    version: 2
  }), { content: "保留文字", media_file_id: 0, version: 2 })
})

test("旧周期回应即使晚于当前版本创建，也不能冒充当前回应", () => {
  const oldResponse = { id: 10, ritual: "sticker", created_at: "2026-12-01T01:00:00Z" }
  const currentResponse = { id: 12, ritual: "sticker", created_at: "2026-12-04T01:05:00Z", supplements: [] }
  const lateOldResponse = { id: 11, ritual: "sticker", created_at: "2026-12-04T01:10:00Z", supplements: [] }
  const waitingTask = {
    ...baseTask,
    submitted_current_period: true,
    responded: false,
    current_checkin: {
      id: 20,
      date: "2026-12-04",
      created_at: "2026-12-04T01:00:00Z",
      updated_at: "2026-12-04T01:00:00Z",
      version: 2,
      response_id: 0
    }
  }
  assert.deepEqual(currentTaskResponses(waitingTask, [oldResponse]), [])
  assert.equal(shouldShowHistory(2, waitingTask), true)

  const respondedTask = { ...waitingTask, responded: true, current_checkin: { ...waitingTask.current_checkin, response_id: 12 } }
  assert.deepEqual(currentTaskResponses(respondedTask, [oldResponse, currentResponse, lateOldResponse]), [currentResponse])
  assert.equal(shouldShowHistory(2, respondedTask), false)
  assert.equal(shouldShowHistory(1, respondedTask), false)
})

test("当前回应只按 response_id 归属，升级前 updated_at 偏斜仍显示且缺失归属失败关闭", () => {
  const currentResponse = { id: 12, ritual: "sticker", created_at: "2026-12-04T01:05:00Z", supplements: [] }
  const task = {
    ...baseTask,
    submitted_current_period: true,
    responded: true,
    history_summary: [{ version: 2, response_id: 12, response_snapshot: { id: 12 } }],
    current_checkin: {
      id: 20,
      date: "2026-12-04",
      created_at: "2026-12-04T01:00:00Z",
      updated_at: "2026-12-04T02:00:00Z",
      version: 2,
      response_id: 12
    }
  }

  // 旧代码 Update("response_id") 会刷新 updated_at；存量回应创建时间早于该值是合法数据。
  assert.deepEqual(currentTaskResponses(task, [currentResponse]), [currentResponse])
  const { response_id: _responseId, ...checkinWithoutResponseId } = task.current_checkin
  assert.deepEqual(currentTaskResponses({
    ...task,
    current_checkin: checkinWithoutResponseId
  }, [currentResponse]), [])
  assert.deepEqual(currentTaskResponses({
    ...task,
    current_checkin: { ...task.current_checkin, response_id: 0 }
  }, [currentResponse]), [])
  assert.deepEqual(currentTaskResponses({
    ...task,
    current_checkin: { ...task.current_checkin, response_id: 11 }
  }, [currentResponse]), [])
})

test("详情刷新失败只保留同孩子草稿，切孩子或任务消失仍清空", () => {
  const sameChild = {
    keepView: true,
    preserveForm: true,
    hasDetail: true,
    hasChild: true,
    sameChild: true
  }
  assert.deepEqual(taskDetailLoadErrorDecision(sameChild), { preserveForm: true, clearDetail: false })
  assert.deepEqual(taskDetailLoadErrorDecision({ ...sameChild, sameChild: false }), { preserveForm: false, clearDetail: true })
  assert.deepEqual(taskDetailLoadErrorDecision({ ...sameChild, preserveForm: false }), { preserveForm: false, clearDetail: true })
  assert.deepEqual(taskDetailLoadErrorDecision({ ...sameChild, missing: true }), { preserveForm: false, clearDetail: true })
  assert.deepEqual(taskDetailLoadErrorDecision({ ...sameChild, unbound: true }), { preserveForm: false, clearDetail: true })
})

test("历史回应保留贴纸-only 快照与贴纸补充", () => {
  const response = { id: 10, ritual: "sticker", sticker_key: "star", content: "" }
  const supplement = { id: 12, ritual: "sticker", sticker_key: "flower", content: "" }
  const row = {
    response_snapshot: response,
    supplements_snapshot: [supplement, { id: 13, ritual: "voice", content: "旧语音" }]
  }
  assert.deepEqual(historyResponse(row), response)
  assert.deepEqual(historySupplements(row), [supplement])
  assert.equal(historyResponse({ response_snapshot: { ritual: "voice" } }), null)
})

test("回应老师缺失时不借用任务创建者姓名", () => {
  assert.equal(responseTeacherName({ teacher: { nickname: "" } }), "老师")
  assert.equal(responseTeacherName({ teacher: { nickname: " 王老师 " } }), "王老师")
  assert.equal(responseTeacherName({ teacher: null }), "老师")
})

test("概览缺失或孩子不匹配时清空旧孩子标签", () => {
  const overview = { current_student: { id: 2, name: "朵朵", class_name: "小二班" } }
  assert.equal(childLabelFromOverview(overview, 2), "朵朵 · 小二班")
  assert.equal(childLabelFromOverview(overview, 1), "当前孩子")
  assert.equal(childLabelFromOverview(null, 2), "当前孩子")
  assert.equal(childLabelFromOverview({ current_student: { id: 2, name: "", class_name: "" } }, 2), "当前孩子")
})

test("业务日期优先取任务快照服务端日期，概览仅作旧服务端兜底", () => {
  const overview = { date: "2026-12-04" }
  assert.equal(businessDateFromTask(overview, { business_date: "2026-12-05" }), "2026-12-05")
  assert.equal(businessDateFromTask(overview, {}), "2026-12-04")
  assert.equal(businessDateFromTask(null, {}), "")
  assert.equal(businessDateFromTask({ date: "invalid" }, { business_date: "2026-13-40" }), "")
})

test("缺少服务端业务日期时不用设备日期推断提交入口", () => {
  assert.equal(submissionMode(baseTask, ""), null)
  assert.equal(canResubmitCheckin({ ...baseTask, current_checkin: { date: TODAY, withdrawn: true } }, ""), false)
  assert.deepEqual(taskStatus(baseTask, ""), { label: "状态暂不可用", tone: "muted" })
  assert.deepEqual(taskStatus({ ...baseTask, submitted_current_period: true }, ""), { label: "等老师看到", tone: "wait" })
})

test("切换孩子使历史、上传、提交、修改、重交与撤回的迟到结果失效", () => {
  const guard = createTaskRequestGuard()
  for (const kind of ["history", "upload", "submit", "modify", "resubmit", "withdraw"]) {
    const stale = guard.start(kind, { studentId: 1, taskId: 7, checkinId: 10 })
    guard.invalidate()
    const fresh = guard.start(kind, { studentId: 2, taskId: 7, checkinId: 20 })
    assert.equal(guard.isCurrent(stale, { studentId: 2, taskId: 7, checkinId: 20 }), false, kind)
    assert.equal(guard.isCurrent(fresh, { studentId: 2, taskId: 7, checkinId: 20 }), true, kind)
  }

  const firstUpload = guard.start("upload", { studentId: 2 })
  const secondUpload = guard.start("upload", { studentId: 2 })
  assert.equal(guard.isCurrent(firstUpload, { studentId: 2 }), false)
  assert.equal(guard.isCurrent(secondUpload, { studentId: 2 }), true)
  assert.equal(guard.isCurrent(secondUpload, { studentId: 1 }), false)

  const mutation = guard.start("submit", { studentId: 2 })
  guard.invalidateKinds(["history", "upload", "media-picker"])
  assert.equal(guard.isCurrent(secondUpload, { studentId: 2 }), false)
  assert.equal(guard.isCurrent(mutation, { studentId: 2 }), true)
  const nextUpload = guard.start("upload", { studentId: 2 })
  assert.equal(guard.isCurrent(nextUpload, { studentId: 2 }), true)
  assert.equal(guard.isCurrent(secondUpload, { studentId: 2 }), false)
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

test("等待说明区分已结束未回应与已补交已回应", () => {
  assert.equal(taskWaitingHelper({ ...baseTask, status: 0, submitted_current_period: true }, TODAY), "任务已结束，你的提交已保留；老师未回应。")
  assert.equal(taskWaitingHelper({ ...baseTask, status: 0, submitted_current_period: true, responded: true }, TODAY), "任务已结束，你的提交和老师的回应都已保留。")
  assert.equal(taskWaitingHelper({
    ...baseTask,
    status: 0,
    submitted_current_period: false,
    responded: false,
    current_checkin: { id: 9, date: "2026-12-03", response_id: 10 }
  }, TODAY), "任务已结束，历史提交和回应都已保留。", "旧周期回应不能让已结束任务误报老师未回应")
  assert.deepEqual(taskStatus({
    ...baseTask,
    status: 0,
    submitted_current_period: false,
    responded: false,
    current_checkin: { id: 9, date: "2026-12-03", response_id: 10 }
  }, TODAY), { label: "已结束·未提交", tone: "ended" })
  assert.equal(taskWaitingHelper({
    ...baseTask,
    end_date: "2026-12-03",
    allow_late_submission: true,
    submitted_current_period: true,
    responded: true,
    can_modify: true,
    can_withdraw: true,
    current_checkin: { date: "2026-12-04", withdrawn: false }
  }, TODAY), "老师的回应已显示。任务允许补交；管理端结束前仍可以修改或撤回。")
  assert.equal(taskWaitingHelper({
    ...baseTask,
    end_date: "2026-12-03",
    allow_late_submission: true,
    submitted_current_period: true,
    can_modify: true,
    can_withdraw: true,
    current_checkin: { date: "2026-12-04", withdrawn: false }
  }, TODAY), "任务允许补交，老师仍可回应；管理端结束前仍可以修改或撤回。")
})

test("详情首次重试期间保持加载态，不渲染任务不存在", () => {
  assert.deepEqual(taskDetailDisplayState({ loading: true, hasDetail: false }), {
    showLoading: true,
    showError: false,
    showContent: false
  })
  assert.deepEqual(taskDetailDisplayState({ loadError: "网络错误", hasDetail: false }), {
    showLoading: false,
    showError: true,
    showContent: false
  })
  assert.deepEqual(taskDetailDisplayState({ retrying: true, hasDetail: false }), {
    showLoading: true,
    showError: false,
    showContent: false
  })
  assert.deepEqual(taskDetailDisplayState({ hasDetail: true }), {
    showLoading: false,
    showError: false,
    showContent: true
  })
})

test("列表错误与首次重试不会互相覆盖或落到空白", () => {
  assert.deepEqual(taskListDisplayState({ loading: true, taskCount: 0 }), {
    showLoading: true,
    showFullError: false,
    showInlineError: false,
    showEmpty: false
  })
  assert.deepEqual(taskListDisplayState({ loadError: "网络错误", taskCount: 0 }), {
    showLoading: false,
    showFullError: true,
    showInlineError: false,
    showEmpty: false
  })
  assert.deepEqual(taskListDisplayState({ retrying: true, hasLoaded: false, taskCount: 0 }), {
    showLoading: true,
    showFullError: false,
    showInlineError: false,
    showEmpty: false
  })
  assert.deepEqual(taskListDisplayState({ loadError: "刷新失败", hasLoaded: true, taskCount: 2 }), {
    showLoading: false,
    showFullError: false,
    showInlineError: true,
    showEmpty: false
  })
  assert.deepEqual(taskListDisplayState({ retrying: true, hasLoaded: true, taskCount: 2 }), {
    showLoading: false,
    showFullError: false,
    showInlineError: true,
    showEmpty: false
  })
  assert.deepEqual(taskListDisplayState({ hasLoaded: true, taskCount: 0 }), {
    showLoading: false,
    showFullError: false,
    showInlineError: false,
    showEmpty: true
  })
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

test("任务页面接线使用首次提交时间、服务端业务日期与请求代际保护", () => {
  const index = readFileSync(join(ROOT, "src/pages/tasks/index.vue"), "utf8")
  const detail = readFileSync(join(ROOT, "src/pages/tasks/detail.vue"), "utf8")
  assert.match(index, /formatClock\(submissionTimestamp\(checkin\)\)/)
  assert.match(detail, /formatRecordTime\(currentCheckin.date, submissionTimestamp\(currentCheckin\)\)/)
  assert.match(index, /businessDateFromTask\(overview, scoped.result.list\?\.data\)/)
  assert.match(detail, /businessDateFromTask\(overview, taskData\)/)
  assert.doesNotMatch(index, /todayKey/)
  assert.doesNotMatch(detail, /todayKey/)
  assert.match(detail, /shouldShowHistory\(historyTotal.value, detail.value\)/)
  assert.match(detail, /currentTaskResponses\(detail.value, detail.value.responses\)/)
  assert.match(detail, /taskWaitingHelper\(detail.value, businessDate.value\)/)
  assert.match(detail, /taskDetailDisplayState\(\{/)
  assert.match(detail, /taskDetailLoadErrorDecision\(\{/)
  assert.match(detail, /preserveForm: Boolean\(detail\.value\.id\) && Boolean\(currentSid\.value\)/)
  assert.match(index, /taskListDisplayState\(\{/)
  assert.match(detail, /createTaskBindReturnRefresh\(\)/)
  assert.match(detail, /onShow\(\(\) => \{[\s\S]*?bindReturnRefresh.consume\(taskId.value\)[\s\S]*?loadData\(taskId.value\)/)
  assert.match(detail, /isTaskImageMedia\(currentCheckin\)/)
  assert.match(detail, /isTaskImageMedia\(row\)/)
  assert.match(detail, /class="detail-child">\{\{ childLabel \}\}/)
  assert.match(detail, /taskSticker\(responses\[0\]\.sticker_key\)/)
  assert.match(detail, /taskSticker\(supplement\.sticker_key\)/)
  assert.match(detail, /taskSticker\(historyResponse\(row\)\.sticker_key\)/)
  assert.doesNotMatch(detail, /stickerGlyph/)
  assert.match(detail, /responseTeacherName\(response\)/)
  assert.match(detail, /async function switchToMessageChild[\s\S]*?invalidateChildRequests\(\)[\s\S]*?await switchStudent/)
  for (const kind of ["history", "upload", "media-picker", "withdraw"]) {
    assert.match(detail, new RegExp(`requestGuard\\.start\\("${kind}"`))
  }
  assert.match(detail, /const kind = activeMode === "modify" \? "modify" : activeMode === "resubmit" \? "resubmit" : "submit"/)
  assert.match(detail, /requestGuard\.start\(kind, \{ studentId: sid, taskId: activeTaskId, checkinId \}\)/)
  assert.doesNotMatch(detail, /mediaSeq/)
})

test("A 页面不暴露禁用能力、旧入口或未实现阅读承诺", () => {
  for (const file of ["src/pages/tasks/index.vue", "src/pages/tasks/detail.vue"]) {
    const source = readFileSync(join(ROOT, file), "utf8")
    assert.doesNotMatch(source, /班级墙|星星|积分|草稿|语音|任务墙|老师已阅|一键完成|打卡|participants|邀请|提醒|选中批量/)
    assert.doesNotMatch(source, /申请公开|公开墙|公开请求|fetchPublicWall|requestPublicCheckin|cancelPublicCheckin|reactResponse|starJar|playVoice/)
  }
  const detail = readFileSync(join(ROOT, "src/pages/tasks/detail.vue"), "utf8")
  assert.match(detail, /maxlength="200"/)
  assert.match(detail, /老师会看到/)
  assert.match(detail, /仅本班老师可见，不会公开/)
})
