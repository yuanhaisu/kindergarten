// 老师 DNA 画布只属于老师端；放进 shared tokens.json 会改变 parent 的 token 指纹。
export const TEACHER_DNA_CANVAS_LIGHT = "#F4F0E7"

function numericValue(value) {
  if (value === null || value === undefined || value === "") return null
  const count = Number(value)
  return Number.isFinite(count) ? count : null
}

function formatClock(value) {
  const date = value ? new Date(value) : null
  if (!date || Number.isNaN(date.getTime())) return ""
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`
}

export function homeClassLine(overview = {}) {
  const name = String(overview?.class_info?.name || overview?.class_name || "").trim()
  const role = String(overview?.class_info?.title_label || overview?.role || "").trim()
  return [name, role].filter(Boolean).join(" · ") || "班级信息暂不可用"
}

function parseDateKey(value) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!match) return null
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  return Number.isNaN(date.getTime()) ? null : date
}

function dateKey(date) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, "0")
  const d = String(date.getDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

export function filterHomeGrowth(logs = [], range = "today", businessDate = "") {
  const today = parseDateKey(businessDate)
  if (!today) return []
  const monday = new Date(today)
  monday.setDate(today.getDate() - ((today.getDay() + 6) % 7))
  const sunday = new Date(monday)
  sunday.setDate(monday.getDate() + 6)
  const start = dateKey(monday)
  const end = dateKey(sunday)
  const todayKey = dateKey(today)
  return logs.filter(item => {
    const key = String(item?.date || item?.created_at || "").slice(0, 10)
    return range === "week" ? key >= start && key <= end : key === todayKey
  })
}

export function homeInviteRow(student = {}) {
  const studentNo = String(student.student_no || "").trim()
  const count = numericValue(student.bound_parent_count)
  const boundText = count === null ? "绑定信息暂不可用" : `已绑定 ${count} 位家长`
  const relation = String(student.primary_parent?.relation_label || "").trim()
  const parentName = String(student.primary_parent?.name || "").trim()
  return {
    id: student.student_id ?? student.id,
    name: String(student.name || "").trim() || "孩子",
    studentNo,
    boundText,
    primaryText: [relation, parentName].filter(Boolean).join(" ") || "主家长暂不可用",
    canCopy: Boolean(studentNo)
  }
}

export function homeGrowthCard(log = {}, className = "", businessDate = "") {
  const targetType = Number(log.target_type)
  const count = numericValue(log.related_students_count)
  const comments = numericValue(log.comments_count)
  let title = "范围暂不可用"
  let tag = "成长记录"
  if (targetType === 1) {
    title = "全班"
    tag = "班级记录"
  } else if (targetType === 2) {
    title = count === null ? "个别记录" : `${count} 位孩子`
    tag = "个体记录"
  }
  const recordDate = String(log.date || log.created_at || "").slice(0, 10)
  const clock = formatClock(log.created_at)
  const dateText = recordDate && recordDate === businessDate ? "今天" : recordDate
  const media = Array.isArray(log.media_preview) ? log.media_preview.filter(item => item?.thumb_url) : []
  return {
    id: log.id,
    title,
    meta: [String(className || "").trim() || "本班", [dateText, clock].filter(Boolean).join(" ")].filter(Boolean).join(" · "),
    tag: String(log.performance_tags?.[0] || "").trim() || tag,
    commentsText: comments === null ? "评论暂不可用" : `${comments} 条评论`,
    content: String(log.content || "").trim(),
    media
  }
}

export function homeFeedSub({ loading = false, loaded = false, error = "", filter = "today", count = 0 } = {}) {
  if (loading && !loaded) return "作品加载中"
  if (error && !loaded) return "作品暂不可用"
  return `${filter === "week" ? "本周" : "今天"} ${count} 条作品`
}

export function homeTodoSub({ loading = false, loaded = false, error = "", pendingCount = 0 } = {}) {
  if (loading && !loaded) return "待处理事项加载中"
  if (error && !loaded) return "待处理事项暂不可用"
  return `${pendingCount} 件 · 今天要处理的班级事务`
}

export function homeTodoKey(todo) {
  return String(todo?.id || todo?.reference_id || todo?.title || "")
}

export function mergeHomeTodos(todos = [], processed = {}) {
  const merged = new Map()
  for (const todo of Array.isArray(todos) ? todos : []) {
    merged.set(homeTodoKey(todo), todo)
  }
  for (const [key, result] of Object.entries(processed || {})) {
    if (result?.todo && !merged.has(key)) merged.set(key, result.todo)
  }
  return Array.from(merged.values())
}
