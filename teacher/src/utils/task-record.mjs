// Only for handled failures with visible feedback. Do not log a response
// body or the WeChat request URL, which can contain student identifiers.
export function reportTaskRequestFailure(operation, failure) {
  const transient = Number.isInteger(failure?.code) && failure.code >= 50000 && failure.code < 60000
  const transport = /^request:fail\b/.test(failure?.errMsg || "")
  if (!(failure instanceof Error) && (transient || transport)) {
    console.warn("[tasks] request interrupted", operation, transient ? failure.code : "network")
    return
  }
  console.error("[tasks] unexpected request failure", operation,
    Number.isInteger(failure?.code) ? failure.code : failure instanceof Error ? failure.name : "unknown")
}

// 明确的范围拒绝与临时网络异常分开处理。INVALID_SCOPE 包括任务编号或园所不符。
export function isTaskAccessDenied(error) {
  return [40300, 40400, "INVALID_SCOPE"].includes(error?.code)
}

export function watchTaskAccess(session, currentId, clearView) {
  const version = session?.version
  let active = true
  const current = () => active && version === session?.version
  const stop = session?.onTaskInvalidated(id => {
    if (active && (!id || id === currentId())) {
      active = false
      clearView(id)
    }
  })
  return {
    current,
    denied(error) {
      if (!session || !current() || !isTaskAccessDenied(error)) return false
      session.invalidateTask(currentId())
      return true
    },
    dispose() {
      active = false
      stop?.()
    }
  }
}

export const RECORD_TASK_FIXED = Object.freeze({
  recognition_ritual: "sticker",
  allow_public: false,
  star_scope: "task",
  star_goal: 0
})

export const SUPPLEMENT_STICKERS = Object.freeze([
  { key: "flower", label: "小花" },
  { key: "heart", label: "爱心" },
  { key: "thumb", label: "点赞" },
  { key: "smile", label: "微笑" }
])

export const HISTORY_EVENT_LABELS = Object.freeze({
  submitted: "首次提交",
  modified: "修改内容",
  withdrawn: "撤回提交",
  resubmitted: "重新提交"
})

const STRUCTURE_FIELDS = Object.freeze([
  "title",
  "learning_link",
  "frequency",
  "start_date",
  "end_date",
  "target_student_id"
])
const ACTIVITY_LOCKED_FIELDS = Object.freeze([
  "frequency",
  "start_date",
  "end_date",
  "target_student_id"
])

export function isRecordTask(task) {
  return Boolean(
    task &&
    task.recognition_ritual === "sticker" &&
    task.allow_public === false &&
    task.star_scope === "task" &&
    Number(task.star_goal || 0) === 0
  )
}

export function isTaskActive(task, today) {
  if (!task || Number(task.status) !== 1) return false
  if (task.allow_late_submission === true) return true
  const end = String(task.end_date || "").slice(0, 10)
  return !end || !today || end >= today
}

export function checkinTrace(row) {
  const version = Math.max(1, Number(row?.version || 1))
  if (row?.withdrawn_at) {
    return { key: "withdrawn", label: "家长已撤回", version }
  }
  const history = Array.isArray(row?.history_summary) ? row.history_summary : []
  const latest = history.find((item) => item?.event_type && item.event_type !== "submitted")
  if (latest?.event_type === "resubmitted") {
    return { key: "resubmitted", label: "家长已重交", version }
  }
  if (latest?.event_type === "modified" || version > 1) {
    return { key: "modified", label: "家长已修改", version }
  }
  return { key: "submitted", label: "首次提交", version }
}

export function hasPreviousResponse(row) {
  if (typeof row?.has_previous_response === "boolean") return row.has_previous_response
  const history = Array.isArray(row?.history_summary) ? row.history_summary : []
  return history.some((item) => Boolean(item?.response_snapshot))
}

export function historyEventLabel(eventType) {
  return HISTORY_EVENT_LABELS[eventType] || "版本更新"
}

export function lockedFieldsForTask(task, submissionHistoryCount) {
  const locked = []
  if (Number(submissionHistoryCount || 0) > 0) locked.push(...STRUCTURE_FIELDS)
  if (task?.activity_id) {
    for (const field of ACTIVITY_LOCKED_FIELDS) {
      if (!locked.includes(field)) locked.push(field)
    }
  }
  return locked
}

function requirementsOf(value) {
  return String(value || "")
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean)
}

export function taskCreatePayload(form) {
  return {
    title: String(form.title || "").trim(),
    description: String(form.description || "").trim(),
    requirements: requirementsOf(form.requirements),
    learning_link: String(form.learning_link || "").trim(),
    target_student_id: Number(form.target_student_id || 0),
    frequency: form.frequency,
    start_date: form.start_date,
    end_date: form.end_date,
    allow_late_submission: Boolean(form.allow_late_submission),
    ...RECORD_TASK_FIXED
  }
}

export function taskEditPayload(form, { lockedFields = [] } = {}) {
  const locked = new Set(lockedFields)
  const payload = {
    description: String(form.description || "").trim(),
    requirements: requirementsOf(form.requirements),
    allow_late_submission: Boolean(form.allow_late_submission)
  }
  for (const field of STRUCTURE_FIELDS) {
    if (locked.has(field)) continue
    if (field === "target_student_id") {
      payload[field] = Number(form[field] || 0)
    } else {
      payload[field] = String(form[field] || "").trim()
    }
  }
  return payload
}

export function canSubmitTaskForm(form, studentsReady = false, { existingTargetID = 0 } = {}) {
  if (!String(form?.title || "").trim() || !String(form?.learning_link || "").trim()) return false
  const target = Number(form?.target_student_id || 0)
  return target === 0 || (target > 0 && (studentsReady || target === Number(existingTargetID || 0)))
}

export function recordResponsePayload(stickerKey, content) {
  const key = String(stickerKey || "").trim()
  if (!SUPPLEMENT_STICKERS.some((item) => item.key === key)) {
    throw new Error("请选择贴纸")
  }
  const text = String(content || "").trim()
  if (text.length > 100) throw new Error("回应文字最多 100 字")
  return { ritual: "sticker", sticker_key: key, content: text }
}

export function visibleRecordResponse(response) {
  if (!response || response.ritual !== "sticker") return null
  return response
}

const RECORD_IMAGE_EXTENSIONS = new Set(["jpg", "jpeg", "png", "gif", "webp", "heic", "heif", "bmp", "avif"])
const RECORD_NON_IMAGE_EXTENSIONS = new Set(["mp3", "wav", "aac", "flac", "amr", "silk", "m4a", "ogg", "mp4", "mov", "avi", "webm", "pdf", "doc", "docx"])

export function isRecordImageMedia(media) {
  const value = typeof media === "string" ? { media_url: media } : media
  if (!value) return false
  const declaredType = String(value.file_type || value.media_type || value.mime_type || "").toLowerCase()
  if (declaredType === "image" || declaredType.startsWith("image/")) return true
  if (["audio", "voice", "video", "document"].includes(declaredType) || /^(audio|video|application)\//.test(declaredType)) return false
  const url = String(value.media_url || value.url || "")
  if (!url) return false
  let path = url.split(/[?#]/, 1)[0].replace(/^[a-z][a-z\d+.-]*:\/\/[^/]+/i, "")
  try {
    path = decodeURIComponent(path)
  } catch (e) {
    console.warn("[task-record] media URL decode failed:", e?.message || e)
  }
  const extension = path.includes(".") ? path.split(".").pop().toLowerCase() : ""
  if (RECORD_NON_IMAGE_EXTENSIONS.has(extension)) return false
  return !extension || RECORD_IMAGE_EXTENSIONS.has(extension)
}
