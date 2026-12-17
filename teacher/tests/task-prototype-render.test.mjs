import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

import { openSession } from "../../scripts/dna-review/lib.mjs"

const HERE = dirname(fileURLToPath(import.meta.url))
const prototypeDir = join(HERE, "../../docs/design-previews/2026-11-19-teacher-dna-validation/teacher/10-tasks-detail")
const prototype = join(prototypeDir, "index.html")
const prototypeStyles = join(prototypeDir, "styles.css")

for (const [page, button, recovered] of [
  ["09-tasks-index", "retry-list", "default"],
  ["10-tasks-detail", "retry-detail", "pending"]
]) {
  test(page + " 失败态独立展示且可重试", async t => {
    const session = await openSession(join(prototypeDir, "..", page, "index.html"), { width: 390, height: 844 })
    t.after(() => session.close())
    await session.navigate("error")
    const state = () => session.evaluate(`document.querySelector(".mp-app").dataset.state`)
    assert.equal(await state(), "error")
    assert.equal(await session.evaluate(`document.getElementById("${button}").getBoundingClientRect().height > 0`), true)
    await session.evaluate(`document.getElementById("${button}").click()`)
    assert.equal(await state(), recovered)
    assert.equal(await session.evaluate(`document.getElementById("${button}").getBoundingClientRect().height`), 0)
  })
}

test("10 v1 原型 closed 使用合法贴纸，不保留未知 rainbow 或星星回退", async (t) => {
  const session = await openSession(prototype, { width: 390, height: 844 })
  t.after(() => session.close())
  await session.navigate("closed")
  const result = await session.evaluate(`(() => {
    const supplement = document.querySelector('#supplement-list .supplement-item');
    return {
      state: document.querySelector('.mp-app')?.dataset.state,
      supplementText: supplement?.textContent || '',
      supplementSvgCount: supplement?.querySelectorAll('svg').length || 0,
      fallback: supplement?.querySelector('.sticker-glyph-fallback')?.textContent || '',
      starPathCount: document.querySelectorAll('#panel-detail svg path[d*="M12 3.5"]').length,
      missingSelectorCount: document.querySelectorAll('#missing-entry, #stat-missing').length,
      bodyText: document.body.innerText || ''
    };
  })()`)
  assert.equal(result.state, "closed")
  assert.match(result.supplementText, /补一张笑脸贴纸/)
  assert.equal(result.supplementSvgCount, 1)
  assert.equal(result.fallback, "")
  assert.equal(result.starPathCount, 0)
  assert.equal(result.missingSelectorCount, 0)
})

test("10 v1 原型补充成功卡显示补充 +1，且不提供回应下一条", async (t) => {
  const session = await openSession(prototype, { width: 390, height: 844 })
  t.after(() => session.close())
  await session.navigate("supplement-sent")
  const result = await session.evaluate(`(() => ({
    state: document.querySelector('.mp-app')?.dataset.state,
    badge: document.querySelector('#supplement-success-badge')?.textContent || '',
    badgeHidden: document.querySelector('#supplement-success-badge')?.hidden,
    nextHidden: document.querySelector('#dock-next')?.hidden,
    closedNote: document.querySelector('#closed-note')?.textContent || '',
    status: document.querySelector('#detail-status')?.textContent || '',
    text: document.body.innerText || ''
  }))()`)
  assert.equal(result.state, "supplement-sent")
  assert.equal(result.badge, "补充 +1")
  assert.equal(result.badgeHidden, false)
  assert.equal(result.nextHidden, true)
  assert.doesNotMatch(result.closedNote, /已关闭/)
  assert.equal(result.status, "已补充")
  assert.match(result.text, /补充回应已发送/)
})

test("10 v1 原型说明只保留当前范围与两段式分享口径", () => {
  const notes = readFileSync(join(HERE, "../../docs/design-previews/2026-11-19-teacher-dna-validation/teacher/10-tasks-detail/notes.md"), "utf8")
  assert.match(notes, /打开家长端任务/)
  assert.doesNotMatch(notes, /A2a|A2b|rainbow|未提交名单|邀请 3 位|多选|语音转文字|部分失败/)
})

test("10 v1 原型 CSS 不保留 G9 死选择器，并保留 v1 关键样式", () => {
  const styles = readFileSync(prototypeStyles, "utf8")
  const g9Selectors = [
    ".select-toggle",
    ".select-all",
    ".is-selecting",
    ".is-selected",
    ".row-check",
    ".is-batch-failed",
    ".dock-select",
    ".select-cancel",
    ".missing-summary",
    ".missing-sum-item",
    ".missing-list",
    ".missing-item",
    ".missing-avatar",
    ".missing-copy",
    ".missing-name",
    ".missing-sub",
    ".missing-tag",
    ".missing-scroll-hint",
    ".missing-note",
    ".missing-invite-btn",
    ".missing-roster-view",
    ".remind-lead",
    ".remind-copy",
    "#remind-primary",
    ".withdraw-copy",
    "#batch-confirm",
    "#withdraw-confirm",
    ".batch-period-hint",
    "#batch-result",
    ".outcome-list",
    ".outcome-item",
    ".outcome-name",
    ".outcome-status"
  ]
  for (const selector of g9Selectors) {
    assert.equal(styles.includes(selector), false, `G9 死选择器仍在 styles.css: ${selector}`)
  }
  for (const selector of [".checkin-row", ".dock-default", "#sheet-confirm", "#supplement-confirm"]) {
    assert.equal(styles.includes(selector), true, `v1 关键样式被误删: ${selector}`)
  }
})

test("10 v1 原型渲染与 G9 深链回落均不暴露名单、邀请提醒、批量、语音、结束或撤回", async (t) => {
  const session = await openSession(prototype, { width: 390, height: 844 })
  t.after(() => session.close())
  for (const state of ["pending", "voice-text", "missing", "invite-roster", "remind-confirm", "select", "batch-sticker", "end-confirm", "withdraw-confirm"]) {
    await session.navigate(state)
    const result = await session.evaluate(`(() => ({
      state: document.querySelector('.mp-app')?.dataset.state,
      text: document.body.innerText || '',
      g9Layers: document.querySelectorAll('#missing-layer, #batch-layer, #withdraw-layer, #end-layer').length,
      sheetVisible: !document.getElementById('sheet-layer')?.hidden
    }))()`)
    assert.equal(result.state, "pending", `${state} 应回落普通待回应态`)
    assert.equal(result.g9Layers, 0)
    assert.equal(result.sheetVisible, false)
    assert.doesNotMatch(result.text, /未提交名单|邀请|提醒|多选|全选|批量回应|部分失败|语音转文字|结束任务|撤回任务|老师已阅/)
  }
})
