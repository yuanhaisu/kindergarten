import test from "node:test"
import assert from "node:assert/strict"
import * as vue from "vue"
import { readFileSync } from "node:fs"

test("核验通过后确认接走是主操作，仍受可确认状态约束", () => {
  const source = readFileSync(new URL("../src/pages/pickup/index.vue", import.meta.url), "utf8")
  assert.match(source, /<AppButton type="primary" :disabled="!canConfirmScan" @click="confirmPickup">/)
})

import { loadSfcSetup } from "./helpers/sfc-setup.mjs"
import * as time from "../src/utils/time.js"
import * as relation from "../src/utils/relation.js"
import * as pickupVerification from "../src/utils/pickupVerification.js"
import {
  PICKUP_VERIFICATION_PHASES,
  canConfirmPickupVerification,
  canTransitionPickupPhase,
  pickupUnauthorizedCopy,
  pickupVerificationErrorPhase,
  transitionPickupPhase
} from "../src/utils/pickupVerification.js"

const PICKUP_FILE = new URL("../src/pages/pickup/index.vue", import.meta.url)

const verifiedData = (overrides = {}) => ({
  verification_id: 901,
  status: "pending",
  verified_at: "2026-12-12T02:00:00Z",
  student: { id: 1, name: "安安", class_name: "向日葵班" },
  person: { id: 7, name: "奶奶（张三）", relation: "grandmother", phone: "138****0000" },
  type_label: "接走",
  remark_required: false,
  ...overrides
})

function createPickupHarness({ verify, confirm, cancel, scan } = {}) {
  const hooks = {}
  const calls = {
    verify: [],
    confirm: [],
    cancel: [],
    scan: 0,
    toasts: [],
    modals: [],
    notify: 0,
    phone: 0,
    warnings: []
  }

  const imports = {
    vue: { computed: vue.computed, ref: vue.ref },
    "@dcloudio/uni-app": {
      onShow: fn => {
        hooks.onShow = fn
      },
      onPullDownRefresh: fn => {
        hooks.onPullDownRefresh = fn
      }
    },
    "@/api/teacher-pickup": {
      fetchTeacherPickupOverview: async () => ({ data: {} }),
      fetchTeacherPickupStudents: async () => ({ data: { list: [] } }),
      fetchStudentAuthPersons: async () => ({ data: { list: [] } }),
      manualTeacherPickup: async () => ({ data: {} }),
      notifyOverdueParent: async () => {
        calls.notify += 1
        return { data: {} }
      },
      verifyTeacherPickup: async payload => {
        calls.verify.push(payload)
        return verify ? verify(payload) : { data: verifiedData() }
      },
      confirmTeacherPickup: async payload => {
        calls.confirm.push(payload)
        if (confirm) return confirm(payload)
        return {
          data: {
            ...verifiedData(),
            verification_status: "confirmed",
            record_id: 555,
            recorded_at: "2026-12-12T02:05:00Z"
          }
        }
      },
      cancelTeacherPickupVerification: async id => {
        calls.cancel.push(id)
        return cancel ? cancel(id) : { data: {} }
      }
    },
    "@/api/teacher-class": {
      fetchTeacherClassInfo: async () => ({ data: { name: "向日葵班" } })
    },
    "@/utils/time": time,
    "@/utils/relation": relation,
    "@/utils/pickupVerification": pickupVerification,
    "@/components/PageShell.vue": {
      default: { render() { return vue.h("div") } }
    },
    "@/components/StateBlock.vue": {
      default: { render() { return vue.h("div") } }
    },
    "@/components/AppButton.vue": {
      default: { render() { return vue.h("button") } }
    }
  }

  const uni = {
    scanCode: options => {
      calls.scan += 1
      if (scan) return scan(options)
      options?.success?.({ result: "QR-TEST-001" })
    },
    showToast: options => calls.toasts.push(options),
    showModal: options => calls.modals.push(options),
    makePhoneCall: () => {
      calls.phone += 1
    },
    stopPullDownRefresh: () => {}
  }
  const consoleMock = {
    warn: (...args) => calls.warnings.push(args),
    info: () => {},
    error: () => {}
  }

  const loaded = loadSfcSetup(PICKUP_FILE, { imports, uni, console: consoleMock })
  return { state: loaded.setup(), hooks, calls }
}

test("系统扫码尚未返回时不重复打开，关闭后的旧结果不能触发核验", async () => {
  let scanner
  const { state, calls } = createPickupHarness({ scan: options => { scanner = options } })
  await state.startScan()
  await state.startScan()
  assert.equal(calls.scan, 1)
  assert.equal(state.scanning.value, true)
  await state.closeScan()
  scanner.success({ result: "late-test" })
  assert.equal(state.scanning.value, false)
  assert.equal(state.showScan.value, false)
  await state.startScan()
  scanner.fail({ errMsg: "scanCode:fail cancel" })
  assert.equal(state.scanning.value, false)
  assert.equal(calls.scan, 2)
})

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

async function scanAndVerify(harness) {
  await harness.state.startScan()
  await flush()
}

test("TC-NEW-PKU-233 接送核验状态机允许 verified/error 自转移，拒绝 confirmed 回退", () => {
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
  // 补填理由留在 verified、重试失败仍是 error，均为同状态刷新。
  assert.equal(transitionPickupPhase("verified", "verified"), "verified")
  assert.equal(transitionPickupPhase("error", "error"), "error")
  assert.equal(canTransitionPickupPhase("confirmed", "verified"), false)
  assert.throws(() => transitionPickupPhase("confirmed", "verified"))
})

test("TC-NEW-PKU-226 未授权按稳定业务码识别，不解析接送人姓名或中文文案", () => {
  assert.equal(
    pickupVerificationErrorPhase({ code: 40310, message: "接送人未在有效授权范围内" }),
    "unauthorized"
  )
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

test("TC-NEW-PKU-234 未授权文案明确无在线通知/电话能力，人工路径按园所流程联系家长", () => {
  const copy = pickupUnauthorizedCopy()
  assert.equal(copy.title, "未在授权名单")
  assert.match(copy.description, /不提供在线通知或电话呼叫/)
  assert.match(copy.description, /按园所流程人工联系家长/)
  assert.doesNotMatch(copy.description, /已联系|已通知|点击拨打/)
  assert.ok(Array.isArray(copy.guide) && copy.guide.length >= 2, "必须给出可执行的人工操作指引")
  assert.match(copy.guide[0], /按园所流程人工联系家长/)
})

test("TC-NEW-PKU-233 真实页面：扫码→核验通过→确认接走→下一位", async () => {
  const harness = createPickupHarness()
  await scanAndVerify(harness)

  assert.equal(harness.calls.scan, 1)
  assert.deepEqual(harness.calls.verify, [{ qr_code: "QR-TEST-001" }])
  assert.equal(harness.state.showScan.value, true)
  assert.equal(harness.state.scanPhase.value, PICKUP_VERIFICATION_PHASES.VERIFIED)
  assert.equal(harness.state.scanResult.value.verification_id, 901)
  assert.equal(harness.state.scanResult.value.person.name, "奶奶（张三）")
  assert.equal(harness.state.canConfirmScan.value, true)

  await harness.state.confirmPickup()
  assert.deepEqual(harness.calls.confirm, [{ verification_id: 901, remark: "" }])
  assert.equal(harness.state.scanPhase.value, PICKUP_VERIFICATION_PHASES.CONFIRMED)
  assert.equal(harness.state.scanComplete.value, true)
  assert.equal(harness.state.scanResult.value.record_id, 555)

  await harness.state.nextScan()
  await flush()
  assert.equal(harness.calls.scan, 2, "下一位必须重新拉起扫码")
  assert.equal(harness.state.scanComplete.value, false)
  assert.equal(harness.state.scanPhase.value, PICKUP_VERIFICATION_PHASES.VERIFIED)
})

test("TC-NEW-PKU-226 真实页面：40310 进入未授权态并只显示人工联系路径", async () => {
  const harness = createPickupHarness({
    verify: async () => {
      throw { code: 40310, message: "接送人未在有效授权范围内" }
    }
  })
  await scanAndVerify(harness)

  assert.equal(harness.state.scanPhase.value, PICKUP_VERIFICATION_PHASES.UNAUTHORIZED)
  assert.equal(harness.state.scanResult.value, null, "未授权不得保留接送人信息")
  assert.equal(harness.state.scanError.value, "接送人未在有效授权范围内")
  assert.equal(harness.state.canConfirmScan.value, false)

  harness.state.showManualContact()
  assert.equal(harness.calls.modals.length, 1)
  const modal = harness.calls.modals[0]
  assert.equal(modal.title, "人工联系路径")
  assert.match(modal.content, /不提供在线通知或电话呼叫/)
  assert.match(modal.content, /按园所流程人工联系家长/)
  assert.match(modal.content, /1\. 按园所流程人工联系家长/)
  assert.equal(harness.calls.notify, 0, "人工路径不得调用在线通知接口")
  assert.equal(harness.calls.phone, 0, "人工路径不得调用拨号能力")
})

test("TC-NEW-PKU-228 真实页面：42220 按错误码进入补填理由态，42200 不进入", async () => {
  let attempts = 0
  const harness = createPickupHarness({
    confirm: async () => {
      attempts += 1
      if (attempts === 1) throw { code: 42220, message: "重复接走或提前接走需填写理由" }
      return {
        data: {
          ...verifiedData(),
          verification_status: "confirmed",
          record_id: 556,
          recorded_at: "2026-12-12T02:06:00Z"
        }
      }
    }
  })
  await scanAndVerify(harness)
  assert.equal(harness.state.scanPhase.value, PICKUP_VERIFICATION_PHASES.VERIFIED)

  await harness.state.confirmPickup()
  assert.equal(harness.state.scanPhase.value, PICKUP_VERIFICATION_PHASES.VERIFIED, "42220 应留在核验通过态补理由")
  assert.equal(harness.state.scanResult.value.remark_required, true)
  assert.equal(harness.state.canConfirmScan.value, false)

  harness.state.scanRemark.value = "  家长临时提前接走  "
  assert.equal(harness.state.canConfirmScan.value, true)
  await harness.state.confirmPickup()
  assert.deepEqual(harness.calls.confirm[1], {
    verification_id: 901,
    remark: "家长临时提前接走"
  })
  assert.equal(harness.state.scanPhase.value, PICKUP_VERIFICATION_PHASES.CONFIRMED)

  // 42200 即使中文文案里带「理由」二字，也不能被当成备注必填（旧实现的 /理由/ 正则回归）。
  const other = createPickupHarness({
    confirm: async () => {
      throw { code: 42200, message: "业务顺序变化，请查看理由说明" }
    }
  })
  await scanAndVerify(other)
  await other.state.confirmPickup()
  assert.equal(other.state.scanPhase.value, PICKUP_VERIFICATION_PHASES.ERROR)
  assert.notEqual(other.state.scanResult.value?.remark_required, true)
  assert.equal(other.state.canConfirmScan.value, true, "普通失败不得切到补理由态")
})

for (const [code, label] of [
  [40910, "核验已过期，请重新扫码"],
  [40911, "核验已取消，请重新扫码"],
  [40912, "核验已确认，请重新扫码"],
  [40913, "其他老师正在核验该二维码"]
]) {
  test(`真实页面：终态 ${code} 丢弃核验，重试必须重新扫码而不是再 confirm`, async () => {
    const harness = createPickupHarness({
      confirm: async () => {
        throw { code, message: label }
      }
    })
    await scanAndVerify(harness)
    await harness.state.confirmPickup()

    assert.equal(harness.state.scanPhase.value, PICKUP_VERIFICATION_PHASES.SCAN, "终态应回到扫码入口")
    assert.equal(harness.state.scanResult.value, null, "终态不得保留 verification_id")
    assert.equal(harness.state.scanError.value, "")
    assert.equal(harness.calls.toasts.at(-1)?.title, label)
    assert.equal(harness.calls.toasts.at(-1)?.icon, "none")

    await harness.state.retryScanError()
    await flush()
    assert.equal(harness.calls.scan, 2, "重试必须重新拉起扫码")
    assert.equal(harness.calls.confirm.length, 1, "终态后不得再次 confirm")
    assert.equal(harness.calls.verify.length, 2)
  })
}
