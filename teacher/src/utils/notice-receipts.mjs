/**
 * 08b 回执名单分页口径（W2-4）。
 *
 * 名单只在请求成功时整体替换/追加。切 tab 的 reset 分支会在发请求前把
 * page 置 1，若请求失败回退到上一份名单，页码必须跟着名单一起还原，
 * 否则下一次「加载更多」会重新拉取已加载页并 append 出重复行（PR 272 P1）。
 */
export const RECEIPT_PAGE_SIZE = 20

export function lastLoadedReceiptPage(rowCount, pageSize = RECEIPT_PAGE_SIZE) {
  const rows = Number(rowCount)
  const size = Number(pageSize)
  if (!Number.isFinite(rows) || rows <= 0 || !Number.isFinite(size) || size <= 0) return 1
  return Math.ceil(rows / size)
}

/**
 * 08b 回执行的「状态 + 时间」。
 *
 * tab 必须传「名单所属 tab」（页面用 receiptLoadedTab），不是当前高亮的
 * receiptActiveTab：切 tab 的请求返回前旧名单还挂在屏幕上，按新 tab 计算
 * 会把未读家长标成「已确认」（PR 272 P2）。
 *
 * need_confirm=false 的通知没有确认语义（确认接口直接拒绝，服务端
 * confirmed/unconfirmed 计数恒 0），已读行只显示「已读」（PR 272 P1）；
 * 有确认语义时「已读」tab 仍按 is_confirmed 二分，与设计基线
 * 08b/app.js「needConfirm ? 待确认 : 已读」一致。
 */
export function receiptRowState(tab, needConfirm, row, formatTime) {
  if (tab === "unread") return { label: "未读", time: "尚未打开", tone: "unread" }
  if (tab === "unconfirmed") {
    return { label: "待确认", time: formatTime(row?.read_at), tone: "pending" }
  }
  if (tab === "confirmed") {
    return { label: "已确认", time: formatTime(row?.confirmed_at), tone: "confirmed" }
  }
  if (!needConfirm) {
    return { label: "已读", time: formatTime(row?.read_at), tone: "read" }
  }
  return row?.is_confirmed
    ? { label: "已确认", time: formatTime(row?.confirmed_at), tone: "confirmed" }
    : { label: "待确认", time: formatTime(row?.read_at), tone: "pending" }
}
