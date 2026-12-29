export function isRecordTask(task) {
  return Boolean(task) &&
    task.recognition_ritual === "sticker" &&
    task.allow_public === false &&
    task.star_scope === "task" &&
    Number(task.star_goal || 0) === 0
}

function dateKey(value) {
  const match = String(value || "").match(/^(\d{4}-\d{2}-\d{2})/)
  return match ? match[1] : ""
}

function validDateKey(value) {
  const key = dateKey(value)
  if (!key || key !== String(value || "").slice(0, 10)) return ""
  const [year, month, day] = key.split("-").map(Number)
  const parsed = new Date(Date.UTC(year, month - 1, day))
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return ""
  return key
}

export function businessDateFromTask(overview, task) {
  return validDateKey(task?.business_date) || validDateKey(overview?.date)
}

export function createTaskBindReturnRefresh() {
  let pending = false
  return {
    mark() {
      pending = true
    },
    consume(taskId) {
      if (!pending || !Number(taskId)) return false
      pending = false
      return true
    }
  }
}

export function createTaskRequestGuard() {
  let epoch = 0
  const sequences = new Map()
  return {
    invalidate() {
      epoch += 1
      sequences.clear()
    },
    invalidateKinds(kinds) {
      for (const kind of kinds) sequences.set(kind, (sequences.get(kind) || 0) + 1)
    },
    start(kind, context = {}) {
      const id = (sequences.get(kind) || 0) + 1
      sequences.set(kind, id)
      return { epoch, kind, id, context: { ...context } }
    },
    isCurrent(token, context = {}) {
      if (!token || token.epoch !== epoch || sequences.get(token.kind) !== token.id) return false
      return Object.entries(context).every(([key, value]) => token.context[key] === value)
    }
  }
}

function isLateWindow(task, today) {
  const end = dateKey(task?.end_date)
  return Boolean(task?.allow_late_submission) && Number(task?.status) === 1 && Boolean(end) && end < today
}

function isLateCheckin(task, today) {
  if (!isLateWindow(task, today)) return false
  const checkin = task?.current_checkin
  const version = Number(checkin?.version) || 0
  const history = Array.isArray(task?.history_summary) ? task.history_summary : []
  const currentEvent = version ? history.find((item) =>
    Number(item?.version) === version && ["submitted", "modified", "resubmitted"].includes(item?.event_type)
  ) : null
  const submitted = dateKey(currentEvent?.event_at) ||
    (version > 1 ? dateKey(checkin?.updated_at) : dateKey(checkin?.date))
  return Boolean(submitted) && submitted > dateKey(task.end_date)
}

function dayNumber(value) {
  const key = dateKey(value)
  if (!key) return 0
  const [year, month, day] = key.split("-").map(Number)
  return Math.floor(Date.UTC(year, month - 1, day) / 86400000)
}

export function canResubmitCheckin(task, today = "") {
  const checkin = task?.current_checkin
  if (!today || !isRecordTask(task) || !checkin?.withdrawn || Number(task.status) === 0) return false
  const start = dateKey(task.start_date)
  if (start && start > today) return false

  if (task.frequency === "daily") return dateKey(checkin.date) === today
  if (task.frequency === "weekly") {
    const distance = dayNumber(today) - dayNumber(checkin.date)
    return distance >= 0 && distance <= 6
  }
  if (task.frequency === "once") return true
  return false
}

export function submissionMode(task, today = "") {
  if (!isRecordTask(task) || Number(task.status) === 0) return null
  if (!today) {
    const checkin = task.current_checkin
    return task.submitted_current_period && checkin && !checkin.withdrawn ? "modify" : null
  }
  const start = dateKey(task.start_date)
  if (start && start > today) return null

  const checkin = task.current_checkin
  if (checkin?.withdrawn) {
    if (canResubmitCheckin(task, today)) return "resubmit"
    return isLateWindow(task, today) ? "late" : "new"
  }
  if (task.submitted_current_period && checkin) return "modify"
  if (!task.submitted_current_period) return isLateWindow(task, today) ? "late" : "new"
  return null
}

export function taskStatus(task, today = "") {
  if (!task) return { label: "任务不存在", tone: "ended" }
  if (Number(task.status) === 0) {
    if (!task.submitted_current_period || task.current_checkin?.withdrawn) return { label: "已结束·未提交", tone: "ended" }
    return { label: task.responded ? "已结束·已回应" : "已结束·老师未回应", tone: "ended" }
  }
  if (!today) {
    if (task.current_checkin?.withdrawn) return { label: "已撤回", tone: "withdrawn" }
    if (task.submitted_current_period) {
      return task.responded
        ? { label: "老师已回应", tone: "reply" }
        : { label: "等老师看到", tone: "wait" }
    }
    return { label: "状态暂不可用", tone: "muted" }
  }
  if (dateKey(task.start_date) && dateKey(task.start_date) > today) {
    return { label: "未开始", tone: "muted" }
  }
  if (task.current_checkin?.withdrawn) {
    const submittedDate = dateKey(task.current_checkin.date)
    if (!submittedDate || canResubmitCheckin(task, today)) return { label: "已撤回", tone: "withdrawn" }
    return isLateWindow(task, today) ? { label: "可补交", tone: "late" } : { label: "待提交", tone: "todo" }
  }
  if (!task.submitted_current_period) {
    return isLateWindow(task, today) ? { label: "可补交", tone: "late" } : { label: "待提交", tone: "todo" }
  }
  if (task.responded) {
    return { label: isLateCheckin(task, today) ? "已补交·已回应" : "老师已回应", tone: "reply" }
  }
  return { label: isLateCheckin(task, today) ? "已补交·等老师看到" : "等老师看到", tone: isLateCheckin(task, today) ? "late" : "wait" }
}

export function taskWaitingHelper(task, today = "") {
  if (Number(task?.status) === 0) {
    if (!task?.submitted_current_period) {
      return "任务已结束，历史提交和回应都已保留。"
    }
    return task?.responded
      ? "任务已结束，你的提交和老师的回应都已保留。"
      : "任务已结束，你的提交已保留；老师未回应。"
  }
  if (task?.current_checkin && !task.current_checkin.withdrawn) {
    const modify = Boolean(task.can_modify) && submissionMode(task, today) === "modify"
    const withdraw = Boolean(task.can_withdraw)
    if (!modify || !withdraw) {
      const message = task.responded ? "老师的回应已显示。" : "老师回应后会显示在这里。"
      if (modify) return message + "你可以修改提交。"
      if (withdraw) return message + "你可以撤回提交。"
      return message
    }
  }
  if (task?.responded) {
    return isLateWindow(task, today)
      ? "老师的回应已显示。任务允许补交；管理端结束前仍可以修改或撤回。"
      : "老师的回应已显示。截止前仍可以修改或撤回。"
  }
  if (isLateWindow(task, today)) return "任务允许补交，老师仍可回应；管理端结束前仍可以修改或撤回。"
  return "老师会看到你的提交，回应后会显示在这里。截止前可以修改或撤回。"
}

export function taskDetailDisplayState({ loading = false, retrying = false, hasDetail = false, loadError = "" } = {}) {
  const showLoading = Boolean(loading) || (Boolean(retrying) && !hasDetail)
  const showError = !showLoading && Boolean(loadError)
  const showContent = !showLoading && !loadError && hasDetail
  return { showLoading, showError, showContent }
}

export function taskDetailLoadErrorDecision({ keepView = false, preserveForm = false, hasDetail = false, hasChild = false, sameChild = false, missing = false, unbound = false } = {}) {
  const preserve = Boolean(keepView && preserveForm && hasDetail && hasChild && sameChild && !missing && !unbound)
  return { preserveForm: preserve, clearDetail: !preserve }
}

export function taskListDisplayState({ loading = false, retrying = false, hasLoaded = false, loadError = "", taskCount = 0 } = {}) {
  const showLoading = Boolean(loading) || (Boolean(retrying) && !hasLoaded)
  const showFullError = !showLoading && Boolean(loadError) && taskCount === 0
  const showInlineError = !showLoading && (Boolean(loadError) || Boolean(retrying)) && taskCount > 0
  const showEmpty = !showLoading && !loadError && !retrying && hasLoaded && taskCount === 0
  return { showLoading, showFullError, showInlineError, showEmpty }
}

export function historyResponse(row) {
  const response = row?.response_snapshot
  return response?.ritual === "sticker" ? response : null
}

export function historySupplements(row) {
  const rows = Array.isArray(row?.supplements_snapshot) ? row.supplements_snapshot : []
  return rows.filter((item) => item?.ritual === "sticker")
}

function currentResponseId(task) {
  const checkin = task?.current_checkin
  if (checkin && Object.prototype.hasOwnProperty.call(checkin, "response_id")) {
    return Number(checkin.response_id) || 0
  }
  return Number(task?.current_response_id) || 0
}

export function currentTaskResponses(task, responses) {
  if (!task?.responded || !Array.isArray(responses)) return []
  const responseId = currentResponseId(task)
  if (!responseId) return []
  const rows = responses
    .filter((item) => item?.ritual === "sticker")
    .map((item) => ({
      ...item,
      supplements: (Array.isArray(item.supplements) ? item.supplements : []).filter((sup) => sup?.ritual === "sticker")
    }))
  const current = rows.filter((item) => Number(item.id) === responseId)
  return current.slice(-1)
}

export function shouldShowHistory(historyTotal, task) {
  if (Number(task?.status) === 0 && !task?.submitted_current_period && task?.current_checkin) return true
  return Number(historyTotal) > 1 && !task?.responded
}

export function childLabelFromOverview(overview, studentId) {
  const student = overview?.current_student
  if (!student || Number(student.id) !== Number(studentId)) return "当前孩子"
  return [student.name, student.class_name].filter(Boolean).join(" · ") || "当前孩子"
}

export function responseTeacherName(response) {
  return String(response?.teacher?.nickname || "").trim() || "老师"
}

const TASK_STICKERS = {
  heart: { glyph: String.fromCharCode(0xee0e), label: "爱心" },
  flower: { glyph: String.fromCharCode(0xf409), label: "小花" },
  thumb: { glyph: String.fromCharCode(0xf206), label: "点赞" },
  smile: { glyph: String.fromCharCode(0xec8c), label: "微笑" },
  clap: { glyph: String.fromCharCode(0xedf2), label: "鼓掌" }
}

export function taskSticker(key) {
  const sticker = TASK_STICKERS[String(key || "").trim()]
  return sticker ? { ...sticker, fallback: false } : { glyph: "•", label: "贴纸", fallback: true }
}

export function submissionTimestamp(checkin) {
  return String(checkin?.created_at || "")
}

export function submissionError({ content = "", mediaFileId = 0 } = {}) {
  const text = String(content || "")
  if (Array.from(text).length > 200) return "文字最多 200 字"
  const media = Number(mediaFileId) || 0
  if (!Number.isInteger(media) || media < 0) return "照片参数无效"
  if (!text.trim() && !media) return "写一句或添加一张照片后再提交"
  return ""
}

const TASK_IMAGE_EXTENSIONS = new Set(["jpg", "jpeg", "png", "gif", "webp", "heic", "heif", "bmp", "avif"])
const TASK_NON_IMAGE_EXTENSIONS = new Set(["mp3", "wav", "aac", "flac", "amr", "silk", "m4a", "ogg", "mp4", "mov", "avi", "webm", "pdf", "doc", "docx"])

export function isTaskImageMedia(media) {
  const value = typeof media === "string" ? { media_url: media } : media
  if (!value) return false
  const declaredType = String(value.file_type || value.media_type || value.mime_type || "").toLowerCase()
  if (declaredType === "image" || declaredType.startsWith("image/")) return true
  if (["audio", "voice", "video", "document"].includes(declaredType) || /^(audio|video|application)\//.test(declaredType)) return false
  const url = String(value.media_url || value.url || "")
  if (!url) return false
  let path = url.split(/[?#]/, 1)[0]
  try { path = decodeURIComponent(path) } catch (err) {
    console.warn("[taskRecord] 媒体 URL 解码失败:", err?.message || err)
  }
  const extension = path.includes(".") ? path.split(".").pop().toLowerCase() : ""
  if (TASK_IMAGE_EXTENSIONS.has(extension)) return true
  if (TASK_NON_IMAGE_EXTENSIONS.has(extension)) return false
  return true
}

export function emptyTaskForm() {
  return {
    formContent: "",
    formMediaId: 0,
    formMediaPreview: "",
    originalMediaId: 0,
    mediaChanged: false,
    formError: ""
  }
}

export function resolveTaskForm({ form = emptyTaskForm(), task, mode, previousSid = 0, nextSid = 0, preserveForm = false, dedicated = false } = {}) {
  if (preserveForm && Number(previousSid) === Number(nextSid)) return form
  const shouldPrefill = mode === "modify" || mode === "resubmit"
  const checkin = task?.current_checkin
  // 专属端可能因原件不可核实而只返回编号。没有地址不能等同于家长决定移除。
  const unavailable = dedicated && shouldPrefill && Number(checkin?.media_file_id) > 0 && !checkin.media_url
  const imageMedia = shouldPrefill && !unavailable && isTaskImageMedia(checkin)
  const hadMedia = Boolean(checkin?.media_file_id || checkin?.media_url)
  const mediaFileId = imageMedia ? Number(checkin?.media_file_id) || 0 : 0
  return {
    formContent: shouldPrefill ? String(checkin?.content || "") : "",
    formMediaId: mediaFileId,
    formMediaPreview: imageMedia ? String(checkin?.media_url || "") : "",
    originalMediaId: unavailable ? Number(checkin.media_file_id) : mediaFileId,
    mediaChanged: shouldPrefill && hadMedia && !imageMedia && !unavailable,
    formError: ""
  }
}

export function buildNewCheckinPayload({ content = "", mediaFileId = 0 } = {}) {
  const error = submissionError({ content, mediaFileId })
  if (error) throw new Error(error)
  const payload = { content: String(content || "").trim() }
  const media = Number(mediaFileId) || 0
  if (media > 0) payload.media_file_id = media
  return payload
}

export function buildVersionedPayload({ content = "", mediaFileId = 0, mediaChanged = false, version } = {}) {
  const error = submissionError({ content, mediaFileId })
  if (error) throw new Error(error)
  if (!Number.isInteger(Number(version)) || Number(version) <= 0) throw new Error("版本号无效")
  const payload = { content: String(content || "").trim(), version: Number(version) }
  if (mediaChanged) payload.media_file_id = Number(mediaFileId) || 0
  return payload
}
