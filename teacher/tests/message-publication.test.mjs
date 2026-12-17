import test from "node:test"
import assert from "node:assert/strict"
import { normalizeMessage, formatMessageTime } from "../src/utils/messages.js"

test("仅已发布通知按发布时间展示，旧数据、定时和其他类型保留创建时间", () => {
  const created_at = "2026-12-16T08:30:00Z"
  const published_at = "2026-12-16T08:43:00Z"
  const show = (type, extra) => normalizeMessage({ type, created_at, extra }).timeText
  assert.equal(show("notice", { status: 2, published_at }), formatMessageTime(published_at))
  assert.equal(show("notice", { status: 2 }), formatMessageTime(created_at))
  assert.equal(show("notice", { status: 1, published_at }), formatMessageTime(created_at))
  assert.equal(show("leave", { status: 2, published_at }), formatMessageTime(created_at))
})
