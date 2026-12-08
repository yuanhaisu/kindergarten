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
 * 管理页传 validateCurrent，每次 onShow 都用 overview 复核本地选择；失效时
 * 抛错而不是回退首孩，调用方必须清空旧孩数据。
 */
import { fetchParentHomeOverview } from "@/api/parent-home"
import { getCurrentStudentId, syncCurrentStudentFromOverview } from "@/utils/currentStudent"

export async function resolvePickupStudentId({ validateCurrent = false } = {}) {
  const current = getCurrentStudentId()
  if (current && !validateCurrent) return current
  const overview = await fetchParentHomeOverview(current, { silent: true })
  // 页面隐藏期间家长可能已切到另一个孩子；旧 overview 只能用于原请求，不得写回。
  const latest = getCurrentStudentId()
  if (latest !== current) return latest
  const data = overview?.data || {}
  const students = Array.isArray(data.students) ? data.students : []
  if (current) {
    const resolvedSid = Number(data.current_student?.id || 0)
    if (
      resolvedSid !== current ||
      (students.length > 0 && !students.some(item => Number(item.id) === current))
    ) {
      throw new Error("当前孩子已失效，请重新选择")
    }
  }
  if (!current && students.length > 1) return null
  syncCurrentStudentFromOverview(data)
  return getCurrentStudentId()
}
