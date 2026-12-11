import test from "node:test"
import assert from "node:assert/strict"

import {
  authorizedPersonBadge,
  authorizedTypeLabel,
  buildAuthorizedPersonPayload,
  endOfDayRfc3339,
  expiryDateKey,
  expiryDateLabel,
  formatDurationMinutes,
  isAuthorizedPersonEffective,
  isAuthorizedPersonExpired,
  pickupCodePhase,
  pickupStateLabel,
  pickupStateTone
} from "../src/utils/pickup.mjs"
import { groupPickupHistory } from "../src/utils/pickupHistory.mjs"

const NOW = Date.parse("2026-12-02T10:00:00+08:00")

test("接送状态只映射服务端三态，未知值兜底", () => {
  assert.equal(pickupStateLabel("not_arrived"), "未入园")
  assert.equal(pickupStateLabel("in_park"), "在园中")
  assert.equal(pickupStateLabel("picked_up"), "已接走")
  assert.equal(pickupStateLabel("unknown"), "未入园")
  assert.equal(pickupStateTone("in_park"), "pine")
  assert.equal(pickupStateTone("bad"), "muted")
})

test("已接走优先于指定状态：码一定失效", () => {
  assert.equal(pickupCodePhase({ todayState: "picked_up", designationState: "active" }), "used")
})

test("未接走时按今日指定状态决定能否出示", () => {
  assert.equal(pickupCodePhase({ todayState: "in_park", designationState: "active" }), "ready")
  assert.equal(pickupCodePhase({ todayState: "not_arrived", designationState: "none" }), "empty")
  assert.equal(pickupCodePhase({ todayState: "in_park", designationState: "auth_invalid" }), "empty")
})

test("接送历史按日期分组并按当天时间排序，保留关系与异常标记", () => {
  const groups = groupPickupHistory([
    { id: 2, date: "2026-12-04", type: 2, type_label: "接走", recorded_at: "2026-12-04T09:12:00+08:00", pickup_name: "王磊", pickup_relation: "father", is_abnormal: false },
    { id: 1, date: "2026-12-04", type: 1, type_label: "送入", recorded_at: "2026-12-04T07:52:00+08:00", pickup_name: "妈妈", pickup_relation: "mother", is_abnormal: true },
    { id: 3, date: "2026-12-03", type: 2, recorded_at: "2026-12-03T17:12:00+08:00", pickup_name: "王磊", pickup_relation: "father", is_abnormal: false }
  ])

  assert.equal(groups.length, 2)
  assert.deepEqual(groups[0].rows.map((row) => row.id), [1, 2])
  assert.equal(groups[0].rows[0].relation, "妈妈")
  assert.equal(groups[0].rows[0].abnormal, true)
  assert.equal(groups[1].rows[0].typeLabel, "接走")
  assert.equal(groups[1].rows[0].isOut, true)
})

test("正常送入未记录关系时不展示“其他”", () => {
  const groups = groupPickupHistory([
    { id: 1, date: "2026-12-04", type: 1, type_label: "送入", recorded_at: "2026-12-04T07:52:00+08:00", pickup_name: "", pickup_relation: "", is_abnormal: false }
  ])

  assert.equal(groups[0].rows[0].name, "")
  assert.equal(groups[0].rows[0].relation, "")
})

test("在园时长格式与空值", () => {
  assert.equal(formatDurationMinutes(0), "0分钟")
  assert.equal(formatDurationMinutes(45), "45分钟")
  assert.equal(formatDurationMinutes(60), "1小时")
  assert.equal(formatDurationMinutes(252), "4小时12分")
  assert.equal(formatDurationMinutes(null), "")
  assert.equal(formatDurationMinutes(undefined), "")
  assert.equal(formatDurationMinutes("bad"), "")
  assert.equal(formatDurationMinutes(-1), "")
})

test("有效期判定只认可解析且早于现在的 expire_at", () => {
  assert.equal(isAuthorizedPersonExpired({ expire_at: "2026-12-01T00:00:00Z" }, NOW), true)
  assert.equal(isAuthorizedPersonExpired({ expire_at: "2026-12-03T00:00:00Z" }, NOW), false)
  assert.equal(isAuthorizedPersonExpired({ expire_at: null }, NOW), false)
  assert.equal(isAuthorizedPersonExpired({ expire_at: "not-a-date" }, NOW), false)
})

test("可接走必须同时满足未撤销、已通过、未过期、允许接走", () => {
  const base = { status: 1, review_status: 1, expire_at: null, allow_pickup: true }
  assert.equal(isAuthorizedPersonEffective(base, NOW), true)
  assert.equal(isAuthorizedPersonEffective({ ...base, status: 0 }, NOW), false)
  assert.equal(isAuthorizedPersonEffective({ ...base, review_status: 0 }, NOW), false)
  assert.equal(isAuthorizedPersonEffective({ ...base, review_status: 2 }, NOW), false)
  assert.equal(isAuthorizedPersonEffective({ ...base, allow_pickup: false }, NOW), false)
  assert.equal(
    isAuthorizedPersonEffective({ ...base, expire_at: "2026-12-01T00:00:00Z" }, NOW),
    false
  )
})

test("徽标优先级：撤销 > 未通过 > 待审核 > 已过期 > 已通过", () => {
  const expired = "2026-12-01T00:00:00Z"
  assert.equal(authorizedPersonBadge({ status: 0, review_status: 1, expire_at: expired }, NOW).key, "revoked")
  assert.equal(authorizedPersonBadge({ status: 1, review_status: 2, expire_at: expired }, NOW).key, "rejected")
  assert.equal(authorizedPersonBadge({ status: 1, review_status: 0, expire_at: expired }, NOW).key, "pending")
  assert.equal(authorizedPersonBadge({ status: 1, review_status: 1, expire_at: expired }, NOW).key, "expired")
  assert.equal(authorizedPersonBadge({ status: 1, review_status: 1, expire_at: null, allow_pickup: false }, NOW).key, "pickup_disabled")
  assert.equal(authorizedPersonBadge({ status: 1, review_status: 1, expire_at: null }, NOW).key, "active")
  assert.equal(authorizedPersonBadge(null, NOW), null)
})

test("授权类型优先使用服务端标签", () => {
  assert.equal(authorizedTypeLabel({ auth_type_label: "长期授权" }), "长期授权")
  assert.equal(authorizedTypeLabel({ auth_type: "temporary" }), "临时授权")
  assert.equal(authorizedTypeLabel({ auth_type: "permanent" }), "长期授权")
  assert.equal(authorizedTypeLabel(null), "")
})

test("到期日展示按本地年月日", () => {
  // 用本地时间构造，展示结果不依赖 runner 时区
  assert.equal(expiryDateLabel(new Date(2026, 11, 31, 23, 59).toISOString()), "2026年12月31日")
  assert.equal(expiryDateLabel("not-a-date"), "")
  assert.equal(expiryDateLabel(null), "")
})

test("到期日按本地日期换算，不用 UTC 切片", () => {
  // 取本地 12-31 的边界时刻，使同一时刻的 UTC 日期落在相邻一天：
  // 东时区取 00:00（UTC 仍在 12-30），西时区取 23:59（UTC 已到次年 01-01）。
  // UTC runner 上两者必然相同，无法区分本地日期与 UTC 切片；其余时区必须能区分。
  const offsetMinutes = -new Date(2026, 11, 31, 12).getTimezoneOffset() // 东半球为正
  const expireAt = (
    offsetMinutes > 0 ? new Date(2026, 11, 31, 0, 0) : new Date(2026, 11, 31, 23, 59)
  ).toISOString()

  if (offsetMinutes !== 0) {
    assert.notEqual(expireAt.slice(0, 10), "2026-12-31")
  }
  assert.equal(expiryDateKey(expireAt), "2026-12-31")
  assert.equal(expiryDateKey("not-a-date"), "")
  assert.equal(expiryDateKey(null), "")
})

test("到期日提交为当天 23:59:59（本地时区）", () => {
  const iso = endOfDayRfc3339("2026-12-31")
  const expected = new Date(2026, 11, 31, 23, 59, 59, 0).toISOString()
  assert.equal(iso, expected)
  assert.equal(endOfDayRfc3339("2026-12-31T00:00:00Z"), "")
  assert.equal(endOfDayRfc3339(""), "")
})

test("创建载荷：默认长期，不含 expire_at / sms_code / id_card_number 空值", () => {
  const payload = buildAuthorizedPersonPayload({
    mode: "create",
    name: " 王磊 ",
    relation: "maternal_grandmother",
    phone: "13800006721",
    allowPickup: true,
    allowViewRecord: false,
    allowViewStatus: false,
    allowGrowthView: false,
    notifyOnPickup: true
  })
  assert.deepEqual(payload, {
    name: "王磊",
    relation: "maternal_grandmother",
    auth_type: "permanent",
    allow_pickup: true,
    allow_view_record: false,
    allow_view_status: false,
    allow_growth_view: false,
    notify_on_pickup: true,
    phone: "13800006721"
  })
  assert.equal("expire_at" in payload, false)
  assert.equal("sms_code" in payload, false)
  assert.equal("id_card_number" in payload, false)
})

test("创建载荷：临时授权带上当天 23:59:59 的 expire_at", () => {
  const payload = buildAuthorizedPersonPayload({
    mode: "create",
    name: "王磊",
    relation: "father",
    phone: "13800006721",
    authType: "temporary",
    expireDate: "2026-12-31"
  })
  assert.equal(payload.auth_type, "temporary")
  assert.equal(payload.expire_at, endOfDayRfc3339("2026-12-31"))
})

test("创建载荷：缺姓名/关系/手机号/到期日都拒绝", () => {
  const base = { mode: "create", name: "王磊", relation: "father", phone: "13800006721" }
  assert.throws(() => buildAuthorizedPersonPayload({ ...base, name: " " }), /姓名/)
  assert.throws(() => buildAuthorizedPersonPayload({ ...base, relation: "" }), /关系/)
  assert.throws(() => buildAuthorizedPersonPayload({ ...base, phone: "" }), /手机号/)
  assert.throws(() => buildAuthorizedPersonPayload({ ...base, phone: "123" }), /11 位手机号/)
  assert.throws(
    () => buildAuthorizedPersonPayload({ ...base, authType: "temporary", expireDate: "" }),
    /到期日/
  )
})

test("编辑载荷：手机号留空省略，绝不回写掩码或身份证号", () => {
  const payload = buildAuthorizedPersonPayload({
    mode: "edit",
    name: "王磊",
    relation: "father",
    phone: "",
    idCard: "430000199001011234",
    avatar: "https://cdn.example.com/a.jpg",
    allowPickup: true,
    notifyOnPickup: true
  })
  assert.equal("phone" in payload, false)
  assert.equal("id_card_number" in payload, false)
  assert.equal(payload.avatar, "https://cdn.example.com/a.jpg")
  assert.throws(
    () => buildAuthorizedPersonPayload({ mode: "edit", name: "王磊", relation: "father", phone: "138****6721" }),
    /完整手机号/
  )
})

test("编辑载荷：已有到期日不能改回长期", () => {
  assert.throws(
    () =>
      buildAuthorizedPersonPayload({
        mode: "edit",
        name: "王磊",
        relation: "father",
        authType: "permanent",
        hadExpiry: true
      }),
    /删除后重新添加/
  )
  const renewed = buildAuthorizedPersonPayload({
    mode: "edit",
    name: "王磊",
    relation: "father",
    authType: "temporary",
    hadExpiry: true,
    expireDate: "2027-01-31"
  })
  assert.equal(renewed.expire_at, endOfDayRfc3339("2027-01-31"))
})

test("新的 11 位手机号在编辑时允许提交", () => {
  const payload = buildAuthorizedPersonPayload({
    mode: "edit",
    name: "王磊",
    relation: "father",
    phone: "13900001111"
  })
  assert.equal(payload.phone, "13900001111")
})
