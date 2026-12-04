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

function isLateWindow(task, today) {
  const end = dateKey(task?.end_date)
  return Boolean(task?.allow_late_submission) && Number(task?.status) === 1 && Boolean(end) && end < today
}

function isLateCheckin(task, today) {
  const submitted = dateKey(task?.current_checkin?.date)
  return isLateWindow(task, today) && Boolean(submitted) && submitted > dateKey(task.end_date)
}

function localToday() {
  const now = new Date()
  const pad = (value) => String(value).padStart(2, "0")
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

function dayNumber(value) {
  const key = dateKey(value)
  if (!key) return 0
  const [year, month, day] = key.split("-").map(Number)
  return Math.floor(Date.UTC(year, month - 1, day) / 86400000)
}

export function canResubmitCheckin(task, today = localToday()) {
  const checkin = task?.current_checkin
  if (!isRecordTask(task) || !checkin?.withdrawn || Number(task.status) === 0) return false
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

export function submissionMode(task, today = localToday()) {
  if (!isRecordTask(task) || Number(task.status) === 0) return null
  const start = dateKey(task.start_date)
  if (start && start > today) return null

  const checkin = task.current_checkin
  if (checkin?.withdrawn) return canResubmitCheckin(task, today) ? "resubmit" : "new"
  if (task.submitted_current_period && checkin) return "modify"
  if (!task.submitted_current_period) return isLateWindow(task, today) ? "late" : "new"
  return null
}

export function taskStatus(task, today = "") {
  if (!task) return { label: "任务不存在", tone: "ended" }
  if (Number(task.status) === 0) {
    if (task.current_checkin?.withdrawn) return { label: "已结束·已撤回", tone: "ended" }
    if (!task.submitted_current_period) return { label: "已结束·未提交", tone: "ended" }
    return { label: task.responded ? "已结束·已回应" : "已结束·未回应", tone: "ended" }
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

export function submissionError({ content = "", mediaFileId = 0 } = {}) {
  const text = String(content || "")
  if (Array.from(text).length > 200) return "文字最多 200 字"
  const media = Number(mediaFileId) || 0
  if (!Number.isInteger(media) || media < 0) return "照片参数无效"
  if (!text.trim() && !media) return "写一句或添加一张照片后再提交"
  return ""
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
