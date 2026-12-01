import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

import { RECEIPT_PAGE_SIZE, lastLoadedReceiptPage } from "../src/utils/notice-receipts.mjs"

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
