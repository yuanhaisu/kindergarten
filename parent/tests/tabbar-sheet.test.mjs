import test from "node:test"
import assert from "node:assert/strict"
import { effectScope } from "vue"
import { syncTabBar } from "../src/utils/tabbar.js"

test("抽屉打开隐藏原生导航，关闭恢复，忽略旧查询和离页回调", t => {
  const pending = []
  const bar = { data: { sheetOpen: false }, setData(data) { Object.assign(this.data, data) } }
  const instance = { isUnmounted: false, scope: effectScope() }
  const page = { $vm: { $: instance }, getTabBar: () => bar }
  const stack = [page]
  globalThis.getCurrentPages = () => stack
  globalThis.uni = {
    createSelectorQuery: () => ({
      select(selector) { assert.equal(selector, ".sheet-layer"); return this },
      boundingClientRect(cb) { pending.push(cb); return this },
      exec() {}
    })
  }
  t.after(() => {
    instance.scope.stop()
    delete globalThis.getCurrentPages
    delete globalThis.uni
  })
  syncTabBar(3)
  syncTabBar(3)
  assert.equal(instance.u.length, 1)
  pending[1]({ width: 390 })
  pending[0](null)
  assert.deepEqual(bar.data, { selected: 3, sheetOpen: true })
  instance.u[0]()
  pending[2](null)
  assert.equal(bar.data.sheetOpen, false)
  instance.u[0]()
  stack.push({})
  pending[3]({ width: 390 })
  assert.equal(bar.data.sheetOpen, false)
})
