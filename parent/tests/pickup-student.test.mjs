import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const HERE = dirname(fileURLToPath(import.meta.url))
const SOURCE = readFileSync(join(HERE, "../src/utils/pickupStudent.js"), "utf8")
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export async function resolvePickupStudentId", "return async function resolvePickupStudentId")

function createResolver({ current = null, overview, fetchOverview, onSync = () => {} } = {}) {
  let stored = current
  const resolve = new Function(
    "fetchParentHomeOverview",
    "getCurrentStudentId",
    "syncCurrentStudentFromOverview",
    SOURCE
  )(
    fetchOverview || (async () => ({ data: overview })),
    () => stored,
    (data) => {
      onSync(data)
      stored = Number(data?.current_student?.id || 0) || null
    }
  )
  return { resolve, stored: () => stored, setStored(value) { stored = value } }
}

function deferred() {
  let resolve
  const promise = new Promise((res) => { resolve = res })
  return { promise, resolve }
}

test("有效多孩当前孩子复核后返回当前 ID，不误报未选择", async () => {
  const harness = createResolver({
    current: 7,
    overview: {
      current_student: { id: 7, name: "乐乐" },
      students: [{ id: 7 }, { id: 8 }]
    }
  })

  assert.equal(await harness.resolve({ validateCurrent: true }), 7)
})

test("多孩家庭缺少本地当前孩子时不落盘首孩", async () => {
  let syncCalls = 0
  const harness = createResolver({
    overview: {
      current_student: { id: 7, name: "乐乐" },
      students: [{ id: 7 }, { id: 8 }]
    },
    onSync: () => { syncCalls += 1 }
  })

  assert.equal(await harness.resolve({ validateCurrent: true }), null)
  assert.equal(syncCalls, 0)
})

test("当前孩子已失效时拒绝 overview 首孩回退", async () => {
  const harness = createResolver({
    current: 7,
    overview: {
      current_student: { id: 8, name: "朵朵" },
      students: [{ id: 8 }]
    }
  })

  await assert.rejects(harness.resolve({ validateCurrent: true }), /当前孩子已失效/)
})

test("单孩家庭缺少本地选择时从 overview 落盘", async () => {
  const harness = createResolver({
    overview: {
      current_student: { id: 7, name: "乐乐" },
      students: [{ id: 7 }]
    }
  })

  assert.equal(await harness.resolve({ validateCurrent: true }), 7)
  assert.equal(harness.stored(), 7)
})

test("overview 在途时切孩，迟到响应不得把当前孩子写回旧值", async () => {
  const pending = deferred()
  const harness = createResolver({
    current: 7,
    fetchOverview: () => pending.promise
  })

  const resolving = harness.resolve({ validateCurrent: true })
  harness.setStored(8)
  pending.resolve({
    data: {
      current_student: { id: 7, name: "乐乐" },
      students: [{ id: 7 }, { id: 8 }]
    }
  })

  assert.equal(await resolving, 8)
  assert.equal(harness.stored(), 8)
})
