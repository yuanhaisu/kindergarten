/**
 * 接送子页共用的「当前孩子」解析。
 *
 * 多孩家庭从分享/深链直接进入子页时，本地可能还没有 current_student；
 * 后端对多孩缺 student_id 的请求一律 422。先拉 overview 自愈。
 *
 * 但 overview 走的是非严格 parentCtx：多孩缺 student_id 时返回绑定关系里的
 * 第一个孩子。把它落盘等于静默回退默认孩子（PRD 19 明确禁止），家长可能
 * 编辑/删除错孩子的授权人。因此仅在至多一个孩子时才落盘；多孩返回 null，
 * 由页面展示「请先选择孩子」错误态。
 */
import { fetchParentHomeOverview } from "@/api/parent-home"
import { getCurrentStudentId, syncCurrentStudentFromOverview } from "@/utils/currentStudent"

export async function resolvePickupStudentId() {
  const current = getCurrentStudentId()
  if (current) return current
  const overview = await fetchParentHomeOverview()
  const data = overview?.data || {}
  const students = Array.isArray(data.students) ? data.students : []
  if (students.length > 1) return null
  syncCurrentStudentFromOverview(data)
  return getCurrentStudentId()
}
