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
import { parentPageSession } from "./dedicated-fixture.mjs"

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
  return { body, render }
}

function setup(page, compiled, overrides = {}) {
  const parentSession = parentPageSession()
  const calls = { reads: 0, saves: 0, downloads: [], toasts: [], modals: [], loading: 0, cancels: 0, busyToasts: 0 }
  let onLoad, onUnload
  async function read() {
    calls.reads++
    if (overrides.read) return overrides.read(calls.reads)
    return { data: calls.reads === 1 ? original : refreshed }
  }
  const bindings = {
    ref: vue.ref, computed: vue.computed, ...time, ...leave, ...navigation, parentSession,
    DnaButton: {}, DnaStateBlock: {}, DnaPage: {}, DnaCard: {},
    onLoad(fn) { onLoad = fn }, onUnload(fn) { onUnload = fn },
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
  return {
    api, calls, parentSession, snapshot,
    async load() { onLoad({ id: "31" }); await flush() },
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
