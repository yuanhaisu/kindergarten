// 媒体页共用的当前孩子解析：显式 ID 永不回退，未传时只接受有效本地选择或单孩家庭。
export function parseRequestedStudentId(raw) {
  if (raw === undefined || raw === null) return null
  const text = String(raw)
  const id = Number(text)
  if (!/^[1-9]\d*$/.test(text) || !Number.isSafeInteger(id)) return -1
  return id
}

export function resolveMediaStudentId(requestedStudentId, students, localStudentId, session = null) {
  if (requestedStudentId === -1) return { error: "无效的孩子信息" }
  // 专属版的 URL 只能核对当前选择，不能凭兄弟姐妹的有效编号换孩子。
  if (session) {
    if (session.matchesSelection(students) && (!requestedStudentId || requestedStudentId === session.studentId)) {
      return { id: session.studentId }
    }
    return { error: "请重新选择孩子后查看相册" }
  }
  if (requestedStudentId) {
    const requested = requestedStudentId
    if (!students.some((item) => Number(item.id) === requested)) {
      return { error: "无权查看该孩子的媒体" }
    }
    return { id: requested }
  }
  const localId = Number(localStudentId)
  if (localId > 0 && students.some((item) => Number(item.id) === localId)) return { id: localId }
  if (students.length === 1) return { id: Number(students[0].id) }
  return { error: "请选择孩子后查看相册" }
}
