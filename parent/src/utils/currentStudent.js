import { parentSession } from "./dedicatedSession.mjs"

const CURRENT_STUDENT_KEY = "parent_current_student_id"
const HOME_RESELECT_KEY = "parent_home_reselect"

// 只记“待选择”，不保留被拒绝的孩子或名单。刷新、重进时不能把撤权误当作首次登录。
export function homeReselectionRequired() {
  return !parentSession && uni.getStorageSync(HOME_RESELECT_KEY) === true
}

// 重选期间复用原生底栏的抽屉状态。只操作当前首页，不能关掉其他页自己的抽屉。
// 冷启动时组件可能比名单晚挂载，由首页 onReady 和每次 onShow 再同步。
export function syncHomeSelectionBar() {
  if (parentSession || typeof getCurrentPages !== "function") return
  const pages = getCurrentPages()
  const page = pages[pages.length - 1]
  if (page?.route !== "pages/index/index") return
  const bar = page.$vm?.$scope?.getTabBar?.() || page.getTabBar?.()
  if (!bar) return
  const sheetOpen = homeReselectionRequired()
  if (bar.data.sheetOpen !== sheetOpen) bar.setData({ sheetOpen })
}

export function getSelectionRevision() {
  if (parentSession) return parentSession.version
  return Number(uni.getStorageSync("parent_reselection_revision")) || 0
}

function advanceSelection() {
  uni.setStorageSync("parent_reselection_revision", getSelectionRevision() + 1)
}

export function setHomeReselectionRequired(required) {
  if (parentSession) return
  if (required) uni.removeStorageSync(CURRENT_STUDENT_KEY)
  if (homeReselectionRequired() === required) return
  // 与请求层共享代次。重选结束后，撤权前发出的响应也不能再提交首孩。
  advanceSelection()
  if (required) uni.setStorageSync(HOME_RESELECT_KEY, true)
  else uni.removeStorageSync(HOME_RESELECT_KEY)
  syncHomeSelectionBar()
}

/**
 * 当前选中的孩子。
 *
 * 只存 id 数字，不存整个对象 —— 对象里的姓名/班级会随 overview 一起过期，
 * 存下来反而会出现「切了孩子但名字还是旧的」。
 *
 * 注意服务端的行为：`PUT /parent/home/switch-student` 只校验归属后原样返回，
 * **不写任何存储**，所以「当前孩子」完全由本地维护。后端各接口是通过
 * query 参数 `student_id` 接受这个选择的（见 server/internal/handler/http/parent_portal.go
 * 的 parentCtx）。
 */
export function setCurrentStudentId(id) {
  // 专属版只接受当前名单恢复或切换接口的明确确认，页面参数和概览不能代选。
  if (parentSession) return
  const n = Number(id)
  const before = getCurrentStudentId()
  if (before && n !== before) advanceSelection()
  if (!Number.isSafeInteger(n) || n <= 0) {
    uni.removeStorageSync(CURRENT_STUDENT_KEY)
    return
  }
  if (!homeReselectionRequired()) uni.setStorageSync(CURRENT_STUDENT_KEY, n)
}

/**
 * 返回当前孩子 id；未选择时返回 null（不是 undefined）。
 *
 * `uni.getStorageSync` 在 key 不存在时返回空字符串，而 `Number("") === 0`，
 * 所以判定必须用 `n > 0`。调用点统一写 `getCurrentStudentId() || undefined`，
 * 让 GET 请求省略该参数。亲子任务接口要求 student_id 必填（缺失或不属于该家长
 * 直接拒绝，不回退到第一个孩子），任务页面必须先通过 overview 落盘当前孩子。
 */
export function getCurrentStudentId() {
  if (parentSession) return parentSession.studentId
  if (homeReselectionRequired()) return null
  const n = Number(uni.getStorageSync(CURRENT_STUDENT_KEY))
  return n > 0 ? n : null
}

export function clearCurrentStudentId() {
  if (parentSession) return parentSession.forgetStudent()
  uni.removeStorageSync(CURRENT_STUDENT_KEY)
  setHomeReselectionRequired(false)
  // 登出和切园已更新会话代次。
  uni.removeStorageSync("parent_reselection_revision")
}

/**
 * 把接口返回的「当前孩子」落盘。
 *
 * 首次登录、或存储被清空时，这是唯一的自愈入口：overview 返回的
 * current_student 就是服务端认定的当前孩子，把它记下来，
 * 后续页面就有 id 可传了。
 */
export function syncCurrentStudentFromOverview(data) {
  const id = data && data.current_student && data.current_student.id
  // 概览可能先于同页的其他请求完成。被动同步只负责首次填充，
  // 不能覆盖等待期间已明确确认的新选择。主动切换由页面核验后提交。
  if (id && !getCurrentStudentId()) setCurrentStudentId(id)
}
