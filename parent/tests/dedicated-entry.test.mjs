import assert from "node:assert/strict"
import test from "node:test"
import { createParentEntry } from "../src/utils/dedicatedEntry.mjs"

const app = { kindergarten_id: 17, peer_app_id: "local-teacher" }

test("专属场景仅保留原公开码、目标页及正整数业务 ID，不从入口选择孩子或园所", () => {
  const e = createParentEntry(app)
  e.capture({ scene: 1047, query: { scene: "kg%5Fabc123%26t%3D8" } })
  assert.equal(e.publicCode, "abc123")
  assert.equal(e.matches([{ kindergarten_id: 18, public_code: "abc123" }]), false)
  assert.equal(e.matches([{ kindergarten_id: 17, public_code: "other" }]), false)
  assert.equal(e.matches([{ kindergarten_id: 17, public_code: "abc123" }]), true)
  assert.equal(e.take(), "/pages/tasks/detail?id=8")
  assert.equal(e.take(), "")
  assert.equal(e.publicCode, "")
  e.capture({ path: "pages/tasks/detail", query: { id: "24" }, referrerInfo: { appId: "local-teacher" } })
  assert.equal(e.take(), "/pages/tasks/detail?id=24")
  e.capture({ path: "pages/index/index", query: { public_code: "07abc" } })
  assert.equal(e.publicCode, "07abc")
  e.capture({ path: "pages/notice/detail", query: { id: "11" } })
  assert.equal(e.take(), "/pages/notice/detail?id=11")
  e.capture({ path: "pages/messages/index", query: {} })
  assert.equal(e.take(), "/pages/messages/index")
})

test("拒绝错来源、歧义或损坏的场景，主动恢复后不能继续旧任务", () => {
  const e = createParentEntry(app)
  for (const opts of [
    { query: { public_code: "invalid" } },
    { query: { scene: "kg_abc", public_code: "abc" } },
    { query: { scene: "kg_abc&kg_abc" } },
    { query: { scene: "kg_%xx" } },
    { query: { scene: "t=1&t=2" } },
    { query: { scene: "t=12abc" } },
    { path: "pages/tasks/detail", query: { id: "01" } },
    { path: "pages/tasks/detail", query: { id: "8", student_id: "9" } },
    { path: "pages/tasks/detail", query: { id: "9007199254740992" } },
    { path: "pages/tasks/detail", query: { id: "8" }, referrerInfo: { appId: "other" } },
    { path: "pages/index/index", query: { kindergarten_id: "18" } }
  ]) {
    e.capture({ query: { scene: "t=4" } })
    e.capture(opts)
    assert.equal(e.invalid, true)
    assert.equal(e.publicCode, "")
    e.clear()
    assert.equal(e.invalid, false)
    assert.equal(e.take(), "")
  }
})

test("失效回跳只容许站内任务、通知和消息，不能携带账号或外部地址", () => {
  const e = createParentEntry(app)
  for (const path of ["/pages/auth/login", "/pages/auth/bind", "/pages/kindergartens/index", "/pages/tasks/detail?id=1&token=other", "https://example.invalid/"]) {
    e.remember(path)
    assert.equal(e.take(), "")
  }
  e.remember("/pages/tasks/detail?id=31")
  assert.equal(e.take(), "/pages/tasks/detail?id=31")
})
