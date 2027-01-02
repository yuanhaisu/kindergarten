import { freqLabel } from "./tasks.js"
import { teacherSession } from "./dedicatedSession.mjs"
import { checkCard, drawSchoolPoster, registerPoster, taskPreview } from "./dedicatedShare.mjs"

// 海报使用 750px 设计稿宽度；尺寸是局部排版值，颜色全部来自 design token。
export const TASK_SHARE_LAYOUT = Object.freeze({
  width: 750,
  height: 1320,
  margin: 56,
  qrSize: 216,
  quietZone: 16,
  illustrationWidth: 210,
  illustrationHeight: 112
})

// 与 parent/src/manifest.json 的 mp-weixin.appid 保持一致。
export const PARENT_MINI_PROGRAM_APP_ID = "wxdf989efff8796c53"
export const TASK_SHARE_ILLUSTRATION = "/static/images/task-share-cover.png"

function positiveId(value) {
  const id = Number(value)
  return Number.isSafeInteger(id) && id > 0 ? id : 0
}

export function buildTaskSharePayload({ taskId, title, requirements, targetStudentId = 0, poster } = {}) {
  if (teacherSession) return taskPreview(teacherSession, taskId, poster, TASK_SHARE_ILLUSTRATION)
  const id = positiveId(taskId)
  if (!id) throw new Error("分享任务参数不完整")
  const targetId = positiveId(targetStudentId)
  const requirementText = Array.isArray(requirements)
    ? requirements.map((item) => String(item || "").trim()).filter(Boolean).join(" · ")
    : String(requirements || "").trim()
  const taskTitle = String(title || "亲子任务").trim() || "亲子任务"
  const targetQuery = targetId ? `&target_student_id=${targetId}` : ""
  return {
    title: `打开任务分享页｜${taskTitle}${requirementText ? `｜${requirementText}` : ""}`,
    path: `/pages/tasks/detail?id=${id}&from=share${targetQuery}`,
    imagePath: ""
  }
}

export function buildParentTaskNavigation({ taskId, targetStudentId = 0 } = {}) {
  if (teacherSession) throw new Error("请重新打开本园任务分享")
  const id = positiveId(taskId)
  if (!id) throw new Error("家长端任务参数不完整")
  const targetId = positiveId(targetStudentId)
  const targetQuery = targetId ? `&student_id=${targetId}` : ""
  return { appId: PARENT_MINI_PROGRAM_APP_ID, path: `/pages/tasks/detail?id=${id}${targetQuery}` }
}

export function taskShareDeadline(task) {
  const end = String(task?.end_date || "")
  const match = end.match(/^\d{4}-(\d{2})-(\d{2})$/)
  const date = match ? `${Number(match[1])}月${Number(match[2])}日` : ""
  return date ? `截止 ${date} · 老师会看到` : "截止时间暂不可用 · 老师会看到"
}

export function taskSharePalette(tokens) {
  const dna = tokens?.shared?.color?.identity?.dna
  if (!dna) throw new Error("缺少老师端 DNA design token")
  return {
    background: dna.bone.value,
    card: dna.card.value,
    title: dna.pine.value,
    body: dna.pineSoft.value,
    muted: dna.inkMid.value,
    accent: dna.sageDeep.value,
    hair: dna.hair.value
  }
}

function withTimeout(promise, ms, message) {
  let timer
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms)
    })
  ]).finally(() => clearTimeout(timer))
}

function writeBase64File(filePath, base64) {
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().writeFile({
      filePath,
      data: String(base64).replace(/^data:image\/\w+;base64,/, ""),
      encoding: "base64",
      success: resolve,
      fail: reject
    })
  })
}

function saveImageToAlbum(filePath) {
  return new Promise((resolve, reject) => {
    uni.saveImageToPhotosAlbum({ filePath, success: resolve, fail: reject })
  })
}

function exportCanvas(canvasId) {
  return new Promise((resolve, reject) => {
    wx.canvasToTempFilePath({
      canvasId,
      width: TASK_SHARE_LAYOUT.width,
      height: TASK_SHARE_LAYOUT.height,
      destWidth: TASK_SHARE_LAYOUT.width,
      destHeight: TASK_SHARE_LAYOUT.height,
      success: (res) => res.tempFilePath ? resolve(res.tempFilePath) : reject(new Error("海报导出失败")),
      fail: reject
    })
  })
}

function shareError(stage, message) {
  return Object.assign(new Error(message), { stage })
}

// 同一 Canvas 的绘制与导出必须跨调用串行；自动生成与手动保存共用此队列。
let posterQueue = Promise.resolve()
function enqueuePoster(operation) {
  const result = posterQueue.then(operation, operation)
  posterQueue = result.catch(() => {})
  return result
}

function validCount(value) {
  if (value === null || value === undefined || value === "") return null
  const count = Number(value)
  return Number.isFinite(count) && count >= 0 ? count : null
}

function wrapText(ctx, text, maxWidth, maxLines) {
  const chars = Array.from(String(text || ""))
  const lines = []
  let current = ""
  let truncated = false
  for (const char of chars) {
    if (char === "\n") {
      lines.push(current)
      current = ""
      if (lines.length === maxLines) {
        truncated = true
        break
      }
      continue
    }
    const next = current + char
    if (current && ctx.measureText(next).width > maxWidth) {
      lines.push(current)
      current = char
      if (lines.length === maxLines) {
        truncated = true
        break
      }
    } else {
      current = next
    }
  }
  if (!truncated && current) lines.push(current)
  if (truncated && lines.length) {
    let last = lines[lines.length - 1]
    while (last && ctx.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1)
    lines[lines.length - 1] = `${last}…`
  }
  return lines
}

function fillWrapped(ctx, text, x, y, maxWidth, maxLines, lineHeight) {
  const lines = wrapText(ctx, text, maxWidth, maxLines)
  lines.forEach((line, index) => ctx.fillText(line, x, y + index * lineHeight))
  return y + lines.length * lineHeight
}

function classLine(className, parentCount) {
  const name = String(className || "本班")
  const count = validCount(parentCount)
  return count === null ? `${name} · 家长数暂不可用` : `${name} · ${count} 位家长`
}

function targetLine(task, targetStudentName) {
  if (Number(task?.target_student_id || 0) <= 0) return ""
  const name = String(task?.target_student?.name || targetStudentName || "").trim()
  return name ? `个别幼儿：${name} · 仅该家长可见` : "个别幼儿 · 仅该家长可见"
}

function drawPoster(ctx, { task, className, parentCount, targetStudentName, qrPath, palette }) {
  const { width, height, margin, qrSize, quietZone, illustrationWidth, illustrationHeight } = TASK_SHARE_LAYOUT
  const contentWidth = width - margin * 2
  ctx.setFillStyle(palette.background)
  ctx.fillRect(0, 0, width, height)

  ctx.setFillStyle(palette.card)
  ctx.fillRect(32, 32, width - 64, height - 64)

  ctx.drawImage(
    TASK_SHARE_ILLUSTRATION,
    width - margin - illustrationWidth,
    56,
    illustrationWidth,
    illustrationHeight
  )

  ctx.setFillStyle(palette.accent)
  ctx.setFontSize(22)
  ctx.fillText("养成星球 · 亲子任务", margin, 92)

  ctx.setFillStyle(palette.title)
  ctx.setFontSize(44)
  let y = fillWrapped(ctx, task.title || "亲子任务", margin, 154, contentWidth - illustrationWidth - 24, 3, 58)

  y += 18
  ctx.setFillStyle(palette.muted)
  ctx.setFontSize(22)
  ctx.fillText("提交要求", margin, y)
  y += 36
  ctx.setFillStyle(palette.body)
  ctx.setFontSize(26)
  const requirements = Array.isArray(task.requirements) && task.requirements.length
    ? task.requirements.join(" · ")
    : "提交要求暂不可用"
  y = fillWrapped(ctx, requirements, margin, y, contentWidth, 3, 38)

  y += 24
  ctx.setFillStyle(palette.muted)
  ctx.setFontSize(24)
  const dates = [task.start_date, task.end_date].filter(Boolean).join(" 至 ")
  ctx.fillText(`日期：${dates || "暂不可用"} · ${freqLabel(task.frequency)}`, margin, y)
  y += 42
  ctx.fillText(`班级：${classLine(className, parentCount)}`, margin, y)
  y += 42
  ctx.fillText("回应方式：贴纸 + 文字", margin, y)
  const target = targetLine(task, targetStudentName)
  if (target) {
    y += 42
    ctx.fillText(target, margin, y)
  }

  const qrX = width - margin - qrSize
  const qrY = height - margin - qrSize - 74
  ctx.setFillStyle(palette.card)
  ctx.fillRect(qrX - quietZone, qrY - quietZone, qrSize + quietZone * 2, qrSize + quietZone * 2)
  ctx.drawImage(qrPath, qrX, qrY, qrSize, qrSize)

  ctx.setFillStyle(palette.title)
  ctx.setFontSize(26)
  ctx.setTextAlign("center")
  ctx.fillText("扫码打开家长端", qrX + qrSize / 2, qrY + qrSize + quietZone + 38)
  ctx.setFillStyle(palette.muted)
  ctx.setFontSize(20)
  ctx.fillText("长按识别或保存海报后扫一扫", qrX + qrSize / 2, qrY + qrSize + quietZone + 72)
  ctx.setTextAlign("left")

  ctx.setFillStyle(palette.muted)
  ctx.setFontSize(20)
  ctx.fillText(taskShareDeadline(task), margin, height - 112)
  ctx.fillText("完整任务内容以家长端为准", margin, height - 70)
}

function checkPosterAccess(version, current) {
  teacherSession.requireReady(version)
  if (current && !current()) throw shareError("generate","任务已失效")
}

async function checkedSchoolCard(taskId, fetchShareCard, current, version, forwarding = false) {
  checkPosterAccess(version, current)
  try {
    const request = fetchShareCard(taskId, { silent:true })
    // 在微信使用默认内容前结束本次确认。失败或超时不生成任务入口。
    const response = await (forwarding ? withTimeout(request, 2200, "分享核对超时") : request)
    checkPosterAccess(version, current)
    checkCard(teacherSession, version, taskId, response)
    return response.data.image_base64
  } catch (e) {
    // 分享卡的 404 明确指向本任务。配对或家长端不可用只关闭分享，保留老师独立业务。
    if (e?.code === 40400 && version === teacherSession.version && (!current || current())) {
      teacherSession.invalidateTask(taskId)
    }
    throw shareError("generate","本园家长端暂不可用")
  }
}

async function schoolPoster({ taskId, canvasId, palette, fetchShareCard, current }, version) {
  checkPosterAccess(version, current)
  if (!Number.isSafeInteger(taskId) || taskId < 1 || !canvasId || !palette) throw shareError("generate","任务不可用")
  const image = await checkedSchoolCard(taskId, fetchShareCard, current, version)
  checkPosterAccess(version, current)
  const file = [teacherSession.app.app_id, version, taskId, Date.now()].join("-") + ".png"
  const qrPath = wx.env.USER_DATA_PATH + "/" + file
  try {
    await withTimeout(writeBase64File(qrPath,image),8000,"写入小程序码失败")
    checkPosterAccess(version, current)
    const ctx = wx.createCanvasContext(canvasId)
    drawSchoolPoster(ctx,{ layout:TASK_SHARE_LAYOUT, illustration:TASK_SHARE_ILLUSTRATION, qrPath, palette })
    await withTimeout(new Promise(resolve => ctx.draw(false,resolve)),8000,"绘制海报失败")
    checkPosterAccess(version, current)
    const filePath = await withTimeout(exportCanvas(canvasId),10000,"导出海报失败")
    checkPosterAccess(version, current)
    const { width, height } = TASK_SHARE_LAYOUT
    return registerPoster({ filePath, width, height },taskId,version,current,
      active => checkedSchoolCard(taskId,fetchShareCard,active,version,true))
  } catch {
    throw shareError("draw","海报生成失败，请重新打开任务")
  } finally {
    // 只保留微信管理的临时合成图，原始码不进入持久缓存。
    wx.getFileSystemManager().unlink({ filePath:qrPath, success(){}, fail(){} })
  }
}

async function prepareTaskSharePosterUnlocked({
  taskId,
  task,
  className,
  parentCount,
  targetStudentName,
  canvasId,
  palette,
  fetchShareCard
}) {
  if (!taskId || !task || !canvasId || !palette) throw shareError("generate", "分享海报参数不完整")
  let res
  try {
    res = await fetchShareCard(taskId, { silent: true })
  } catch (error) {
    throw shareError("generate", error?.message || "生成家长端小程序码失败")
  }
  const base64 = res?.data?.image_base64 || ""
  if (!base64) throw shareError("generate", "家长端小程序码为空，请检查家长端微信配置")

  const qrPath = `${wx.env.USER_DATA_PATH}/task-share-${taskId}-qr.png`
  try {
    await withTimeout(writeBase64File(qrPath, base64), 8000, "写入小程序码失败")
  } catch (error) {
    throw shareError("write", error?.message || "写入小程序码失败")
  }

  try {
    const ctx = wx.createCanvasContext(canvasId)
    drawPoster(ctx, { task, className, parentCount, targetStudentName, qrPath, palette })
    await withTimeout(new Promise((resolve) => ctx.draw(false, resolve)), 8000, "绘制海报失败")
    const filePath = await withTimeout(exportCanvas(canvasId), 10000, "导出海报失败")
    return { filePath, width: TASK_SHARE_LAYOUT.width, height: TASK_SHARE_LAYOUT.height }
  } catch (error) {
    throw shareError("draw", error?.message || "绘制海报失败")
  }
}

export function prepareTaskSharePoster(options) {
  if (teacherSession) {
    const version = teacherSession.version
    return enqueuePoster(() => schoolPoster(options,version))
  }
  return enqueuePoster(() => prepareTaskSharePosterUnlocked(options))
}

export async function saveTaskSharePoster(options) {
  const version = teacherSession?.version
  return enqueuePoster(async () => {
    const poster = teacherSession ? await schoolPoster(options,version) : await prepareTaskSharePosterUnlocked(options)
    if (teacherSession) checkPosterAccess(version, options.current)
    try {
      await withTimeout(saveImageToAlbum(poster.filePath), 15000, "保存到相册超时")
      if (teacherSession) checkPosterAccess(version, options.current)
    } catch (error) {
      throw shareError("save", error?.message || "保存到相册失败")
    }
    return poster.filePath
  })
}
