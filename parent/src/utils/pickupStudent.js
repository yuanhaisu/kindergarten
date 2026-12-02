/**
 * 接送子页共用的「当前孩子」解析。
 *
 * 多孩家庭从分享/深链直接进入子页时，本地可能还没有 current_student；
 * 后端对多孩缺 student_id 的请求一律 422。先用 overview 落盘，再返回 id。
 */
import { fetchParentHomeOverview } from "@/api/parent-home"
import { getCurrentStudentId, syncCurrentStudentFromOverview } from "@/utils/currentStudent"

export async function resolvePickupStudentId() {
  const current = getCurrentStudentId()
  if (current) return current
  const overview = await fetchParentHomeOverview()
  syncCurrentStudentFromOverview(overview?.data || {})
  return getCurrentStudentId()
}
