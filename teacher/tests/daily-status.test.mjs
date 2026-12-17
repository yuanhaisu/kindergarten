import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { parse } from "@vue/compiler-sfc"
import { computed, ref } from "vue"
import * as clock from "../src/utils/time.js"
import * as verify from "../src/utils/pickupVerification.js"

function page(name, exposed, api = {}) {
  const source = readFileSync(new URL("../src/pages/" + name + "/index.vue", import.meta.url), "utf8")
  const setup = parse(source).descriptor.scriptSetup.content.replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  const bindings = { ref, computed, ...clock, ...verify, onLoad() {}, onShow() {}, onPullDownRefresh() {}, ...api }
  return new Function(...Object.keys(bindings), setup + "\nreturn {" + exposed + "} ")(...Object.values(bindings))
}

test("请假不遮挡接走状态，取消或重复点入园都不会误登记", async () => {
  const student = { student_id: 1, name: "测试", on_leave: true, pickup_status: "not_arrived" }
  const roster = page("class", "statusText")
  let modal, calls = 0
  const empty = async () => ({ data: { list: [] } })
  const pickup = page("pickup", "statusPills,handleDropOff", {
    uni: { showModal(m) { modal = m }, showToast() {}, stopPullDownRefresh() {} },
    manualTeacherPickup: async () => { calls++ },
    fetchTeacherPickupStudents: empty, fetchTeacherPickupOverview: empty, fetchTeacherClassInfo: empty
  })
  assert.equal(roster.statusText(student), "今日已请假")
  assert.deepEqual(pickup.statusPills(student).map(p => p.label), ["今日已请假"])
  const cancelled = pickup.handleDropOff(student)
  await pickup.handleDropOff(student)
  modal.success({ confirm: false })
  await cancelled
  assert.equal(calls, 0)
  const accepted = pickup.handleDropOff(student)
  modal.success({ confirm: true })
  await accepted
  assert.equal(calls, 1)
  student.pickup_status = "not_picked_up"
  assert.equal(roster.statusText(student), "未接走")
  assert.deepEqual(pickup.statusPills(student).map(p => p.label), ["今日已请假", "待接走"])
})
