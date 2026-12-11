import test from "node:test"
import assert from "node:assert/strict"

import {
  PARENT_MINI_PROGRAM_APP_ID,
  TASK_SHARE_ILLUSTRATION,
  TASK_SHARE_LAYOUT,
  buildParentTaskNavigation,
  buildTaskSharePayload,
  prepareTaskSharePoster,
  saveTaskSharePoster,
  taskSharePalette
} from "../src/utils/task-share.mjs"

const tokens = {
  shared: {
    color: {
      identity: {
        dna: {
          bone: { value: "#ECE6D7" },
          card: { value: "#FFFFFF" },
          pine: { value: "#173220" },
          pineSoft: { value: "#3D5141" },
          inkMid: { value: "#3D5141" },
          sageDeep: { value: "#5C7359" },
          hair: { value: "rgba(23, 50, 32, 0.10)" }
        }
      }
    }
  }
}

function installCanvasHarness(t) {
  const previousWx = globalThis.wx
  const previousUni = globalThis.uni
  const operations = []
  const writes = []
  const saves = []
  const exports = []
  let exportCount = 0
  const context = {
    setFillStyle(value) { operations.push({ op: "fillStyle", value }) },
    setStrokeStyle(value) { operations.push({ op: "strokeStyle", value }) },
    setLineWidth(value) { operations.push({ op: "lineWidth", value }) },
    setFontSize(value) { operations.push({ op: "fontSize", value }) },
    setTextAlign(value) { operations.push({ op: "textAlign", value }) },
    setTextBaseline(value) { operations.push({ op: "textBaseline", value }) },
    fillRect(...args) { operations.push({ op: "fillRect", args }) },
    strokeRect(...args) { operations.push({ op: "strokeRect", args }) },
    fillText(...args) { operations.push({ op: "fillText", args }) },
    drawImage(...args) { operations.push({ op: "drawImage", args }) },
    measureText(text) { return { width: Array.from(String(text)).length * 12 } },
    save() {},
    restore() {},
    draw(reserve, callback) {
      operations.push({ op: "draw" })
      if (typeof reserve === "function") callback = reserve
      callback?.()
    }
  }
  globalThis.wx = {
    env: { USER_DATA_PATH: "/tmp/task-share" },
    getFileSystemManager() {
      return {
        writeFile(options) {
          writes.push(options)
          options.success?.({})
        }
      }
    },
    createCanvasContext(canvasId) {
      operations.push({ op: "createCanvasContext", canvasId })
      return context
    },
    canvasToTempFilePath(options) {
      exports.push(options)
      const taskId = 7 + exportCount++
      options.success?.({ tempFilePath: `/tmp/task-share/task-${taskId}-poster.png` })
    }
  }
  globalThis.uni = {
    saveImageToPhotosAlbum(options) {
      saves.push(options)
      options.success?.({})
    }
  }
  t.after(() => {
    if (previousWx === undefined) delete globalThis.wx
    else globalThis.wx = previousWx
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })
  return { operations, writes, saves, exports }
}

const task = {
  id: 7,
  title: "每日阅读10分钟",
  description: "每天陪孩子阅读10分钟绘本",
  requirements: ["记录一句话", "上传一张阅读照片"],
  start_date: "2026-12-01",
  end_date: "2026-12-10",
  frequency: "daily",
  recognition_ritual: "sticker",
  target_student_id: 9,
  target_student: { id: 9, name: "乐乐" }
}

test("原生分享只打开老师端落地页，家长端跳转 payload 使用独立 AppID 与任务参数", () => {
  assert.equal(PARENT_MINI_PROGRAM_APP_ID, "wxdf989efff8796c53")
  assert.deepEqual(buildTaskSharePayload({
    taskId: 7,
    title: "每日阅读10分钟",
    requirements: ["记录一句话", "上传照片"],
    targetStudentId: 0
  }), {
    title: "打开任务分享页｜每日阅读10分钟｜记录一句话 · 上传照片",
    path: "/pages/tasks/detail?id=7&from=share",
    imagePath: ""
  })
  assert.deepEqual(buildTaskSharePayload({
    taskId: 7,
    title: "个别阅读",
    requirements: [],
    targetStudentId: 9
  }), {
    title: "打开任务分享页｜个别阅读",
    path: "/pages/tasks/detail?id=7&from=share&target_student_id=9",
    imagePath: ""
  })
  assert.deepEqual(buildParentTaskNavigation({ taskId: 7, targetStudentId: 0 }), {
    appId: "wxdf989efff8796c53",
    path: "/pages/tasks/detail?id=7"
  })
  assert.deepEqual(buildParentTaskNavigation({ taskId: 7, targetStudentId: 9 }), {
    appId: "wxdf989efff8796c53",
    path: "/pages/tasks/detail?id=7&student_id=9"
  })
  assert.throws(() => buildTaskSharePayload({ taskId: 0 }), /任务/)
})

test("Canvas 海报绘制任务内容、家长端二维码与 quiet zone，并导出至少 750px", async (t) => {
  const { operations, writes, exports } = installCanvasHarness(t)
  const fetchShareCard = async (id) => {
    assert.equal(id, 7)
    return { data: { image_base64: Buffer.from("parent-qr").toString("base64") } }
  }

  const poster = await prepareTaskSharePoster({
    taskId: 7,
    task,
    className: "小一班",
    parentCount: 28,
    canvasId: "task-share-canvas",
    palette: taskSharePalette(tokens),
    fetchShareCard
  })

  assert.ok(poster.width >= 750)
  assert.ok(poster.height >= 600)
  assert.equal(poster.filePath, "/tmp/task-share/task-7-poster.png")
  assert.equal(writes.length, 1)
  assert.equal(writes[0].encoding, "base64")
  assert.match(writes[0].filePath, /task-share-7-qr\.png$/)
  assert.equal(exports.length, 1)
  assert.equal(exports[0].canvasId, "task-share-canvas")
  assert.equal(exports[0].width, poster.width)
  assert.equal(exports[0].height, poster.height)

  const text = operations.filter((item) => item.op === "fillText").map((item) => item.args[0]).join("\n")
  for (const expected of [
    task.title,
    ...task.requirements,
    "2026-12-01",
    "2026-12-10",
    "每日",
    "小一班",
    "28 位家长",
    "乐乐",
    "仅该家长可见",
    "贴纸 + 文字",
    "截止 12月10日 · 老师会看到",
    "扫码打开家长端"
  ]) {
    assert.ok(text.includes(expected), `海报缺少 ${expected}`)
  }

  const qr = operations.find((item) => item.op === "drawImage" && /-qr\.png$/.test(item.args[0]))
  assert.ok(qr, "必须把家长端二维码画进海报")
  assert.match(qr.args[0], /task-share-7-qr\.png$/)
  assert.equal(qr.args[3], TASK_SHARE_LAYOUT.qrSize)
  assert.equal(qr.args[4], TASK_SHARE_LAYOUT.qrSize)
  assert.ok(TASK_SHARE_LAYOUT.qrSize >= 200)
  const illustration = operations.find((item) => item.op === "drawImage" && item.args[0] === TASK_SHARE_ILLUSTRATION)
  assert.ok(illustration, "必须绘制客户端预置插画")
  assert.ok(illustration.args[3] >= 180)
  assert.ok(illustration.args[4] >= 90)

  const quietZone = operations.find((item) =>
    item.op === "fillRect" &&
    item.args[2] === TASK_SHARE_LAYOUT.qrSize + TASK_SHARE_LAYOUT.quietZone * 2 &&
    item.args[3] === TASK_SHARE_LAYOUT.qrSize + TASK_SHARE_LAYOUT.quietZone * 2
  )
  assert.ok(quietZone, "二维码四周必须绘制白色 quiet zone")
  assert.ok(TASK_SHARE_LAYOUT.quietZone >= 8)
  assert.equal(quietZone.args[0], qr.args[1] - TASK_SHARE_LAYOUT.quietZone)
  assert.equal(quietZone.args[1], qr.args[2] - TASK_SHARE_LAYOUT.quietZone)
})

test("保存海报使用 Canvas 合成文件，不保存裸二维码", async (t) => {
  const { saves } = installCanvasHarness(t)
  const filePath = await saveTaskSharePoster({
    taskId: 7,
    task,
    className: "小一班",
    parentCount: null,
    canvasId: "task-share-canvas",
    palette: taskSharePalette(tokens),
    fetchShareCard: async () => ({ data: { image_base64: Buffer.from("parent-qr").toString("base64") } })
  })

  assert.equal(filePath, "/tmp/task-share/task-7-poster.png")
  assert.equal(saves.length, 1)
  assert.equal(saves[0].filePath, filePath)
  assert.doesNotMatch(saves[0].filePath, /-qr\.png$/)
})

test("海报颜色来自设计 token，缺失家长数不伪造为 0", async (t) => {
  const { operations } = installCanvasHarness(t)
  await prepareTaskSharePoster({
    taskId: 7,
    task: { ...task, target_student_id: 0, target_student: null },
    className: "小一班",
    parentCount: null,
    canvasId: "task-share-canvas",
    palette: taskSharePalette(tokens),
    fetchShareCard: async () => ({ data: { image_base64: Buffer.from("parent-qr").toString("base64") } })
  })
  const text = operations.filter((item) => item.op === "fillText").map((item) => item.args[0]).join("\n")
  assert.doesNotMatch(text, /0 位家长/)
  assert.match(text, /家长数暂不可用/)
  assert.doesNotMatch(text, /乐乐/)
  const colors = operations.filter((item) => item.op === "fillStyle").map((item) => item.value)
  assert.ok(colors.includes(tokens.shared.color.identity.dna.pine.value))
  assert.ok(colors.includes(tokens.shared.color.identity.dna.bone.value))
})

test("自动生成与手动保存共用串行队列，不同调用竞争同一 Canvas", async (t) => {
  installCanvasHarness(t)
  let releaseFirst
  const firstGate = new Promise((resolve) => { releaseFirst = resolve })
  const fetchCalls = []
  const fetchShareCard = async (id) => {
    fetchCalls.push(id)
    if (fetchCalls.length === 1) await firstGate
    return { data: { image_base64: Buffer.from("parent-qr").toString("base64") } }
  }
  const options = {
    taskId: 7,
    task,
    className: "小一班",
    parentCount: 28,
    canvasId: "task-share-canvas",
    palette: taskSharePalette(tokens),
    fetchShareCard
  }
  const saving = saveTaskSharePoster(options)
  const generating = prepareTaskSharePoster({ ...options, taskId: 8 })
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(fetchCalls, [7], "手动保存未完成前，自动生成不得碰同一 Canvas")
  releaseFirst()
  const [saved, generated] = await Promise.all([saving, generating])
  assert.match(saved, /task-7-poster\.png$/)
  assert.match(generated.filePath, /task-8-poster\.png$/)
  assert.deepEqual(fetchCalls, [7, 8])
})
