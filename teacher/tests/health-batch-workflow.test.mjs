import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

import {
  applyHealthBatchResult,
  buildHealthBatchRequest,
  buildHealthBatchRetry
} from "../src/utils/healthBatch.js"

const rows = [
  { id: 0, pickup_record_id: 501, student_id: 1, check_status: 0, overall_status: 0 },
  { id: 102, pickup_record_id: 502, student_id: 2, check_status: 1, overall_status: 2 },
  { id: 0, pickup_record_id: 503, student_id: 3, check_status: 0, overall_status: 0 },
  { id: 104, pickup_record_id: 504, student_id: 4, check_status: 2, overall_status: 0 }
]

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

test("TC-NEW-HTH-0030 页面接线使用批量契约、稳定 pickup_record_id 与防连点守卫", () => {
  const source = readFileSync(
    new URL("../src/pages/doctor/checkin.vue", import.meta.url),
    "utf8"
  )
  assert.match(source, /submitHealthBatch\(request/)
  assert.match(source, /ensureHealthCheck\(/)
  assert.match(source, /if \(submittingBatch\.value\) return/)
  assert.match(source, /failed_pickup_record_ids/)
  assert.match(source, /drafts\[row\.pickup_record_id\]/)
  assert.doesNotMatch(source, /submitCheck\(/)
})
