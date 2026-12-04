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
  const submitted = dateKey(task?.current_checkin?.date)
  return isLateWindow(task, today) && Boolean(submitted) && submitted > dateKey(task.end_date)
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
    if (task.current_checkin?.withdrawn) return { label: "已结束·已撤回", tone: "ended" }
    if (!task.submitted_current_period) return { label: "已结束·未提交", tone: "ended" }
    return { label: task.responded ? "已结束·已回应" : "已结束·未回应", tone: "ended" }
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

export function historyResponse(row) {
  const response = row?.response_snapshot
  return response?.ritual === "sticker" ? response : null
}

export function historySupplements(row) {
  const rows = Array.isArray(row?.supplements_snapshot) ? row.supplements_snapshot : []
  return rows.filter((item) => item?.ritual === "sticker")
}

export function shouldShowHistory(historyTotal, responses) {
  return Number(historyTotal) > 1 && !(Array.isArray(responses) && responses.length > 0)
}

export function childLabelFromOverview(overview, studentId) {
  const student = overview?.current_student
  if (!student || Number(student.id) !== Number(studentId)) return "当前孩子"
  return [student.name, student.class_name].filter(Boolean).join(" · ") || "当前孩子"
}

export function responseTeacherName(response) {
  return String(response?.teacher?.nickname || "").trim() || "老师"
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
