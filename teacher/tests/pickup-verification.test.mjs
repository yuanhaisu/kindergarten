import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

import {
  PICKUP_VERIFICATION_PHASES,
  canConfirmPickupVerification,
  canTransitionPickupPhase,
  pickupUnauthorizedCopy,
  pickupVerificationErrorPhase,
  transitionPickupPhase
} from "../src/utils/pickupVerification.js"

test("TC-NEW-PKU-233 接送核验状态机覆盖 scan/verified/confirmed/unauthorized/error/next", () => {
  assert.deepEqual(PICKUP_VERIFICATION_PHASES, {
    SCAN: "scan",
    LOADING: "loading",
    VERIFIED: "verified",
    CONFIRMED: "confirmed",
    UNAUTHORIZED: "unauthorized",
    ERROR: "error"
  })
  assert.equal(transitionPickupPhase("scan", "loading"), "loading")
  assert.equal(transitionPickupPhase("loading", "verified"), "verified")
  assert.equal(transitionPickupPhase("verified", "confirmed"), "confirmed")
  assert.equal(transitionPickupPhase("confirmed", "scan"), "scan")
  assert.equal(canTransitionPickupPhase("confirmed", "verified"), false)
  assert.throws(() => transitionPickupPhase("confirmed", "verified"))
})

test("TC-NEW-PKU-226 未授权按稳定业务码识别，不解析接送人姓名或中文文案", () => {
  assert.equal(pickupVerificationErrorPhase({ code: 40310, message: "接送人未在有效授权范围内" }), "unauthorized")
  assert.equal(pickupVerificationErrorPhase({ code: 42210, message: "二维码无效或已过期" }), "error")
  assert.equal(pickupVerificationErrorPhase(new Error("network")), "error")
})

test("TC-NEW-PKU-228 提前或重复接走未填理由时禁止确认", () => {
  const pending = { verification_id: 9, remark_required: false }
  assert.equal(canConfirmPickupVerification(pending, "", false), true)
  assert.equal(canConfirmPickupVerification(pending, "", true), false)
  assert.equal(canConfirmPickupVerification(null, "", false), false)

  const early = { verification_id: 9, remark_required: true, remark_reason: "early" }
  assert.equal(canConfirmPickupVerification(early, "   ", false), false)
  assert.equal(canConfirmPickupVerification(early, "家长临时提前接走", false), true)
})

test("TC-NEW-PKU-234 未授权只提供明确人工联系路径，不伪造在线联系", () => {
  const copy = pickupUnauthorizedCopy()
  assert.equal(copy.title, "未在授权名单")
  assert.match(copy.description, /人工核实/)
  assert.doesNotMatch(copy.description, /已联系|通知家长|拨号/)
})

const pickupPage = readFileSync(new URL("../src/pages/pickup/index.vue", import.meta.url), "utf8")
const pickupApi = readFileSync(new URL("../src/api/teacher-pickup.js", import.meta.url), "utf8")

test("TC-NEW-PKU-233 生产页接入 verify/confirm/cancel，不再把 scan 当立即登记", () => {
  assert.match(pickupApi, /\/teacher\/pickup\/verify/)
  assert.match(pickupApi, /\/teacher\/pickup\/confirm/)
  assert.match(pickupApi, /\/teacher\/pickup\/verifications\//)
  assert.match(pickupPage, /verifyTeacherPickup\(/)
  assert.match(pickupPage, /confirmTeacherPickup\(/)
  assert.match(pickupPage, /cancelTeacherPickupVerification\(/)
  assert.doesNotMatch(pickupPage, /scanTeacherPickup\(/)
  assert.match(pickupPage, /verification_id/)
  assert.match(pickupPage, /remark: scanRemark\.value\.trim\(\)/)
})

test("TC-NEW-PKU-233 成功条与下一位支持连续核验", () => {
  assert.match(pickupPage, /scan-success-title">已接走/)
  assert.match(pickupPage, /@click="nextScan"/)
  assert.match(pickupPage, /function nextScan\(\)\s*\{\s*resetScan\(\)\s*startScan\(\)/)
})

test("TC-NEW-PKU-226 未授权分支不渲染接送人姓名、手机号或旧结果", () => {
  const unauthorizedBlock =
    pickupPage.split("scanPhase === 'unauthorized'")[1]?.split("scanPhase === 'error'")[0] || ""
  assert.match(unauthorizedBlock, /人工联系路径/)
  assert.match(unauthorizedBlock, /取消/)
  assert.doesNotMatch(unauthorizedBlock, /scanResult|scanPerson|scanStudentName|person\.name|notifyOverdueParent/)
})

test("TC-NEW-PKU-234 联系家长只走明确人工说明，不调用通知或拨号能力", () => {
  const contactFunction = pickupPage.split("function showManualContact()")[1]?.split("function noop()")[0] || ""
  assert.match(contactFunction, /uni\.showModal/)
  assert.match(contactFunction, /unauthorizedCopy\.description/)
  assert.doesNotMatch(contactFunction, /makePhoneCall|notifyOverdueParent|contactParent/)
})
