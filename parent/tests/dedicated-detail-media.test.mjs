import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, parse } from "@vue/compiler-sfc"
import { compile } from "@dcloudio/uni-mp-compiler"
import * as vue from "vue"
import * as time from "../src/utils/time.js"
import * as leave from "../src/utils/leave.js"
import * as navigation from "../src/dna/navigationLayout.js"
import { parentHttp, parentPageSession } from "./dedicated-fixture.mjs"

const flush = () => new Promise(resolve => setImmediate(resolve))
const original = {
  id: 31, status: 2, need_confirm: true, student: { name: "原孩子" },
  title: "原通知", content: "原正文", reason: "原事由", creator: { nickname: "原老师" },
  emergency_contact: { name: "原联系人" },
  attachments: [
    { id: 41, file_type: "image", file_name: "旧附件.jpg", file_url: "original.jpg" },
    { id: 42, file_type: "image", file_name: "另一张.jpg", file_url: "another.jpg" }
  ]
}
const refreshed = { ...original, attachments: [{ ...original.attachments[0], file_url: "fresh.jpg" }] }
const privateText = /原孩子|原通知|原正文|原事由|原老师|原联系人|旧附件|另一张|\.jpg/

test("通知详情请求仅按显式 silent 关闭全局网络提示，默认共享行为照旧", async () => {
  const requests = []
  const toasts = []
  const source = readFileSync(new URL("../src/api/parent-notice.js", import.meta.url), "utf8")
    .replace(/^import .*$/gm, "").replace(/^export /gm, "")
  for (const dedicated of [false, true]) {
    const { requestWithAuth } = parentHttp(dedicated, parentPageSession(), {
      request(options) {
        requests.push([options.url, options.method, options.data])
        options.fail({ errMsg: "synthetic offline" })
      },
      showToast(options) { toasts.push(options.title) }
    })
    const fetchNoticeDetail = new Function("requestWithAuth", source + "\nreturn fetchNoticeDetail")(requestWithAuth)
    if (dedicated) {
      await assert.rejects(fetchNoticeDetail(31, { silent: true, method: "PUT", url: "/other" }))
    } else await assert.rejects(fetchNoticeDetail(31))
  }
  assert.deepEqual(requests, [
    ["/api/parent/notices/31", "GET", undefined],
    ["/api/parent/notices/31", "GET", { student_id: 7 }]
  ])
  assert.deepEqual(toasts, ["网络异常"])
})

function compilePage(page) {
  const filename = join(dirname(fileURLToPath(import.meta.url)), "../src/pages", page, "detail.vue")
  const { descriptor } = parse(readFileSync(filename, "utf8"), { filename })
  const script = compileScript(descriptor, { id: page + "-media" })
  const body = script.content.replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace("export default", "return")
  const { code } = compile(descriptor.template.content, {
    filename, prefixIdentifiers: true, bindingMetadata: script.bindings,
    isCustomElement: tag => tag === "image"
  })
  const render = new Function("Vue", code)({
    e: Object.assign, f: vue.renderList, t: vue.toDisplayString, n: vue.normalizeClass, s: vue.normalizeStyle,
    o: () => "", p: () => "", unref: vue.unref
  })
  // 保留事件绑定，同时展开底栏槽以便在轻量模板环境中读取原生事件。
  const renderEvents = page === "notice" && vue.compile(
    descriptor.template.content.replace(/<template #bottom>([\s\S]*?)<\/template>/, "$1"),
    { isCustomElement: () => true }
  )
  return { body, render, renderEvents }
}

function setup(page, compiled, overrides = {}) {
  const parentSession = parentPageSession()
  const calls = { reads: 0, readOptions: [], saves: 0, downloads: [], toasts: [], modals: [], loading: 0, cancels: 0, busyToasts: 0 }
  let onLoad, onShow, onHide, onUnload
  async function read(_id, options) {
    calls.reads++
    calls.readOptions.push(options)
    if (overrides.read) return overrides.read(calls.reads)
    return { data: calls.reads === 1 ? original : refreshed }
  }
  const bindings = {
    ref: vue.ref, computed: vue.computed, ...time, ...leave, ...navigation, parentSession,
    DnaButton: {}, DnaStateBlock: {}, DnaPage: {}, DnaCard: {},
    onLoad(fn) { onLoad = fn }, onShow(fn) { onShow = fn }, onHide(fn) { onHide = fn },
    onUnload(fn) { onUnload = fn },
    fetchLeaveDetail: read, fetchNoticeDetail: read,
    markNoticeRead: overrides.mark || (async () => ({})),
    confirmNotice: overrides.confirm || (async () => ({})),
    cancelLeave: async () => { calls.cancels++ },
    uni: {
      showLoading() { calls.loading++ }, hideLoading() { calls.loading-- },
      showToast(o) { calls.toasts.push(o.title); if (calls.loading) calls.busyToasts++ },
      showModal(o) { calls.modals.push(o) },
      getSetting: overrides.setting || (o => o.success({ authSetting: {} })),
      downloadFile(o) { calls.downloads.push(o) },
      saveImageToPhotosAlbum(o) { calls.saves++; o.success() }
    }
  }
  const component = new Function(...Object.keys(bindings), compiled.body)(...Object.values(bindings))
  const api = component.setup({}, { expose() {} })
  // 对齐 uni-app 的顶层差异更新，保留模板没有显式清空的键。
  const data = {}
  function snapshot() {
    const next = compiled.render({}, [], {}, vue.proxyRefs(api))
    Object.assign(data, JSON.parse(JSON.stringify(next)))
    return JSON.stringify(data)
  }
  function nativeEvents(className, eventName = "onClick") {
    function find(node) {
      if (!node) return []
      const props = node.props || {}
      if (props.class?.split(" ").includes(className) && props[eventName]) {
        const dataset = Object.fromEntries(Object.entries(props).filter(([key]) => key.startsWith("data-"))
          .map(([key, value]) => [key.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()), value]))
        return [{ invoke: props[eventName], event: { currentTarget: { dataset } } }]
      }
      return Array.isArray(node.children) ? node.children.flatMap(find) : []
    }
    return find(compiled.renderEvents(vue.proxyRefs(api), []))
  }
  return {
    api, calls, parentSession, snapshot, nativeEvents,
    async load() { onLoad({ id: "31" }); onShow?.(); await flush() },
    show() { onShow?.() },
    hide() { onHide?.() },
    unload() { onUnload?.() },
    save: () => page === "notice" ? api.saveAttachment(api.currentAttachment.value) : api.saveCurrentAttachment()
  }
}

for (const page of ["notice", "leave"]) {
  const compiled = compilePage(page)
  for (const signal of ["撤权", "离线", "撤回同意", "卸载"]) {
    test(page + " 专属详情" + signal + "同步清空页面及预览，迟到下载不落盘、不弹提示", async () => {
      const h = setup(page, compiled)
      await h.load()
      h.api.openPreview(0)
      assert.match(h.snapshot(), /original\.jpg/)
      const saving = h.save()
      await flush()
      assert.equal(h.calls.downloads[0].url, "fresh.jpg")
      assert.match(h.snapshot(), /fresh\.jpg/)
      if (signal === "卸载") h.unload()
      else if (signal === "撤回同意") h.parentSession.setConsent(false)
      else if (signal === "离线") h.parentSession.clear({ interrupted: true })
      else h.parentSession.restoreStudents([{ id: 8 }])
      assert.equal(h.api.previewOpen.value, false)
      assert.doesNotMatch(JSON.stringify(h.api.detail.value), privateText)
      assert.doesNotMatch(h.snapshot(), privateText)
      if (signal === "撤权") h.parentSession.choose(8, { id: 8 })
      if (signal === "离线") h.calls.downloads[0].fail()
      else h.calls.downloads[0].success({ statusCode: 200, tempFilePath: "old" })
      await saving
      await h.api.handleRetry()
      assert.equal(h.calls.reads, 2)
      assert.equal(h.calls.saves, 0)
      assert.equal(h.calls.loading, 0)
      assert.deepEqual(h.calls.toasts, [])
      assert.doesNotMatch(h.snapshot(), privateText)
    })
  }

  for (const during of ["详情", "刷新"]) {
    test(page + " 专属" + during + "期间卸载，迟到答复不回填", async () => {
      let finish
      const wait = new Promise(resolve => { finish = resolve })
      const h = setup(page, compiled, { read: n => during === "详情" || n > 1 ? wait : { data: original } })
      await h.load()
      h.api.openPreview(0)
      const pending = during === "刷新" && h.api.refreshAttachmentSignature()
      h.unload()
      finish({ data: refreshed })
      await pending
      await flush()
      assert.doesNotMatch(JSON.stringify(h.api.detail.value), privateText)
      assert.doesNotMatch(h.snapshot(), privateText)
      assert.equal(h.calls.downloads.length, 0)
    })
  }

  for (const reason of ["404", "503", "缺图", "错单"]) {
    test(page + " 专属重查" + reason + "撤掉所有旧图，保留会话，临时故障可重试", async () => {
      const h = setup(page, compiled, { read: n => {
        if (n === 1) return { data: original }
        if (n > 2) return { data: refreshed }
        if (reason === "错单") return { data: { ...refreshed, id: 32 } }
        if (reason === "缺图") return { data: { ...original, attachments: [original.attachments[1]] } }
        throw { code: Number(reason) * 100 }
      } })
      await h.load()
      h.api.openPreview(0)
      assert.match(h.snapshot(), /original\.jpg/)
      await h.save()
      assert.equal(h.calls.downloads.length, 0)
      assert.equal(h.calls.loading, 0)
      assert.equal(h.api.previewOpen.value, false)
      assert.equal(h.parentSession.studentId, 7)
      assert.doesNotMatch(h.snapshot(), /original\.jpg|旧附件/)
      assert.doesNotMatch(JSON.stringify(h.api.detail.value), /original\.jpg|旧附件/)
      if (reason === "503") {
        assert.ok(h.api.loadError.value)
        await h.api.handleRetry()
        assert.match(h.snapshot(), /fresh\.jpg/)
      }
    })
  }

  test(page + " 专属签名重查以新授权列表为准，撤掉同单已失效附件", async () => {
    const h = setup(page, compiled)
    await h.load()
    h.api.openPreview(0)
    assert.match(h.snapshot(), /another\.jpg/)
    await h.api.refreshAttachmentSignature()
    assert.match(h.snapshot(), /fresh\.jpg/)
    assert.doesNotMatch(h.snapshot(), /another\.jpg|另一张/)
    assert.deepEqual(h.api.attachments.value.map(a => a.id), [41])
  })

  test(page + " 授权仍有效时只保存一次，先结束加载再显示成功", async () => {
    const h = setup(page, compiled)
    await h.load()
    h.api.openPreview(0)
    const save = h.save()
    await h.save()
    await flush()
    assert.equal(h.calls.downloads.length, 1)
    h.calls.downloads[0].success({ statusCode: 200, tempFilePath: "fresh" })
    await save
    assert.equal(h.calls.saves, 1)
    assert.equal(h.calls.loading, 0)
    assert.equal(h.calls.busyToasts, 0)
    assert.deepEqual(h.calls.toasts, ["已保存到相册"])
  })

  test(page + " 离页后迟到的相册申请失败不再引导设置", async () => {
    let respond
    const h = setup(page, compiled, { setting(o) { respond = o.success } })
    await h.load()
    h.api.openPreview(0)
    const save = h.save()
    h.unload()
    respond({ authSetting: { "scope.writePhotosAlbum": false } })
    await save
    assert.equal(h.calls.modals.length, 0)
    assert.equal(h.calls.loading, 0)
    assert.equal(h.calls.reads, 1)
  })

  if (page === "leave") {
    test("请假撤回确认框在切孩后不得再发请求", async () => {
      const h = setup(page, compiled, { read: () => ({ data: { ...original, status: leave.LEAVE_STATUS.PENDING } }) })
      await h.load()
      h.api.handleCancel()
      h.parentSession.forgetStudent()
      await h.calls.modals[0].success({ confirm: true })
      assert.equal(h.calls.cancels, 0)
    })
    continue
  }

  test("专属通知预览退后台即清空，原身份回前台仍需重查撤回状态", async () => {
    let finish
    const recheck = new Promise(resolve => { finish = resolve })
    const h = setup(page, compiled, { read: n => n === 1 ? { data: original } : recheck })
    await h.load()
    h.api.openPreview(0)
    const version = h.parentSession.version
    assert.equal(h.calls.reads, 1)
    assert.equal(h.api.previewOpen.value, true)
    assert.match(h.snapshot(), /original\.jpg/)

    h.hide()
    assert.equal(h.api.previewOpen.value, false)
    assert.doesNotMatch(h.snapshot(), privateText)
    h.show()
    h.show()
    h.api.openPreview(0)
    assert.equal(h.calls.reads, 2)
    assert.equal(h.api.previewOpen.value, false)
    assert.doesNotMatch(h.snapshot(), privateText)
    finish({ data: { ...original, status: 3 } })
    await flush()
    assert.equal(h.parentSession.version, version)
    assert.equal(h.parentSession.studentId, 7)
    assert.equal(h.api.showRevoked.value, true)
    assert.doesNotMatch(h.snapshot(), privateText)
  })

  test("专属通知回前台发现图片地址相同时，只有新画面的原生事件可预览", async () => {
    const h = setup(page, compiled, { read: () => ({ data: original }) })
    await h.load()
    const [oldThumb] = h.nativeEvents("att-thumb")
    const [oldError] = h.nativeEvents("att-image", "onError")
    oldThumb.invoke(oldThumb.event)
    const [oldTouch] = h.nativeEvents("viewer-stage", "onTouchstart")
    oldTouch.invoke({ ...oldTouch.event, touches: [{ clientX: 100 }] })

    h.hide()
    h.show()
    await flush()
    const [newThumb] = h.nativeEvents("att-thumb")
    // 微信同一事件入口可在下一次渲染时更新处理函数，沿用旧节点投递的 dataset。
    newThumb.invoke(oldThumb.event)
    assert.equal(h.api.previewOpen.value, false)
    newThumb.invoke(newThumb.event)
    assert.equal(h.api.previewOpen.value, true)
    const [newError] = h.nativeEvents("att-image", "onError")
    newError.invoke(oldError.event)
    assert.equal(h.api.previewError.value, false)
    const [newTouchStart] = h.nativeEvents("viewer-stage", "onTouchstart")
    const [newTouchEnd] = h.nativeEvents("viewer-stage", "onTouchend")
    newTouchStart.invoke({ ...oldTouch.event, touches: [{ clientX: 100 }] })
    newTouchEnd.invoke({ ...newTouchEnd.event, changedTouches: [{ clientX: 30 }] })
    assert.equal(h.api.previewIndex.value, 0)
    newTouchStart.invoke({ ...newTouchStart.event, touches: [{ clientX: 100 }] })
    newTouchEnd.invoke({ ...newTouchEnd.event, changedTouches: [{ clientX: 30 }] })
    assert.equal(h.api.previewIndex.value, 1)
  })

  test("专属通知连续退后台时丢弃迟到的签名和前一次详情", async () => {
    let finishSignature, finishDetail
    const signature = new Promise(resolve => { finishSignature = resolve })
    const detail = new Promise(resolve => { finishDetail = resolve })
    const h = setup(page, compiled, { read: n => n === 2 ? signature : n === 3 ? detail : { data: original } })
    await h.load()
    const [error] = h.nativeEvents("att-image", "onError")
    error.invoke(error.event)
    const [oldRefresh] = h.nativeEvents("att-action")
    const refreshing = oldRefresh.invoke(oldRefresh.event)
    h.hide()
    h.show()
    h.hide()
    h.show()
    await flush()
    const [newThumb] = h.nativeEvents("att-thumb")
    newThumb.invoke(newThumb.event)
    assert.equal(h.api.previewOpen.value, true)
    finishDetail({ data: { ...original, status: 3 } })
    finishSignature({ data: refreshed })
    await refreshing
    await flush()
    assert.equal(h.calls.reads, 4)
    assert.equal(h.api.previewOpen.value, true)
    assert.equal(h.api.previewError.value, false)
    assert.match(h.snapshot(), /original\.jpg/)
    assert.doesNotMatch(h.snapshot(), /fresh\.jpg/)
  })

  test("专属通知旧保存和下载回调无法使用重查后的同编号图片", async () => {
    const h = setup(page, compiled, { read: () => ({ data: original }) })
    await h.load()
    const [oldSave] = h.nativeEvents("att-action")
    const oldOperation = oldSave.invoke(oldSave.event)
    await flush()
    assert.equal(h.calls.downloads.length, 1)

    h.hide()
    assert.equal(h.calls.loading, 0)
    h.show()
    await flush()
    const [newSave] = h.nativeEvents("att-action")
    newSave.invoke(oldSave.event)
    assert.equal(h.calls.reads, 3)
    assert.equal(h.calls.loading, 0)

    const newOperation = newSave.invoke(newSave.event)
    await flush()
    assert.equal(h.calls.downloads.length, 2)
    h.calls.downloads[0].success({ statusCode: 200, tempFilePath: "old" })
    await oldOperation
    assert.equal(h.calls.saves, 0)
    assert.equal(h.calls.loading, 1)
    assert.deepEqual(h.calls.toasts, [])
    h.calls.downloads[1].success({ statusCode: 200, tempFilePath: "fresh" })
    await newOperation
    assert.equal(h.calls.saves, 1)
    assert.equal(h.calls.loading, 0)
    assert.deepEqual(h.calls.toasts, ["已保存到相册"])
  })

  for (const code of [40300, 50300, "未发布"]) {
    test(`专属通知回前台收到 ${code} 时只显示页内失败，无旧图，可重新读取`, async () => {
      const h = setup(page, compiled, { read(n) {
        if (n === 2 && code === "未发布") return { data: { ...original, status: 1 } }
        if (n === 2) throw { code }
        return { data: n === 1 ? original : refreshed }
      } })
      await h.load()
      h.api.openPreview(0)
      h.hide()
      h.show()
      await flush()
      assert.equal(h.api.showError.value, true)
      assert.equal(h.api.previewOpen.value, false)
      assert.doesNotMatch(h.snapshot(), privateText)
      assert.deepEqual(h.calls.readOptions, [{ silent: true }, { silent: true }])
      await h.api.handleRetry()
      assert.match(h.snapshot(), /fresh\.jpg/)
    })
  }

  test("专属通知在途确认成功后恢复，等新详情展示回执且只发一次 PUT", async () => {
    let finish, finishRead, attempts = 0
    let committed = false
    const receipt = new Promise(resolve => { finish = resolve })
    const recheck = new Promise(resolve => { finishRead = resolve })
    const response = { data: { is_confirmed: true, confirmed_at: "put-time" } }
    const h = setup(page, compiled, {
      read: () => committed ? recheck : { data: original },
      async confirm() {
        if (++attempts === 1) await receipt
        committed = true
        return response
      }
    })
    await h.load()
    const [oldConfirm] = h.nativeEvents("confirm-btn")
    const oldOperation = oldConfirm.invoke(oldConfirm.event)
    h.hide()
    h.show()
    h.hide()
    h.show()
    h.show()
    await flush()
    const whilePending = h.snapshot()

    finish()
    await oldOperation
    await flush()
    const [prematureConfirm] = h.nativeEvents("confirm-btn")
    if (prematureConfirm) await prematureConfirm.invoke(prematureConfirm.event)
    assert.equal(attempts, 1, "恢复时过早读取的未确认状态不能再发一次 PUT")
    assert.doesNotMatch(whilePending, privateText)
    assert.doesNotMatch(h.snapshot(), privateText)
    assert.equal(h.api.showConfirmBanner.value, false)
    assert.equal(h.calls.reads, 2)

    finishRead({ data: { ...original, is_read: true, is_confirmed: true, confirmed_at: "get-time" } })
    await flush()
    assert.equal(h.api.showConfirmBanner.value, true)
    assert.equal(h.api.detail.value.confirmed_at, "get-time")
    assert.deepEqual(h.nativeEvents("confirm-btn"), [])
    await oldConfirm.invoke(oldConfirm.event)
    assert.equal(attempts, 1)
  })

  test("专属通知旧确认事件和迟到失败不能修改新画面，最新详情未确认可手动重试", async () => {
    let fail, attempts = 0
    const receipt = new Promise((_, reject) => { fail = reject })
    const response = { data: { is_confirmed: true, confirmed_at: "synthetic-time" } }
    const h = setup(page, compiled, {
      read: () => ({ data: original }),
      confirm: () => ++attempts === 1 ? receipt : Promise.resolve(response)
    })
    await h.load()
    const [oldConfirm] = h.nativeEvents("confirm-btn")
    const oldOperation = oldConfirm.invoke(oldConfirm.event)
    h.hide()
    h.show()
    await flush()
    assert.equal(attempts, 1)

    fail({ code: 50300 })
    await oldOperation
    await flush()
    assert.equal(h.calls.reads, 2)
    assert.equal(h.api.showConfirmBanner.value, false)
    assert.equal(h.api.confirmError.value, "")
    const [newConfirm] = h.nativeEvents("confirm-btn")
    await newConfirm.invoke(oldConfirm.event)
    assert.equal(attempts, 1)
    await newConfirm.invoke(newConfirm.event)
    assert.equal(attempts, 2)
    assert.equal(h.api.showConfirmBanner.value, true)
  })

  for (const leave of ["撤权", "卸载"]) {
    test(`专属通知等待确认返回前${leave}，旧回包不能发起恢复查询`, async () => {
      let finish
      const receipt = new Promise(resolve => { finish = resolve })
      const h = setup(page, compiled, { confirm: () => receipt })
      await h.load()
      const [confirm] = h.nativeEvents("confirm-btn")
      const operation = confirm.invoke(confirm.event)
      h.hide()
      h.show()
      await flush()
      if (leave === "撤权") h.parentSession.forgetStudent()
      else h.unload()
      finish({ data: { is_confirmed: true, confirmed_at: "put-time" } })
      await operation
      await flush()
      assert.equal(h.calls.reads, 1)
      assert.equal(h.api.showConfirmBanner.value, false)
      assert.doesNotMatch(h.snapshot(), privateText)
    })
  }

  test("专属通知预览按钮仅在贴合控件的节点接收点击，底部空白和错误文字不触发", async () => {
    const h = setup(page, compiled, { read: () => ({ data: original }) })
    await h.load()
    const [thumb] = h.nativeEvents("att-thumb")
    thumb.invoke(thumb.event)
    const [padding] = h.nativeEvents("viewer-actions")
    if (padding) padding.invoke(padding.event)
    await flush()
    assert.equal(h.calls.downloads.length, 0, "点击保存按钮上方空白不启动下载")

    const [save] = h.nativeEvents("viewer-save-action")
    const saved = save.invoke(save.event)
    await flush()
    assert.equal(h.calls.downloads.length, 1)
    h.calls.downloads[0].success({ statusCode: 200, tempFilePath: "current" })
    await saved
    assert.equal(h.calls.saves, 1)

    const [error] = h.nativeEvents("viewer-image", "onError")
    error.invoke(error.event)
    assert.deepEqual(h.nativeEvents("viewer-error"), [])
    assert.deepEqual(h.nativeEvents("viewer-error-title"), [])
    const [refresh] = h.nativeEvents("viewer-refresh-action")
    await refresh.invoke(refresh.event)
    assert.equal(h.calls.reads, 3)
    assert.equal(h.api.previewError.value, false)
  })

  for (const failed of [false, true]) {
    test(`专属通知重查未读时等待旧回执，旧写入${failed ? "失败才补写并显示失败提示" : "成功无需重复写入"}`, async () => {
      let finishRead, failRead, marks = 0
      const receipt = new Promise((resolve, reject) => { finishRead = resolve; failRead = reject })
      const h = setup(page, compiled, {
        read: () => ({ data: original }),
        mark: () => ++marks === 1 ? receipt : Promise.reject({ code: 50300 })
      })
      await h.load()
      h.hide()
      h.show()
      await flush()
      assert.equal(marks, 1)
      if (failed) failRead({ code: 50300 })
      else finishRead({})
      await flush()
      assert.equal(marks, failed ? 2 : 1)
      assert.equal(Boolean(h.api.detail.value.is_read), !failed)
      assert.equal(h.api.readError.value, failed ? "已读状态未同步，可稍后重试" : "")
    })
  }

  test("通知确认时撤回，迟到的下载不能再保存，已清空的旧页不再请求签名", async () => {
    const h = setup(page, compiled, { confirm: async () => { throw { code: 40013 } } })
    await h.load()
    h.api.openPreview(0)
    const save = h.save()
    await flush()
    const old = h.api.currentAttachment.value
    await h.api.handleConfirm()
    h.calls.downloads[0].success({ statusCode: 200, tempFilePath: "old" })
    await save
    await h.api.saveAttachment(old)
    await h.api.refreshAttachmentSignature(old)
    assert.equal(h.calls.saves, 0)
    assert.equal(h.calls.reads, 2)
    assert.equal(h.calls.loading, 0)
    assert.deepEqual(h.calls.toasts, [])
  })

  test("通知确认回包晚于切孩，不能恢复已确认数据", async () => {
    let finish
    const h = setup(page, compiled, { confirm: () => new Promise(resolve => { finish = resolve }) })
    await h.load()
    const pending = h.api.handleConfirm()
    h.parentSession.forgetStudent()
    finish({ data: { is_confirmed: true, confirmed_at: "synthetic-time" } })
    await pending
    assert.equal(h.api.detail.value, null)
    assert.equal(h.api.showConfirmBanner.value, false)
  })

  for (const signal of ["已撤回", "刷新撤回", "已读404", "确认40013", "确认404"]) {
    test("专属通知" + signal + "清空正文、缩略图、预览及确认按钮", async () => {
      let rejectRead
      const h = setup(page, compiled, {
        read(n) {
          const withdrawn = signal === "已撤回" || (signal === "刷新撤回" && n > 1)
          return { data: withdrawn ? { ...original, status: 3 } : original }
        },
        mark: () => signal === "已读404" ? new Promise((_, reject) => { rejectRead = reject }) : {},
        confirm: async () => { throw { code: signal === "确认404" ? 40400 : 40013 } }
      })
      await h.load()
      if (signal !== "已撤回") {
        h.api.openPreview(0)
        assert.match(h.snapshot(), /original\.jpg/)
        if (signal === "刷新撤回") await h.api.refreshAttachmentSignature()
        else if (signal === "已读404") {
          rejectRead({ code: 40400 })
          await flush()
        } else await h.api.handleConfirm()
      }
      assert.equal(h.api.showRevoked.value, true)
      assert.equal(h.api.previewOpen.value, false)
      assert.equal(h.api.needConfirmBar.value, false)
      assert.equal(h.api.detail.value, null)
      assert.doesNotMatch(h.snapshot(), privateText)
    })
  }
}
