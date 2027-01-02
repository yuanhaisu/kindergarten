import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import * as vue from "vue"
import * as healthBatch from "../src/utils/healthBatch.js"
import { loadSfcSetup } from "./helpers/sfc-setup.mjs"

import {
  applyHealthBatchResult,
  buildHealthBatchRequest,
  buildHealthBatchRetry,
  healthBatchCopy,
  listRetryablePickupIds,
  listSymptomWithoutConclusion
} from "../src/utils/healthBatch.js"

const rows = [
  { id: 0, pickup_record_id: 501, student_id: 1, check_status: 0, overall_status: 0 },
  { id: 102, pickup_record_id: 502, student_id: 2, check_status: 1, overall_status: 2 },
  { id: 0, pickup_record_id: 503, student_id: 3, check_status: 0, overall_status: 0 },
  { id: 104, pickup_record_id: 504, student_id: 4, check_status: 2, overall_status: 0 }
]

test("混合结论先核对，取消、弹窗失败和重复点击均不提交", async () => {
  const requests = []
  let decide
  const uni = {
    showModal: () => new Promise(resolve => { decide = resolve })
  }
  const state = loadSfcSetup(new URL("../src/pages/doctor/checkin.vue", import.meta.url), {
    imports: {
      vue,
      "@dcloudio/uni-app": { onLoad() {} },
      "@/utils/login": {},
      "@/utils/dedicatedSession.mjs": {teacherSession:null},
      "@/api/doctor-health": { submitHealthBatch: async body => { requests.push(body); throw Error("模拟失败") } },
      "@/utils/healthBatch": healthBatch,
      "@/utils/time": { todayKey: () => "2026-12-15" },
      "@/components/PageShell.vue": {},
      "@/utils/mediaRefresh": { createMediaErrorHandler: () => () => {} }
    },
    uni
  }).setup()
  state.queue.value = rows.map(row => ({ ...row }))
  state.policy.value = { temperature_required: false }
  state.drafts[501] = { overall_status: 1, remark: "验收模拟" }
  const first = state.submitBatch()
  assert.equal(state.submittingBatch.value, true)
  assert.equal(state.batchCopy.value.title, "请核对晨检结果")
  await state.submitBatch()
  decide({ confirm: false })
  await first
  assert.equal(state.submittingBatch.value, false)
  uni.showModal = async () => { throw Error("弹窗不可用") }
  await state.submitBatch()
  assert.match(state.batchError.value, /尚未提交/)
  assert.equal(requests.length, 0)
  uni.showModal = async () => ({ confirm: true })
  await state.submitBatch()
  assert.equal(requests.length, 1)
  assert.equal(state.batchCopy.value.title, "提交未完成")
  assert.equal(state.batchButtonText.value, "重试提交")
  const retry = state.retryBatch()
  assert.deepEqual(state.submittingIds.value, requests[0].items.map(item => item.pickup_record_id))
  assert.equal(state.batchCopy.value.title, `正在提交 ${requests[0].items.length} 人的晨检记录`)
  assert.equal(state.pendingHint.value, "暂不可编辑")
  await state.retryBatch()
  await retry
  assert.equal(requests.length, 2)
  assert.deepEqual(state.submittingIds.value, [])
})

const base = {
  date: "2026-12-12",
  classId: 3,
  rows,
  drafts: {},
  temperatureRequired: false,
  idempotencyKey: "batch-key-1"
}

test("TC-NEW-HTH-0030 default 全班正常只计划未检项并按 pickup_record_id 去重", () => {
  const { request, invalid } = buildHealthBatchRequest({
    ...base,
    rows: [...rows, rows[0]]
  })
  assert.deepEqual(invalid, [])
  assert.equal(request.items.length, 2)
  assert.deepEqual(request.items.map((item) => item.pickup_record_id), [501, 503])
  assert.ok(request.items.every((item) => item.overall_status === 0))
  assert.equal(request.class_id, 3)
})

test("TC-NEW-HTH-0030 all-normal 不包含已完成异常或已跳过项", () => {
  const { request } = buildHealthBatchRequest(base)
  assert.ok(!request.items.some((item) => item.pickup_record_id === 502))
  assert.ok(!request.items.some((item) => item.pickup_record_id === 504))
})

test("TC-NEW-HTH-0030 exception 使用逐人结论与检查Payload", () => {
  const { request, invalid } = buildHealthBatchRequest({
    ...base,
    drafts: {
      503: {
        overall_status: 1,
        temperature: "37.6",
        throat_status: 2,
        hand_status: 0,
        mouth_status: 0,
        eye_status: 0,
        skin_status: 0,
        is_isolated: true,
        remark: "  喉咙红肿  "
      }
    }
  })
  assert.deepEqual(invalid, [])
  const exception = request.items.find((item) => item.pickup_record_id === 503)
  assert.equal(exception.overall_status, 1)
  assert.equal(exception.temperature, 37.6)
  assert.equal(exception.throat_status, 2)
  assert.equal(exception.is_isolated, true)
  assert.equal(exception.remark, "喉咙红肿")
  assert.equal(request.items.find((item) => item.pickup_record_id === 501).overall_status, 0)
})

test("TC-NEW-HTH-0030 必填体温缺失时阻断整批并定位到人", () => {
  const { request, invalid } = buildHealthBatchRequest({
    ...base,
    temperatureRequired: true,
    drafts: { 503: { temperature: "36.5", overall_status: 0 } }
  })
  assert.equal(request, null)
  assert.deepEqual(invalid, [{ pickupRecordId: 501, message: "请先录入体温" }])
})

test("TC-NEW-HTH-0030 partial-failure 只更新成功项并保留失败项待检", () => {
  const result = {
    results: [
      { pickup_record_id: 501, success: true, overall_status: 0 },
      { pickup_record_id: 503, success: false, error_code: "HEALTH_CHECK_TEMPERATURE_REQUIRED" }
    ],
    failed_pickup_record_ids: [503]
  }
  const next = applyHealthBatchResult(rows, result)
  assert.equal(next.find((row) => row.pickup_record_id === 501).check_status, 1)
  assert.equal(next.find((row) => row.pickup_record_id === 503).check_status, 0)
  assert.equal(next.find((row) => row.pickup_record_id === 502).overall_status, 2)
})

test("TC-NEW-HTH-0030 retry 只重试失败项并生成新幂等键", () => {
  const first = buildHealthBatchRequest(base).request
  const previousResult = {
    results: first.items.map((item, index) => ({
      pickup_record_id: item.pickup_record_id,
      success: index === 0,
      overall_status: 0
    })),
    failed_pickup_record_ids: [503]
  }
  const retry = buildHealthBatchRetry({
    ...base,
    rows: applyHealthBatchResult(rows, previousResult),
    previousResult,
    idempotencyKey: "batch-key-1-retry"
  }).request
  assert.equal(retry.items.length, 1)
  assert.equal(retry.items[0].pickup_record_id, 503)
  assert.equal(retry.idempotency_key, "batch-key-1-retry")
})

test("TC-NEW-HTH-0030 duplicate-submit 同键同内容生成同一请求，新键用于失败项重试", () => {
  const first = buildHealthBatchRequest(base).request
  const replay = buildHealthBatchRequest(base).request
  assert.deepEqual(replay, first)
  const retry = buildHealthBatchRequest({ ...base, idempotencyKey: "batch-key-1-retry" }).request
  assert.equal(retry.idempotency_key, "batch-key-1-retry")
  assert.notEqual(retry.idempotency_key, first.idempotency_key)
})

test("TC-NEW-HTH-0030 全部班级视图使用跨班文案，单班视图对齐原型「全班」文案", () => {
  assert.deepEqual(healthBatchCopy({ classId: 0, exceptionCount: 0 }), {
    title: "全部班级正常",
    sub: "仅提交全部待检幼儿，不改已完成结论",
    submit: "提交全部班级正常"
  })
  assert.deepEqual(healthBatchCopy({ classId: 3, exceptionCount: 0 }), {
    title: "全班正常",
    sub: "仅提交当前待检幼儿，不改已完成结论",
    submit: "提交全班正常"
  })
  const exception = healthBatchCopy({ classId: 0, exceptionCount: 2 })
  assert.equal(exception.title, "2 人标记异常")
  assert.equal(exception.sub, "其余全部待检幼儿将按健康提交")
  assert.equal(exception.submit, "提交（2 人异常，其余正常）")
  const unresolved = healthBatchCopy({ classId: 0, exceptionCount: 2, unresolvedCount: 1 })
  assert.equal(unresolved.title, "1 人已选症状未选结论")
  assert.equal(unresolved.submit, "请先选择结论")
})

test("TC-NEW-HTH-0030 全部班级视图的批量对象是当日队列（G8），不含 class_id 且跨班", () => {
  const crossClassRows = [
    { id: 0, pickup_record_id: 601, class_id: 3, student_id: 11, check_status: 0 },
    { id: 0, pickup_record_id: 602, class_id: 4, student_id: 12, check_status: 0 }
  ]
  const { request } = buildHealthBatchRequest({ ...base, classId: 0, rows: crossClassRows })
  assert.equal(request.class_id, undefined)
  assert.deepEqual(request.items.map((item) => item.pickup_record_id), [601, 602])
})

test("TC-NEW-HTH-0030 失败项并发完成或离开待检后不再可重试", () => {
  const previousResult = {
    results: [
      { pickup_record_id: 501, success: true, overall_status: 0 },
      { pickup_record_id: 503, success: false, error_code: "HEALTH_CHECK_TEMPERATURE_REQUIRED" }
    ],
    failed_pickup_record_ids: [503]
  }
  const afterResult = applyHealthBatchResult(rows, previousResult)
  assert.deepEqual(listRetryablePickupIds({ rows: afterResult, previousResult }), [503])

  const concurrentlyCompleted = afterResult.map((row) =>
    row.pickup_record_id === 503 ? { ...row, check_status: 1, overall_status: 0 } : row
  )
  assert.deepEqual(listRetryablePickupIds({ rows: concurrentlyCompleted, previousResult }), [])
  const retry = buildHealthBatchRetry({
    ...base,
    rows: concurrentlyCompleted,
    previousResult,
    idempotencyKey: "batch-key-1-retry"
  })
  assert.equal(retry.request, null)
  assert.deepEqual(retry.invalid, [])
})

test("TC-NEW-HTH-0030 重试只包含仍在待检的失败项", () => {
  const previousResult = {
    failed_pickup_record_ids: [501, 503]
  }
  const partial = rows.map((row) =>
    row.pickup_record_id === 501 ? { ...row, check_status: 1, overall_status: 0 } : row
  )
  assert.deepEqual(listRetryablePickupIds({ rows: partial, previousResult }), [503])
  const retry = buildHealthBatchRetry({
    ...base,
    rows: partial,
    previousResult,
    idempotencyKey: "batch-key-1-retry"
  })
  assert.deepEqual(retry.request.items.map((item) => item.pickup_record_id), [503])
})

test("TC-NEW-HTH-0030 批量成功回写 check_id，避免已完成列表 key=0 重复", () => {
  const result = {
    results: [
      { pickup_record_id: 501, check_id: 701, success: true, overall_status: 0 },
      { pickup_record_id: 503, check_id: 702, success: true, overall_status: 1 }
    ],
    failed_pickup_record_ids: []
  }
  const next = applyHealthBatchResult(rows, result)
  assert.equal(next.find((row) => row.pickup_record_id === 501).id, 701)
  assert.equal(next.find((row) => row.pickup_record_id === 503).id, 702)
  const completedKeys = next.filter((row) => row.check_status === 1).map((row) => row.id)
  assert.equal(new Set(completedKeys).size, completedKeys.length)
})

test("TC-NEW-HTH-0030 终态失败（数据冲突/已完成/离开队列）不进入重试", () => {
  const previousResult = {
    results: [
      { pickup_record_id: 501, success: false, error_code: "HEALTH_CHECK_DATA_CONFLICT" },
      { pickup_record_id: 503, success: false, error_code: "HEALTH_CHECK_ALREADY_COMPLETED" },
      { pickup_record_id: 502, success: false, error_code: "HEALTH_CHECK_TEMPERATURE_REQUIRED" }
    ],
    failed_pickup_record_ids: [501, 502, 503]
  }
  const pendingRows = [
    { pickup_record_id: 501, check_status: 0 },
    { pickup_record_id: 502, check_status: 0 },
    { pickup_record_id: 503, check_status: 0 }
  ]
  assert.deepEqual(listRetryablePickupIds({ rows: pendingRows, previousResult }), [502])
  const retry = buildHealthBatchRetry({
    ...base,
    rows: pendingRows,
    previousResult,
    idempotencyKey: "batch-key-1-retry"
  })
  assert.deepEqual(retry.request.items.map((item) => item.pickup_record_id), [502])
})

test("TC-NEW-HTH-0030 已选症状未选结论的幼儿必须阻断健康提交", () => {
  const pendingRows = [
    { pickup_record_id: 501, check_status: 0 },
    { pickup_record_id: 503, check_status: 0 }
  ]
  const drafts = {
    501: { overall_status: 0, throat_status: 2 },
    503: { overall_status: 1, throat_status: 2 }
  }
  assert.deepEqual(listSymptomWithoutConclusion({ rows: pendingRows, drafts }), [501])
  drafts[501].overall_status = 1
  assert.deepEqual(listSymptomWithoutConclusion({ rows: pendingRows, drafts }), [])
  drafts[501].overall_status = 0
  drafts[501].throat_status = 0
  assert.deepEqual(listSymptomWithoutConclusion({ rows: pendingRows, drafts }), [])
})

test("TC-NEW-HTH-0030 页面接线使用批量契约、稳定 pickup_record_id 与防连点守卫", () => {
  const source = readFileSync(
    new URL("../src/pages/doctor/checkin.vue", import.meta.url),
    "utf8"
  )
  assert.match(source, /submitHealthBatch\(request/)
  assert.match(source, /ensureHealthCheck\(/)
  assert.match(source, /if \(submittingBatch\.value\) return/)
  assert.match(source, /lastBatchResult = data/)
  assert.match(source, /drafts\[row\.pickup_record_id\]/)
  assert.doesNotMatch(source, /submitCheck\(/)
})

test("TC-NEW-HTH-0030 页面文案随班级范围切换，重试状态可清理", () => {
  const source = readFileSync(
    new URL("../src/pages/doctor/checkin.vue", import.meta.url),
    "utf8"
  )
  assert.match(source, /healthBatchCopy/)
  assert.match(source, /listRetryablePickupIds/)
  assert.match(source, /listSymptomWithoutConclusion/)
  assert.match(source, /unresolvedSymptomIDs/)
  assert.match(source, /batchCopy\.title/)
  assert.match(source, /batchCopy\.sub/)
  assert.match(source, /仅重试失败项/)
  assert.match(source, /retryableFailedIDs\.includes\(Number\(row\.pickup_record_id\)\)/)
  assert.match(source, /提交失败，待重试/)
  assert.match(source, /clearRetryState\(\)/)
  assert.doesNotMatch(source, /提交全班正常/)
  assert.doesNotMatch(source, /failedPickupIDs/)
})

test("专属晨检相机返回前更换会话，旧照片不上传，新拍照仍可保存", async () => {
  const teacherSession = { version: 5 }
  const uploads = [], links = [], notifications = []
  let camera
  const state = loadSfcSetup(new URL("../src/pages/doctor/checkin.vue", import.meta.url), {
    imports: {
      vue,
      "@dcloudio/uni-app": { onLoad() {} },
      "@/utils/login": {},
      "@/utils/dedicatedSession.mjs": { teacherSession },
      "@/api/doctor-health": {
        async uploadHealthPhoto(file) {
          uploads.push(file)
          return { data: { id: 42 } }
        },
        async addCheckMedia(id, body) {
          links.push([id, body.file_id, body.category])
          return { data: { file_id: body.file_id } }
        }
      },
      "@/utils/healthBatch": healthBatch,
      "@/utils/time": { todayKey: () => "2026-12-15" },
      "@/components/PageShell.vue": {},
      "@/utils/mediaRefresh": { createMediaErrorHandler: () => () => {} }
    },
    uni: {
      chooseImage(options) { camera = options },
      showToast(options) { notifications.push(options.title) }
    }
  }).setup()
  state.queue.value = [{ id: 101, pickup_record_id: 501 }]
  await state.capturePhoto(501, "hand")
  assert.deepEqual(camera.sourceType, ["camera"])
  teacherSession.version++
  await camera.success({ tempFilePaths: ["previous.jpg"] })
  assert.deepEqual({ uploads, links, notifications }, { uploads: [], links: [], notifications: [] })
  assert.equal(state.media[501], undefined)

  const oldRequest = camera
  await state.capturePhoto(501, "hand")
  assert.notEqual(camera, oldRequest)
  await camera.success({ tempFilePaths: ["current.jpg"] })
  assert.deepEqual(uploads, ["current.jpg"])
  assert.deepEqual(links, [[101, 42, "hand"]])
  assert.equal(state.media[501].length, 1)
  assert.deepEqual(notifications, ["照片已保存"])
})
