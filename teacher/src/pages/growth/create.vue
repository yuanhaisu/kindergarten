<script setup>
import { computed, reactive, ref } from "vue"
import { onLoad, onShow, onUnload } from "@dcloudio/uni-app"
import {
  createTeacherGrowthLog,
  fetchTeacherGrowthLog,
  updateTeacherGrowthLog,
  uploadGrowthMedia,
  fetchPresentStudents
} from "@/api/teacher-growth"
import { fetchTeacherClassStudents, fetchTeacherClassInfo } from "@/api/teacher-class"
import { fetchDict } from "@/api/dict"
import { fetchTeacherAchievements, grantAchievement } from "@/api/teacher-achievements"
import { addDays, formatDateAnchor, todayKey } from "@/utils/time"
import { ensureLogin } from "@/utils/login"
import { canWriteModule, getModuleAccess, loadEntitlements, watchModuleBoundary } from "@/utils/entitlements"
import { pickImages } from "@/utils/media"
import PageShell from "@/components/PageShell.vue"
import { createMediaErrorHandler } from "@/utils/mediaRefresh"
const onMediaError = createMediaErrorHandler(() => ((editId.value ? loadExistingLog(editId.value) : undefined)))

const MAX_PHOTOS = 20
const MAX_PHOTO_BYTES = 20 * 1024 * 1024
const UPLOAD_TIMEOUT_MS = 30000

const submitting = ref(false)
const submitError = ref("")
const extraOpen = ref(false)
const publishState = ref("editing")
const publishSnapshot = ref(null)
const formLocked = computed(() =>
  submitting.value || publishState.value === "publishing" || (isEdit.value && !existingLoaded.value)
)
const publishedRecordId = ref(null)
const pendingReview = ref(false)
const existingLoaded = ref(false)
const existingLoading = ref(false)
const loadError = ref("")
const entitlementReady = ref(false)
const moduleState = ref("active")
const readOnly = computed(() => moduleState.value === "expired")
const unavailable = computed(() => moduleState.value === "unpurchased")
// 徽章会形成永久见证关联，服务端只允许 active；grace 仅用于普通成长读写。
const canGrant = computed(() => moduleState.value === "active")
const boundaryWatch = watchModuleBoundary("growth", () => {
  moduleState.value = getModuleAccess("growth").state
  updateGrowthTitle()
  closeWriteSheetsIfDenied()
})
const students = ref([])
const recordRelatedStudents = ref([])
const className = ref("")
const classLoading = ref(false)
const classError = ref("")

const form = ref({
  date: todayKey(),
  breakfast_rating: 0,
  lunch_rating: 0,
  dinner_rating: 0,
  nap_duration: 0,
  sleep_quality: 0,
  morning_mood: 0,
  afternoon_mood: 0,
  performance_tags: [],
  content: "",
  media: [],
  sync_to_feed: true,
  target_type: 1,
  student_ids: []
})

const editId = ref(null)
const isEdit = computed(() => editId.value != null)
const dateAnchor = computed(() => formatDateAnchor(form.value.date))
const nextDisabled = computed(() => isEdit.value || form.value.date >= todayKey())
const contentLength = computed(() => String(form.value.content || "").length)
const dnaState = computed(() => {
  if (unavailable.value) return "unavailable"
  if (readOnly.value) return "expired-readonly"
  if (publishState.value === "publishing") return "publishing"
  if (publishState.value === "success") return "success"
  if (publishState.value === "error") return "error"
  if (isEdit.value) return "edit"
  if (form.value.content.trim()) {
    return form.value.media.length ? "photo-text" : "text"
  }
  return "default"
})
const successTitle = computed(() => (isEdit.value ? "已保存" : pendingReview.value ? "已提交审核" : "已发布"))

const pickedStudents = computed(() =>
  form.value.student_ids
    .map(id => students.value.find(s => s.student_id === id) || recordRelatedStudents.value.find(s => s.id === id))
    .filter(Boolean)
)
const pickedPreview = computed(() => pickedStudents.value.slice(0, 3))
const pickedText = computed(() => {
  const names = pickedStudents.value.map(s => s.name)
  if (!names.length) {
    return form.value.student_ids.length ? `已选 ${form.value.student_ids.length} 人` : "还没有选择幼儿"
  }
  if (names.length <= 3) return names.join("、")
  return `${names.slice(0, 3).join("、")} 等 ${names.length} 人`
})

const meals = [
  { field: "breakfast_rating", label: "早餐" },
  { field: "lunch_rating", label: "午餐" },
  { field: "dinner_rating", label: "晚餐" }
]
const moods = [
  { field: "morning_mood", label: "上午" },
  { field: "afternoon_mood", label: "下午" }
]
const ratingOptions = [
  { value: 3, label: "好" },
  { value: 2, label: "一般" },
  { value: 1, label: "不好" }
]
const sleepOptions = [
  { value: 60, label: "1 小时" },
  { value: 120, label: "2 小时" },
  { value: 180, label: "3 小时" }
]
const qualityOptions = [
  { value: 3, label: "很好" },
  { value: 2, label: "一般" },
  { value: 1, label: "不好" }
]
const ratingLabels = { 3: "好", 2: "一般", 1: "不好" }
const readonlyObservations = computed(() => {
  const rows = []
  const mealParts = meals
    .filter(meal => form.value[meal.field])
    .map(meal => `${meal.label} ${ratingLabels[form.value[meal.field]] || ""}`.trim())
  if (mealParts.length) rows.push({ label: "进餐", value: mealParts.join(" · ") })

  const napParts = []
  if (form.value.nap_duration) napParts.push(`午睡 ${form.value.nap_duration} 分钟`)
  if (form.value.sleep_quality) {
    napParts.push(`质量 ${qualityOptions.find(option => option.value === form.value.sleep_quality)?.label || ""}`)
  }
  if (napParts.length) rows.push({ label: "午睡", value: napParts.join(" · ") })

  const moodParts = moods
    .filter(mood => form.value[mood.field])
    .map(mood => `${mood.label} ${ratingLabels[form.value[mood.field]] || ""}`.trim())
  if (moodParts.length) rows.push({ label: "情绪", value: moodParts.join(" · ") })
  return rows
})

const performanceOptions = ref([])

function prevDay() {
  if (formLocked.value || isEdit.value) return
  form.value.date = addDays(form.value.date, -1)
}

function nextDay() {
  if (formLocked.value || isEdit.value) return
  const next = addDays(form.value.date, 1)
  if (next <= todayKey()) form.value.date = next
}

function setRating(field, value) {
  if (formLocked.value) return
  form.value[field] = form.value[field] === value ? 0 : value
}

function setNapDuration(minutes) {
  if (formLocked.value) return
  form.value.nap_duration = form.value.nap_duration === minutes ? 0 : minutes
}

function toggleTag(tag) {
  if (formLocked.value) return
  const list = form.value.performance_tags
  const index = list.indexOf(tag)
  if (index >= 0) list.splice(index, 1)
  else list.push(tag)
}

// ---- 选择幼儿 ----
const sheetOpen = ref(false)
const sheetMode = ref("pick") // pick | single | batch
const sheetQuery = ref("")
const sheetPicked = ref(new Set())
const sheetTargets = ref([])

const sheetCandidates = computed(() => {
  let pool = students.value
  if (form.value.target_type === 2 && sheetMode.value !== "pick") {
    pool = pool.filter(s => form.value.student_ids.includes(s.student_id))
  }
  const query = sheetQuery.value.trim().toLowerCase()
  if (!query) return pool
  return pool.filter(s => String(s.name || "").toLowerCase().includes(query))
})

const sheetBatchExisting = computed(() => {
  if (sheetMode.value !== "batch") return new Set()
  const set = new Set()
  sheetTargets.value.forEach(index => {
    const media = form.value.media[index]
    ;(media?.student_ids || []).forEach(id => set.add(id))
  })
  return set
})

const sheetSelectedCount = computed(() => sheetPicked.value.size)

const allSheetSelected = computed(() => {
  if (!sheetCandidates.value.length) return false
  return sheetCandidates.value.every(s =>
    sheetPicked.value.has(s.student_id) || sheetBatchExisting.value.has(s.student_id)
  )
})

const sheetTitle = computed(() => {
  if (sheetMode.value === "single") return "照片点名"
  if (sheetMode.value === "batch") return "批量点名"
  return "选择幼儿"
})

const sheetDesc = computed(() => {
  if (sheetMode.value === "single") return "勾选这张照片里的孩子（AI 建议可一并确认）"
  if (sheetMode.value === "batch") {
    return `勾选的孩子会追加到所选 ${sheetTargets.value.length} 张照片，已有名单保留`
  }
  return `${className.value || "本班"} · 共 ${students.value.length} 位 · 已选 ${sheetPicked.value.size} 人`
})

function reloadSheetPicked(next) {
  sheetPicked.value = next
}

function toggleExtra() {
  if (formLocked.value) return
  extraOpen.value = !extraOpen.value
}

function setClassScope() {
  if (formLocked.value || (isEdit.value && form.value.target_type === 1)) return
  form.value.target_type = 1
  form.value.student_ids = []
  if (!form.value.sync_to_feed) {
    extraOpen.value = true
    uni.showToast({ title: "已改为全班，仍仅内部保存；如需公开请打开「同步到班级动态」", icon: "none" })
  }
}

function toggleSyncFeed() {
  if (formLocked.value || !canWriteModule("growth") || form.value.target_type !== 1) return
  form.value.sync_to_feed = !form.value.sync_to_feed
}

function openPickSheet() {
  if (formLocked.value) return
  sheetMode.value = "pick"
  sheetQuery.value = ""
  reloadSheetPicked(new Set(form.value.student_ids))
  sheetOpen.value = true
}

function openSingleNaming(index) {
  if (formLocked.value) return
  if (batchMode.value) {
    toggleBatchSelect(index)
    return
  }
  const media = form.value.media[index]
  if (!media || media.status !== "done") return
  sheetMode.value = "single"
  sheetTargets.value = [index]
  sheetQuery.value = ""
  // 预勾：已确认名单 + 高置信建议（阈值由服务端判定，前端不硬编码）
  const pre = new Set(media.student_ids || [])
  ;(media.suggestions || []).forEach(s => {
    if (s.tier === "high") pre.add(s.student_id)
  })
  reloadSheetPicked(pre)
  sheetOpen.value = true
}

function openBatchNaming() {
  if (formLocked.value) return
  const targets = [...batchSelected.value].sort((a, b) => a - b)
  if (!targets.length) {
    uni.showToast({ title: "请先选择照片", icon: "none" })
    return
  }
  sheetMode.value = "batch"
  sheetTargets.value = targets
  sheetQuery.value = ""
  reloadSheetPicked(new Set()) // 批量 = 追加语义，从空开始
  sheetOpen.value = true
}

function toggleSheetStudent(id) {
  if (formLocked.value) return
  if (sheetBatchExisting.value.has(id)) {
    uni.showToast({ title: "该孩子已在照片上（批量只做追加）", icon: "none" })
    return
  }
  const next = new Set(sheetPicked.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  reloadSheetPicked(next)
}

function toggleSelectAllSheet() {
  if (formLocked.value) return
  if (allSheetSelected.value) {
    const keep = new Set()
    sheetCandidates.value.forEach(s => {
      if (sheetBatchExisting.value.has(s.student_id)) keep.add(s.student_id)
    })
    reloadSheetPicked(keep)
    return
  }
  const next = new Set(sheetPicked.value)
  sheetCandidates.value.forEach(s => {
    if (!sheetBatchExisting.value.has(s.student_id)) next.add(s.student_id)
  })
  reloadSheetPicked(next)
}

function closeSheet() {
  sheetOpen.value = false
}

function closeWriteSheetsIfDenied() {
  if (canWriteModule("growth")) return
  sheetOpen.value = false
  cancelBatch()
}

function confirmSheet() {
  if (formLocked.value) return
  if (!canWriteModule("growth")) {
    closeSheet()
    uni.showToast({ title: "成长记录已到期或未开通，暂不可修改", icon: "none" })
    return
  }
  const picked = [...sheetPicked.value]
  if (sheetMode.value === "pick") {
    if (!picked.length) {
      closeSheet()
      return
    }
    form.value.target_type = 2
    form.value.sync_to_feed = false
    form.value.student_ids = picked
  } else if (sheetMode.value === "single") {
    const media = form.value.media[sheetTargets.value[0]]
    if (media) {
      media.student_ids = picked
      media._named = true
    }
    uni.showToast({ title: picked.length ? `已点名 ${picked.length} 位幼儿` : "已清空这张照片的点名", icon: "none" })
  } else {
    if (!picked.length) {
      closeSheet()
      cancelBatch()
      uni.showToast({ title: "未选择新增孩子，未做改动", icon: "none" })
      return
    }
    sheetTargets.value.forEach(index => {
      const media = form.value.media[index]
      if (!media) return
      const merged = new Set(media.student_ids || [])
      picked.forEach(id => merged.add(id))
      media.student_ids = [...merged]
      media._named = true
    })
    cancelBatch()
  }
  closeSheet()
}

// ---- 照片 ----
const batchMode = ref(false)
const batchSelected = ref(new Set())

const doneMediaIndexes = computed(() =>
  form.value.media.map((media, index) => (media.status === "done" ? index : -1)).filter(i => i >= 0)
)
const allPhotosSelected = computed(
  () => doneMediaIndexes.value.length > 0 && batchSelected.value.size === doneMediaIndexes.value.length
)
const namedPhotoCount = computed(
  () => form.value.media.filter(media => media.status === "done" && (media.student_ids || []).length).length
)
const uploadingCount = computed(() => form.value.media.filter(media => media.status === "uploading").length)
const failedCount = computed(() => form.value.media.filter(media => media.status === "failed").length)

function startBatch() {
  if (formLocked.value) return
  if (!form.value.media.length) {
    uni.showToast({ title: "先添加照片，再点名", icon: "none" })
    return
  }
  if (!doneMediaIndexes.value.length) {
    uni.showToast({ title: "等照片上传完成，再点名", icon: "none" })
    return
  }
  batchMode.value = true
  batchSelected.value = new Set()
}

function cancelBatch() {
  batchMode.value = false
  batchSelected.value = new Set()
}

function toggleBatchSelect(index) {
  if (formLocked.value) return
  const media = form.value.media[index]
  if (!media || media.status !== "done") return
  const next = new Set(batchSelected.value)
  if (next.has(index)) next.delete(index)
  else next.add(index)
  batchSelected.value = next
}

function toggleSelectAllPhotos() {
  if (formLocked.value) return
  batchSelected.value = allPhotosSelected.value ? new Set() : new Set(doneMediaIndexes.value)
}

function mediaDisplayUrl(media) {
  return media.thumb_url || media.file_url || media._temp || ""
}

function mediaBadgeText(media) {
  const named = (media.student_ids || []).length
  if (named) return `点名 ${named}`
  const suggestions = (media.suggestions || []).length
  if (suggestions) return `AI 建议 ${suggestions}`
  return "待点名"
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error("上传超时")), ms))
  ])
}

function fillUploaded(media, data) {
  media.file_id = data.id
  media.file_url = data.file_url
  media.thumb_url = data.thumb_url || data.file_url
  media.file_type = data.file_type || "image"
  media.progress = 100
  media.status = "done"
}

async function uploadOne(tempPath) {
  // 必须用 reactive：直接 push 裸对象后改 raw 属性不会触发渲染，
  // 进度百分比与「上传中 → 完成」的状态迁移就永远停在首帧。
  const media = reactive({
    file_id: 0,
    file_url: "",
    thumb_url: "",
    file_type: "image",
    ref_desc: "",
    status: "uploading",
    progress: 0,
    _temp: tempPath,
    student_ids: [],
    suggestions: [],
    _named: true
  })
  form.value.media.push(media)
  try {
    const res = await withTimeout(
      uploadGrowthMedia(tempPath, progress => {
        if (media.status === "uploading") media.progress = progress
      }),
      UPLOAD_TIMEOUT_MS
    )
    fillUploaded(media, res.data || {})
  } catch (err) {
    media.status = "failed"
  }
}

async function pickPhotos() {
  if (formLocked.value) return
  if (!canWriteModule("growth")) {
    uni.showToast({ title: "成长记录已到期，暂不可添加照片", icon: "none" })
    return
  }
  const remain = MAX_PHOTOS - form.value.media.length
  if (remain <= 0) {
    uni.showToast({ title: `最多 ${MAX_PHOTOS} 张照片`, icon: "none" })
    return
  }
  const files = await pickImages({ count: remain })
  let rejected = 0
  files.forEach(file => {
    if (file.size > MAX_PHOTO_BYTES) {
      rejected += 1
      return
    }
    uploadOne(file.path)
  })
  if (rejected) {
    uni.showToast({ title: `有 ${rejected} 张照片超过 20MB，未添加`, icon: "none" })
  }
}

function retryMedia(index) {
  if (formLocked.value) return
  if (!canWriteModule("growth")) {
    uni.showToast({ title: "成长记录已到期，暂不可上传照片", icon: "none" })
    return
  }
  const media = form.value.media[index]
  if (!media || media.status !== "failed" || !media._temp) return
  media.status = "uploading"
  media.progress = 0
  withTimeout(
    uploadGrowthMedia(media._temp, progress => {
      if (media.status === "uploading") media.progress = progress
    }),
    UPLOAD_TIMEOUT_MS
  )
    .then(res => fillUploaded(media, res.data || {}))
    .catch(() => {
      media.status = "failed"
    })
}

function removeMedia(index) {
  if (formLocked.value) return
  form.value.media.splice(index, 1)
}

// ---- 徽章（可选） ----
const achievements = ref([])
const grant = ref({ achievement_id: null, student_ids: [], as_witness: true })

function selectAchievement(id) {
  if (formLocked.value) return
  grant.value.achievement_id = grant.value.achievement_id === id ? null : id
}

function toggleGrantStudent(id) {
  if (formLocked.value) return
  const list = grant.value.student_ids
  const index = list.indexOf(id)
  if (index >= 0) list.splice(index, 1)
  else list.push(id)
}

function toggleWitness() {
  if (formLocked.value) return
  grant.value.as_witness = !grant.value.as_witness
}

async function loadAchievements() {
  try {
    const res = await fetchTeacherAchievements()
    achievements.value = res.data?.list || []
  } catch (err) {
    // 徽章列表失败不阻塞发布——授予是可选动作
    console.warn("[growth-create] load achievements failed:", err?.message || err)
  }
}

async function grantAfterPublish(logId, snapshot = capturePublishSnapshot()) {
  if (!canGrant.value || !snapshot?.grant?.achievement_id) return
  const target = snapshot.grantTarget
  if (!target.length) {
    uni.showToast({ title: "请选择要授予的学生", icon: "none" })
    return
  }
  try {
    await grantAchievement(snapshot.grant.achievement_id, {
      student_ids: [...target],
      log_id: snapshot.grant.as_witness ? logId : undefined
    })
    uni.showToast({ title: "已授予徽章", icon: "success" })
  } catch (err) {
    // 授予失败不影响已发布的记录——单独提示
    uni.showToast({ title: err?.message || "授予徽章失败", icon: "none" })
  }
}

// ---- 加载 ----
async function loadStudents() {
  try {
    const res = await fetchTeacherClassStudents()
    students.value = res.data?.list || []
  } catch (err) {
    // 学生列表失败不阻塞页面；选择幼儿时会提示暂无名单
    console.warn("[growth-create] load students failed:", err?.message || err)
  }
}

async function loadClassInfo() {
  classLoading.value = true
  classError.value = ""
  try {
    const res = await fetchTeacherClassInfo()
    className.value = res.data?.name || ""
  } catch (err) {
    className.value = ""
    classError.value = err?.message || "班级信息加载失败"
    console.warn("[growth-create] load class failed:", err?.message || err)
  } finally {
    classLoading.value = false
  }
}

async function loadPerformanceTags() {
  try {
    const res = await fetchDict("performance_tag")
    performanceOptions.value = (res.data?.items || []).map(item => item.item_label)
  } catch (err) {
    performanceOptions.value = [
      "乐于助人", "积极发言", "遵守纪律", "动手能力强",
      "专注力强", "有礼貌", "爱干净", "团结友善", "勇于尝试"
    ]
  }
}

async function loadExistingLog(id) {
  existingLoaded.value = false
  existingLoading.value = true
  loadError.value = ""
  try {
    const res = await fetchTeacherGrowthLog(id)
    const record = res.data || {}
    const f = form.value
    f.content = record.content || ""
    f.breakfast_rating = record.breakfast_rating || 0
    f.lunch_rating = record.lunch_rating || 0
    f.dinner_rating = record.dinner_rating || 0
    f.nap_duration = record.nap_duration || 0
    f.sleep_quality = record.sleep_quality || 0
    f.morning_mood = record.morning_mood || 0
    f.afternoon_mood = record.afternoon_mood || 0
    f.performance_tags = Array.isArray(record.performance_tags) ? [...record.performance_tags] : []
    f.target_type = record.target_type === 2 ? 2 : 1
    f.sync_to_feed = record.sync_to_feed !== false
    if (record.date) f.date = String(record.date).slice(0, 10)
    recordRelatedStudents.value = Array.isArray(record.related_students) ? [...record.related_students] : []
    f.student_ids = recordRelatedStudents.value.map(s => s.id)
    // 既有照片回显（编辑态）：保留 media.id 供服务端识别「保留项」，ref_desc 可继续编辑
    f.media = (record.media || []).map(media => ({
      id: media.id || 0,
      file_id: media.file_id || 0,
      file_url: media.file_url || "",
      thumb_url: media.thumb_url || media.file_url || "",
      file_type: media.file_type || "image",
      ref_desc: media.ref_desc || "",
      status: "done",
      progress: 100,
      student_ids: Array.isArray(media.student_ids) ? [...media.student_ids] : [],
      suggestions: Array.isArray(media.student_suggestions) ? media.student_suggestions : [],
      _named: false
    }))
    extraOpen.value = true
    existingLoaded.value = true
  } catch (err) {
    loadError.value = err?.message || "加载记录失败"
    uni.showToast({ title: loadError.value, icon: "none" })
  } finally {
    existingLoading.value = false
  }
}

let pageOptions = {}
let pageDataLoaded = false

function updateGrowthTitle() {
  const title = readOnly.value ? "成长记录（只读）" : pageOptions.id ? "编辑成长记录" : "添加成长记录"
  uni.setNavigationBarTitle?.({ title })
}

function openGrowthHistory() {
  const pages = typeof getCurrentPages === "function" ? getCurrentPages() : []
  if (pages[pages.length - 2]?.route === "pages/growth/index") {
    uni.navigateBack()
    return
  }
  uni.navigateTo({ url: "/pages/growth/index" })
}

async function refreshEntitlements() {
  try {
    await ensureLogin()
    await loadEntitlements(true)
    moduleState.value = getModuleAccess("growth").state
  } catch (err) {
    // 授权读取失败不伪造可写状态：保留旧缓存或由服务端最终拒绝。
    console.warn("[growth-create] load entitlements failed:", err?.message || err)
    moduleState.value = getModuleAccess("growth").state
  }
  updateGrowthTitle()
  closeWriteSheetsIfDenied()
  boundaryWatch.restart()
  entitlementReady.value = true
}

function loadPageDataIfReady() {
  if (unavailable.value) return
  const id = pageOptions?.id
  if (id && !existingLoaded.value && !existingLoading.value) {
    editId.value = id
    loadExistingLog(id)
  }
  if (readOnly.value) {
    if (isEdit.value) {
      loadClassInfo()
      loadStudents()
    }
    return
  }
  if (pageDataLoaded) return
  pageDataLoaded = true
  loadStudents()
  loadClassInfo()
  loadPerformanceTags()
  loadAchievements()
}

async function init(options) {
  pageOptions = options || {}
  await refreshEntitlements()
  loadPageDataIfReady()
}

onLoad(init)
onShow(async () => {
  // onLoad 后的首次 onShow 与初始化重叠；后续后台/前台切换必须强制刷新续费结果。
  if (!entitlementReady.value) return
  await refreshEntitlements()
  loadPageDataIfReady()
})
onUnload(() => boundaryWatch.stop())

// ---- 提交 ----
const blockReasons = computed(() => {
  const reasons = []
  if (isEdit.value && existingLoading.value) reasons.push("正在加载记录，请稍候")
  else if (isEdit.value && !existingLoaded.value) reasons.push(loadError.value ? "记录加载失败，请重试" : "记录尚未加载")
  if (form.value.target_type === 2 && form.value.student_ids.length === 0) {
    reasons.push("请先选择至少一位幼儿")
  }
  if (!form.value.content.trim()) reasons.push("请输入记录内容")
  if (contentLength.value > 200) reasons.push("记录内容不能超过 200 字")
  if (uploadingCount.value) reasons.push(`${uploadingCount.value} 张照片上传中，完成后可发布`)
  if (failedCount.value) reasons.push(`有 ${failedCount.value} 张照片上传失败，请重试或移除`)
  return reasons
})
const canSubmit = computed(() =>
  entitlementReady.value && !readOnly.value && !unavailable.value &&
    (!isEdit.value || existingLoaded.value) &&
    blockReasons.value.length === 0 && !submitting.value &&
    publishState.value !== "publishing" && publishState.value !== "success"
)
const bottomSpace = computed(() => {
  if (publishState.value === "success") return "320rpx"
  return submitError.value ? "440rpx" : "300rpx"
})

const scopeText = computed(() => {
  if (form.value.target_type === 2) {
    const names = pickedStudents.value.map(student => student.name).filter(Boolean)
    if (names.length) return `${names.join("、")}的家长可见`
    return form.value.student_ids.length
      ? `已选 ${form.value.student_ids.length} 位幼儿家长可见`
      : "仅选中的幼儿家长可见"
  }
  if (form.value.target_type === 1 && !form.value.sync_to_feed) {
    return `${className.value || "本班"} · 仅内部记录，不在家长端显示`
  }
  return `${className.value || "本班"}全体家长可见`
})
const displayScopeText = computed(() => {
  if (["publishing", "success", "error"].includes(publishState.value) && publishSnapshot.value) {
    return publishSnapshot.value.scopeText
  }
  return scopeText.value
})
const scopeActionLabel = computed(() => (form.value.target_type === 2 ? "修改" : "改为个人"))

const publishLabel = computed(() => {
  if (publishState.value === "publishing") return isEdit.value ? "保存中…" : "发布中…"
  if (publishState.value === "success") return successTitle.value
  if (publishState.value === "error") return isEdit.value ? "重新保存" : "重新发布"
  if (isEdit.value) return "保存修改"
  return form.value.target_type === 2 ? "发布个体记录" : "发布班级记录"
})

// 提交载荷：只送引用（id/file_id/ref_desc），URL 等物理属性由服务端反查。
// student_ids 仅在老师动过这张照片的点名时携带（_named），未动过的照片不触碰既有点名。
function mediaPayload() {
  return form.value.media.map(media => {
    const item = { id: media.id || 0, file_id: media.file_id, ref_desc: media.ref_desc || "" }
    if (media._named) item.student_ids = [...(media.student_ids || [])]
    return item
  })
}

function buildPayload() {
  const f = form.value
  return {
    ...(isEdit.value ? {} : { date: f.date }),
    breakfast_rating: f.breakfast_rating,
    lunch_rating: f.lunch_rating,
    dinner_rating: f.dinner_rating,
    nap_duration: f.nap_duration,
    sleep_quality: f.sleep_quality,
    morning_mood: f.morning_mood,
    afternoon_mood: f.afternoon_mood,
    performance_tags: [...f.performance_tags],
    content: f.content,
    media: mediaPayload(),
    sync_to_feed: f.sync_to_feed,
    target_type: f.target_type,
    student_ids: [...f.student_ids]
  }
}

function capturePublishSnapshot(payload = buildPayload()) {
  const grantSnapshot = {
    achievement_id: grant.value.achievement_id,
    student_ids: [...grant.value.student_ids],
    as_witness: grant.value.as_witness
  }
  return {
    scopeText: scopeText.value,
    content: payload.content,
    photoCount: payload.media.length,
    grant: grantSnapshot,
    grantTarget: grantSnapshot.student_ids.length ? [...grantSnapshot.student_ids] : [...form.value.student_ids]
  }
}

async function submit() {
  if (!canWriteModule("growth")) {
    uni.showToast({ title: "成长记录已到期或未开通，暂不可发布", icon: "none" })
    return
  }
  if (isEdit.value && (!existingLoaded.value || existingLoading.value || loadError.value)) return
  if (!canSubmit.value) return
  sheetOpen.value = false
  cancelBatch()
  const payload = buildPayload()
  const snapshot = capturePublishSnapshot(payload)
  publishSnapshot.value = snapshot
  submitting.value = true
  submitError.value = ""
  publishState.value = "publishing"
  try {
    if (isEdit.value) {
      await updateTeacherGrowthLog(editId.value, payload, { silent: true })
      uni.showToast({ title: "已保存", icon: "success" })
      uni.navigateBack()
      return
    }
    const created = await createTeacherGrowthLog(payload, { silent: true })
    publishedRecordId.value = created?.data?.id || null
    pendingReview.value = created?.data?.audit_status === "pending"
    publishState.value = "success"
    if (pendingReview.value && snapshot.grant.achievement_id && snapshot.grant.as_witness) {
      uni.showToast({ title: "徽章未授予，请在审核通过后授予", icon: "none" })
      return
    }
    await grantAfterPublish(publishedRecordId.value, snapshot)
  } catch (err) {
    publishState.value = "error"
    submitError.value = err?.message || (isEdit.value ? "保存失败" : "发布失败")
  } finally {
    submitting.value = false
  }
}

function resetAfterSuccess() {
  form.value = {
    date: todayKey(),
    breakfast_rating: 0,
    lunch_rating: 0,
    dinner_rating: 0,
    nap_duration: 0,
    sleep_quality: 0,
    morning_mood: 0,
    afternoon_mood: 0,
    performance_tags: [],
    content: "",
    media: [],
    sync_to_feed: true,
    target_type: 1,
    student_ids: []
  }
  grant.value = { achievement_id: null, student_ids: [], as_witness: true }
  publishSnapshot.value = null
  recordRelatedStudents.value = []
  publishedRecordId.value = null
  pendingReview.value = false
  submitError.value = ""
  publishState.value = "editing"
  extraOpen.value = false
}

function viewPublishedRecord() {
  if (publishedRecordId.value) {
    uni.navigateTo({ url: `/pages/growth/detail?id=${publishedRecordId.value}` })
    return
  }
  uni.navigateBack()
}

async function fetchRosterList() {
  const res = await fetchPresentStudents(String(form.value.date || "").slice(0, 10))
  return res.data?.list || []
}

// 课堂点名面板里的「全班（当日到场）」快捷入口：填入后仍可逐人增减。
const rosterLoading = ref(false)
async function pickWholeClass() {
  if (formLocked.value || rosterLoading.value) return
  rosterLoading.value = true
  try {
    const present = await fetchRosterList()
    // 名单范围与「可点名学生」一致：个体记录只允许本记录的目标幼儿
    const scope = form.value.target_type === 2
      ? students.value.filter(s => form.value.student_ids.includes(s.student_id))
      : students.value
    const allowed = new Set(scope.map(s => s.student_id))
    const candidates = present.filter(id => allowed.has(id))
    const picked = sheetMode.value === "batch"
      ? candidates.filter(id => !sheetBatchExisting.value.has(id))
      : candidates
    if (!picked.length) {
      uni.showToast({ title: "当日到场名单为空", icon: "none" })
      return
    }
    reloadSheetPicked(new Set(picked))
    uni.showToast({ title: `已选当日到场 ${picked.length} 人，可增减`, icon: "none" })
  } catch (err) {
    uni.showToast({ title: err?.message || "获取到场名单失败", icon: "none" })
  } finally {
    rosterLoading.value = false
  }
}
</script>

<template>
  <PageShell :bottom-space="bottomSpace" background="var(--color-identity-dna-bone-cool)">
    <view class="growth-create-page" :data-state="dnaState">
      <view v-if="!entitlementReady" class="state-card">
        <text class="state-title">正在加载功能授权…</text>
      </view>
      <view v-else-if="unavailable" class="state-card">
        <text class="state-title">成长记录未开通</text>
        <text class="state-copy">本园暂未开通成长记录功能，请联系园所管理员。</text>
      </view>
      <view v-else-if="readOnly" class="readonly-page">
        <view class="page-head">
          <view class="head-copy">
            <text class="date-label">{{ dateAnchor.main }} · {{ dateAnchor.sub }}</text>
          </view>
        </view>
        <view v-if="isEdit && existingLoading" class="state-card">
          <text class="state-title">正在加载记录…</text>
        </view>
        <view v-else-if="isEdit && loadError" class="state-card">
          <text class="state-title">记录加载失败</text>
          <text class="state-copy">{{ loadError }}</text>
          <button class="btn btn-ghost" @click="loadExistingLog(editId)">重试</button>
        </view>
        <view v-else-if="isEdit && existingLoaded" class="readonly-card">
          <text v-if="form.performance_tags.length" class="readonly-tags">{{ form.performance_tags.join(" · ") }}</text>
          <text class="readonly-content">{{ form.content }}</text>
          <view v-if="form.media.length" class="readonly-media">
            <view
              v-for="(media, index) in form.media"
              :key="media.id || index"
              class="readonly-media-item"
            >
              <image
                class="readonly-photo"
                :src="mediaDisplayUrl(media)"
                mode="aspectFill"
                @error="onMediaError"
              />
              <text v-if="media.ref_desc" class="readonly-photo-desc">{{ media.ref_desc }}</text>
            </view>
          </view>
          <view v-if="readonlyObservations.length" class="readonly-observations">
            <text class="block-title">补充观察</text>
            <view v-for="item in readonlyObservations" :key="item.label" class="readonly-observation">
              <text class="readonly-observation-label">{{ item.label }}</text>
              <text class="readonly-observation-value">{{ item.value }}</text>
            </view>
          </view>
          <view v-if="classLoading" class="readonly-class-state">
            <text>正在加载班级信息…</text>
          </view>
          <view v-else-if="classError" class="readonly-class-state is-error">
            <text class="readonly-class-error">班级信息加载失败：{{ classError }}</text>
            <button class="btn btn-ghost" @click="loadClassInfo">重试</button>
          </view>
          <view class="readonly-scope">
            <text class="block-meta">发布给</text>
            <text class="readonly-scope-value">{{ scopeText }}</text>
          </view>
        </view>
        <view v-else class="state-card">
          <text class="state-title">成长记录已到期</text>
          <text class="state-copy">历史记录仍可查看，暂不可新增或编辑，请联系园所管理员续费。</text>
          <button class="btn btn-ghost history-link" @click="openGrowthHistory">查看历史记录</button>
        </view>
      </view>

      <template v-else>
        <view class="page-head">
          <view class="head-copy">
            <view class="date-row">
              <button v-if="!formLocked" class="date-arrow" :disabled="isEdit" @click="prevDay" aria-label="前一天"><text class="icon">&#xea64;</text></button>
              <text class="date-label">{{ dateAnchor.main }} · {{ dateAnchor.sub }}</text>
              <button v-if="!formLocked" class="date-arrow" :disabled="nextDisabled" @click="nextDay" aria-label="后一天"><text class="icon">&#xea6e;</text></button>
            </view>
          </view>
        </view>

        <view v-if="isEdit && existingLoading" class="state-card">
          <text class="state-title">正在加载记录…</text>
          <text class="state-copy">加载完成后才能编辑和保存。</text>
        </view>
        <view v-else-if="isEdit && loadError" class="state-card">
          <text class="state-title">记录加载失败</text>
          <text class="state-copy">{{ loadError }}</text>
          <button class="btn btn-ghost" @click="loadExistingLog(editId)">重试</button>
        </view>
        <view v-else-if="isEdit && !existingLoaded" class="state-card">
          <text class="state-title">记录尚未加载</text>
          <text class="state-copy">请稍候或重试加载后再编辑。</text>
          <button class="btn btn-ghost" @click="loadExistingLog(editId)">重试</button>
        </view>

        <template v-else>
        <view v-if="publishState === 'success'" class="success-panel">
          <view class="success-strip" role="status">
            <text class="icon success-icon">&#xeb7b;</text>
            <view class="success-copy">
              <text class="success-title">{{ successTitle }}</text>
              <text class="success-sub">{{ pendingReview ? "等待园方审核" : displayScopeText }}</text>
            </view>
            <button class="success-link" @click="resetAfterSuccess">再写一条</button>
          </view>
          <view class="card success-summary">
            <text class="block-title">{{ pendingReview ? "审核通过后的范围" : "发布范围" }}</text>
            <text class="success-scope">{{ displayScopeText }}</text>
            <text class="success-hint">{{ pendingReview ? "审核前家长无法查看这条记录。" : "记录已保存，可在成长记录中查看。" }}</text>
          </view>
        </view>

        <view v-else-if="publishState === 'publishing'" class="card success-summary" role="status">
          <text class="block-title">{{ isEdit ? "正在保存" : "正在发布" }}，暂时无法编辑</text>
          <text class="success-scope">{{ displayScopeText }}</text>
          <text class="success-hint">照片 {{ publishSnapshot.photoCount }} 张 · 正文 {{ publishSnapshot.content.length }} 字</text>
          <text v-if="publishSnapshot.content" class="readonly-content">{{ publishSnapshot.content }}</text>
        </view>
        <template v-else>
          <section class="photo-block" aria-labelledby="photo-title">
            <view class="block-head">
              <text class="block-title" id="photo-title">照片</text>
              <text class="block-meta">{{ form.media.length }} / {{ MAX_PHOTOS }}</text>
            </view>
            <view class="media-grid" :class="{ 'is-empty': !form.media.length }">
              <view
                v-for="(media, index) in form.media"
                :key="index"
                class="photo-tile"
                :class="{ 'is-picked': batchMode && batchSelected.has(index) }"
                @click="batchMode ? toggleBatchSelect(index) : openSingleNaming(index)"
              >
                <image
                  v-if="mediaDisplayUrl(media)"
                  class="photo-img"
                  :src="mediaDisplayUrl(media)"
                  mode="aspectFill"
                  @error="onMediaError"
                />
                <view v-if="media.status === 'uploading'" class="photo-mask">
                  <view class="photo-spinner" />
                  <text>{{ media.progress || 0 }}%</text>
                </view>
                <view v-else-if="media.status === 'failed'" class="photo-mask is-failed" @click.stop="retryMedia(index)">
                  <text>上传失败</text>
                  <text class="photo-retry">点击重试</text>
                </view>
                <template v-if="!batchMode">
                  <view v-if="media.status === 'done'" class="photo-badge" @click.stop="openSingleNaming(index)">
                    {{ mediaBadgeText(media) }}
                  </view>
                  <button class="photo-remove" :disabled="formLocked" @click.stop="removeMedia(index)" aria-label="移除照片"><text class="icon">&#xeb99;</text></button>
                </template>
                <view v-else class="photo-check" :class="{ 'is-on': batchSelected.has(index) }"><text class="icon">&#xeb7b;</text></view>
              </view>
              <button
                v-if="form.media.length < MAX_PHOTOS"
                class="photo-add"
                :disabled="formLocked"
                @click="pickPhotos"
              >
                <view class="photo-add-icon"><text class="icon">&#xea13;</text></view>
                <text class="photo-add-label">拍照</text>
                <text class="photo-add-sub">可添加照片</text>
              </button>
            </view>
            <view v-if="form.media.length" class="media-bar">
              <text class="media-tip">已点名 {{ namedPhotoCount }} 张</text>
              <template v-if="batchMode">
                <view class="batch-tools">
                  <button class="mini-btn" :disabled="formLocked" @click="toggleSelectAllPhotos">{{ allPhotosSelected ? "取消全选" : "全选" }}</button>
                  <button class="mini-btn primary" :disabled="formLocked" @click="openBatchNaming">选择学生</button>
                  <button class="mini-btn" :disabled="formLocked" @click="cancelBatch">取消</button>
                </view>
              </template>
              <button v-else class="mini-btn" :disabled="formLocked" @click="startBatch">批量点名</button>
            </view>
            <text class="photo-hint">最多 {{ MAX_PHOTOS }} 张，单张不超过 20MB</text>
          </section>

          <section class="note-block" aria-labelledby="note-title">
            <view class="block-head">
              <text class="block-title" id="note-title">写一句</text>
              <text class="block-meta">{{ contentLength }} / 200</text>
            </view>
            <textarea
              v-model="form.content"
              class="note-input"
              :maxlength="200"
              :disabled="formLocked"
              placeholder="今天有什么值得记住的？"
              placeholder-style="color: #728173"
            />
          </section>

          <view class="scope-row card">
            <text class="scope-label">发布给</text>
            <text class="scope-value">{{ scopeText }}</text>
            <button class="link-btn" :disabled="formLocked" @click="openPickSheet">{{ scopeActionLabel }}</button>
            <button v-if="form.target_type === 2" class="link-btn" :disabled="formLocked" @click="setClassScope">改为全班</button>
          </view>

          <view class="extra card">
            <button class="extra-head" :disabled="formLocked" :aria-expanded="extraOpen" @click="toggleExtra">
              <text class="extra-title">补充观察</text>
              <text class="extra-meta">餐点 · 午睡 · 情绪 · 标签</text>
              <text class="icon extra-chevron" :class="{ 'is-open': extraOpen }">&#xea4e;</text>
            </button>
            <view v-if="extraOpen" class="extra-body">
              <view v-if="form.target_type === 1" class="extra-group">
                <text class="extra-label">饮食</text>
                <view class="obs-row">
                  <view v-for="meal in meals" :key="meal.field" class="meal">
                    <text class="meal-name">{{ meal.label }}</text>
                    <view class="rates">
                      <button
                        v-for="option in ratingOptions"
                        :key="option.value"
                        class="rate"
                        :class="{ 'is-on': form[meal.field] === option.value }"
                        :disabled="formLocked"
                        @click="setRating(meal.field, option.value)"
                      >{{ option.label }}</button>
                    </view>
                  </view>
                </view>
              </view>

              <view v-if="form.target_type === 1" class="extra-group">
                <text class="extra-label">睡眠</text>
                <text class="sub-label">午睡时长</text>
                <view class="chips">
                  <button
                    v-for="option in sleepOptions"
                    :key="option.value"
                    class="chip" :disabled="formLocked"
                    :class="{ 'is-on': form.nap_duration === option.value }"
                    @click="setNapDuration(option.value)"
                  >{{ option.label }}</button>
                </view>
                <text class="sub-label">睡眠质量</text>
                <view class="chips">
                  <button
                    v-for="option in qualityOptions"
                    :key="option.value"
                    class="chip" :disabled="formLocked"
                    :class="{ 'is-on': form.sleep_quality === option.value }"
                    @click="form.sleep_quality = form.sleep_quality === option.value ? 0 : option.value"
                  >{{ option.label }}</button>
                </view>
              </view>

              <view v-if="form.target_type === 1" class="extra-group">
                <text class="extra-label">情绪</text>
                <view class="obs-row">
                  <view v-for="mood in moods" :key="mood.field" class="meal">
                    <text class="meal-name">{{ mood.label }}</text>
                    <view class="rates">
                      <button
                        v-for="option in ratingOptions"
                        :key="option.value"
                        class="rate"
                        :class="{ 'is-on': form[mood.field] === option.value }"
                        @click="setRating(mood.field, option.value)"
                      >{{ option.label }}</button>
                    </view>
                  </view>
                </view>
              </view>

              <view class="extra-group">
                <text class="extra-label">表现标签</text>
                <view class="tags">
                  <button
                    v-for="tag in performanceOptions"
                    :key="tag"
                    class="chip" :disabled="formLocked"
                    :class="{ 'is-on': form.performance_tags.includes(tag) }"
                    @click="toggleTag(tag)"
                  >{{ tag }}</button>
                </view>
              </view>

              <view v-if="form.media.length" class="extra-group">
                <text class="extra-label">照片说明</text>
                <view class="desc-list">
                  <view v-for="(media, index) in form.media" :key="'desc-' + index" class="desc-row">
                    <image v-if="mediaDisplayUrl(media)" class="desc-thumb" :src="mediaDisplayUrl(media)" mode="aspectFill" @error="onMediaError" />
                    <input
                      v-model="media.ref_desc"
                      class="desc-input"
                      type="text"
                      :disabled="formLocked"
                      placeholder="为这张照片写句说明（可选）"
                      placeholder-style="color: #728173"
                    />
                  </view>
                </view>
              </view>

              <view v-if="form.target_type === 1" class="extra-group sync-row">
                <view>
                  <text class="extra-label">同步到班级动态</text>
                  <text class="sync-hint">关闭后仅保存为内部记录，不在家长端显示</text>
                </view>
                <button
                  class="sw"
                  :class="{ 'is-on': form.sync_to_feed }"
                  role="switch"
                  :aria-checked="form.sync_to_feed"
                  :disabled="formLocked"
                  @click="toggleSyncFeed"
                >
                  <view class="sw-knob" />
                </button>
              </view>

              <view v-if="!isEdit && canGrant && achievements.length" class="extra-group">
                <text class="extra-label">授予徽章（可选）</text>
                <view class="badges">
                  <button
                    v-for="achievement in achievements"
                    :key="achievement.id"
                    class="badge-chip"
                    :class="{ 'is-on': grant.achievement_id === achievement.id }"
                    :disabled="formLocked"
                    @click="selectAchievement(achievement.id)"
                  >
                    <image v-if="achievement.icon" class="badge-icon" :src="achievement.icon" mode="aspectFit" @error="onMediaError" />
                    <text>{{ achievement.name }}</text>
                  </button>
                </view>
                <template v-if="grant.achievement_id">
                  <text class="sub-label">授予给</text>
                  <view v-if="students.length" class="chips">
                    <button
                      v-for="student in students"
                      :key="student.student_id"
                      class="chip" :disabled="formLocked"
                      :class="{ 'is-on': grant.student_ids.includes(student.student_id) }"
                      @click="toggleGrantStudent(student.student_id)"
                    >{{ student.name }}</button>
                  </view>
                  <text v-else class="grant-hint">不选则默认授予给本记录的目标学生</text>
                  <view class="check-row" @click="toggleWitness">
                    <view class="box" :class="{ 'is-on': grant.as_witness }"><text class="icon">&#xeb7b;</text></view>
                    <text>本记录作为获奖见证</text>
                  </view>
                </template>
              </view>
            </view>
          </view>
        </template>
        </template>
      </template>
    </view>

    <view v-if="sheetOpen" class="layer">
      <view class="scrim" @click="closeSheet" />
      <view class="sheet">
        <view class="sheet-head">
          <button class="sheet-cancel" :disabled="formLocked" @click="closeSheet">取消</button>
          <text class="sheet-title">{{ sheetTitle }}</text>
          <button class="sheet-all" :disabled="formLocked" @click="toggleSelectAllSheet">{{ allSheetSelected ? "取消全选" : "全选" }}</button>
        </view>
        <text class="sheet-desc">{{ sheetDesc }}</text>
        <view
          v-if="form.target_type === 1 && sheetMode !== 'pick'"
          class="roster-row"
          :class="{ 'is-busy': rosterLoading }"
          @click="pickWholeClass"
        >
          <text>{{ rosterLoading ? "获取到场名单…" : "全班（当日到场）" }}</text>
          <text class="roster-hint">按当日到场填入，可再增减</text>
        </view>
        <view class="search">
          <input v-model="sheetQuery" class="search-input" type="text" :disabled="formLocked" placeholder="搜索幼儿姓名" placeholder-style="color: #728173" />
        </view>
        <scroll-view scroll-y class="sheet-list">
          <view
            v-for="student in sheetCandidates"
            :key="student.student_id"
            class="srow"
            :class="{ 'is-on': sheetPicked.has(student.student_id) || sheetBatchExisting.has(student.student_id) }"
            @click="toggleSheetStudent(student.student_id)"
          >
            <view class="savatar">{{ String(student.name || "?").slice(0, 1) }}</view>
            <text class="sname">{{ student.name }}</text>
            <view class="scheck"><text class="icon">&#xeb7b;</text></view>
          </view>
          <view v-if="!sheetCandidates.length" class="sheet-empty">没有找到匹配的幼儿</view>
        </scroll-view>
        <view class="sheet-foot">
          <button
            class="publish"
            :disabled="formLocked || (sheetMode === 'pick' && sheetSelectedCount === 0)"
            @click="confirmSheet"
          >确定（已选 {{ sheetSelectedCount }} 人）</button>
        </view>
      </view>
    </view>

    <template #bottom>
      <view v-if="entitlementReady && !readOnly && !unavailable" class="dock">
        <template v-if="publishState === 'success'">
          <view class="dock-meta">
            <text class="dock-scope">{{ pendingReview ? "家长暂不可见" : displayScopeText }}</text>
            <text class="dock-hint">{{ successTitle }} · 刚刚</text>
          </view>
          <button class="btn btn-primary btn-block" @click="viewPublishedRecord">查看记录</button>
        </template>
        <template v-else>
          <view v-if="submitError" class="err-strip">
            <text class="err-text">{{ isEdit ? "保存失败" : "发布失败" }}：{{ submitError }}</text>
          </view>
          <view class="dock-meta">
            <text class="dock-scope">{{ displayScopeText }}</text>
            <text class="dock-hint">
              {{ publishState === 'publishing' ? (isEdit ? "正在保存，请稍候" : "正在发布，请稍候") : publishState === 'error' ? "请检查网络后重试" : isEdit ? "保存后家长端同步更新" : "写一句即可发布" }}
            </text>
          </view>
          <text v-if="blockReasons.length" class="dock-reason">{{ blockReasons.join(" · ") }}</text>
          <button class="btn btn-primary btn-block" :class="{ 'is-publishing': publishState === 'publishing' }" :disabled="!canSubmit" @click="submit">{{ publishLabel }}</button>
        </template>
      </view>
    </template>
  </PageShell>
</template>

<style scoped lang="scss">
.icon {
  font-family: remixicon;
  font-style: normal;
  line-height: 1;
}

.growth-create-page {
  min-height: 100%;
}

.page-head {
  display: flex;
  align-items: flex-start;
  gap: $spacing-sm;
  padding: 2rpx 0 $spacing-lg;
}

.head-copy {
  flex: 1;
  min-width: 0;
}

.date-row {
  display: inline-flex;
  align-items: center;
  gap: $spacing-xs;
  margin-top: $spacing-xs;
}

.date-label {
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
}

.date-arrow {
  width: 64rpx;
  height: 64rpx;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-xl;
}

.date-arrow:disabled {
  color: $color-identity-dna-ink-soft;
  opacity: 0.45;
}

.state-card,
.readonly-card,
.success-summary {
  padding: $spacing-xl;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card;
}

.state-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: $spacing-sm;
}

.state-title {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
}

.state-copy,
.readonly-content {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-md;
  line-height: 1.7;
  overflow-wrap: anywhere;
}

.readonly-page {
  display: flex;
  flex-direction: column;
  gap: $spacing-lg;
}

.readonly-card {
  display: flex;
  flex-direction: column;
  gap: $spacing-lg;
}

.readonly-tags {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xl;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
}

.readonly-media {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: $spacing-sm;
}

.readonly-photo {
  width: 100%;
  height: 320rpx;
  border-radius: $border-radius-xl;
}

.readonly-media-item {
  min-width: 0;
}

.readonly-photo-desc {
  display: block;
  margin-top: $spacing-xs;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.readonly-class-state {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-sm;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
}

.readonly-class-state.is-error {
  color: $color-identity-dna-danger;
}

.readonly-class-error {
  flex: 1;
  min-width: 0;
}

.readonly-observations {
  display: flex;
  flex-direction: column;
  gap: $spacing-sm;
  padding-top: $spacing-lg;
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.readonly-observation {
  display: flex;
  flex-direction: column;
  gap: 2rpx;
}

.readonly-observation-label {
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-medium;
}

.readonly-observation-value {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-md;
  line-height: 1.6;
}

.readonly-scope {
  display: flex;
  flex-direction: column;
  gap: $spacing-xs;
  padding-top: $spacing-lg;
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.readonly-scope-value {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-medium;
}

.success-panel {
  display: flex;
  flex-direction: column;
  gap: $spacing-lg;
}

.success-strip {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  padding: $spacing-lg;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
}

.success-icon {
  flex: none;
  width: 56rpx;
  height: 56rpx;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-sage-deep;
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-lg;
}

.success-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2rpx;
}

.success-title {
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.3;
}

.success-sub,
.success-hint {
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
  opacity: 0.78;
}

.success-link {
  flex: none;
  min-height: 72rpx;
  padding: 0 $spacing-sm;
  color: $color-identity-dna-marigold-soft;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
}

.success-summary {
  display: flex;
  flex-direction: column;
  gap: $spacing-sm;
}

.success-scope {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.5;
}

.success-hint {
  color: $color-identity-dna-ink-card;
  opacity: 1;
}

.photo-block,
.note-block {
  margin-bottom: $spacing-lg;
}

.block-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
  margin-bottom: $spacing-sm;
}

.block-title {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
}

.block-meta {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  font-variant-numeric: tabular-nums;
}

.media-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: $spacing-md;
}

.media-grid.is-empty .photo-add {
  grid-column: 1 / -1;
  width: 100%;
  height: 252rpx; // 空态拍照区按 126px 设计稿，添加照片后恢复方格。
  aspect-ratio: auto;
  background: $color-identity-dna-bone-cool;
}

.photo-tile,
.photo-add {
  position: relative;
  aspect-ratio: 1;
  overflow: hidden;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card-soft;
}

.photo-tile.is-picked {
  border-color: $color-identity-dna-sage-deep;
}

.photo-img {
  width: 100%;
  height: 100%;
  display: block;
}

.photo-add {
  display: flex;
  font-size: calc($typography-font-size-2xl / 2rpx * 1px);
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: $spacing-xs;
  border-style: dashed;
  border-color: $color-identity-dna-hair-strong;
  color: $color-identity-dna-ink-mid;
}

.photo-add:disabled {
  opacity: 0.45;
}

.photo-add-icon {
  width: 88rpx;
  height: 88rpx;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-bottom: $spacing-xs;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-3xl;
}

.photo-add-label {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
}

.photo-add-sub,
.photo-hint {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
}

.photo-hint {
  display: block;
  margin-top: $spacing-sm;
}

.photo-mask {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: $spacing-sm;
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-caption;
}

.photo-mask.is-failed {
  background: $color-identity-dna-terracotta;
}

.photo-spinner {
  width: 56rpx;
  height: 56rpx;
  border: 6rpx solid $color-identity-dna-bone;
  border-top-color: $color-identity-dna-marigold-soft;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  animation: growth-spin 900ms linear infinite;
}

.photo-retry {
  text-decoration: underline;
}

.photo-badge {
  position: absolute;
  box-sizing: border-box;
  border: 2rpx solid $color-identity-dna-card;
  left: $spacing-sm;
  bottom: $spacing-sm;
  max-width: calc(100% - #{$spacing-lg});
  min-height: 48rpx;
  padding: 0 $spacing-sm;
  display: inline-flex;
  align-items: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-pine;
  color: $color-identity-dna-card;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-medium;
}

.photo-remove,
.photo-check {
  position: absolute;
  top: $spacing-sm;
  right: $spacing-sm;
  width: 64rpx;
  height: 64rpx;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
}

.photo-check {
  border: 2rpx solid $color-identity-dna-card;
  background: $color-identity-dna-ink-mid;
  color: transparent;
}

.photo-check.is-on {
  background: $color-identity-dna-sage-deep;
  color: $color-identity-dna-bone;
}

.media-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: $spacing-sm;
  margin-top: $spacing-sm;
}

.media-tip {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
}

.batch-tools {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-xs;
}

.mini-btn {
  min-height: 64rpx;
  padding: 0 $spacing-md;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1rpx solid $color-identity-dna-hair-strong;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-card;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-medium;
}

.mini-btn.primary {
  border-color: $color-identity-dna-sage-deep;
  background: $color-identity-dna-sage-soft;
  color: $color-identity-dna-pine;
}

.note-input {
  display: block;
  width: 100%;
  min-height: 192rpx;
  padding: $spacing-md $spacing-lg;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-base;
  font-size: $typography-font-size-lg;
  line-height: 1.65;
}

.scope-row {
  display: flex;
  align-items: center;
  gap: $spacing-sm;
  min-height: 104rpx;
  margin-bottom: $spacing-md;
  padding: $spacing-md $spacing-lg;
}

.scope-label {
  flex: none;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
}

.scope-value {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-medium;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.link-btn {
  flex: none;
  min-height: 72rpx;
  padding: 0 $spacing-xs;
  color: $color-identity-dna-sage-deep;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
}

.link-btn:disabled {
  opacity: 0.45;
}

.extra {
  overflow: hidden;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card;
}

.extra-head {
  font-size: calc($typography-font-size-2xl / 2rpx * 1px);
  display: flex;
  align-items: center;
  gap: $spacing-sm;
  width: 100%;
  min-height: 104rpx;
  padding: $spacing-md $spacing-lg;
  color: $color-identity-dna-pine;
  text-align: left;
}

.extra-title {
  flex: none;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
}

.extra-meta {
  flex: 1;
  min-width: 0;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
}

.extra-chevron {
  flex: none;
  color: $color-identity-dna-ink-soft;
  font-size: $typography-font-size-lg;
  transition: transform $animation-duration-fast $animation-easing-default;
}

.extra-chevron.is-open {
  transform: rotate(180deg);
}

.extra-body {
  padding: 0 $spacing-lg $spacing-lg;
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.extra-group {
  display: flex;
  flex-direction: column;
  gap: $spacing-sm;
  padding: $spacing-lg 0;
}

.extra-group + .extra-group {
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.extra-label,
.sub-label {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
}

.sub-label {
  margin-top: $spacing-xs;
  font-weight: $typography-font-weight-medium;
}

.obs-row {
  display: flex;
  flex-direction: column;
  gap: $spacing-sm;
}

.meal {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
}

.meal-name {
  flex: none;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-sm;
}

.rates,
.chips,
.tags,
.badges {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-sm;
}

.rate {
  width: 72rpx;
  height: 72rpx;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-card-soft;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-caption;
}

.rate.is-on,
.chip.is-on {
  border-color: $color-identity-dna-sage-deep;
  background: $color-identity-dna-sage-soft;
  color: $color-identity-dna-pine;
  font-weight: $typography-font-weight-semibold;
}

.chip,
.badge-chip {
  min-height: 64rpx;
  padding: 0 $spacing-md;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: $spacing-xs;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-card-soft;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-medium;
}

.badge-chip.is-on {
  border-color: $color-identity-dna-sage-deep;
  background: $color-identity-dna-sage-soft;
  color: $color-identity-dna-pine;
}

.badge-icon {
  width: 40rpx;
  height: 40rpx;
  border-radius: $border-radius-sm;
}

.desc-list {
  display: flex;
  flex-direction: column;
  gap: $spacing-sm;
}

.desc-row {
  display: grid;
  grid-template-columns: 72rpx minmax(0, 1fr);
  align-items: center;
  gap: $spacing-sm;
}

.desc-thumb {
  width: 72rpx;
  height: 72rpx;
  border-radius: $border-radius-md;
}

.desc-input {
  width: 100%;
  min-width: 0;
  min-height: 72rpx;
  padding: 0 $spacing-md;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-card-soft;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
}

.sync-row {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
}

.sync-hint,
.grant-hint {
  display: block;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
}

.sw {
  font-size: calc($typography-font-size-2xl / 2rpx * 1px);
  position: relative;
  flex: none;
  width: 88rpx;
  height: 52rpx;
  padding: 0;
  border: 0;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-hair-strong;
}

.sw:disabled {
  opacity: 0.55;
}

.sw.is-on {
  background: $color-identity-dna-sage-deep;
}

.sw-knob {
  position: absolute;
  top: 6rpx;
  left: 6rpx;
  width: 40rpx;
  height: 40rpx;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-card;
}

.sw.is-on .sw-knob {
  left: 42rpx;
}

.check-row {
  display: flex;
  align-items: center;
  gap: $spacing-sm;
  min-height: 72rpx;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-sm;
}

.box {
  flex: none;
  width: 40rpx;
  height: 40rpx;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 2rpx solid $color-identity-dna-hair-strong;
  border-radius: $border-radius-sm;
  color: transparent;
}

.box.is-on {
  border-color: $color-identity-dna-sage-deep;
  background: $color-identity-dna-sage-deep;
  color: $color-identity-dna-bone;
}

.layer {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 90;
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
  opacity: 0.32;
}

.sheet {
  position: relative;
  width: 100%;
  max-height: 84%;
  display: flex;
  flex-direction: column;
  padding: $spacing-sm $component-page-padding-x calc(#{$spacing-lg} + env(safe-area-inset-bottom));
  border-radius: $border-radius-dna-lg $border-radius-dna-lg 0 0;
  background: $color-identity-dna-card;
  box-shadow: $shadow-float;
}

.sheet-head {
  display: grid;
  grid-template-columns: 128rpx minmax(0, 1fr) 128rpx;
  align-items: center;
  min-height: 96rpx;
}

.sheet-cancel,
.sheet-all {
  min-height: 88rpx;
  display: inline-flex;
  align-items: center;
  font-size: $typography-font-size-md;
}

.sheet-cancel {
  color: $color-identity-dna-ink-mid;
}

.sheet-all {
  justify-content: flex-end;
  color: $color-identity-dna-sage-deep;
  font-weight: $typography-font-weight-semibold;
}

.sheet-title {
  text-align: center;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-semibold;
}

.sheet-desc {
  padding: 0 $spacing-xs $spacing-sm;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
  line-height: 1.6;
}

.roster-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-sm;
  margin-bottom: $spacing-sm;
  padding: $spacing-sm $spacing-md;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
}

.roster-row.is-busy {
  opacity: 0.6;
}

.roster-hint {
  color: $color-identity-dna-sage-deep;
  font-size: $typography-font-size-caption;
}

.search {
  display: flex;
  align-items: center;
  height: 88rpx;
  padding: 0 $spacing-md;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-card-soft;
}

.search-input {
  flex: 1;
  min-width: 0;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
}

.sheet-list {
  flex: 1;
  min-height: 0;
  height: 520rpx;
  margin-top: $spacing-sm;
}

.srow {
  display: grid;
  grid-template-columns: 72rpx minmax(0, 1fr) 48rpx;
  align-items: center;
  gap: $spacing-md;
  min-height: 104rpx;
  padding: $spacing-sm 0;
}

.srow + .srow {
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.savatar {
  width: 72rpx;
  height: 72rpx;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-semibold;
}

.sname {
  min-width: 0;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
}

.scheck {
  width: 48rpx;
  height: 48rpx;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 2rpx solid $color-identity-dna-hair-strong;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  color: transparent;
}

.srow.is-on .scheck {
  border-color: $color-identity-dna-sage-deep;
  background: $color-identity-dna-sage-deep;
  color: $color-identity-dna-bone;
}

.sheet-empty {
  padding: $spacing-xl $spacing-sm;
  text-align: center;
  color: $color-identity-dna-ink-soft;
  font-size: $typography-font-size-base;
}

.sheet-foot {
  padding-top: $spacing-sm;
}

.dock {
  padding: $spacing-sm $component-page-padding-x calc(#{$spacing-md} + env(safe-area-inset-bottom));
  border-top: 1rpx solid $color-identity-dna-hair;
  background: $color-identity-dna-card;
  box-shadow: $shadow-float;
}

.dock-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-sm;
  min-height: 56rpx;
  margin-bottom: $spacing-xs;
}

.dock-scope {
  min-width: 0;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-caption;
}

.dock-hint {
  flex: none;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
}

.dock-reason {
  display: block;
  margin-bottom: $spacing-xs;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
}

.err-strip {
  display: flex;
  align-items: center;
  gap: $spacing-sm;
  margin-bottom: $spacing-xs;
  padding: $spacing-sm $spacing-md;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-card;
  border: 1px solid $color-identity-dna-danger;
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
}

.err-text {
  flex: 1;
  min-width: 0;
}

.btn {
  min-height: 96rpx;
  padding: 0 $spacing-xl;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
}

.btn-primary {
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
}

.btn-ghost {
  border: 1rpx solid $color-identity-dna-hair-strong;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
}

.btn-block {
  width: 100%;
}

.btn:disabled {
  opacity: 0.45;
}

.btn.btn-primary.is-publishing[disabled] {
  opacity: 1;
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
}

.publish {
  width: 100%;
  min-height: 96rpx;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
}

.publish:disabled {
  opacity: 0.45;
}

@keyframes growth-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
