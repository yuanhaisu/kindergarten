<script setup>
import { computed, ref } from "vue"
import { onLoad, onReady, onShow, onHide, onPullDownRefresh, onUnload } from "@dcloudio/uni-app"
import { fetchParentHomeOverview, fetchHomeFeeds, switchStudent } from "@/api/parent-home"
import { ensureLogin } from "@/utils/login"
import { parentSession } from "@/utils/dedicatedSession.mjs"
import { school } from "@/utils/dedicatedBrand.mjs"
import { switchSchoolStudent } from "@/utils/schoolStudent"
import {
  getCurrentStudentId,
  getSelectionRevision,
  homeReselectionRequired,
  setCurrentStudentId,
  setHomeReselectionRequired,
  syncHomeSelectionBar,
  syncCurrentStudentFromOverview
} from "@/utils/currentStudent"
import { bindParentPhone, fetchMyKindergartens, switchKindergarten } from "@/api/auth"
import { fetchStudents } from "@/api/parent-student"
import { fetchPublicKindergarten } from "@/api/public"
import {
  clearScopedCaches,
  getCurrentKindergartenID,
  getSessionVersion,
  getUser,
  setRefreshToken,
  setToken,
  setUser
} from "@/utils/auth"
import { clearEntitlementCache } from "@/utils/entitlement-cache.mjs"
import { clearPendingEntry, readPendingEntry, resolveEntryAction } from "@/utils/entryScene.mjs"
import { parseSceneTaskId } from "@/utils/taskScene"
import { hasParentRole, routeAfterPhoneBind } from "@/utils/onboarding.mjs"
import { toPhoneBindError } from "@/utils/authErrors.mjs"
import { formatDateLabel, formatYmd } from "@/utils/time"
import DnaPage from "@/dna/DnaPage.vue"
import DnaCard from "@/dna/DnaCard.vue"
import DnaButton from "@/dna/DnaButton.vue"
import DnaStateBlock from "@/dna/DnaStateBlock.vue"
import { createMediaErrorHandler } from "@/utils/mediaRefresh"
// 冷启动首页先于登录页渲染。专属包未通过当前微信身份校验时不写原生标题。
const verifiedHomeBrand = ref(null)
const onMediaError = createMediaErrorHandler(() => (loadHome()))

const needBindPhone = ref(false)
// 手机号已绑定但账号还没有孩子：与 needBindPhone 分开，避免从 03 返回时
// 被 loadHome 的「未绑定孩子」错误重新打成手机号卡。
const needBindChild = ref(false)
const bindingPhone = ref(false)
const bindPhoneErr = ref("")
const bindBlocked = ref(false)
// 园所入口码（#167/#176）：扫码 scene 为 kg_<public_code>，暂存由 App.vue 在
// 登录前完成；首页消费后：已是成员 → 自动切到该园，不是成员 → 绑定引导。
// 没有入口码就走无 scene 绑定，由服务端按手机号在全部共用园所中匹配。
const entryPublicCode = ref("")
// 绑定引导针对的园所（扫码进入但还不是成员时）。与 needBindPhone 分开存，
// 因为 loadHome 成功会把 needBindPhone 重置为 false，不能让它顺手抹掉入口引导。
const entryBindCode = ref("")
const entryBindName = ref("")
let scannedEntry = null
let entrySeq = 0
let switchingGarden = null
let resumeAfterBind = false
const resolvingEntry = ref(false)

const loading = ref(false)
const retrying = ref(false)
const switching = ref(false)
const hasLoaded = ref(false)
const overview = ref({})
const feeds = ref([])
const todayTask = ref(null)
const loadError = ref("")
const studentListError = "孩子名单加载失败"
const readingStudents = ref(false)
const recoveryStudents = ref([])
// 每次 loadHome 自增；切孩子与 onShow 可能并发，只允许最后一次请求写数据，
// 否则先发出的旧孩子响应晚到会把 feeds 覆盖回上一个孩子。
let loadSeq = 0
let displayedScope = ""
let unloaded = false
let hidden = false

const currentStudent = computed(() => overview.value.current_student || {})
const students = computed(() => overview.value.students || [])
const summary = computed(() => overview.value.today_summary || {})
const heroInitial = computed(() => (currentStudent.value.name || "?").slice(0, 1))

// 绑定卡出现条件：手机号未绑定，或扫码进入的园所还不是本人成员。
const showPhoneGuide = computed(() => needBindPhone.value || Boolean(entryBindCode.value))
const showChildGuide = computed(() => needBindChild.value && !showPhoneGuide.value)
const showGuide = computed(() =>
  showPhoneGuide.value || showChildGuide.value || readingStudents.value || recoveryStudents.value.length > 0
)
const bindTitle = computed(() =>
  entryBindName.value
    ? `绑定手机号加入「${entryBindName.value}」`
    : "绑定手机号以查看孩子信息"
)
const bindDesc = computed(() =>
  entryBindName.value
    ? `你扫码进入的是「${entryBindName.value}」，授权微信绑定的手机号后将按该园录入的家长账号为你开通`
    : "园所已为你创建家长账号。授权微信手机号后，系统会自动匹配孩子的在园信息。"
)

// relation_label 由服务端映射（含 other 关系），页面不再维护本地 relation map。
const relationLabel = computed(() => {
  const stu = students.value.find(s => s.id === currentStudent.value.id)
  return stu?.relation_label || "家长"
})

const pageOverline = computed(() => {
  const date = formatDateLabel(overview.value.date)
  return [date, overview.value.weekday].filter(Boolean).join(" · ")
})

function greetingPrefix() {
  const hour = new Date().getHours()
  if (hour < 11) return "早上好"
  if (hour < 14) return "中午好"
  if (hour < 19) return "下午好"
  return "晚上好"
}

const greeting = computed(() => `${greetingPrefix()}，${relationLabel.value}`)
const childMeta = computed(() =>
  [currentStudent.value.class_name, relationLabel.value].filter(Boolean).join(" · ")
)
const childNote = computed(() => {
  const status = summary.value.attendance_label
  if (summary.value.attendance_status === "leave") {
    return summary.value.attendance_conflict ? "今日已请假，签到待园长核对。" : "今日已请假。"
  }
  if (!status) return ""
  return summary.value.arrive_time
    ? `今天 ${status}，${summary.value.arrive_time} 到园。`
    : `今天 ${status}。`
})

// B 01-home 的四个快捷入口；接送与成长保留在底部 tab，亲子任务快捷入口打开任务列表，今晚任务 CTA 打开 C5 记录型详情。
const quickActions = computed(() => [
  {
    key: "leave",
    title: "请假",
    icon: "/static/icons/dna-home/icon-leave.svg",
    path: "/pages/leave/index",
    tab: false,
    badge: 0
  },
  {
    key: "task",
    title: "亲子任务",
    icon: "/static/icons/dna-home/icon-task.svg",
    path: "/pages/tasks/index",
    tab: false,
    badge: Number(summary.value.pending_tasks) || 0
  },
  {
    key: "calendar",
    title: "班级日历",
    icon: "/static/icons/dna-home/icon-calendar.svg",
    path: "/pages/calendar/index",
    tab: false,
    badge: 0
  },
  {
    key: "notice",
    title: "通知",
    icon: "/static/icons/dna-home/icon-notice.svg",
    path: "/pages/notice/index",
    tab: false,
    badge: Number(summary.value.pending_confirm_count) || 0
  }
])

const showHomeSkeleton = computed(
  () => !loadError.value && (!hasLoaded.value || (loading.value && !overview.value.date))
)
const showFeedSkeleton = computed(
  () => !loadError.value && (!hasLoaded.value || loading.value) && feeds.value.length === 0
)
const isEmptyFeed = computed(
  () =>
    hasLoaded.value &&
    !showGuide.value &&
    !loading.value &&
    !loadError.value &&
    feeds.value.length === 0
)
// 今晚一件事只由 today_task 决定，与动态流是否为空相互独立（G-38）。
const showTonight = computed(
  () => !showGuide.value && !loading.value && !loadError.value && Boolean(todayTask.value)
)

// pending：本周期未提交；waiting：已提交等老师看到；submitted：老师已回应。
const tonightState = computed(() => {
  const task = todayTask.value
  if (!task) return ""
  if (!task.submitted_current_period) return task.withdrawn_current_period ? "withdrawn" : "pending"
  return task.responded ? "submitted" : "waiting"
})

const tonightStatusText = computed(() => {
  const task = todayTask.value
  if (!task) return ""
  if (tonightState.value === "withdrawn") return "已撤回"
  if (tonightState.value === "pending") {
    const deadline = formatDateLabel(task.end_date)
    return deadline ? `待提交 · 截止 ${deadline}` : "待提交"
  }
  if (tonightState.value === "waiting") return "等老师看到 · 仅本班老师可见"
  return "老师已回应"
})

const tonightCtaText = computed(() => {
  if (tonightState.value === "withdrawn") return "查看详情"
  if (tonightState.value === "pending") return "去提交"
  return tonightState.value === "submitted" ? "查看回应" : "看看详情"
})

function feedCreator(feed) {
  if (feed.type === "notice") return feed.notice?.creator?.nickname || "园所通知"
  return feed.growth?.creator?.nickname || "园所通知"
}

function feedByline(feed) {
  const time = formatTime(feed.created_at)
  return time ? `${feedCreator(feed)} · ${time}` : feedCreator(feed)
}

// 请求层会拒绝跨会话的响应。页面还要防止另一入口改选，以及名单展示后的陈旧点击。
function homeScope() {
  return [getSessionVersion(), getCurrentKindergartenID(), getUser()?.id, getCurrentStudentId(), getSelectionRevision()].join("/")
}

function clearHomeContent() {
  displayedScope = ""
  hasLoaded.value = false
  overview.value = {}
  feeds.value = []
  todayTask.value = null
  recoveryStudents.value = []
}

function isCurrentHome(seq, scope) {
  if (seq !== loadSeq) return false
  if (scope === homeScope()) return true
  clearHomeContent()
  // 此调用仍属于可见页面却已失去原作用域。不得留下没有请求在跑的骨架。
  loadError.value = "孩子信息已更新，请重新加载"
  return false
}

// 40300 也可能是显式选择失效。名单仅用于让家长选择，不采纳默认孩子。
async function loadStudentChoices(seq, reselect) {
  clearHomeContent()
  setCurrentStudentId(null)
  setHomeReselectionRequired(reselect)
  const scope = homeScope()
  readingStudents.value = true
  needBindPhone.value = false
  needBindChild.value = false
  loadError.value = ""
  try {
    const res = await fetchStudents({ reselect })
    if (!isCurrentHome(seq, scope)) return
    const list = res?.data?.list
    if (!Array.isArray(list) || list.some(item => !Number.isSafeInteger(item?.id) || item.id <= 0 || !item.name)) {
      throw new Error("孩子名单格式异常")
    }
    if (!list.length) {
      setHomeReselectionRequired(false)
      needBindChild.value = true
    } else if (reselect) {
      displayedScope = scope
      recoveryStudents.value = list
    } else {
      loadError.value = "首页数据加载失败"
    }
  } catch (err) {
    if (!isCurrentHome(seq, scope)) return
    console.warn("[parent-home] student disambiguation failed:", err?.message || err)
    const code = Number(err?.code ?? err?.statusCode)
    if (code === 403 || code === 40300 || code === 40302) {
      setHomeReselectionRequired(false)
      needBindPhone.value = true
    } else {
      loadError.value = reselect ? studentListError : "首页数据加载失败"
    }
  } finally {
    if (seq === loadSeq) readingStudents.value = false
  }
}

// 两路并发时撤权必须立即生效。普通错误要等另一路完成，避免网络报错先到掩盖撤权。
function deferHomeFailure(error) {
  const code = Number(error?.code ?? error?.statusCode)
  if (code === 40300 || code === 40302) throw error
  return { failure: error }
}

async function loadHome(options) {
  if (unloaded || hidden) return
  if (parentSession && (!parentSession.consented || !parentSession.studentId || parentSession.albumReadOnly)) {
    clearHomeContent()
    uni.stopPullDownRefresh()
    return
  }
  const preserveError = Boolean(options && options.preserveError)
  const targetId = options?.studentId
  const seq = ++loadSeq
  let requestedId
  let scope = homeScope()
  let initialOwner = ""
  const owner = () => [getSessionVersion(), getCurrentKindergartenID(), getUser()?.id, getSelectionRevision()].join("/")
  function recoverInitialSelection() {
    // 同一会话首次加载途中出现已核实的选择，丢弃无参响应并按明确编号重读一次。
    if (seq === loadSeq && !unloaded && !hidden && initialOwner && initialOwner === owner() &&
        !homeReselectionRequired() && getCurrentStudentId()) return loadHome({ recovered: true })
  }
  if (displayedScope && displayedScope !== scope) clearHomeContent()
  loading.value = true
  readingStudents.value = false
  switching.value = Boolean(targetId)
  if (!preserveError) loadError.value = ""

  try {
    await ensureLogin()
    if (seq !== loadSeq) return
    if (targetId && !isCurrentHome(seq, scope)) return
    scope = homeScope()
    if (displayedScope && displayedScope !== scope) clearHomeContent()
    requestedId = targetId || getCurrentStudentId()
    const reselect = !parentSession && homeReselectionRequired()
    if (!parentSession && !requestedId && !reselect && !options?.recovered) initialOwner = owner()
    if (!targetId && reselect) {
      await loadStudentChoices(seq, true)
      return
    }
    // 切换接口只校验归属。先核对返回的孩子，再取同一孩子的首页，期间不改全局选择。
    const optionsForHome = { silent: true, reselect, homeRecovery: true }
    if (targetId) {
      const confirmed = await switchStudent(targetId, optionsForHome)
      if (!isCurrentHome(seq, scope)) return
      if (confirmed?.data?.current_student?.id !== targetId) throw new Error("未能确认选择")
    }
    // 两路并发，任一路拒绝即撤下旧内容。概览和动态都确认后再一起显示。
    const readFeeds = id => fetchHomeFeeds({ page: 1, page_size: 5, student_id: id }, optionsForHome)
    const [overviewRes, earlyFeeds] = await Promise.all([
      fetchParentHomeOverview(requestedId, optionsForHome).catch(deferHomeFailure),
      requestedId ? readFeeds(requestedId).catch(deferHomeFailure) : null
    ])
    if (!isCurrentHome(seq, scope)) return recoverInitialSelection()
    if (overviewRes.failure || earlyFeeds?.failure) throw overviewRes.failure || earlyFeeds.failure
    const sid = overviewRes.data?.current_student?.id
    if (!Number.isSafeInteger(sid) || sid <= 0) throw new Error("首页没有有效选择")
    if (requestedId && sid !== requestedId) {
      if (parentSession || targetId) throw new Error("概览与选择不一致")
      // 旧版服务可能返回首孩。不能写回错误选择，也不能按返回的孩子再取动态。
      await loadStudentChoices(seq, true)
      return
    }
    requestedId = sid
    const feedsRes = earlyFeeds || await readFeeds(sid)
    if (!isCurrentHome(seq, scope)) return recoverInitialSelection()
    const next = overviewRes.data || {}
    const choices = parentSession ? await parentSession.studentChoices(next.students, fetchStudents) : next.students
    if (!isCurrentHome(seq, scope)) return recoverInitialSelection()
    overview.value = parentSession ? { ...next, students: choices } : next
    recoveryStudents.value = []
    todayTask.value = overviewRes.data?.today_summary?.today_task || null
    if (!parentSession) {
      setHomeReselectionRequired(false)
      if (targetId) setCurrentStudentId(targetId)
      else syncCurrentStudentFromOverview(overviewRes.data)
    }
    displayedScope = homeScope()
    feeds.value = feedsRes.data?.list || []
    loadError.value = ""
    needBindPhone.value = false
    needBindChild.value = false
    hasLoaded.value = true
    if (targetId) uni.showToast({ title: `已切换到 ${currentStudent.value.name || "该孩子"}`, icon: "none" })
  } catch (err) {
    if (!isCurrentHome(seq, scope)) return recoverInitialSelection()
    const msg = err?.message || ""
    const code = Number(err?.code ?? err?.statusCode)
    // 不把原始错误直接丢给家长；同时保留 console 线索，失败不是静默的。
    if (parentSession || code === 40900) {
      clearHomeContent()
      loadError.value = code === 40900 ? "请联系园所管理员核实微信身份" : "首页数据加载失败"
      return
    }
    console.warn("[parent-home] load failed:", msg || err)
    if (code === 40302) {
      // 待绑定 token 是确定的手机号门禁，不需要额外请求孩子列表。
      clearHomeContent()
      setCurrentStudentId(null)
      setHomeReselectionRequired(false)
      needBindPhone.value = true
      needBindChild.value = false
      loadError.value = ""
    } else if (code === 40300) {
      await loadStudentChoices(seq, Boolean(requestedId))
    } else if (targetId) {
      // 未获确认不提交选择，保留原内容或当前名单，供家长主动重试。
      uni.showToast({ title: "切换孩子失败，请重试", icon: "none" })
    } else if (!code && (msg.includes("未绑定") || msg.includes("孩子信息") || msg.includes("联系管理员"))) {
      // 手机号已绑定（已有 parent 角色）但还没有孩子：展示「去绑孩子」，
      // 不能复用手机号卡，否则从 03 返回会再次要求授权手机号。
      if (hasParentRole(getUser())) {
        needBindPhone.value = false
        needBindChild.value = true
      } else {
        needBindPhone.value = true
        needBindChild.value = false
      }
      loadError.value = ""
    } else {
      needBindPhone.value = false
      needBindChild.value = false
      loadError.value = "首页数据加载失败"
    }
  } finally {
    // 旧请求收尾时不能把新请求的 loading 关掉
    if (seq === loadSeq) {
      loading.value = false
      switching.value = false
      uni.stopPullDownRefresh()
    }
  }
}

async function handleRetry() {
  if (loading.value) return
  retrying.value = true
  await loadHome({ preserveError: true })
  retrying.value = false
  if (loading.value || showGuide.value || (!hasLoaded.value && !loadError.value)) return
  if (loadError.value) {
    uni.showToast({ title: "仍无法加载，请稍后再试", icon: "none" })
  } else {
    uni.showToast({ title: "已重新加载", icon: "none" })
  }
}

// 公开码相同也可能是两次扫码。授权、清除和回写都绑定到当次入口。
function sameEntry(pending) {
  const now = readPendingEntry(uni)
  return now?.public_code === pending?.public_code && now?.captured_at === pending?.captured_at
}

function resetEntryGuide() {
  scannedEntry = null
  entryBindCode.value = ""
  entryBindName.value = ""
  entryPublicCode.value = ""
  bindPhoneErr.value = ""
  needBindPhone.value = false
}

// 读取并消费扫码入口（#176）。
// 只依据「我的园所」成员列表判断：是成员就自动切换（#169），不是成员就展示
// 该园的绑定引导（#167）；家长端不提供、也不请求任何其它园所目录。
async function consumeEntryScene(ticket) {
  const pending = readPendingEntry(uni)
  if (scannedEntry && !sameEntry(scannedEntry)) resetEntryGuide()
  if (!pending) return false
  const current = () => !unloaded && ticket === entrySeq && sameEntry(pending)
  const code = pending.public_code
  scannedEntry = pending
  entryPublicCode.value = code
  resolvingEntry.value = true

  try {
    await ensureLogin()
    if (!current()) return false
    const res = await fetchMyKindergartens()
    if (!current()) return false
    const memberships = Array.isArray(res?.data) ? res.data : []
    const plan = resolveEntryAction({
      publicCode: code,
      memberships,
      currentKindergartenID: getCurrentKindergartenID()
    })

    if (plan.action === "none") {
      clearPendingEntry(uni)
      resetEntryGuide()
      return false
    }
    if (plan.action === "switch") {
      // switchKindergarten 已换发并落盘双 token、清掉跟随园所的缓存；
      // 入口到此消费完毕，后续 loadHome 会按目标园重新取数。
      switchingGarden = switchKindergarten(plan.kindergartenID)
      try {
        await switchingGarden
      } finally {
        switchingGarden = null
      }
      if (!current()) return false
      clearPendingEntry(uni)
      resetEntryGuide()
      uni.showToast({ title: `已切换到${plan.name || "目标园所"}`, icon: "none" })
      return true
    }

    // 不是成员：用公开品牌接口取园所名称（不存在则丢弃入口，避免死引导）。
    const brand = await loadEntryKindergarten(code)
    if (!current()) return false
    if (!brand) {
      uni.showToast({ title: "未找到该园所，请确认二维码是否正确", icon: "none" })
      clearPendingEntry(uni)
      resetEntryGuide()
      return false
    }
    entryBindCode.value = code
    entryBindName.value = brand.name || ""
    needBindPhone.value = true
    return false
  } catch (err) {
    // 网络/服务异常不丢弃入口：下次 onShow 还能重试；也不静默，留排查线索。
    console.warn("[parent-home] entry scene failed:", err?.message || err)
    return false
  } finally {
    if (ticket === entrySeq) resolvingEntry.value = false
  }
}

// 返回 null 表示公开码不存在（调用方应丢弃入口）；其它失败返回空名称对象，
// 让绑定引导仍可按 public_code 继续（绑定接口自己会校验该园是否录入了手机号）。
async function loadEntryKindergarten(code) {
  try {
    const res = await fetchPublicKindergarten(code)
    return res?.data || null
  } catch (err) {
    if (err?.code === 40400) return null
    console.warn("[parent-home] entry brand lookup failed:", err?.message || err)
    return { name: "" }
  }
}

async function cancelEntryBind() {
  const code = entryBindCode.value
  if (!code || bindingPhone.value || unloaded) return
  if (switchingGarden) return
  entrySeq++
  resolvingEntry.value = false
  if (scannedEntry && sameEntry(scannedEntry)) clearPendingEntry(uni)
  resetEntryGuide()
  // 退出扫码引导不是切园。原园仍须由家长点选，重读名单，不请求默认概览。
  await loadHome()
}

async function handleGetPhoneNumber(e) {
  if (parentSession || bindBlocked.value || !showPhoneGuide.value || bindingPhone.value || resolvingEntry.value || unloaded) return
  const entry = scannedEntry
  if (!sameEntry(entry)) return
  if (!e.detail.code) {
    bindPhoneErr.value = "获取手机号失败，请重试"
    return
  }
  bindingPhone.value = true
  bindPhoneErr.value = ""
  try {
    const previousGarden = getCurrentKindergartenID()
    const version = getSessionVersion()
    const res = await bindParentPhone(e.detail.code, { publicCode: entryPublicCode.value })
    if (unloaded || getSessionVersion() !== version) return
    // 绑定成功会换发新 token/refresh_token：必须先落盘再 loadHome，
    // 否则首页仍拿待绑定 token 请求，只会再拿到一次 40302。
    const data = res?.data || {}
    clearEntitlementCache(uni)
    if (data.token) setToken(data.token)
    if (data.refresh_token) setRefreshToken(data.refresh_token)
    if (data.user) setUser(data.user)
    if (previousGarden !== getCurrentKindergartenID()) clearScopedCaches()
    // 绑定成功即落到目标园，入口消费掉；但手机号卡先保留到孩子列表返回，
    // 避免列表请求期间 showPhoneGuide 变 false 闪出空的「孩子」hero。
    if (entry && sameEntry(entry)) clearPendingEntry(uni)
    const versionAfterBinding = getSessionVersion()
    try {
      const studentsRes = await fetchStudents()
      if (unloaded || getSessionVersion() !== versionAfterBinding) return
      resetEntryGuide()
      const list = Array.isArray(studentsRes?.data?.list) ? studentsRes.data.list : []
      if (routeAfterPhoneBind(list) === "bind-child") {
        needBindChild.value = true
        uni.navigateTo({ url: "/pages/auth/bind" })
        return
      }
      needBindChild.value = false
      await loadHome()
    } catch (err) {
      // 手机号绑定已完成。通过普通首页恢复或重试，不能再次提交授权。
      if (unloaded || getSessionVersion() !== versionAfterBinding) return
      console.warn("[parent-home] fetch students after phone bind failed:", err?.message || err)
      resetEntryGuide()
      await loadHome()
    }
  } catch (err) {
    const issue = toPhoneBindError(err)
    bindBlocked.value = issue.kind === "identity-conflict"
    bindPhoneErr.value = issue.message
  } finally {
    bindingPhone.value = false
    if (resumeAfterBind && !unloaded && !hidden) {
      resumeAfterBind = false
      await resumeHome()
    }
  }
}

function goBindChild() {
  if (parentSession) return
  uni.navigateTo({ url: "/pages/auth/bind" })
}

async function handleSwitchStudent(student) {
  if (hidden || unloaded || switching.value || !Number.isSafeInteger(student?.id) || student.id <= 0 || student.id === currentStudent.value.id) return
  if (!displayedScope || !isCurrentHome(loadSeq, displayedScope)) return
  if (![...students.value, ...recoveryStudents.value].some(item => item.id === student.id)) return
  if (parentSession) {
    switching.value = true
    const seq = loadSeq
    const scope = displayedScope
    const active = () => !hidden && !unloaded && isCurrentHome(seq, scope)
    try {
      await switchSchoolStudent(student.id, "/pages/index/index", active)
    } catch (err) {
      if (!active() || err?.code === "SESSION_CHANGED") return
      uni.showToast({ title: "切换孩子失败，请重新核对", icon: "none" })
    } finally {
      if (loadSeq === seq) switching.value = false
    }
    return
  }
  await loadHome({ studentId: student.id })
}

function handleAction(action) {
  if (action.tab) {
    uni.switchTab({ url: action.path })
  } else {
    uni.navigateTo({ url: action.path })
  }
}

function goTask(id) {
  uni.navigateTo({ url: `/pages/tasks/detail?id=${id}` })
}

function goGrowth() {
  uni.switchTab({ url: "/pages/growth/index" })
}

function goAllUpdates() {
  uni.navigateTo({ url: "/pages/notice/index" })
}

function goFeed(feed) {
  if (feed.type === "notice") {
    uni.navigateTo({ url: `/pages/notice/detail?id=${feed.id}` })
  } else {
    uni.navigateTo({ url: `/pages/growth/detail?id=${feed.id}` })
  }
}

function badgeText(value) {
  const n = Number(value) || 0
  return n > 99 ? "99+" : String(n)
}

function formatTime(ts) {
  if (!ts) return ""
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return String(ts).slice(0, 10)
  const diff = Date.now() - d.getTime()
  if (diff >= 0 && diff < 3600000) return Math.max(1, Math.floor(diff / 60000)) + "分钟前"
  if (diff >= 0 && diff < 86400000) return Math.floor(diff / 3600000) + "小时前"
  // 早于 24 小时按本地日期显示；直接用 ISO 串切片会取到 UTC 日期。
  const ymd = formatYmd(d)
  return formatDateLabel(ymd) || ymd
}

// onShow：tabBar 页 switchTab 切回来不会重跑 onLoad，从详情返回也要刷新。
// 扫码入口也在这里消费：热启动由 App.onShow 写入暂存后，本页 onShow 紧随其后，
// 因此「已在首页时被扫码唤起」同样能落园。
onReady(() => {
  if (!parentSession) syncHomeSelectionBar()
})
async function resumeHome() {
  if (unloaded) return
  hidden = false
  resumeAfterBind = false
  if (parentSession) return loadHome()
  syncHomeSelectionBar()
  if (bindingPhone.value) {
    resumeAfterBind = true
    return
  }
  const ticket = ++entrySeq
  // 切园接口在同一会话内共享请求。新入口待旧切换落盘后再按新会话核对成员。
  if (switchingGarden) await switchingGarden.catch(() => {})
  if (unloaded || ticket !== entrySeq) return
  resolvingEntry.value = false
  await consumeEntryScene(ticket)
  if (unloaded || ticket !== entrySeq) return
  await loadHome()
}
onShow(resumeHome)
onHide(() => {
  // 底栏切换只隐藏页面。未确认的选择不能在接送等页面打开后才落盘。
  hidden = true
  loadSeq++
  entrySeq++
  loading.value = false
  switching.value = false
  readingStudents.value = false
  resolvingEntry.value = false
})

// 扫任务分享码落到首页时（码的 page 可能是首页），scene 里带 t=<task_id>。
// 园所码 kg_<public_code> 统一由 App.vue 在登录前捕获（#176），这里不再解析。
onLoad((options) => {
  if (parentSession) {
    try {
      parentSession.loginIdentity()
    } catch {
      // 登录入口统一展示错包提示，不在此处退回共享入口。
      return
    }
    verifiedHomeBrand.value = school
    uni.setNavigationBarTitle?.({ title: school.name })
    return
  }
  entryPublicCode.value = String(options?.public_code || "").trim()
  const taskId = parseSceneTaskId(options?.scene)
  if (taskId) uni.navigateTo({ url: `/pages/tasks/detail?id=${taskId}` })
})

onPullDownRefresh(() => loadHome())
onUnload(() => {
  unloaded = true
  loadSeq++
  clearHomeContent()
})
</script>

<template>
  <DnaPage bottom-space="180rpx" max-width="430px">
    <view class="home-head">
      <view v-if="verifiedHomeBrand" class="school-brand">
        <image class="school-logo" :style="{ borderColor: verifiedHomeBrand.color }" :src="verifiedHomeBrand.logo" mode="aspectFit" />
        <text>{{ verifiedHomeBrand.name }}</text>
      </view>
      <text class="page-overline">{{ pageOverline }}</text>
      <text class="page-title">{{ showGuide ? "你好，家长" : greeting }}</text>
    </view>

    <template v-if="!showGuide">
      <DnaCard v-if="showHomeSkeleton" :padded="false" custom-class="child-card sk-card">
        <view class="child-row">
          <view class="sk child-avatar-sk" />
          <view class="child-copy">
            <view class="sk sk-name" />
            <view class="sk sk-meta" />
          </view>
        </view>
        <view class="sk sk-note" />
      </DnaCard>

      <DnaCard v-else-if="!loadError" variant="soft" custom-class="child-card">
        <view class="child-row">
          <view class="child-avatar">
            <image
              v-if="currentStudent.avatar"
              class="child-avatar-image"
              :src="currentStudent.avatar"
              mode="aspectFill"
              @error="onMediaError"
            />
            <text v-else class="child-avatar-initial">{{ heroInitial }}</text>
          </view>
          <view class="child-copy">
            <text class="child-name">{{ currentStudent.name || "孩子" }}</text>
            <text class="child-sub">{{ childMeta }}</text>
          </view>
        </view>
        <text v-if="childNote" class="child-note">{{ childNote }}</text>
      </DnaCard>
    </template>

    <!-- ===== 未绑定手机号 / 扫码进入非成员园：内联绑定引导 ===== -->
    <DnaCard v-if="!school && showPhoneGuide" variant="soft" custom-class="bind-card">
      <view class="bind-icon-orb">
        <image class="bind-icon" src="/static/icons/dna/pine/icon-profile.svg" mode="aspectFit" />
      </view>
      <text class="bind-title">{{ bindTitle }}</text>
      <text class="bind-desc">{{ bindDesc }}</text>
      <text class="bind-consent">手机号仅用于匹配园所账号，不会对外公开。</text>
      <button
        class="bind-phone-btn"
        open-type="getPhoneNumber"
        :disabled="bindingPhone || bindBlocked || resolvingEntry"
        :loading="bindingPhone"
        @getphonenumber="handleGetPhoneNumber"
      >
        <text v-if="!bindingPhone">微信手机号一键授权</text>
        <text v-else>正在打开微信授权…</text>
      </button>
      <text v-if="bindPhoneErr" class="bind-err">{{ bindPhoneErr }}</text>
      <view v-if="entryBindCode && getCurrentKindergartenID()" class="bind-child-action">
        <DnaButton type="secondary" size="md" pill :disabled="bindingPhone" @click="cancelEntryBind">返回当前园所</DnaButton>
      </view>
      <text class="bind-help">遇到问题？请联系班级老师核对手机号</text>
    </DnaCard>

    <!-- ===== 手机号已绑定但还没有孩子：去 03 绑孩子 ===== -->
    <DnaCard v-else-if="!school && showChildGuide" variant="soft" custom-class="bind-card">
      <view class="bind-icon-orb">
        <image class="bind-icon" src="/static/icons/dna/pine/icon-profile.svg" mode="aspectFit" />
      </view>
      <text class="bind-title">绑定孩子以查看在园信息</text>
      <text class="bind-desc">手机号已验证。请用班级老师提供的学号绑定孩子，绑定后即可查看通知、成长与接送。</text>
      <view class="bind-child-action">
        <DnaButton type="primary" size="md" pill @click="goBindChild">去绑定孩子</DnaButton>
      </view>
      <text class="bind-help">学号由班级老师提供；遇到问题请联系老师</text>
    </DnaCard>

    <DnaStateBlock v-else-if="readingStudents" state="loading" title="正在读取孩子名单" />
    <DnaCard v-else-if="recoveryStudents.length" variant="soft" custom-class="bind-card">
      <text class="bind-title">请重新选择孩子</text>
      <text class="bind-desc">原来的选择已失效。请选择要查看的孩子。</text>
      <view v-for="stu in recoveryStudents" :key="stu.id" class="bind-child-action">
        <button
          class="reselect-child"
          hover-class="none"
          :disabled="switching || loading"
          @click="handleSwitchStudent(stu)"
        >
          {{ stu.name }}{{ stu.class_name ? " · " + stu.class_name : "" }}
        </button>
      </view>
    </DnaCard>

    <template v-if="!showGuide">
      <DnaCard v-if="loadError" :padded="false" custom-class="state-card">
        <DnaStateBlock
          state="error"
          :title="loadError"
          :description="loadError === studentListError ? '暂时无法确认可查看的孩子，请重试。' : '网络开小差了，请稍后重试。'"
          :action-text="retrying ? '重试中…' : '重试'"
          @action="handleRetry"
        />
      </DnaCard>

      <template v-else>
        <!-- ===== 多孩切换：只在多孩家庭出现 ===== -->
        <view v-if="students.length > 1" class="child-switch">
          <view
            v-for="stu in students"
            :key="stu.id"
            class="child-pill"
            :class="{ 'is-active': stu.id === currentStudent.id }"
            :aria-pressed="stu.id === currentStudent.id"
            @click="handleSwitchStudent(stu)"
          >
            <text class="child-pill-name">{{ stu.name }}{{ stu.album_read_only ? " · 班级相册只读" : "" }}</text>
          </view>
        </view>

        <!-- ===== B 01-home 四个快捷入口 ===== -->
        <view class="quick-grid">
          <view
            v-for="action in quickActions"
            :key="action.key"
            class="quick-item"
            @click="handleAction(action)"
          >
            <view class="quick-icon">
              <image class="quick-icon-image" :src="action.icon" mode="aspectFit" />
              <view v-if="action.badge > 0" class="quick-badge">
                <text class="quick-badge-text">{{ badgeText(action.badge) }}</text>
              </view>
            </view>
            <text class="quick-label">{{ action.title }}</text>
          </view>
        </view>

        <!-- ===== 今晚一件事：pine 实底卡，空态隐藏 ===== -->
        <DnaCard
          v-if="showTonight"
          variant="pine"
          :padded="false"
          custom-class="task-card"
        >
          <view class="task-card-hit" @click="goTask(todayTask.id)">
            <text class="task-eyebrow">今晚一件事</text>
            <text class="task-title">{{ todayTask.title || "今日小任务" }}</text>
            <text v-if="todayTask.description || todayTask.learning_link" class="task-copy">
              {{ todayTask.description || todayTask.learning_link }}
            </text>
            <view class="task-footer">
              <text class="task-meta">{{ tonightStatusText }}</text>
              <button class="task-cta" @click.stop="goTask(todayTask.id)">
                <text class="task-cta-text">{{ tonightCtaText }}</text>
                <text class="task-cta-arrow">→</text>
              </button>
            </view>
          </view>
        </DnaCard>

        <!-- ===== 最新动态：通知 + 成长混合流，发丝线分隔 ===== -->
        <view class="feed-section">
          <view class="feed-head">
            <text class="section-title">最新动态</text>
            <view
              class="all-updates"
              role="button"
              aria-label="查看全部最新动态"
              @click="goAllUpdates"
            >
              <text class="all-updates-label">全部</text>
              <text class="all-updates-arrow">→</text>
            </view>
          </view>

          <view v-if="showFeedSkeleton" class="feed-skeleton">
            <view v-for="i in 2" :key="i" class="feed-skeleton-row">
              <view class="sk sk-overline" />
              <view class="sk sk-feed-title" />
              <view class="sk sk-feed-text" />
              <view class="sk sk-feed-text sk-feed-text--short" />
            </view>
          </view>

          <DnaCard v-else-if="isEmptyFeed" :padded="false" custom-class="state-card">
            <DnaStateBlock
              state="empty"
              title="暂无最新动态"
              hide-empty-icon
              action-size="sm"
              description="老师发布的在园动态会显示在这里。"
              action-text="看看成长时光"
              @action="goGrowth"
            />
          </DnaCard>

          <view v-else class="feed-list">
            <view
              v-for="feed in feeds"
              :key="feed.type + '-' + feed.id"
              class="feed-row"
              @click="goFeed(feed)"
            >
              <view class="feed-overline">
                <text>{{ feed.type === "notice" ? "通知" : "成长记录" }}</text>
                <text v-if="feed.type === 'notice' && feed.notice && feed.notice.is_read === false"> · 未读</text>
              </view>
              <text class="feed-title">
                {{ feed.type === "notice" ? feed.notice?.title || "" : feed.growth?.content || "" }}
              </text>
              <text v-if="feed.type === 'notice'" class="feed-summary">
                {{ feed.notice?.content_preview || "" }}
              </text>
              <text class="feed-byline">{{ feedByline(feed) }}</text>
            </view>
          </view>
        </view>
      </template>
    </template>
    <template #bottom>
      <view class="home-tab-inset" aria-hidden="true" />
    </template>
  </DnaPage>
</template>

<style scoped lang="scss">
// Keep scrolling feed text out of the floating tab bar and gesture area.
// DnaPage already reserves space at the end of the list.
.home-tab-inset {
  height: calc(120rpx + env(safe-area-inset-bottom));
  background: $color-identity-dna-bone;
}

.school-brand {
  display: flex;
  align-items: center;
  gap: $spacing-sm;
  margin-bottom: $spacing-md;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  overflow-wrap: anywhere;
}

.school-logo {
  flex: none;
  width: 56rpx;
  height: 56rpx;
  border: 3rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-full;
  background: $color-identity-dna-card;
}

.home-head {
  padding-top: 16rpx;
}

.page-overline {
  display: block;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.5;
  letter-spacing: 2rpx;
}

.page-title {
  display: block;
  margin-top: 10rpx;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h1;
  font-weight: $typography-font-weight-normal;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.child-card {
  margin-top: 40rpx;
}

.child-row {
  display: flex;
  align-items: center;
  gap: $spacing-lg;
  min-width: 0;
}

.child-avatar {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 88rpx;
  height: 88rpx;
  border-radius: $border-radius-full;
  background: $color-identity-dna-sage-soft;
  color: $color-identity-dna-pine;
  overflow: hidden;
}

.child-avatar-image {
  width: 100%;
  height: 100%;
}

.child-avatar-initial {
  font-family: $typography-font-family-serif;
  font-size: 44rpx;
  font-weight: $typography-font-weight-normal;
  line-height: 1;
}

.child-copy {
  flex: 1 1 auto;
  min-width: 0;
}

.child-name {
  display: block;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-xl;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.child-sub {
  display: block;
  margin-top: 4rpx;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.child-note {
  display: block;
  margin-top: $spacing-lg;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  line-height: 1.65;
  overflow-wrap: anywhere;
}

.child-switch {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-md;
  margin-top: $spacing-lg;
}

.child-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 72rpx;
  padding: 0 $spacing-xl;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-full;
  background: $color-identity-dna-card;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
}

.child-pill.is-active {
  border-color: $color-identity-dna-pine;
  background: $color-identity-dna-sage-soft;
  color: $color-identity-dna-pine;
}

.child-pill-name {
  max-width: 100%;
  overflow-wrap: anywhere;
}

.quick-grid {
  display: flex;
  margin-top: $spacing-2xl;
}

.quick-item {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  align-items: center;
  gap: 14rpx;
  min-width: 0;
  min-height: 160rpx;
  padding: $spacing-xs 0;
  border-radius: $border-radius-md;
}

.quick-icon {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 88rpx;
  height: 88rpx;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-full;
  background: $color-identity-dna-card;
}

.quick-icon-image {
  width: 42rpx;
  height: 42rpx;
}

.quick-label {
  max-width: 100%;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
  text-align: center;
  white-space: nowrap;
}

.quick-badge {
  position: absolute;
  top: -6rpx;
  right: -6rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 36rpx;
  height: 36rpx;
  padding: 0 $spacing-xs;
  border: 4rpx solid $color-identity-dna-bone;
  border-radius: $border-radius-full;
  background: $color-identity-dna-orange;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-semibold;
  line-height: 1;
}

.task-card {
  margin-top: $spacing-2xl;
}

.task-card-hit {
  box-sizing: border-box;
  padding: 36rpx 40rpx;
}

.task-eyebrow {
  display: block;
  color: $color-identity-dna-sage-soft;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.5;
  letter-spacing: 2rpx;
}

.task-title {
  display: block;
  margin-top: $spacing-sm;
  color: $color-identity-dna-bone;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h2;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.task-copy {
  display: block;
  margin-top: $spacing-sm;
  color: $color-identity-dna-sage-soft;
  font-size: $typography-font-size-base;
  line-height: 1.65;
  overflow-wrap: anywhere;
}

.task-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
  margin-top: 28rpx;
}

.task-meta {
  flex: 1 1 auto;
  min-width: 0;
  color: $color-identity-dna-sage-soft;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.task-cta {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  gap: $spacing-xs;
  height: 68rpx;
  margin: 0;
  padding: 0 $spacing-lg;
  border: none;
  border-radius: $border-radius-full;
  background: $color-identity-dna-bone;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-semibold;
  line-height: 1;

  &::after {
    border: none;
  }
}

.task-cta-text {
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-semibold;
  line-height: 1;
}

.task-cta-arrow {
  font-size: $typography-font-size-base;
  line-height: 1;
}

.feed-section {
  margin-top: 52rpx;
}

.feed-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
}

.all-updates {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: $spacing-xs;
  min-height: 64rpx;
  padding: 0 $spacing-sm;
  border-radius: $border-radius-full;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  line-height: 1.5;

  &:active {
    background: $color-identity-dna-sage-pale;
  }
}

.all-updates-arrow {
  font-size: $typography-font-size-base;
  line-height: 1;
}

.section-title {
  display: block;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h2;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
}

.feed-list,
.feed-skeleton {
  margin-top: 8rpx;
}

.feed-row,
.feed-skeleton-row {
  padding: 20rpx 0 32rpx;
}

.feed-row + .feed-row,
.feed-skeleton-row + .feed-skeleton-row {
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.feed-overline {
  display: flex;
  align-items: center;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.5;
  letter-spacing: 2rpx;
}

.feed-title {
  display: block;
  margin-top: 10rpx;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-xl;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.feed-summary {
  display: block;
  margin-top: 10rpx;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-base;
  line-height: 1.65;
  overflow-wrap: anywhere;
}

.feed-byline {
  display: block;
  margin-top: 14rpx;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
}

.state-card {
  margin-top: 40rpx;
  overflow: hidden;
}

.sk {
  background: $color-identity-dna-skeleton;
}

.child-avatar-sk {
  flex: none;
  width: 88rpx;
  height: 88rpx;
  border-radius: $border-radius-full;
}

.sk-name {
  width: 180rpx;
  height: 32rpx;
  border-radius: $border-radius-sm;
}

.sk-meta {
  width: 260rpx;
  height: 22rpx;
  margin-top: $spacing-md;
  border-radius: $border-radius-sm;
}

.sk-note {
  width: 70%;
  height: 24rpx;
  margin-top: 28rpx;
  border-radius: $border-radius-sm;
}

.sk-overline {
  width: 120rpx;
  height: 22rpx;
  border-radius: $border-radius-full;
}

.sk-feed-title {
  width: 64%;
  height: 32rpx;
  margin-top: 18rpx;
  border-radius: $border-radius-sm;
}

.sk-feed-text {
  width: 100%;
  height: 24rpx;
  margin-top: $spacing-md;
  border-radius: $border-radius-sm;
}

.sk-feed-text--short {
  width: 58%;
}

.bind-card {
  margin-top: 40rpx;
}

.bind-icon-orb {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 96rpx;
  height: 96rpx;
  border-radius: $border-radius-full;
  background: $color-identity-dna-sage-pale;
}

.bind-icon {
  width: 48rpx;
  height: 48rpx;
}

.bind-title {
  display: block;
  margin-top: 36rpx;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h2;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
}

.bind-desc {
  display: block;
  margin-top: $spacing-md;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-base;
  line-height: 1.65;
}

.bind-consent {
  display: block;
  margin-top: $spacing-md;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
  line-height: 1.6;
}

.bind-child-action {
  margin-top: $spacing-xl;
}

// 姓名和班级可能超过两行，保留短标签的点击高度，长标签按内容撑开。
.reselect-child {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-height: 88rpx;
  padding: $spacing-sm $spacing-xl;
  border: 1rpx solid $color-identity-dna-hair-strong;
  border-radius: $border-radius-2xl;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
  white-space: normal;
  overflow-wrap: anywhere;

  // 避免微信原生禁用灰与下方透明度叠加。
  &,
  &[disabled] {
    background: $color-identity-dna-card;
    color: $color-identity-dna-pine;
  }

  &:active {
    opacity: 0.75;
  }

  &[disabled] {
    opacity: 0.55;
  }
}

.bind-phone-btn {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 88rpx;
  margin-top: $spacing-xl;
  padding: 0 $spacing-xl;
  border: none;
  border-radius: $border-radius-full;
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.2;

  &::after {
    border: none;
  }

  &[disabled] {
    opacity: 0.55;
  }
}

.bind-err {
  display: block;
  width: 100%;
  margin-top: $spacing-lg;
  padding: $spacing-md $spacing-lg;
  border-radius: $border-radius-md;
  background: $color-identity-dna-danger-soft;
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.bind-help {
  display: block;
  margin-top: 28rpx;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
}
</style>
