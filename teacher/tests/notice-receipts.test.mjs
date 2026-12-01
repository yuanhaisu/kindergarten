import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

import {
  RECEIPT_PAGE_SIZE,
  lastLoadedReceiptPage,
  receiptRowState
} from "../src/utils/notice-receipts.mjs"

// PR 272 P1 回归：08b 切 tab 的 reset 分支在发请求前把 page 置 1；请求失败回退时
// 只回退 tab，保留的名单却可能已有 N 页。若不还原页码，继续「加载更多」会重新
// 拉取已加载页并 append 出重复行。

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const pageSource = readFileSync(join(root, "src/pages/notice/index.vue"), "utf8")

test("按已加载行数还原最后已加载页", () => {
  assert.equal(lastLoadedReceiptPage(0), 1)
  assert.equal(lastLoadedReceiptPage(1), 1)
  assert.equal(lastLoadedReceiptPage(RECEIPT_PAGE_SIZE), 1)
  assert.equal(lastLoadedReceiptPage(RECEIPT_PAGE_SIZE + 1), 2)
  assert.equal(lastLoadedReceiptPage(RECEIPT_PAGE_SIZE * 2), 2)
  assert.equal(lastLoadedReceiptPage(50), 3)
  assert.equal(lastLoadedReceiptPage(Number.NaN), 1)
  assert.equal(lastLoadedReceiptPage(40, 0), 1)
})

test("review 场景：已加载 2 页后切 tab 失败，回退后加载更多请求第 3 页且无重复行", () => {
  const total = 50
  const loaded = Array.from({ length: RECEIPT_PAGE_SIZE * 2 }, (_, i) => ({ user_id: i + 1 }))
  let page = 2 // 未读 tab 已加载 2 页
  page = 1 // reset 分支在发请求前写入
  page = lastLoadedReceiptPage(loaded.length) // 请求失败 → 回退按名单还原
  assert.equal(page, 2)
  page += 1 // loadMoreReceipts
  assert.equal(page, 3, "回退后必须请求第 3 页，不能重拉第 2 页")

  const page3 = Array.from({ length: total - loaded.length }, (_, i) => ({ user_id: 41 + i }))
  const merged = loaded.concat(page3)
  assert.equal(merged.length, total)
  assert.equal(new Set(merged.map((row) => row.user_id)).size, merged.length, "名单不能出现重复行")
})

test("失败回退分支实际使用该还原逻辑", () => {
  assert.match(pageSource, /receiptPage\.value\s*=\s*lastLoadedReceiptPage\(/)
})

// PR 272 P1 回归：need_confirm=false 的通知没有确认语义（确认接口拒绝该通知，
// 服务端 confirmed/unconfirmed 计数恒 0）。已读 tab 不能因为 is_confirmed=false
// 把每位已读家长标成「待确认」warning 色（设计基线 08b/app.js：needConfirm ? 待确认 : 已读）。

const formatTime = (value) => (value ? `时间:${value}` : "")

test("need_confirm=false 的已读 tab 只显示「已读」，不出现确认语义", () => {
  const row = {
    is_read: true,
    is_confirmed: false,
    read_at: "2026-12-01T10:00:00Z",
    confirmed_at: null
  }
  const state = receiptRowState("read", false, row, formatTime)
  assert.equal(state.label, "已读")
  assert.equal(state.tone, "read")
  assert.equal(state.time, "时间:2026-12-01T10:00:00Z")

  // 即便服务端意外带回 is_confirmed=true，need_confirm=false 也不显示「已确认」。
  const stray = receiptRowState("read", false, { ...row, is_confirmed: true }, formatTime)
  assert.equal(stray.label, "已读")
  assert.equal(stray.tone, "read")
})

test("need_confirm=true 的已读 tab 仍按 is_confirmed 二分", () => {
  const confirmed = receiptRowState(
    "read",
    true,
    { is_read: true, is_confirmed: true, confirmed_at: "2026-12-01T11:00:00Z" },
    formatTime
  )
  assert.deepEqual(confirmed, {
    label: "已确认",
    time: "时间:2026-12-01T11:00:00Z",
    tone: "confirmed"
  })

  const pending = receiptRowState(
    "read",
    true,
    { is_read: true, is_confirmed: false, read_at: "2026-12-01T10:00:00Z" },
    formatTime
  )
  assert.deepEqual(pending, {
    label: "待确认",
    time: "时间:2026-12-01T10:00:00Z",
    tone: "pending"
  })
})

test("行状态用名单所属 tab 计算，切 tab 加载期间不贴新 tab 标签", () => {
  // 页面把 receiptLoadedTab（名单所属）而不是 receiptActiveTab（当前高亮）传给行状态。
  assert.match(pageSource, /receiptLoadedTab\.value\s*\|\|\s*receiptActiveTab\.value/)
})

test("已撤回通知的回执 overlay 保留「撤回前数据」提示", () => {
  assert.match(pageSource, /receiptRevoked/)
  assert.match(pageSource, /已撤回\s*·\s*以下为撤回前数据/)
})
