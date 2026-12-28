import test from "node:test"
import assert from "node:assert/strict"
import { computed, ref } from "vue"

import { loadSfcSetup } from "./helpers/sfc-setup.mjs"
import { NOTICE_CATEGORIES, noticeCategoryLabel } from "../src/utils/notice.js"
import { relationLabel } from "../src/utils/relation.js"
import {
  RECEIPT_PAGE_SIZE,
  lastLoadedReceiptPage,
  receiptRowState
} from "../src/utils/notice-receipts.mjs"

function createNoticeHarness() {
  const hooks = {}
  const calls = { notices: [], detail: [], receipts: [], back: 0, relaunch: [] }
  const detail = {
    id: 201,
    title: "秋季运动会通知",
    content: "请家长准时参加",
    status: 2,
    need_confirm: true,
    class_names: ["向日葵班"],
    read_count: 21,
    unread_count: 7,
    confirmed_count: 18,
    unconfirmed_count: 3,
    total_count: 28,
    read_stats: {
      read_count: 21,
      unread_count: 7,
      confirmed_count: 18,
      unconfirmed_count: 3,
      total_count: 28
    }
  }
  const imports = {
    vue: { computed, ref },
    "@dcloudio/uni-app": {
      onLoad: fn => { hooks.onLoad = fn },
      onShow: fn => { hooks.onShow = fn },
      onPullDownRefresh: fn => { hooks.onPullDownRefresh = fn },
      onReachBottom: fn => { hooks.onReachBottom = fn }
    },
    "@/components/StateBlock.vue": { default: {} },
    "@/utils/dedicatedSession.mjs": { teacherSession:null },
    "@/utils/dedicatedPreview.mjs": {},
    "@/api/teacher-notices": {
      fetchTeacherNotices: async params => {
        calls.notices.push(params)
        return { data: { list: [detail], total: 1 } }
      },
      fetchTeacherNotice: async id => {
        calls.detail.push(id)
        return { data: { ...detail, id } }
      },
      fetchTeacherNoticeReadStatus: async (id, params) => {
        calls.receipts.push({ id, params })
        return {
          data: {
            list: [{ user_id: 1, parent_name: "乐乐妈妈", relation: "mother", student_name: "乐乐" }],
            total: 1,
            read_count: 21,
            unread_count: 7,
            confirmed_count: 18,
            unconfirmed_count: 3
          }
        }
      }
    },
    "@/utils/relation": { relationLabel },
    "@/utils/notice": { NOTICE_CATEGORIES, noticeCategoryLabel },
    "@/utils/notice-receipts.mjs": {
      RECEIPT_PAGE_SIZE,
      lastLoadedReceiptPage,
      receiptRowState
    }
  }
  const uni = {
    stopPullDownRefresh: () => {},
    showToast: () => {},
    navigateTo: () => {},
    navigateBack: () => { calls.back += 1 },
    reLaunch: options => calls.relaunch.push(options.url)
  }
  const consoleMock = { warn: () => {}, info: () => {}, error: () => {} }
  const loaded = loadSfcSetup(new URL("../src/pages/notice/index.vue", import.meta.url), {
    imports,
    uni,
    console: consoleMock
  })
  return { state: loaded.setup(), hooks, calls }
}

test("通知页消费 id/tab/from 并直接进入真实回执", async () => {
  const harness = createNoticeHarness()
  await harness.hooks.onLoad({ id: "201", tab: "unread", from: "02" })

  assert.deepEqual(harness.calls.detail, [201])
  assert.equal(harness.state.detailVisible.value, true)
  assert.equal(harness.state.receiptVisible.value, true)
  assert.equal(harness.state.receiptActiveTab.value, "unread")
  assert.deepEqual(harness.calls.receipts, [{
    id: 201,
    params: { status: "unread", page: 1, page_size: RECEIPT_PAGE_SIZE }
  }])

  harness.state.handleReceiptBack()
  assert.equal(harness.calls.back, 1, "from=02 的回执返回应回到来源工作台")
})

test("通知页忽略非法 id，不打开伪回执", async () => {
  const harness = createNoticeHarness()
  await harness.hooks.onLoad({ id: "not-a-number", tab: "unread", from: "02" })

  assert.deepEqual(harness.calls.detail, [])
  assert.equal(harness.state.receiptVisible.value, false)
})
