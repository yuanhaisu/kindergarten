import { parentSession } from "./dedicatedSession.mjs"

/**
 * 19 → 20 的编辑快照。
 *
 * 走 storage 而不是再开一个详情接口：列表响应里已经带了编辑所需的全部字段。
 * key 带 studentId + id，避免切换孩子后拿错人。
 */
const KEY_PREFIX = "pickup_authorized_person_snapshot"

function keyOf(studentId, id) {
  return `${KEY_PREFIX}:${studentId || "0"}:${id}`
}

export function cacheAuthorizedPersonSnapshot(studentId, person) {
  if (parentSession) return
  if (!person?.id) return
  try {
    uni.setStorageSync(keyOf(studentId, person.id), person)
  } catch (err) {
    // 缓存失败不影响主流程：20 会回退到拉列表按 id 查找
    console.warn("[pickup-cache] snapshot save failed:", err?.message || err)
  }
}

export function readAuthorizedPersonSnapshot(studentId, id) {
  if (parentSession) return null
  if (!id) return null
  try {
    const value = uni.getStorageSync(keyOf(studentId, id))
    return value && typeof value === "object" ? value : null
  } catch (err) {
    console.warn("[pickup-cache] snapshot read failed:", err?.message || err)
    return null
  }
}

export function clearAuthorizedPersonSnapshot(studentId, id) {
  if (parentSession) return
  if (!id) return
  try {
    uni.removeStorageSync(keyOf(studentId, id))
  } catch (err) {
    console.warn("[pickup-cache] snapshot clear failed:", err?.message || err)
  }
}
