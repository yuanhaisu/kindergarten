import test from "node:test"
import assert from "node:assert/strict"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

import { openSession } from "../../scripts/dna-review/lib.mjs"

const HERE = dirname(fileURLToPath(import.meta.url))
const prototype = join(HERE, "../../docs/design-previews/2026-11-19-teacher-dna-validation/teacher/10-tasks-detail/index.html")

test("10 v1 原型 closed 渲染结果不把未知 rainbow 贴纸画成星星", async (t) => {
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
      bodyText: document.body.innerText || ''
    };
  })()`)
  assert.equal(result.state, "closed")
  assert.match(result.supplementText, /补一朵彩虹贴纸/)
  assert.equal(result.supplementSvgCount, 0)
  assert.equal(result.fallback, "•")
  assert.equal(result.starPathCount, 0)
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
