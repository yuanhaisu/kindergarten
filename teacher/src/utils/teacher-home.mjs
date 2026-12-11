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
  const count = Number(student.bound_parent_count)
  const boundText = Number.isFinite(count) && student.bound_parent_count !== null && student.bound_parent_count !== undefined
    ? `已绑定 ${count} 位家长`
    : "绑定信息暂不可用"
  const relation = String(student.primary_parent?.relation_label || "").trim()
  const parentName = String(student.primary_parent?.name || "").trim()
  return {
    id: student.student_id ?? student.id,
    name: String(student.name || "").trim() || "孩子",
    studentNo,
    boundText,
    primaryText: [relation, parentName].filter(Boolean).join(" ") || "暂无主家长",
    canCopy: Boolean(studentNo)
  }
}

export function homeGrowthCard(log = {}, className = "", businessDate = "") {
  const count = Number(log.related_students_count)
  let title = "全班"
  if (log.target_type === 2) {
    title = Number.isFinite(count) && log.related_students_count !== null && log.related_students_count !== undefined
      ? `${count} 位孩子`
      : "个别记录"
  }
  const recordDate = String(log.date || log.created_at || "").slice(0, 10)
  const clock = formatClock(log.created_at)
  const dateText = recordDate && recordDate === businessDate ? "今天" : recordDate
  const media = Array.isArray(log.media_preview) ? log.media_preview.filter(item => item?.thumb_url) : []
  return {
    id: log.id,
    title,
    meta: [String(className || "").trim() || "本班", [dateText, clock].filter(Boolean).join(" ")].filter(Boolean).join(" · "),
    tag: String(log.performance_tags?.[0] || "").trim() || (log.target_type === 2 ? "个体记录" : "班级记录"),
    commentsText: `${Number(log.comments_count) || 0} 条评论`,
    content: String(log.content || "").trim(),
    media
  }
}
