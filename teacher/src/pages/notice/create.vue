<script setup lang="ts">
import { ref, computed, onMounted } from "vue"
import { onHide, onLoad, onShow, onUnload } from "@dcloudio/uni-app"
import StateBlock from "@/components/StateBlock.vue"
import { createTeacherNotice, fetchTeacherNotice, fetchTeacherNoticeTemplates, previewTeacherNotice, updateTeacherNotice, uploadNoticeAttachment } from "@/api/teacher-notices"
import { requestWithAuth } from "@/api/http"
import { NOTICE_CATEGORIES, noticeCategoryLabel } from "@/utils/notice"
import { createMediaErrorHandler } from "@/utils/mediaRefresh"
import { teacherSession } from "@/utils/dedicatedSession.mjs"
const editorVersion = teacherSession?.version
const onMediaError = createMediaErrorHandler(refreshNoticeAttachments)

const MAX_ATTACHMENTS = 9
const PREVIEW_CHANGED = "通知已修改，请重新预览"
// 与契约「单张 ≤20MB」同口径；上传通道也会拦，这里先拦一次避免白传。
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024
// 定时时间统一按东八区提交（后端只认带时区的 RFC3339）。
const SCHEDULE_TIMEZONE = "+08:00"

type NoticeAttachment = {
  file_url: string
  file_type: string
  file_name: string
  file_size: number
  local_path?: string
  status?: "uploading" | "done" | "failed"
  progress?: number
}

const categories = NOTICE_CATEGORIES

const submitting = ref(false)
const submitMode = ref<"draft" | "publish">("publish")
const editingId = ref(0)
const loadingNotice = ref(false)
const isEditing = computed(() => editingId.value > 0)
// 等详情确认可以编辑后再开放表单。专属旧入口可能带着其他老师的定时通知编号。
const editVerified = ref(false)
const editProblem = ref("")
const editRetryable = ref(false)
const editBlocked = computed(() => isEditing.value && !editVerified.value)
const attempted = ref(false)
const showClassSheet = ref(false)
const showTemplateSheet = ref(false)
const showPreview = ref(false)
const previewLoading = ref(false)
const previewError = ref("")
const publishFailed = ref(false)
const previewData = ref<any>(null)
type NoticePreview = { id: number, payload: ReturnType<typeof noticePayload> }
let previewedNotice: NoticePreview | null = null
const classListError = ref("")
const classLoading = ref(false)
const templatesLoading = ref(false)
const templatesError = ref("")
const form = ref({
  category: "homework",
  title: "",
  content: "",
  need_confirm: false,
  scheduled_enabled: false,
  scheduled_at: "",
  attachments: [] as NoticeAttachment[],
  class_ids: [] as number[], // 接收范围：任教班级多选（notice-multitarget）
})

const classList = ref<any[]>([])
const availableClassIds = computed(() => new Set(classList.value.map(c => c.class_id)))
const classError = computed(() => {
  if (classListError.value) return classListError.value
  if (form.value.class_ids.some(id => !availableClassIds.value.has(id))) {
    return "原接收班级不在名单中，点击重试"
  }
  return ""
})
const classBlocksDraft = computed(() => {
  // 旧通知必须先确认原范围和当前名单。全新且尚未选班的草稿没有需要恢复的接收人。
  const needsVerification = isEditing.value || form.value.class_ids.length > 0
  return needsVerification && (classLoading.value || Boolean(classError.value))
})
// 家长人数来自 /teacher/class/list 的 parent_count；旧接口或计数失败时字段缺失/null，
// 此处统一归一成 null，页面回退为只显示班级名，不把 null 渲染成「0 位家长」。
function parentCountOf(c: any): number | null {
  const raw = c?.parent_count
  if (raw === null || raw === undefined || raw === "") return null
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? n : null
}
function classMeta(c: any): string {
  const title = c.title_label || c.title || ""
  const count = parentCountOf(c)
  if (count === null) return title
  return title ? `${title} · ${count} 位家长` : `${count} 位家长`
}
const currentClassLabel = computed(() => {
  const names = classList.value
    .filter((c) => form.value.class_ids.includes(c.class_id))
    .map((c) => c.class_name)
  return names.length ? `${names.join("、")}全体家长` : "请选择班级"
})
const previewClassLabel = computed(() => {
  // 接口的展示班名没有编号。同名班在确认前仍须能分辨。
  if (classList.value.some(c => c.showNumber && form.value.class_ids.includes(c.class_id))) {
    return currentClassLabel.value
  }
  const names = previewData.value?.class_names
  if (Array.isArray(names) && names.length > 0 && names.every(name => typeof name === "string" && name.trim())) {
    return names.join("、")
  }
  return currentClassLabel.value
})
const categoryLabel = computed(() => noticeCategoryLabel(form.value.category) || "其他")
const scheduledDate = computed(() => (form.value.scheduled_at || "").split(" ")[0] || "")
const scheduledTime = computed(() => (form.value.scheduled_at || "").split(" ")[1] || "")
const scheduledDateLabel = computed(() => {
  const [y, m, d] = scheduledDate.value.split("-")
  if (!y || !m || !d) return ""
  return `${y}年${Number(m)}月${Number(d)}日`
})
const scheduleLabel = computed(() => form.value.scheduled_enabled ? (form.value.scheduled_at || "请选择时间") : "未开启")
const showTitleError = computed(() => attempted.value && !form.value.title.trim())
const showContentError = computed(() => attempted.value && !form.value.content.trim())
const previewRecipientCount = computed(() => {
  const value = previewData.value?.recipient_count
  if (value === null || value === undefined) return null
  const count = Number(value)
  return Number.isFinite(count) && count >= 0 ? count : null
})
const classFoot = computed(() => {
  if (classError.value) return classError.value
  if (form.value.class_ids.length === 0) return "请选择接收班级"
  const count = previewRecipientCount.value
  if (count !== null) return `${form.value.class_ids.length} 个班级 · ${count} 位家长`
  return `${form.value.class_ids.length} 个班级 · 发布前可预览接收人数`
})
const uploadingCount = computed(() => form.value.attachments.filter((a) => a.status === "uploading").length)
const failedCount = computed(() => form.value.attachments.filter((a) => a.status === "failed").length)
const attachmentBlocked = computed(() => uploadingCount.value > 0 || failedCount.value > 0)
const canSubmit = computed(() => {
  if (editBlocked.value || loadingNotice.value || classLoading.value || classError.value || attachmentBlocked.value) return false
  if (!form.value.title.trim() || !form.value.content.trim()) return false
  if (form.value.class_ids.length === 0) return false
  if (form.value.scheduled_enabled && !form.value.scheduled_at) return false
  return true
})
// 草稿允许缺标题、缺正文、缺班级：只要标题或正文其一非空即可保存。
const canSaveDraft = computed(() => {
  if (editBlocked.value || loadingNotice.value || classBlocksDraft.value || attachmentBlocked.value) return false
  return Boolean(form.value.title.trim() || form.value.content.trim())
})
const dockSummary = computed(() => {
  if (submitting.value) return submitMode.value === "draft" ? "正在保存草稿，请稍候" : "已确认，正在提交通知，请勿重复操作"
  if (loadingNotice.value) return "通知加载中，请稍候"
  if (classLoading.value) return "正在加载班级信息…"
  if (classError.value) return classBlocksDraft.value ? "核对接收班级后可保存或发布" : "核对接收班级后可发布"
  if (uploadingCount.value > 0) return "图片上传中，完成后可发布"
  if (failedCount.value > 0) return "有图片上传失败，请重试或删除"
  if (!form.value.title.trim() && !form.value.content.trim()) return "发布需填写标题和正文，存草稿只需填一项"
  if (!form.value.title.trim()) return "请填写标题，补齐必填项后可预览"
  if (!form.value.content.trim()) return "请填写正文，补齐必填项后可预览"
  if (form.value.class_ids.length === 0) return "还差接收班级"
  if (form.value.scheduled_enabled && !form.value.scheduled_at) return "还差发送时间"
  if (publishFailed.value) return "发布失败，内容已保留。请重新预览并确认"
  if (previewError.value === PREVIEW_CHANGED) return PREVIEW_CHANGED
  if (previewError.value) return "预览失败，请检查网络后重新预览"
  return `${currentClassLabel.value} · 预览并确认后提交${form.value.scheduled_enabled ? "定时通知" : ""}`
})
const publishLabel = computed(() => {
  if (loadingNotice.value) return "加载中..."
  if (previewLoading.value) return "预览中..."
  if (submitting.value && submitMode.value === "publish") return form.value.scheduled_enabled ? "定时中..." : "发布中..."
  if (!canSubmit.value) return "发布前检查"
  if (publishFailed.value || previewError.value) return "重新预览"
  return form.value.scheduled_enabled ? "预览定时通知" : "预览通知"
})
const previewDesc = computed(() => {
  const count = previewRecipientCount.value
  const audience = count === null ? currentClassLabel.value : `${currentClassLabel.value} · ${count} 位家长`
  if (form.value.scheduled_enabled) return `计划于 ${scheduleLabel.value} 发给${audience}。如需审核，最早在审核通过后发送。`
  return `接收范围：${audience}。如园所开启审核，审核通过后家长才能看到通知。`
})

function toggleClass(classId: number) {
  if (!editorCurrent() || classLoading.value || classError.value || !availableClassIds.value.has(classId)) return
  const i = form.value.class_ids.indexOf(classId)
  if (i >= 0) form.value.class_ids.splice(i, 1)
  else form.value.class_ids.push(classId)
  previewData.value = null
}

function validClassIds(ids: unknown): ids is number[] {
  return Array.isArray(ids) &&
    ids.every(id => Number.isSafeInteger(id) && id > 0) &&
    new Set(ids).size === ids.length
}

async function loadClassList(initial = false) {
  if (classLoading.value || !editorCurrent()) return
  classLoading.value = true
  const id = editingId.value
  const current = () => editorCurrent() && id === editingId.value
  try {
    const res: any = await requestWithAuth({ url: "/teacher/class/list", method: "GET" })
    if (!current()) return
    const data = res?.data ?? res
    const raw = Array.isArray(data) ? data : data?.list
    if (!Array.isArray(raw)) throw new Error("班级列表响应无效")
    const nameCounts = new Map<string, number>()
    const names = raw.map(c => typeof c?.class_name === "string" ? c.class_name.trim() : "")
    for (const name of names) nameCounts.set(name, (nameCounts.get(name) || 0) + 1)
    const classes = raw.map((c, index) => {
      const rawId = c?.class_id
      const classId = typeof rawId === "string" && /^[1-9]\d*$/.test(rawId) ? Number(rawId) : rawId
      const name = names[index]
      const showNumber = !name || (nameCounts.get(name) || 0) > 1
      return {
        ...c,
        class_id: classId,
        showNumber,
        class_name: showNumber ? `${name || "未命名班级"}（编号 ${classId}）` : name,
      }
    })
    if (!validClassIds(classes.map(c => c.class_id))) {
      throw new Error("班级列表含无效或重复班级")
    }
    classList.value = classes
    classListError.value = ""
    // 编辑模式由通知详情恢复原班级，不能默认选中第一个班。
    if (initial && !isEditing.value && classes.length > 0 && form.value.class_ids.length === 0) {
      form.value.class_ids = [classes[0].class_id]
    }
  } catch (e) {
    if (!current()) return
    console.error("loadClassList failed", e)
    classListError.value = "班级列表加载失败，点击重试"
  } finally {
    if (current()) classLoading.value = false
  }
}

function leaveEditor() {
  if (getCurrentPages().length > 1) uni.navigateBack()
  else uni.reLaunch({ url: "/pages/notice/index" })
}

function blockNoticeEdit() {
  editVerified.value = false
  editProblem.value = "这条通知暂时无法编辑，请返回通知列表查看"
  editRetryable.value = false
  showPreview.value = false
  previewData.value = null
  previewedNotice = null
}

function canEditNotice(id: number, notice: any) {
  return notice?.id === id && notice?.can_edit === true && [0, 1].includes(Number(notice.status))
}

function attachmentPath(url: string) {
  return url.split("?", 1)[0]
}

// 图片换签与首次回填分开。只替换仍在表单中的同一张原图的地址，
// 不能按服务器列表的位置恢复已删除的图，或覆盖上传中的本地项。
async function refreshNoticeAttachments() {
  const id = editingId.value
  if (!id || !editVerified.value || !form.value.attachments.some(item => !item.local_path)) return
  const current = () => id === editingId.value && editorVersion === teacherSession?.version && editVerified.value
  try {
    const res: any = await fetchTeacherNotice(id)
    if (!current()) return
    const notice = res.data || res
    if (teacherSession && !canEditNotice(id, notice)) return blockNoticeEdit()
    if (Number(notice?.id) !== id || ![0, 1].includes(Number(notice.status)) || !Array.isArray(notice.attachments)) return
    const urls = new Map<string, string>()
    for (const item of notice.attachments) {
      const url = item?.file_url
      if (typeof url !== "string") continue
      const path = attachmentPath(url)
      if (path) urls.set(path, url)
    }
    for (const item of form.value.attachments) {
      if (item.local_path || !item.file_url) continue
      const url = urls.get(attachmentPath(item.file_url))
      if (url) item.file_url = url
    }
  } catch (e) {
    if (!current()) return
    if (teacherSession && [40100, 40300, 40400].includes(e?.code)) return blockNoticeEdit()
    uni.showToast({ title: "图片加载失败，请稍后重试", icon: "none" })
  }
}

async function loadNotice(id: number) {
  if (loadingNotice.value || !editBlocked.value || id !== editingId.value || !editorCurrent()) return
  loadingNotice.value = true
  editProblem.value = ""
  editRetryable.value = false
  const current = () => editorCurrent() && id === editingId.value
  try {
    const res: any = await fetchTeacherNotice(id)
    if (!current()) return
    const notice = res.data || res
    const noticeStatus = Number(notice?.status)
    if (teacherSession && !canEditNotice(id, notice)) return blockNoticeEdit()
    if (Number(notice?.id) !== id) throw new Error("返回的通知与当前编辑项不一致")
    // 只有草稿（0）与定时（1）可编辑；已发布/已撤回必须走撤回
    if (noticeStatus !== 0 && noticeStatus !== 1) {
      uni.showToast({ title: "仅草稿或定时通知可编辑", icon: "none" })
      setTimeout(() => { if (current()) uni.navigateBack() }, 600)
      return
    }

    const ids = notice.class_ids
    const hasClassNames = Array.isArray(notice.class_names) && notice.class_names.length > 0
    if (!validClassIds(ids) || (ids.length === 0 && (noticeStatus === 1 || hasClassNames))) {
      editProblem.value = "原接收班级无法确认，请重试"
      editRetryable.value = true
      return
    }

    // 正文、班级和附件来自同一次已经核对的详情。
    form.value = {
      category: notice.category || "homework",
      title: notice.title || "",
      content: notice.content || "",
      need_confirm: notice.need_confirm === true,
      scheduled_enabled: noticeStatus === 1 && Boolean(notice.scheduled_at),
      scheduled_at: noticeStatus === 1 ? fromRFC3339ToDisplay(notice.scheduled_at) : "",
      class_ids: [...ids],
      attachments: (notice.attachments || [])
        .map((item) => ({
          file_url: item?.file_url || "",
          file_type: item?.file_type || "image",
          file_name: item?.file_name || "",
          file_size: Number(item?.file_size || 0),
          status: "done" as const,
          progress: 100,
        }))
        .filter((item) => item.file_url),
    }
    editVerified.value = true
  } catch {
    if (!current()) return
    editProblem.value = "通知加载失败，请重试"
    editRetryable.value = true
  } finally {
    if (current()) loadingNotice.value = false
  }
}

function selectCategory(key) {
  form.value.category = key
}

function fileNameOf(filePath: string) {
  const parts = String(filePath || "").split(/[\\/]/)
  return parts[parts.length - 1] || "图片"
}

function enqueueUpload(filePath: string, size: number) {
  if (form.value.attachments.length >= MAX_ATTACHMENTS) return
  const item: NoticeAttachment = {
    file_url: "",
    file_type: "image",
    file_name: fileNameOf(filePath),
    file_size: size || 0,
    local_path: filePath,
    status: "uploading",
    progress: 0,
  }
  form.value.attachments.push(item)
  // 取回数组中的响应式代理再改状态：直接改原始 item 不会触发视图更新。
  const target = form.value.attachments[form.value.attachments.length - 1]
  startUpload(target)
}

function startUpload(item: NoticeAttachment) {
  if (!item.local_path || !canAttach()) return
  item.status = "uploading"
  item.progress = 0
  uploadNoticeAttachment(item.local_path, (progress) => {
    // http.js 的进度回调透传的是 0–100 的数值，不是 UploadTask 的事件对象
    if (editorCurrent() && typeof progress === "number") {
      item.progress = Math.max(0, Math.min(100, progress))
    }
  })
    .then((res) => {
      if (!editorCurrent()) return
      const data = res?.data || res || {}
      if (!data.file_url) throw new Error("上传返回缺少地址")
      item.file_url = data.file_url
      item.file_type = data.file_type || "image"
      item.file_name = data.file_name || item.file_name
      item.file_size = Number(data.file_size || item.file_size || 0)
      item.progress = 100
      item.status = "done"
    })
    .catch(() => {
      // 失败保留占位图，用户可重试或删除；不让它静默消失。
      if (editorCurrent()) item.status = "failed"
    })
}

// 原生选图可能先隐藏编辑页。回调可以在页面重新显示前到达，但不能交给另一个页面。
function canAttach() {
  return !teacherSession || (editorCurrent() && !editBlocked.value && !submitting.value)
}

function addAttachment() {
  if (!canAttach() || hidden) return
  const owner = teacherSession ? getCurrentPages().slice(-1)[0] : undefined
  const remain = MAX_ATTACHMENTS - form.value.attachments.length
  if (remain <= 0) {
    uni.showToast({ title: `最多上传 ${MAX_ATTACHMENTS} 张图片`, icon: "none" })
    return
  }
  uni.chooseImage({
    count: remain,
    success(res) {
      if (!canAttach() || (teacherSession && (!owner || getCurrentPages().slice(-1)[0] !== owner))) return
      const picked = (res.tempFiles || []).map((f) => ({ path: f.path, size: Number(f.size || 0) }))
      const files = picked.length
        ? picked
        : (res.tempFilePaths || []).map((path) => ({ path, size: 0 }))
      files.forEach((file) => {
        if (file.size > MAX_ATTACHMENT_BYTES) {
          uni.showToast({ title: "单张图片不能超过 20MB", icon: "none" })
          return
        }
        enqueueUpload(file.path, file.size)
      })
    },
  })
}
function retryUpload(i: number) {
  if (!canAttach() || hidden) return
  const item = form.value.attachments[i]
  if (!item || item.status !== "failed") return
  startUpload(item)
}
function removeAttachment(i: number) {
  if (!canAttach() || hidden) return
  form.value.attachments.splice(i, 1)
}

function todayString() {
  const now = new Date()
  const m = String(now.getMonth() + 1).padStart(2, "0")
  const d = String(now.getDate()).padStart(2, "0")
  return `${now.getFullYear()}-${m}-${d}`
}

function toggleSchedule() {
  form.value.scheduled_enabled = !form.value.scheduled_enabled
  if (form.value.scheduled_enabled && !form.value.scheduled_at) {
    form.value.scheduled_at = `${todayString()} 09:00`
  }
}

function onScheduleDateChange(e) {
  form.value.scheduled_at = `${e.detail.value} ${scheduledTime.value || "09:00"}`
}
function onScheduleTimeChange(e) {
  form.value.scheduled_at = `${scheduledDate.value || todayString()} ${e.detail.value}`
}

// 后端只认带时区的 RFC3339；把本地展示用的 `YYYY-MM-DD HH:mm` 补成 `+08:00`。
function toRFC3339(dateTimeText: string) {
  const [date, time = "09:00"] = String(dateTimeText || "").split(" ")
  if (!date || !time) return ""
  return `${date}T${time.length === 5 ? `${time}:00` : time}${SCHEDULE_TIMEZONE}`
}
function scheduleInFuture(dateTimeText: string) {
  const iso = toRFC3339(dateTimeText)
  if (!iso) return false
  const ts = new Date(iso).getTime()
  return Number.isFinite(ts) && ts > Date.now()
}

// 后端回传带时区的 RFC3339，编辑定时时按东八区还原成 picker 用的 `YYYY-MM-DD HH:mm`，
// 不依赖设备本地时区（与 toRFC3339 的 +08:00 口径对称）。
function fromRFC3339ToDisplay(iso: string) {
  if (!iso) return ""
  const date = new Date(String(iso))
  if (Number.isNaN(date.getTime())) return ""
  const cst = new Date(date.getTime() + (8 * 60 + date.getTimezoneOffset()) * 60000)
  const pad = (v: number) => String(v).padStart(2, "0")
  return `${cst.getFullYear()}-${pad(cst.getMonth() + 1)}-${pad(cst.getDate())} ${pad(cst.getHours())}:${pad(cst.getMinutes())}`
}

function openClassSheet() {
  if (!editorCurrent() || editBlocked.value || classLoading.value || loadingNotice.value) return
  if (classError.value) {
    loadClassList()
    return
  }
  showClassSheet.value = true
}
function closeClassSheet() {
  showClassSheet.value = false
}
function openTemplateSheet() {
  showTemplateSheet.value = true
}
function closeTemplateSheet() {
  showTemplateSheet.value = false
}

// 模板
const templates = ref<any[]>([])
async function loadTemplates() {
  templatesLoading.value = true
  templatesError.value = ""
  try {
    const res = await fetchTeacherNoticeTemplates()
    templates.value = res.data?.list || []
  } catch {
    templates.value = []
    templatesError.value = "模板加载失败"
    uni.showToast({ title: "模板加载失败", icon: "none" })
  } finally {
    templatesLoading.value = false
  }
}
function useTemplate(t: Record<string, any>) {
  form.value.title = t.title || ""
  form.value.content = t.content || ""
  if (t.category) form.value.category = t.category
  showTemplateSheet.value = false
}

onLoad((options) => {
  const id = Number(options?.id || 0)
  if (id) {
    editingId.value = id
    uni.setNavigationBarTitle({ title: "编辑通知" })
  }
})

onMounted(async () => {
  await Promise.all([
    loadClassList(true),
    loadTemplates(),
    editingId.value ? loadNotice(editingId.value) : undefined,
  ])
})

// 发布/定时：标题、正文、接收班级齐全；定时还需未来时间。
function validatePublish() {
  if (!editorCurrent()) return "会话已切换，请重新打开通知"
  if (editBlocked.value) return editProblem.value || "通知加载中，请稍候"
  if (loadingNotice.value) return "通知加载中，请稍候"
  if (classLoading.value) return "正在加载班级信息，请稍候"
  if (classError.value) return classError.value
  if (uploadingCount.value > 0) return "图片上传中，请稍候"
  if (failedCount.value > 0) return "有图片上传失败，请重试或删除"
  if (!form.value.title.trim()) return "请输入通知标题"
  if (!form.value.content.trim()) return "请输入通知内容"
  if (form.value.class_ids.length === 0) return "请选择接收班级"
  if (form.value.scheduled_enabled) {
    if (!form.value.scheduled_at) return "请选择发送时间"
    if (!scheduleInFuture(form.value.scheduled_at)) return "发送时间需晚于当前时间"
  }
  return ""
}

// 存草稿：标题或正文其一即可，班级可空。
function validateDraft() {
  if (!editorCurrent()) return "会话已切换，请重新打开通知"
  if (editBlocked.value) return editProblem.value || "通知加载中，请稍候"
  if (loadingNotice.value) return "通知加载中，请稍候"
  if (classBlocksDraft.value) return classLoading.value ? "正在加载班级信息，请稍候" : classError.value
  if (uploadingCount.value > 0) return "图片上传中，请稍候"
  if (failedCount.value > 0) return "有图片上传失败，请重试或删除"
  if (!form.value.title.trim() && !form.value.content.trim()) return "请至少填写标题或正文"
  return ""
}

function attachmentPayload() {
  return form.value.attachments
    .filter((a) => a.status !== "failed" && a.file_url)
    .map((a) => ({
      file_url: a.file_url,
      file_type: a.file_type || "image",
      file_name: a.file_name || "",
      file_size: Number(a.file_size || 0),
    }))
}

function noticePayload(mode: "draft" | "publish") {
  const status = mode === "draft" ? 0 : (form.value.scheduled_enabled ? 1 : 2)
  return {
    ...form.value,
    class_ids: [...form.value.class_ids],
    status,
    // 只有定时才带时间；其余状态由后端清空，避免草稿残留旧定时。
    scheduled_at: status === 1 ? toRFC3339(form.value.scheduled_at) : null,
    attachments: attachmentPayload(),
  }
}

// 换签只改变同一文件的查询参数。其他任何表单变化都要重新核对预览。
function previewMatchesForm(preview: NoticePreview) {
  if (editBlocked.value || !editorCurrent() || classLoading.value || classError.value || preview.id !== editingId.value) return false
  const comparable = (payload: NoticePreview["payload"]) =>
    JSON.stringify(payload, (key, value) => key === "file_url" ? attachmentPath(value) : value)
  if (!attachmentBlocked.value && comparable(preview.payload) === comparable(noticePayload("publish"))) return true
  previewData.value = null
  previewError.value = PREVIEW_CHANGED
  uni.showToast({ title: previewError.value, icon: "none" })
  return false
}

async function onPublishClick() {
  if (!editorCurrent()) return
  attempted.value = true
  if (loadingNotice.value || previewLoading.value || submitting.value) return
  const msg = validatePublish()
  if (msg) {
    uni.showToast({ title: msg, icon: "none" })
    return
  }
  submitMode.value = "publish"
  previewLoading.value = true
  publishFailed.value = false
  previewError.value = ""
  previewedNotice = null
  try {
    const preview = { id: editingId.value, payload: noticePayload("publish") }
    const res: any = await previewTeacherNotice(
      teacherSession && preview.id ? { ...preview.payload, notice_id: preview.id } : preview.payload
    )
    if (!previewMatchesForm(preview)) return
    previewedNotice = preview
    previewData.value = res.data || res || {}
    showPreview.value = true
  } catch (e) {
    if (!editorCurrent()) return
    previewError.value = e?.message || "预览加载失败，请稍后重试"
    uni.showToast({ title: previewError.value, icon: "none" })
  } finally {
    previewLoading.value = false
  }
}

function closePreview() {
  if (previewLoading.value || submitting.value) return
  showPreview.value = false
  previewedNotice = null
}

function onSaveDraft() {
  if (!editorCurrent() || submitting.value || previewLoading.value) return
  const msg = validateDraft()
  if (msg) {
    uni.showToast({ title: msg, icon: "none" })
    return
  }
  submit(noticePayload("draft"))
}

async function confirmPreviewPublish() {
  if (!showPreview.value || previewLoading.value || submitting.value || !previewedNotice) return
  const preview = previewedNotice
  closePreview()
  if (previewMatchesForm(preview)) await submit(preview.payload)
}

// 只有发起提交的专属编辑页可以完成返回。同一路由也可能是另一次打开的新页面。
let disposed = false
let hidden = false
let returnTimer: ReturnType<typeof setTimeout> | undefined
let deferredReturn: (() => void) | undefined

function disposeEditor() {
  disposed = true
  clearTimeout(returnTimer)
  deferredReturn = undefined
}

const stopListening = teacherSession?.onSessionInvalidated?.(disposeEditor)
onUnload(() => {
  disposeEditor()
  stopListening?.()
})
if (stopListening) {
  onHide(() => { hidden = true })
  onShow(() => {
    hidden = false
    deferredReturn?.()
  })
}

function editorCurrent() {
  return !disposed && editorVersion === teacherSession?.version
}

// 发布只提交已预览的快照，图片换签不改变老师确认的请求。
async function submit(payload: ReturnType<typeof noticePayload>) {
  if (loadingNotice.value || submitting.value || !editorCurrent() || hidden) return
  const owner = teacherSession ? getCurrentPages().slice(-1)[0] : undefined
  function ownsTop(pages: ReturnType<typeof getCurrentPages>) {
    return !teacherSession || (!hidden && !!owner && pages[pages.length - 1] === owner)
  }
  function finishReturn() {
    if (!editorCurrent()) return
    const pages = getCurrentPages()
    if (!ownsTop(pages)) {
      // 已保存的编辑页被盖住时保持防重锁，回到该页再退出。
      deferredReturn = finishReturn
      return
    }
    deferredReturn = undefined
    if (pages.length > 1) uni.navigateBack()
    else uni.reLaunch({ url: "/pages/index/index" })
  }
  const status = payload.status
  const mode = status === 0 ? "draft" : "publish"
  const msg = mode === "draft" ? validateDraft() : validatePublish()
  if (msg) { uni.showToast({ title: msg, icon: "none" }); return }
  submitMode.value = mode
  publishFailed.value = false
  submitting.value = true
  let succeeded = false
  try {
    const result = isEditing.value
      ? await updateTeacherNotice(editingId.value, payload)
      : await createTeacherNotice(payload)
    if (!editorCurrent()) return
    const savedStatus = Number(result?.data?.status ?? result?.status ?? status)
    const doneText = savedStatus === 4 ? "已提交审核"
      : savedStatus === 0 ? "草稿已保存" : (savedStatus === 1 ? "已设置定时发送" : "已发布")
    succeeded = true
    returnTimer = setTimeout(finishReturn, 600)
    if (!teacherSession || ownsTop(getCurrentPages())) uni.showToast({ title: doneText, icon: "success" })
  } catch (e) {
    if (!editorCurrent()) return
    publishFailed.value = mode === "publish"
    if (teacherSession && !ownsTop(getCurrentPages())) return
    uni.showToast({ title: e?.message || (status === 0 ? "草稿保存失败" : "发布失败"), icon: "none" })
  } finally {
    // 成功后保持“发布中/保存中”直到 600ms 后的返回，避免这段时间内重复提交。
    if (!succeeded) submitting.value = false
  }
}
</script>

<template>
  <view v-if="editBlocked" class="page">
    <StateBlock
      :loading="!editProblem"
      loading-text="正在核对通知…"
      :error="editProblem"
      :retryable="editRetryable"
      @retry="loadNotice(editingId)"
    />
    <view v-if="editProblem" class="dock">
      <button class="publish-btn" @click="leaveEditor">返回通知列表</button>
    </view>
  </view>
  <view v-else class="page">
    <scroll-view v-show="!showPreview && !showTemplateSheet && !submitting" class="body" scroll-y>
      <view class="content">
        <!-- 快捷填写 -->
        <view class="group">
          <view class="group-head"><text class="group-title">快捷填写</text></view>
          <view class="card">
            <view class="cell cell-tap" role="button" @click="openTemplateSheet">
              <text class="cell-label">常用模板</text>
              <view class="cell-trail">
                <text v-if="templatesLoading" class="cell-value">加载中…</text>
                <text v-else-if="templatesError" class="class-error">{{ templatesError }}</text>
                <text v-else class="cell-value">{{ templates.length ? templates.length + " 条可用" : "暂无模板" }}</text>
                <text class="chev">›</text>
              </view>
            </view>
            <text class="cell-foot">套用模板后可继续修改内容</text>
          </view>
        </view>

        <!-- 通知类型 -->
        <view class="group">
          <view class="group-head"><text class="group-title">通知类型</text></view>
          <view class="type-card">
            <view class="chips">
              <view
                v-for="c in categories"
                :key="c.key"
                class="chip"
                role="button"
                :aria-pressed="form.category === c.key"
                :class="{ on: form.category === c.key }"
                @click="selectCategory(c.key)"
              >{{ c.label }}</view>
            </view>
          </view>
        </view>

        <!-- 通知内容 -->
        <view class="group">
          <view class="group-head"><text class="group-title">通知内容</text></view>
          <view class="card">
            <view class="cell field-cell">
              <text class="cell-label">标题</text>
              <input
                v-model="form.title"
                class="field-input"
                maxlength="80"
                placeholder="请输入通知标题"
                placeholder-class="field-placeholder"
              />
              <text class="field-count">{{ form.title.length }} / 80</text>
            </view>
            <view v-if="showTitleError" class="field-error"><text>请输入通知标题</text></view>

            <view class="cell field-cell field-cell--stack">
              <view class="field-head">
                <text class="cell-label">正文</text>
                <text class="field-count">{{ form.content.length }} 字</text>
              </view>
              <textarea
                v-model="form.content"
                class="field-textarea"
                maxlength="-1"
                placeholder="请输入通知内容..."
                placeholder-class="field-placeholder"
              />
            </view>
            <view v-if="showContentError" class="field-error"><text>请输入通知内容</text></view>

            <view class="cell attach-cell">
              <view class="attach-head">
                <text class="cell-label">图片</text>
                <text class="attach-count">{{ form.attachments.length }}/9</text>
              </view>
              <view class="thumbs">
                <view
                  v-for="(img, i) in form.attachments"
                  :key="img.file_url || img.local_path || i"
                  class="thumb"
                >
                  <image @error="onMediaError" :src="img.local_path || img.file_url" mode="aspectFill" class="thumb-img" />
                  <view v-if="img.status === 'uploading'" class="thumb-mask">
                    <text>{{ img.progress || 0 }}%</text>
                  </view>
                  <view
                    v-else-if="img.status === 'failed'"
                    class="thumb-mask thumb-mask--error"
                    @click="retryUpload(i)"
                  >
                    <text>上传失败</text>
                    <text class="thumb-retry">点击重试</text>
                  </view>
                  <view class="thumb-del" @click="removeAttachment(i)">×</view>
                </view>
                <view v-if="form.attachments.length < 9" class="add-thumb" @click="addAttachment">
                  <text class="plus">＋</text>
                  <text>添加</text>
                </view>
              </view>
              <text class="edit-hint">仅支持图片，最多 9 张，单张不超过 20MB</text>
            </view>
          </view>
        </view>

        <!-- 接收范围 -->
        <view class="group">
          <view class="group-head">
            <text class="group-title">接收范围</text>
            <text class="group-note">必选</text>
          </view>
          <view class="card">
            <view class="cell cell-tap" :class="{ 'cell-disabled': classLoading }" @click="openClassSheet">
              <text class="cell-label">接收班级</text>
              <view class="cell-trail">
                <text v-if="classLoading" class="cell-value">加载中…</text>
                <text v-else-if="classError" class="class-error">{{ classError }}</text>
                <text v-else class="cell-value">{{ currentClassLabel }}</text>
                <text class="chev">›</text>
              </view>
            </view>
            <text class="cell-foot">{{ classFoot }}</text>
          </view>
        </view>

        <!-- 发送设置 -->
        <view class="group">
          <view class="group-head"><text class="group-title">发送设置</text></view>
          <view class="card">
            <view class="cell switch-cell">
              <view class="cell-text">
                <text class="cell-label">需要家长确认收到</text>
                <text class="cell-hint">开启后可查看已读未读状态</text>
              </view>
              <view class="switch" :class="{ on: form.need_confirm }" @click="form.need_confirm = !form.need_confirm">
                <view class="switch-knob" />
              </view>
            </view>

            <view class="cell switch-cell">
              <view class="cell-text">
                <text class="cell-label">定时发送</text>
                <text class="cell-hint">{{ scheduleLabel }}</text>
              </view>
              <view class="switch" :class="{ on: form.scheduled_enabled }" @click="toggleSchedule">
                <view class="switch-knob" />
              </view>
            </view>

            <view v-if="form.scheduled_enabled" class="schedule">
              <picker mode="date" :value="scheduledDate" @change="onScheduleDateChange">
                <view class="cell cell-tap">
                  <text class="cell-label">发送日期</text>
                  <view class="cell-trail">
                    <text class="cell-value">{{ scheduledDateLabel || "请选择日期" }}</text>
                    <text class="chev">›</text>
                  </view>
                </view>
              </picker>
              <picker mode="time" :value="scheduledTime" @change="onScheduleTimeChange">
                <view class="cell cell-tap">
                  <text class="cell-label">发送时间</text>
                  <view class="cell-trail">
                    <text class="cell-value">{{ scheduledTime || "请选择时间" }}</text>
                    <text class="chev">›</text>
                  </view>
                </view>
              </picker>
              <text class="cell-foot">如需审核，超过定时时间才通过的通知将在通过后发送。</text>
            </view>
          </view>
        </view>
      </view>
    </scroll-view>

    <view v-if="submitting" class="progress-panel" aria-live="polite">
      <text class="preview-title">{{ submitMode === 'draft' ? '正在保存草稿' : '正在提交通知' }}</text>
      <text class="preview-content">{{ form.title }}</text>
      <text class="preview-meta">{{ currentClassLabel }}</text>
    </view>
    <view v-if="!showPreview && !showTemplateSheet" class="dock">
      <text class="dock-summary" :class="{ 'preview-error': publishFailed || previewError }" aria-live="polite">{{ dockSummary }}</text>
      <button v-if="submitting" class="progress-button" disabled aria-disabled="true">
        <view class="progress-spinner" aria-hidden="true" />
        <text>{{ submitMode === "draft" ? "保存中…" : publishLabel }}</text>
      </button>
      <view v-else class="dock-actions">
        <button
          class="draft-btn"
          :class="{ 'is-disabled': !canSaveDraft || previewLoading || loadingNotice }"
          :disabled="!canSaveDraft || previewLoading || loadingNotice"
          @click="onSaveDraft"
        >
          存草稿
        </button>
        <button
          class="publish-btn"
          :class="{ 'is-check': !canSubmit }"
          :disabled="previewLoading || loadingNotice"
          @click="onPublishClick"
        >
          {{ publishLabel }}
        </button>
      </view>
    </view>

    <!-- 接收班级弹层 -->
    <view v-if="showClassSheet" class="layer">
      <view class="scrim" @click="closeClassSheet" />
      <view class="sheet">
        <view class="sheet-head">
          <text class="sheet-btn" @click="closeClassSheet">取消</text>
          <text class="sheet-title">接收班级</text>
          <text class="sheet-btn sheet-btn--strong" @click="closeClassSheet">完成</text>
        </view>
        <view class="sheet-body">
          <view
            v-for="c in classList"
            :key="c.class_id"
            class="pick-row"
            @click="toggleClass(c.class_id)"
          >
            <view class="pick-copy">
              <text class="pick-name">{{ c.class_name }}</text>
              <text class="pick-meta">{{ classMeta(c) }}</text>
            </view>
            <view class="check-dot" :class="{ on: form.class_ids.includes(c.class_id) }">
              <text v-if="form.class_ids.includes(c.class_id)">✓</text>
            </view>
          </view>
          <text v-if="classList.length === 0" class="sheet-note">暂无可选班级</text>
          <text class="sheet-note">仅显示你任教的班级，可多选</text>
        </view>
      </view>
    </view>

    <view v-if="showTemplateSheet" class="subpage" role="dialog" aria-label="常用模板">
      <view class="subpage-head">
        <text class="sheet-title">常用模板</text>
        <button class="sheet-btn" @click="closeTemplateSheet">取消</button>
      </view>
      <scroll-view scroll-y class="subpage-scroll">
        <view class="subpage-body">
          <view v-if="templatesLoading" class="template-state">正在加载模板…</view>
          <view v-else-if="templatesError" class="template-state" role="alert">
            <text>{{ templatesError }}</text>
            <button class="use-btn" @click="loadTemplates">重新加载</button>
          </view>
          <view v-else-if="!templates.length" class="template-state">
            <text class="tpl-title">暂无可用模板</text>
            <text>可返回表单直接填写通知。</text>
            <button class="use-btn" @click="closeTemplateSheet">返回填写</button>
          </view>
          <template v-else>
            <text class="tpl-hint">套用后会替换标题、正文和通知类型，接收班级与发送设置保持不变。</text>
            <view v-for="t in templates" :key="t.id" class="tpl-row" role="button" @click="useTemplate(t)">
              <view class="tpl-text">
                <text class="tpl-title">{{ t.title }}</text>
                <text class="tpl-preview">{{ t.content }}</text>
              </view>
              <text class="use-btn">使用</text>
            </view>
          </template>
        </view>
      </scroll-view>
    </view>

    <!-- 保留原表单，只有底部确认按钮触发发布。 -->
    <view v-if="showPreview" class="subpage" role="dialog" aria-label="发布预览">
      <view class="subpage-head">
        <text class="sheet-title">发布预览</text>
        <text class="preview-tag">家长视角</text>
      </view>
      <scroll-view scroll-y class="subpage-scroll">
        <view class="subpage-body">
          <view class="parent-preview">
            <view class="preview-tags">
              <text class="preview-tag">{{ categoryLabel }}</text>
              <text class="preview-tag preview-tag--muted">{{ form.need_confirm ? "需家长确认收到" : "无需家长回执" }}</text>
            </view>
            <text class="preview-title">{{ previewData?.title || form.title }}</text>
            <text class="preview-content">{{ previewData?.content || form.content }}</text>
            <view v-if="(previewData?.attachments || []).length" class="preview-attachments">
              <image
                v-for="(file, index) in previewData.attachments"
                :key="file.file_url || index"
                :src="file.file_url"
                mode="aspectFill"
                class="preview-image"
              />
            </view>
            <text class="preview-meta">
              {{ previewClassLabel }}
            </text>
          </view>
          <text class="tpl-hint">{{ previewDesc }}</text>
          <view class="dialog-meta">
            <view class="dialog-row">
              <text class="dialog-key">接收人数</text>
              <text class="dialog-val">{{ previewRecipientCount ?? "—" }} 位家长</text>
            </view>
            <view class="dialog-row">
              <text class="dialog-key">定时发送</text>
              <text class="dialog-val">{{ scheduleLabel }}</text>
            </view>
          </view>
          <text v-if="previewError" class="preview-error">{{ previewError }}</text>
        </view>
      </scroll-view>
      <view class="dialog-actions">
        <button class="dialog-btn" :disabled="previewLoading || submitting" @click="closePreview">返回修改</button>
        <button class="dialog-btn dialog-btn--primary" :disabled="previewLoading || submitting" @click="confirmPreviewPublish">
          {{ submitting ? "处理中..." : (form.scheduled_enabled ? "确认定时" : "确认发布") }}
        </button>
      </view>
    </view>
  </view>
</template>

<style scoped lang="scss">

.page {
  height: 100vh;
  display: flex;
  flex-direction: column;
  background: $color-identity-canvas-light;
}

.body {
  flex: 1;
  min-height: 0;
}

.content {
  padding: $component-page-padding-y $component-page-padding-x $spacing-xl;
}

.group {
  margin-bottom: $spacing-xl;
}

.group-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: $spacing-md;
  padding: 0 0 $spacing-sm;
}

.group-title {
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
  color: $color-identity-dna-pine;
}

.group-note {
  font-size: $typography-font-size-sm;
  font-weight: 500;
  color: $color-identity-dna-ink-bone;
}

.card {
  background: $color-identity-dna-card;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-dna-card;
  overflow: hidden;
}

/* 类型 */
.chips {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: $spacing-sm;
}

.chip {
  height: 88rpx;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 8rpx;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-card;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-base;
  font-weight: 500;
  line-height: 1.3;
}

.chip.on {
  background: $color-identity-dna-sage-soft;
  border-color: $color-identity-dna-sage-soft;
  color: $color-identity-dna-pine;
  font-weight: 600;
}

/* cell */
.cell {
  display: flex;
  align-items: center;
  gap: $spacing-lg;
  min-height: $component-input-height;
  padding: $spacing-lg $spacing-xl;
  border-top: 1rpx solid $color-identity-dna-hair;
  max-width: 100%;
  box-sizing: border-box;
}

.card > .cell:first-child {
  border-top: 0;
}

.cell-tap:active {
  background: $color-identity-canvas-light;
}

.cell-disabled {
  opacity: 0.6;
}

.cell-label {
  flex: none;
  font-size: $typography-font-size-md;
  font-weight: 500;
  line-height: 1.4;
  color: $color-identity-dna-pine;
}

.cell-text {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  min-width: 0;
  flex: 1;
}

.cell-hint {
  font-size: $typography-font-size-sm;
  line-height: 1.45;
  color: $color-identity-dna-ink-bone;
}

.cell-trail {
  flex: 1;
  min-width: 0;
  margin-left: auto;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: $spacing-xs;
}

.cell-value {
  font-size: $typography-font-size-md;
  line-height: 1.45;
  color: $color-identity-dna-ink-bone;
  text-align: right;
  overflow-wrap: anywhere;
}

.chev {
  flex: none;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-lg;
}

.cell-foot {
  display: block;
  padding: 0 28rpx 24rpx;
  font-size: $typography-font-size-sm;
  font-weight: 500;
  line-height: 1.5;
  color: $color-identity-dna-ink-bone;
}

/* 内容 */
.field-cell {
  padding: 0 28rpx;
  min-height: 108rpx;
}

.field-input {
  flex: 1;
  min-width: 0;
  width: 100%;
  height: $component-input-height;
  padding: 0;
  border: 0;
  background: transparent;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-lg;
  font-weight: 500;
  line-height: 1.5;
}

.field-count {
  flex: none;
  font-size: $typography-font-size-sm;
  font-weight: 500;
  color: $color-identity-dna-ink-bone;
}

.field-placeholder {
  color: $color-identity-dna-ink-bone;
  font-weight: 400;
}

.field-cell--stack {
  display: block;
  padding: $spacing-lg 28rpx 28rpx;
  min-height: 0;
}

.field-cell--stack .cell-label {
  display: block;
  margin-bottom: 12rpx;
}

.field-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: $spacing-md;
  margin-bottom: 12rpx;
}

.field-head .cell-label {
  margin-bottom: 0;
}

.field-textarea {
  display: block;
  width: 100%;
  height: 144rpx;
  padding: 0;
  border: 0;
  background: transparent;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
  line-height: 1.75;
  box-sizing: border-box;
}

.field-error {
  display: flex;
  align-items: center;
  gap: $spacing-xs;
  padding: 18rpx 28rpx;
  background: $color-identity-dna-danger-soft;
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-base;
  font-weight: 500;
  line-height: 1.45;
  border-top: 1rpx solid $color-identity-dna-hair;
}

.attach-cell {
  display: block;
  padding: 26rpx 28rpx 28rpx;
}

.attach-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-xs;
  margin-bottom: 18rpx;
}

.attach-count {
  font-size: $typography-font-size-sm;
  font-weight: 500;
  color: $color-identity-dna-ink-bone;
}

.thumbs {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: $spacing-md;
}

.thumb {
  position: relative;
  // 3 列九宫格媒体位，设计稿 100px；token 无媒体专用尺寸。
  height: 200rpx;
  border-radius: $border-radius-lg;
  overflow: hidden;
  border: 1rpx solid $color-identity-dna-hair;
  background: $color-identity-canvas-light;
}

.thumb-img {
  width: 100%;
  height: 100%;
  display: block;
}

.thumb-mask {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4rpx;
  // 上传中/失败遮罩：token 无 overlay 色，单点特殊值（同 .thumb-del 的压暗层）
  background: rgba(30, 41, 59, 0.55);
  color: $color-text-on-brand;
  font-size: $typography-font-size-sm;
  font-weight: 600;
}

.thumb-mask--error {
  background: rgba(30, 41, 59, 0.72);
}

.thumb-retry {
  font-size: $typography-font-size-xs;
  font-weight: 500;
}

.thumb-del {
  position: absolute;
  top: 0;
  right: 0;
  width: 72rpx;
  height: 72rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  color: $color-text-on-brand;
  font-size: $typography-font-size-2xl;
  line-height: 1;
  // 图片右上角的半透明压暗层；token 中没有 overlay 色，按 DESIGN.md 允许单点特殊值。
  background: rgba(30, 41, 59, 0.55);
  border-bottom-left-radius: $border-radius-full;
}

.add-thumb {
  height: 200rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4rpx;
  border: 1rpx dashed $color-identity-dna-hair;
  border-radius: $border-radius-lg;
  background: $color-identity-canvas-light;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-xs;
  font-weight: 500;
}

.add-thumb .plus {
  font-size: 44rpx;
  font-weight: 300;
  line-height: 1;
}

.edit-hint {
  display: block;
  margin-top: 12rpx;
  font-size: $typography-font-size-xs;
  color: $color-identity-dna-ink-mid;
}

/* 范围 */
.class-error {
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-sm;
  font-weight: 500;
  line-height: 1.4;
  text-align: right;
  overflow-wrap: anywhere;
}

/* 发送设置 */
.switch-cell {
  min-height: 128rpx;
  gap: 28rpx;
}

.switch {
  position: relative;
  flex: none;
  width: 96rpx;
  height: 56rpx;
  border: 1rpx solid transparent;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-hair;
  transition: background $animation-duration-fast;
}

.switch.on {
  background: $color-identity-dna-pine;
  border-color: $color-identity-dna-pine;
}

.switch-knob {
  position: absolute;
  top: 4rpx;
  left: 4rpx;
  width: 44rpx;
  height: 44rpx;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-card;
  transition: transform $animation-duration-fast;
}

.switch.on .switch-knob {
  transform: translateX(40rpx);
}

.schedule {
  border-top: 1rpx solid $color-identity-dna-hair;
  background: $color-identity-dna-sage-pale;
}

.schedule .cell {
  border-top: 1rpx solid $color-identity-dna-hair;
}

.schedule .cell:first-child {
  border-top: 0;
}

/* 底部提交栏 */
.progress-panel {
  flex: none;
  margin: $spacing-xl;
  padding: $spacing-xl;
  background: $color-identity-dna-card;
  border-radius: $spacing-xl;
  overflow-wrap: anywhere;
}
.progress-button,
.progress-button[disabled] {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 96rpx;
  border-radius: $border-radius-full;
  background: $color-identity-dna-pine;
  color: $color-text-on-brand;
  font-size: $typography-font-size-lg;
}
.progress-spinner {
  width: 28rpx;
  height: 28rpx;
  margin-right: $spacing-md;
  border: 4rpx solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: progress-spin 0.8s linear infinite;
}
@keyframes progress-spin {
  to { transform: rotate(360deg); }
}
.dock {
  flex: none;
  margin-top: auto;
  align-self: center;
  width: 100%;
  max-width: 430px;
  z-index: 30;
  padding: 20rpx 28rpx calc(24rpx + env(safe-area-inset-bottom));
  background: $color-identity-dna-card;
  border-top: 1rpx solid $color-identity-dna-hair;
  box-sizing: border-box;
}

.dock-summary {
  display: block;
  margin-bottom: 16rpx;
  font-size: $typography-font-size-sm;
  font-weight: 500;
  line-height: 1.45;
  color: $color-identity-dna-ink-bone;
  text-align: center;
  overflow-wrap: anywhere;
}

.dock-actions {
  display: flex;
  align-items: stretch;
  gap: $spacing-md;
}

.draft-btn {
  flex: 1;
  min-height: 96rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1rpx solid $color-identity-dna-sage-soft;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-lg;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.publish-btn {
  flex: 1;
  min-width: 0;
  min-height: 96rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1rpx solid transparent;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-pine;
  color: $color-text-on-brand;
  font-size: $typography-font-size-xl;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.draft-btn.is-disabled,
.draft-btn[disabled] {
  background: $color-identity-canvas-light;
  border-color: $color-identity-dna-hair;
  color: $color-identity-dna-ink-bone;
}

.publish-btn.is-check {
  background: $color-identity-dna-card;
  border-color: $color-identity-dna-pine;
  color: $color-identity-dna-pine;
}
.publish-btn.is-disabled,
.publish-btn[disabled] {
  background: $color-identity-dna-sage-deep;
  border-color: transparent;
  color: $color-identity-dna-card;
  opacity: 0.7;
}

/* 弹层 */
.layer {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 80;
  display: flex;
  align-items: flex-end;
  justify-content: center;
}

.scrim {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  background: $color-identity-dna-pine;
  opacity: 0.42;
}

.sheet {
  position: relative;
  width: 100%;
  max-width: 430px;
  max-height: 82vh;
  display: flex;
  flex-direction: column;
  background: $color-identity-dna-card;
  border-radius: $border-radius-2xl $border-radius-2xl 0 0;
  padding-bottom: env(safe-area-inset-bottom);
  overflow: hidden;
}

.sheet-head {
  flex: none;
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: $spacing-xs;
  min-height: 108rpx;
  padding: 0 16rpx;
  border-bottom: 1rpx solid $color-identity-dna-hair;
}

.sheet-title {
  font-size: $typography-font-size-lg;
  font-weight: 600;
  line-height: 1.4;
  text-align: center;
  color: $color-identity-dna-pine;
}

.sheet-btn {
  justify-self: start;
  min-width: 120rpx;
  min-height: 88rpx;
  display: inline-flex;
  align-items: center;
  padding: 0 16rpx;
  background: transparent;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-lg;
  font-weight: 400;
  line-height: 1;
}

.sheet-btn--strong {
  justify-self: end;
  color: $color-identity-dna-pine;
  font-weight: 600;
}

.sheet-body {
  overflow-y: auto;
  max-height: 62vh;
}

.sheet-note {
  display: block;
  padding: 20rpx 32rpx 28rpx;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
  color: $color-identity-dna-ink-bone;
}

.pick-row {
  width: 100%;
  min-height: 112rpx;
  display: flex;
  align-items: center;
  gap: 20rpx;
  padding: $spacing-md $spacing-xl;
  border-top: 1rpx solid $color-identity-dna-hair;
  box-sizing: border-box;
}

.pick-row:first-child {
  border-top: 0;
}

.pick-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}

.pick-name {
  font-size: $typography-font-size-lg;
  font-weight: 500;
  line-height: 1.4;
  color: $color-identity-dna-pine;
}

.pick-meta {
  font-size: $typography-font-size-sm;
  color: $color-identity-dna-ink-bone;
}

.check-dot {
  flex: none;
  width: 48rpx;
  height: 48rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-card;
  color: $color-text-on-brand;
  font-size: $typography-font-size-sm;
}

.check-dot.on {
  background: $color-identity-dna-pine;
  border-color: $color-identity-dna-pine;
}

/* 模板 */
.tpl-row {
  width: 100%;
  margin-bottom: $spacing-md;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card;
  display: flex;
  align-items: center;
  gap: $spacing-lg;
  padding: $spacing-lg;
  box-sizing: border-box;
}

.tpl-text {
  flex: 1;
  min-width: 0;
}

.tpl-title {
  display: block;
  font-size: $typography-font-size-md;
  font-weight: 600;
  line-height: 1.4;
  color: $color-identity-dna-pine;
  margin-bottom: 6rpx;
}

.tpl-preview {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  font-size: $typography-font-size-sm;
  line-height: 1.6;
  color: $color-identity-dna-ink-bone;
}

.use-btn {
  flex: none;
  min-height: 88rpx;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0 28rpx;
  border: 1rpx solid $color-identity-dna-sage-soft;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  font-weight: 600;
  line-height: 1;
}

.subpage {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 80;
  display: flex;
  flex-direction: column;
  background: $color-identity-canvas-light;
}

.subpage-head,
.dialog-row,
.dialog-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
}

.subpage-head {
  padding: $spacing-md $component-page-padding-x;
  min-height: $component-input-height;
}

.subpage-head .sheet-title {
  font-family: $typography-font-family-serif;
  font-size: calc($typography-font-size-h1 / 2rpx * 1px);
  font-weight: $typography-font-weight-normal;
}

.subpage-head .sheet-btn {
  margin: 0;
  background: transparent;
}

.subpage-scroll {
  flex: 1;
  min-height: 0;
  height: 0;
}

.subpage-body {
  padding: $spacing-sm $component-page-padding-x calc($spacing-xl + env(safe-area-inset-bottom));
}

.template-state,
.parent-preview,
.dialog-meta {
  padding: $spacing-xl;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card;
  color: $color-identity-dna-ink-card;
}

.template-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: $spacing-md;
  padding: 96rpx $spacing-xl;
  font-size: $typography-font-size-base;
}

.template-state .use-btn {
  margin-top: $spacing-sm;
}

.tpl-hint {
  display: block;
  margin: $spacing-lg $spacing-sm;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.dialog-row {
  font-size: $typography-font-size-base;
  line-height: 1.6;
}

.dialog-row + .dialog-row {
  margin-top: $spacing-md;
}

.dialog-key {
  color: $color-identity-dna-ink-mid;
}

.dialog-val {
  color: $color-identity-dna-pine;
  font-weight: $typography-font-weight-semibold;
}

.dialog-actions {
  padding: $spacing-lg $component-page-padding-x calc($spacing-lg + env(safe-area-inset-bottom));
  border-top: 1rpx solid $color-identity-dna-hair;
  background: $color-identity-dna-card;
}

.dialog-btn {
  flex: 1;
  margin: 0;
  min-height: $component-input-height;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  color: $color-identity-dna-pine;
  background: $color-identity-dna-bone-cool;
  font-size: $typography-font-size-md;
}

.dialog-btn--primary {
  color: $color-identity-dna-card;
  background: $color-identity-dna-pine;
  font-weight: $typography-font-weight-semibold;
}

.preview-tags {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-sm;
  margin-bottom: $spacing-md;
}

.preview-tag {
  padding: $spacing-xs $spacing-sm;
  border-radius: $component-badge-radius;
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xs;
  font-weight: 500;
}

.preview-tag--muted {
  background: $color-identity-dna-card;
  color: $color-identity-dna-ink-bone;
}

.preview-title {
  font-family: $typography-font-family-serif;
  display: block;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xl;
  font-weight: 600;
  line-height: 1.5;
}

.preview-content {
  display: block;
  margin-top: $spacing-sm;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-base;
  line-height: 1.7;
  white-space: pre-wrap;
}

.preview-attachments {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-sm;
  margin-top: $spacing-md;
}

.preview-image {
  width: 132rpx;
  height: 132rpx;
  border-radius: $border-radius-md;
}

.preview-meta {
  display: block;
  margin-top: $spacing-md;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.preview-error {
  display: block;
  margin-top: $spacing-md;
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}
</style>
