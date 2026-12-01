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
