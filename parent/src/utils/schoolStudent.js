import { parentSession } from "./dedicatedSession.mjs"
import { switchStudent } from "@/api/parent-home"
import { fetchStudents } from "@/api/parent-student"

// 专属版收到服务端对本园孩子的确认后才切换。替换页面栈，避免复用旧 tab、表单和媒体。
export async function switchSchoolStudent(id, url, active = () => true) {
  if (!active()) throw { code: "SESSION_CHANGED" }
  if (!parentSession?.canChoose(id)) throw new Error("请重新核实孩子名单")
  const version = parentSession.version
  const current = await parentSession.confirmStudent(id, { switchStudent, fetchStudents })
  if (!active() || version !== parentSession.version) throw { code: "SESSION_CHANGED" }
  const undo = parentSession.choose(id, current)
  try {
    await new Promise((resolve, reject) => {
      uni.reLaunch({
        url: parentSession.albumEntry || url, success: resolve, fail: reject
      })?.then?.(resolve, reject)
    })
  } catch {
    undo()
    throw new Error("切换孩子失败，请重试")
  }
}
