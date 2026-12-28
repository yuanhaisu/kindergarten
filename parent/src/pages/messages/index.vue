<script setup>
/**
 * 消息 · 家长端 DNA B
 *
 * 当前孩子与真正 global 消息共用一个收件箱；unknown 永不渲染。详情是默认能力，
 * action_path 只在详情关闭后作为附加动作，不能替代完整正文。
 */
import { computed, ref } from "vue"
import { onLoad, onShow, onHide, onUnload, onPullDownRefresh, onReachBottom } from "@dcloudio/uni-app"
import { ensureLogin } from "@/utils/login"
import { getToken, getSessionVersion } from "@/utils/auth"
import { rememberPendingRoute } from "@/utils/pendingRoute"
import { getCurrentStudentId, getSelectionRevision, setCurrentStudentId } from "@/utils/currentStudent"
import { fetchStudents } from "@/api/parent-student"
import { switchStudent } from "@/api/parent-home"
import { parentSession } from "@/utils/dedicatedSession.mjs"
import { switchSchoolStudent } from "@/utils/schoolStudent"
import { schoolMessagePath } from "@/utils/dedicatedEntry.mjs"
import {
  fetchMessage,
  fetchMessages,
  fetchUnreadCount,
  markAllMessagesRead,
  markMessageRead
} from "@/api/parent-messages"
import {
  groupMessagesByDay,
  messageTimeText,
  messageTypeLabel,
  messageTypeMeta,
  taskMessageState
} from "@/utils/messages"
import DnaPage from "@/dna/DnaPage.vue"
import DnaCard from "@/dna/DnaCard.vue"
import DnaButton from "@/dna/DnaButton.vue"
import DnaStateBlock from "@/dna/DnaStateBlock.vue"

const PAGE_SIZE = 20
const RETRY_MIN_MS = 1000
const FILTERS = [
  { key: "all", label: "全部" },
  { key: "system", label: "系统" },
  { key: "teacher", label: "老师" }
]
const TAB_PAGES = [
  "/pages/index/index",
  "/pages/growth/index",
  "/pages/pickup/index",
  "/pages/profile/index"
]

const messages = ref([])
const students = ref([])
const requestedStudentId = ref(null)
const explicitStudentQuery = ref(false)
const currentStudentId = ref(getCurrentStudentId())
const loadedStudentId = ref(null)
const childInfo = ref({ name: "", class_name: "" })
const total = ref(0)
// 翻页进度包含已过滤的消息，界面计数只使用当前分组中实际可见的行。
const receivedCount = ref(0)
const unread = ref(0)
const unreadKnown = ref(false)
const activeFilter = ref("all")
const loading = ref(false)
const retrying = ref(false)
const refreshingEmpty = ref(false)
const loadingMore = ref(false)
const markingAll = ref(false)
const hasLoaded = ref(false)
const loadError = ref("")
const markAllError = ref("")
const consentRequired = ref(false)
const pageNo = ref(1)
const childSheetOpen = ref(false)
const switching = ref(false)
const pendingReadKeys = new Set()
const globalReadIds = new Set()
const globalReadScopes = new Map()

const detailOpen = ref(false)
const detailLoading = ref(false)
const detailError = ref("")
const detailItem = ref(null)
const detailSource = ref(null)

let loadSeq = 0
let scopeSeq = 0
let mutationSeq = 0
let detailSeq = 0
let unreadSeq = 0
let loadedKindergartenId = 0
let switchSeq = 0
let hidden = false
let resumeInbox = false
let leaveSeq = 0
let reconcileAfterSwitch = false
let inboxSession = getSessionVersion()
// 只记明确入口或已提交的选择。切换中断时不能把仍在验证的目标当作已确认。
let inboxChoice = null

function selectionKey(session = getSessionVersion()) {
  return [session, getSelectionRevision(), getCurrentStudentId()].join("/")
}

function rememberInboxChoice(id = requestedStudentId.value) {
  inboxChoice = id
    ? { id, key: selectionKey(), fromQuery: explicitStudentQuery.value }
    : null
}

async function loginForInbox(key) {
  // 共享端首次静默登录仅增加一次会话代次，不能同时接受切园或改选。
  const nextKey = selectionKey(getSessionVersion() + 1)
  const entry = inboxChoice?.fromQuery && inboxChoice.key === key ? inboxChoice : null
  const pending = ensureLogin()
  if (entry) entry.login = { nextKey, pending }
  try {
    const login = await pending
    if (!login?.token || login.token !== getToken() || nextKey !== selectionKey()) return null
    // 登录可在后台完成。只保留原始链接，取名单和提交选择仍须页面可见。
    if (entry && entry === inboxChoice) entry.key = nextKey
    return nextKey
  } finally {
    if (entry?.login?.pending === pending) delete entry.login
  }
}

function obsoleteSelection(err) {
  return err?.code === "SESSION_CHANGED" || err?.code === "STUDENT_SELECTION_REQUIRED" ||
    Number(err?.statusCode) === 401
}

const currentStudent = computed(() =>
  students.value.find(item => Number(item.id) === Number(currentStudentId.value)) || null
)
const childLabel = computed(() =>
  [childInfo.value.name, childInfo.value.class_name].filter(Boolean).join(" · ") || "孩子"
)
const canSwitchChild = computed(() => students.value.length > 1)
const canChooseChild = computed(() => students.value.length > 0)
const needsChildSelection = computed(() => canChooseChild.value && !currentStudent.value)
const filteredMessages = computed(() => {
  if (activeFilter.value === "system") {
    return messages.value.filter(item => item.type === "system")
  }
  if (activeFilter.value === "teacher") {
    return messages.value.filter(item => item.type !== "system")
  }
  return messages.value
})
const groups = computed(() => groupMessagesByDay(filteredMessages.value))
const visibleUnread = computed(() =>
  filteredMessages.value.filter(item => !item.is_read).length
)
const hasMore = computed(() => receivedCount.value < total.value)
const unreadText = computed(() => {
  if (!unreadKnown.value) return "未读数未知"
  return unread.value > 0 ? `${unread.value} 条未读` : "没有未读消息"
})
const totalText = computed(() => `${hasMore.value ? "已显示" : "共"} ${filteredMessages.value.length} 条`)
const showSummary = computed(() => messages.value.length > 0 && !consentRequired.value)
const showSkeleton = computed(() => loading.value && !hasLoaded.value && !consentRequired.value)
const showError = computed(() => Boolean(loadError.value) && !loading.value && !consentRequired.value)
const showBlockingError = computed(() => showError.value && messages.value.length === 0)
const showInlineError = computed(() => showError.value && messages.value.length > 0)
const showMarkAllError = computed(() => Boolean(markAllError.value) && !consentRequired.value)
const errorActionText = computed(() =>
  retrying.value ? "重试中…" : needsChildSelection.value ? "选择孩子" : "重试"
)
const showEmpty = computed(() =>
  hasLoaded.value && !loading.value && !loadError.value && !consentRequired.value && messages.value.length === 0
)
const showGroups = computed(() => messages.value.length > 0 && !consentRequired.value)
const showNoMore = computed(() => showGroups.value && !hasMore.value && !loadingMore.value)
const detailContextLabel = computed(() =>
  detailItem.value?.context === "global" ? "园所消息" : "孩子消息"
)

function isConsentError(err) {
  return Number(err?.statusCode) === 403 || Number(err?.code) === 40301
}

function enterConsentRequired() {
  loadSeq += 1
  scopeSeq += 1
  unreadSeq += 1
  consentRequired.value = true
  messages.value = []
  receivedCount.value = 0
  total.value = 0
  unread.value = 0
  unreadKnown.value = false
  loadError.value = ""
  loading.value = false
  loadingMore.value = false
  markingAll.value = false
  retrying.value = false
  refreshingEmpty.value = false
  switching.value = false
  childSheetOpen.value = false
  hasLoaded.value = true
  closeDetail()
  uni.stopPullDownRefresh()
}

function isInternalPath(path) {
  return typeof path === "string" &&
    path.indexOf("/pages/") === 0 &&
    path.indexOf("://") === -1
}

function typeMetaOf(item) {
  return messageTypeMeta(item && item.type)
}

function typeLabelOf(item) {
  return messageTypeLabel(item && item.type)
}

function taskStateOf(item) {
  return taskMessageState(item)
}

function taskStateLabelOf(item) {
  const state = taskStateOf(item)
  if (state === "pending") return "待完成"
  if (state === "responded") return "已回应"
  return ""
}

function messageInScope(item, studentID, kindergartenID) {
  if (!item || !kindergartenID || Number(item.kindergarten_id) !== Number(kindergartenID)) return false
  if (item.context === "global") return Number(item.student_id) === 0
  if (item.context === "child") {
    return Number(item.student_id) === Number(studentID)
  }
  return false
}

function resolveActiveStudent(entryID) {
  if (parentSession) {
    if (students.value.some(child => child.id === parentSession.studentId)) return parentSession.studentId
    loadError.value = "请选择孩子后查看消息"
    return null
  }
  if (requestedStudentId.value === -1) {
    loadError.value = "无效的孩子信息"
    return null
  }
  if (students.value.length === 0) {
    loadError.value = "还没有绑定孩子"
    return null
  }
  const target = requestedStudentId.value || entryID
  if (target) {
    const requested = students.value.find(item => Number(item.id) === Number(target))
    if (!requested) {
      loadError.value = "无权查看该孩子的消息"
      return null
    }
    return Number(requested.id)
  }
  const local = students.value.find(item => Number(item.id) === Number(getCurrentStudentId()))
  if (local) return Number(local.id)
  if (students.value.length === 1) return Number(students.value[0].id)
  loadError.value = "请选择孩子后查看消息"
  return null
}

function activateStudent(studentID) {
  const selected = students.value.find(item => Number(item.id) === Number(studentID))
  currentStudentId.value = Number(studentID)
  childInfo.value = selected || { name: "", class_name: "" }
}

function clearInboxData() {
  receivedCount.value = 0
  messages.value = []
  total.value = 0
  unread.value = 0
  unreadKnown.value = false
  pageNo.value = 1
  hasLoaded.value = false
  consentRequired.value = false
  closeDetail()
}

function clearInbox() {
  loadSeq += 1
  scopeSeq += 1
  unreadSeq += 1
  clearInboxData()
  loadError.value = ""
  markAllError.value = ""
}

function applyGlobalReadState(list) {
  let changed = 0
  for (const item of list) {
    if (item?.context === "global" && globalReadIds.has(Number(item.id)) && !item.is_read) {
      item.is_read = true
      changed += 1
    }
  }
  return changed
}

function markGlobalReadScope(messageID, studentID) {
  const key = `${loadedKindergartenId}:${studentID}`
  const scopes = globalReadScopes.get(messageID) || new Set()
  if (scopes.has(key)) return false
  scopes.add(key)
  globalReadScopes.set(messageID, scopes)
  return true
}

async function refreshUnreadCount(studentID, scope, load) {
  const request = ++unreadSeq
  try {
    const res = await fetchUnreadCount({ student_id: studentID })
    if (request !== unreadSeq || scope !== scopeSeq || load !== loadSeq ||
        studentID !== Number(currentStudentId.value) || consentRequired.value) return
    const data = res?.data || {}
    const raw = data.total
    const next = Number(raw)
    if (raw === undefined || raw === null ||
        (data.context?.current_student_id && Number(data.context.current_student_id) !== studentID) ||
        !Number.isFinite(next) || next < 0) {
      console.warn("[messages] 未读对账响应不可用")
      unreadKnown.value = false
      return
    }
    unread.value = next
    unreadKnown.value = true
  } catch (err) {
    if (request !== unreadSeq || scope !== scopeSeq || load !== loadSeq ||
        studentID !== Number(currentStudentId.value)) return
    if (isConsentError(err)) {
      enterConsentRequired()
      return
    }
    console.warn("[messages] 未读对账失败", err?.message || err)
    unreadKnown.value = false
  }
}

async function loadFirstPage(options = {}) {
  if (hidden) return null
  const keepView = Boolean(options.keepView)
  let key = selectionKey()
  const ignoreMutation = Boolean(options.ignoreMutation)
  const seq = ++loadSeq
  const mutation = mutationSeq
  const active = () => !hidden && seq === loadSeq && key === selectionKey() &&
    (ignoreMutation || mutation === mutationSeq)
  loadingMore.value = false
  if (!keepView) {
    loading.value = true
    loadError.value = ""
    consentRequired.value = false
  }
  try {
    if (!getToken() && !options.switching) key = await loginForInbox(key)
    else await ensureLogin()
    if (!active()) return null
    if (inboxSession !== getSessionVersion()) {
      inboxSession = getSessionVersion()
      globalReadIds.clear()
      globalReadScopes.clear()
      scopeSeq += 1
      clearInboxData()
    }
    const studentsRes = await fetchStudents({ deferConsentRedirect: true })
    if (!active()) return null
    students.value = Array.isArray(studentsRes?.data?.list) ? studentsRes.data.list : []

    // 无参数入口也可能来自“我的”已确认选择。只在相同会话和选择代次内复用。
    const entryID = (!keepView || !loadedStudentId.value) && inboxChoice?.key === key ? inboxChoice.id : null
    const activeID = resolveActiveStudent(entryID)
    if (!activeID) {
      scopeSeq += 1
      clearInboxData()
      hasLoaded.value = true
      return false
    }
    if (Number(activeID) !== Number(loadedStudentId.value)) {
      scopeSeq += 1
      clearInboxData()
      loadError.value = ""
    }
    activateStudent(activeID)
    const params = { student_id: activeID }
    const unreadRequest = ++unreadSeq
    const [messageRes, unreadRes] = await Promise.all([
      fetchMessages({ ...params, page: 1, page_size: PAGE_SIZE }),
      fetchUnreadCount(params).catch(err => {
        if (isConsentError(err)) throw err
        console.warn("[messages] 未读数加载失败", err?.message || err)
        return null
      })
    ])
    if (!active() || Number(activeID) !== Number(currentStudentId.value)) return null

    const data = messageRes?.data || {}
    const context = data.context || {}
    if (context.current_student_id && Number(context.current_student_id) !== activeID) {
      throw { code: "MESSAGE_CONTEXT_MISMATCH" }
    }
    const kindergartenID = Number(context.kindergarten_id) || 0
    const list = Array.isArray(data.list) ? data.list : []
    loadedKindergartenId = kindergartenID
    messages.value = list
      .filter(item => messageInScope(item, activeID, kindergartenID))
      .map(item => ({ ...item }))
    applyGlobalReadState(messages.value)
    receivedCount.value = list.length
    pageNo.value = 1
    const nextTotal = Number(data.total)
    total.value = Number.isFinite(nextTotal) ? Math.max(nextTotal, messages.value.length) : messages.value.length
    if (unreadRequest === unreadSeq) {
      const unreadContext = unreadRes?.data?.context
      const rawUnread = unreadRes?.data?.total
      const nextUnread = Number(rawUnread)
      if (!unreadRes || rawUnread === undefined || rawUnread === null ||
          (unreadContext?.current_student_id && Number(unreadContext.current_student_id) !== activeID) ||
          !Number.isFinite(nextUnread) || nextUnread < 0) {
        console.warn("[messages] 未读响应不可用，保留上次已知值")
        unreadKnown.value = false
      } else {
        unread.value = nextUnread
        unreadKnown.value = true
      }
    }
    // 名单、目标消息及会话均已核实。主动切换由发起者在最后一次复核后提交。
    if (!options.switching) {
      setCurrentStudentId(activeID)
      rememberInboxChoice(activeID)
    }
    loadedStudentId.value = activeID
    hasLoaded.value = true
    loadError.value = ""
    return true
  } catch (err) {
    if (!active() || obsoleteSelection(err)) return null
    console.warn("[messages] 加载失败", err?.message || err)
    if (isConsentError(err)) {
      enterConsentRequired()
    } else if (err?.code === "MESSAGE_CONTEXT_MISMATCH") {
      loadError.value = "消息上下文不匹配，请重新选择孩子"
      messages.value = []
      receivedCount.value = 0
      total.value = 0
      unread.value = 0
      unreadKnown.value = false
    } else {
      loadError.value = "消息加载失败"
      if (!keepView || messages.value.length === 0) {
        messages.value = []
        receivedCount.value = 0
        total.value = 0
        unread.value = 0
        unreadKnown.value = false
      }
    }
    hasLoaded.value = true
    return false
  } finally {
    if (seq === loadSeq) {
      loading.value = false
      uni.stopPullDownRefresh()
    }
  }
}

async function loadMore() {
  if (!hasLoaded.value || loading.value || loadingMore.value || retrying.value || consentRequired.value) return
  if (loadError.value || !hasMore.value) return
  const seq = loadSeq
  const mutation = mutationSeq
  const studentID = currentStudentId.value
  loadingMore.value = true
  try {
    const next = pageNo.value + 1
    const res = await fetchMessages({ student_id: studentID, page: next, page_size: PAGE_SIZE })
    if (seq !== loadSeq || mutation !== mutationSeq || studentID !== currentStudentId.value) return
    const data = res?.data || {}
    const list = Array.isArray(data.list) ? data.list : []
    const seen = new Set(messages.value.map(item => item.id))
    const kindergartenID = Number(data.context?.kindergarten_id) || 0
    const added = list
      .filter(item => !seen.has(item.id) && messageInScope(item, studentID, kindergartenID))
      .map(item => ({ ...item }))
    applyGlobalReadState(added)
    messages.value = messages.value.concat(added)
    receivedCount.value += list.length
    pageNo.value = next
    const nextTotal = Number(data.total)
    if (list.length === 0) total.value = messages.value.length
    else if (Number.isFinite(nextTotal)) total.value = Math.max(nextTotal, messages.value.length)
  } catch (err) {
    if (seq !== loadSeq || mutation !== mutationSeq) return
    console.warn("[messages] 加载更多失败", err?.message || err)
    if (isConsentError(err)) enterConsentRequired()
  } finally {
    if (seq === loadSeq) loadingMore.value = false
  }
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function handleRetry() {
  if (retrying.value || loading.value) return
  retrying.value = true
  const startedAt = Date.now()
  const ok = await loadFirstPage({ keepView: true })
  const remain = RETRY_MIN_MS - (Date.now() - startedAt)
  if (remain > 0) await delay(remain)
  retrying.value = false
  uni.showToast({ title: ok ? "已重新加载" : "仍无法加载，请稍后再试", icon: "none" })
}

async function handleEmptyRefresh() {
  if (refreshingEmpty.value || loading.value) return
  refreshingEmpty.value = true
  const ok = await loadFirstPage({ keepView: true })
  refreshingEmpty.value = false
  uni.showToast({ title: ok ? "已刷新" : "仍无法加载，请稍后再试", icon: "none" })
}

function openChildSheet() {
  if (!switching.value && canChooseChild.value) childSheetOpen.value = true
}

function handleErrorAction() {
  if (needsChildSelection.value) openChildSheet()
  else handleRetry()
}

function closeChildSheet() {
  if (!switching.value) childSheetOpen.value = false
}

function applyServerStudent(data, expectedID) {
  const returned = data?.current_student
  if (!returned || Number(returned.id) !== Number(expectedID)) return false
  const selected = students.value.find(item => Number(item.id) === Number(expectedID))
  currentStudentId.value = Number(expectedID)
  childInfo.value = {
    name: returned.name || selected?.name || "",
    class_name: returned.class_name || selected?.class_name || ""
  }
  return true
}

async function rollbackStudentSwitch(previousID, previousStudent, active) {
  if (!active()) return
  requestedStudentId.value = previousID || null
  clearInbox()
  activateStudent(previousID)
  childInfo.value = previousStudent
  if (previousID) {
    try {
      const res = await switchStudent(previousID, { deferConsentRedirect: true })
      if (!active()) return
      if (!applyServerStudent(res?.data, previousID)) {
        console.warn("[messages] rollback switch-student returned a mismatched child")
      }
    } catch (err) {
      if (!active() || obsoleteSelection(err)) return
      if (isConsentError(err)) {
        enterConsentRequired()
        return
      }
      console.warn("[messages] rollback switch-student failed", err?.message || err)
    }
  }
  if (active() && !consentRequired.value) await loadFirstPage({ keepView: true, switching: true })
}

async function handleSwitchStudent(student) {
  const targetID = Number(student?.id)
  if (hidden || switching.value || !targetID || targetID === Number(currentStudentId.value)) {
    closeChildSheet()
    return
  }
  const key = selectionKey()
  const ticket = ++switchSeq
  const active = () => !hidden && ticket === switchSeq && key === selectionKey()
  if (parentSession) {
    switching.value = true
    try {
      await switchSchoolStudent(targetID, "/pages/messages/index", active)
    } catch (err) {
      if (!active() || obsoleteSelection(err)) return
      uni.showToast({ title: "切换孩子失败，请重新核对", icon: "none" })
    } finally {
      if (ticket === switchSeq) switching.value = false
    }
    return
  }
  const previousID = currentStudentId.value
  const previousStudent = childInfo.value
  switching.value = true
  childSheetOpen.value = false
  requestedStudentId.value = targetID
  clearInbox()
  activateStudent(targetID)
  try {
    try {
      const res = await switchStudent(targetID, { deferConsentRedirect: true })
      if (!active()) return
      if (!applyServerStudent(res?.data, targetID)) {
        throw { code: "MESSAGE_CONTEXT_MISMATCH" }
      }
    } catch (err) {
      if (!active() || obsoleteSelection(err)) return
      if (isConsentError(err)) {
        activateStudent(previousID)
        childInfo.value = previousStudent
        enterConsentRequired()
        return
      }
      console.warn("[messages] switch-student failed", err?.message || err)
      await rollbackStudentSwitch(previousID, previousStudent, active)
      if (!active() || consentRequired.value) return
      uni.showToast({ title: "切换孩子失败，请重试", icon: "none" })
      return
    }

    const ok = await loadFirstPage({ keepView: true, switching: true })
    if (!active() || ok === null || consentRequired.value) return
    if (!ok) {
      await rollbackStudentSwitch(previousID, previousStudent, active)
      if (!active() || consentRequired.value) return
      uni.showToast({ title: "切换孩子失败，请重试", icon: "none" })
      return
    }
    setCurrentStudentId(targetID)
    explicitStudentQuery.value = false
    rememberInboxChoice()
    uni.showToast({ title: `已切换到 ${student.name || "该孩子"}`, icon: "none" })
  } finally {
    if (ticket === switchSeq) {
      switching.value = false
      // 乙的列表请求发出后、提交前若收到甲的全园已读，不能在甲的代次下提前查乙。
      if (reconcileAfterSwitch && !hidden && !consentRequired.value && inboxSession === getSessionVersion() &&
          loadedStudentId.value && Number(loadedStudentId.value) === Number(getCurrentStudentId())) {
        void refreshUnreadCount(Number(loadedStudentId.value), scopeSeq, loadSeq)
      }
      reconcileAfterSwitch = false
    }
  }
}

// 前台恢复的列表可能早于写入提交。仅对原选择重查，不在新列表上套用旧条目或旧计数。
function reconcileReturnedInbox(leave, key, studentID) {
  if (hidden || leave === leaveSeq || switching.value || consentRequired.value ||
      key !== selectionKey() || inboxChoice?.key !== key || inboxChoice.id !== studentID) return
  return loadFirstPage({ keepView: true })
}

async function markRead(item) {
  if (!item || item.is_read) return
  const messageID = Number(item.id)
  const studentID = Number(currentStudentId.value)
  const scope = scopeSeq
  const session = getSessionVersion()
  const key = selectionKey()
  const leave = leaveSeq
  const isGlobal = item.context === "global" && Number(item.student_id) === 0 &&
    Number(item.kindergarten_id) === loadedKindergartenId && loadedKindergartenId > 0
  const pendingKey = `${scope}:${messageID}`
  if (pendingReadKeys.has(pendingKey)) return
  pendingReadKeys.add(pendingKey)
  try {
    await markMessageRead(messageID, { student_id: studentID }, { global: isGlobal })
    if (hidden || session !== getSessionVersion() || consentRequired.value) return
    if (isGlobal) globalReadIds.add(messageID)
    const sameScope = scope === scopeSeq && studentID === Number(currentStudentId.value)
    if (!sameScope) {
      if (!isGlobal) {
        await reconcileReturnedInbox(leave, key, studentID)
        return
      }
      if (currentStudentId.value) {
        const changed = applyGlobalReadState(messages.value)
        if (markGlobalReadScope(messageID, Number(currentStudentId.value))) {
          if (unreadKnown.value && changed > 0) unread.value = Math.max(0, unread.value - changed)
          if (switching.value) reconcileAfterSwitch = true
          else await refreshUnreadCount(Number(currentStudentId.value), scopeSeq, loadSeq)
        }
      }
      return
    }
    mutationSeq += 1
    const current = messages.value.find(message => Number(message.id) === messageID)
    if (current && !current.is_read) {
      current.is_read = true
      if (isGlobal) markGlobalReadScope(messageID, studentID)
      if (unreadKnown.value) unread.value = Math.max(0, unread.value - 1)
    } else if (isGlobal) {
      const firstScopeRead = markGlobalReadScope(messageID, studentID)
      if (firstScopeRead && unreadKnown.value) unread.value = Math.max(0, unread.value - 1)
      if (firstScopeRead && !unreadKnown.value) await refreshUnreadCount(studentID, scopeSeq, loadSeq)
    }
  } catch (err) {
    if (hidden || session !== getSessionVersion()) return
    if (isConsentError(err)) {
      enterConsentRequired()
    } else if (scope === scopeSeq && studentID === Number(currentStudentId.value)) {
      console.warn("[messages] 标记已读失败", err?.message || err)
    }
  } finally {
    pendingReadKeys.delete(pendingKey)
  }
}

function closeDetail() {
  detailSeq += 1
  detailOpen.value = false
  detailLoading.value = false
  detailError.value = ""
  detailItem.value = null
  detailSource.value = null
}

async function openMessage(item) {
  if (!item || !currentStudentId.value) return
  const seq = ++detailSeq
  detailOpen.value = true
  detailLoading.value = true
  detailError.value = ""
  detailItem.value = null
  detailSource.value = item
  try {
    const res = await fetchMessage(item.id, { student_id: currentStudentId.value })
    if (seq !== detailSeq) return
    const data = res?.data || {}
    const kindergartenID = Number(data.kindergarten_id) || 0
    if (Number(data.id) !== Number(item.id) || kindergartenID !== loadedKindergartenId ||
        data.context !== item.context || !messageInScope(data, currentStudentId.value, loadedKindergartenId)) {
      throw { code: "MESSAGE_CONTEXT_MISMATCH" }
    }
    detailItem.value = { ...data, is_read: true }
    await markRead(item)
  } catch (err) {
    if (seq !== detailSeq) return
    console.warn("[messages] 详情加载失败", err?.message || err)
    if (isConsentError(err)) {
      enterConsentRequired()
    } else if (err?.code === "MESSAGE_CONTEXT_MISMATCH") {
      detailError.value = "消息上下文不匹配，请关闭后重新选择孩子"
    } else {
      detailError.value = "详情加载失败，请重试"
    }
  } finally {
    if (seq === detailSeq) detailLoading.value = false
  }
}

function handleDetailAction() {
  const action = detailItem.value?.action_path
  const path = parentSession ? schoolMessagePath(action, parentSession.studentId) : action
  if (parentSession && !path) {
    uni.showToast({ title: "该内容暂不可用", icon: "none" })
    return
  }
  if (!isInternalPath(path)) return
  const match = path.match(/[?&]student_id=(\d+)/)
  if (match && Number(match[1]) !== Number(currentStudentId.value)) {
    uni.showToast({ title: "消息属于其他孩子", icon: "none" })
    return
  }
  closeDetail()
  if (!getToken()) {
    rememberPendingRoute(path)
    uni.reLaunch({ url: "/pages/auth/login" })
    return
  }
  const pathname = path.split("?")[0]
  const fail = () => uni.showToast({ title: "该内容已不存在", icon: "none" })
  if (TAB_PAGES.indexOf(pathname) !== -1) uni.switchTab({ url: pathname, fail })
  else uni.navigateTo({ url: path, fail })
}

async function handleMarkAllRead() {
  if (markingAll.value || !currentStudentId.value) return
  if (unreadKnown.value && unread.value === 0) return
  const studentID = Number(currentStudentId.value)
  const scope = scopeSeq
  const key = selectionKey()
  const leave = leaveSeq
  markingAll.value = true
  markAllError.value = ""
  try {
    await markAllMessagesRead({ student_id: studentID }, { scope: "all" })
    if (scope !== scopeSeq || studentID !== Number(currentStudentId.value)) {
      await reconcileReturnedInbox(leave, key, studentID)
      return
    }
    mutationSeq += 1
    const snapshot = {
      messages: messages.value.map(item => ({ ...item })),
      total: total.value,
      receivedCount: receivedCount.value,
      unread: unread.value,
      unreadKnown: unreadKnown.value,
      pageNo: pageNo.value,
      hasLoaded: hasLoaded.value,
      loadedStudentId: loadedStudentId.value
    }
    messages.value = messages.value.map(item => ({ ...item, is_read: true }))
    unread.value = 0
    unreadKnown.value = true
    const expectedLoadSeq = loadSeq + 1
    const ok = await loadFirstPage({ keepView: true, ignoreMutation: true })
    if (scope !== scopeSeq || studentID !== Number(currentStudentId.value)) return
    if (consentRequired.value) return
    if (loadSeq !== expectedLoadSeq) return
    if (!ok) {
      messages.value = snapshot.messages
      receivedCount.value = snapshot.receivedCount
      total.value = snapshot.total
      unread.value = snapshot.unread
      unreadKnown.value = snapshot.unreadKnown
      pageNo.value = snapshot.pageNo
      hasLoaded.value = snapshot.hasLoaded
      loadedStudentId.value = snapshot.loadedStudentId
      loadError.value = ""
      markAllError.value = "已标记为已读，但刷新失败，请重试"
      return
    }
    uni.showToast({ title: "已全部标记为已读", icon: "none" })
  } catch (err) {
    if (scope !== scopeSeq || studentID !== Number(currentStudentId.value)) return
    console.warn("[messages] 全部已读失败", err?.message || err)
    if (isConsentError(err)) {
      enterConsentRequired()
    } else {
      markAllError.value = "全部已读失败，请重试"
    }
  } finally {
    if (leave === leaveSeq) markingAll.value = false
  }
}

function setFilter(filter) {
  if (!FILTERS.some(item => item.key === filter)) return
  activeFilter.value = filter
}

function goHome() {
  uni.switchTab({ url: "/pages/index/index" })
}

function goConsent() {
  uni.reLaunch({ url: "/pages/auth/consent" })
}

onLoad(query => {
  const raw = parentSession ? undefined : query?.student_id
  explicitStudentQuery.value = raw !== undefined && raw !== null && raw !== ""
  if (explicitStudentQuery.value) {
    const text = String(raw)
    const id = Number(text)
    if (!/^[1-9]\d*$/.test(text) || !Number.isSafeInteger(id)) {
      requestedStudentId.value = -1
      hasLoaded.value = true
      loadError.value = "无效的孩子信息"
      return
    }
    requestedStudentId.value = id
    rememberInboxChoice()
  } else if (getToken()) {
    rememberInboxChoice(getCurrentStudentId())
  }
  loadFirstPage()
})

function leaveInbox() {
  hidden = true
  leaveSeq += 1
  switchSeq += 1
  loadSeq += 1
  scopeSeq += 1
  unreadSeq += 1
  resumeInbox = true
  reconcileAfterSwitch = false
  if (switching.value || inboxChoice) {
    requestedStudentId.value = inboxChoice?.id ?? null
    explicitStudentQuery.value = inboxChoice?.fromQuery ?? false
  }
  switching.value = false
  loading.value = false
  markingAll.value = false
  loadingMore.value = false
  childSheetOpen.value = false
  closeDetail()
}

onHide(leaveInbox)
onUnload(leaveInbox)

onShow(async () => {
  // 凭据已落盘但登录回调尚未核验时，先等该次登录再判断入口是否失效。
  const login = inboxChoice?.login
  if (login && login.nextKey === selectionKey()) {
    const leave = leaveSeq
    await login.pending.catch(() => {}) // 错误由 loadFirstPage 处理。
    if (leave !== leaveSeq) return
  }
  hidden = false
  const choiceChanged = inboxChoice && inboxChoice.key !== selectionKey()
  if (resumeInbox || choiceChanged) {
    resumeInbox = false
    if (choiceChanged) {
      inboxChoice = null
      requestedStudentId.value = null
      explicitStudentQuery.value = false
      if (inboxSession === getSessionVersion()) rememberInboxChoice(getCurrentStudentId())
    }
    // 名单重取前不展示上次的姓名或选择器，失败时也不能操作旧名单。
    students.value = []
    childInfo.value = { name: "", class_name: "" }
    currentStudentId.value = null
    loadedStudentId.value = null
    clearInbox()
    loadFirstPage()
    return
  }
  if (!inboxChoice && !explicitStudentQuery.value && hasLoaded.value && !loading.value && !retrying.value &&
      Number(getCurrentStudentId()) !== Number(loadedStudentId.value)) {
    requestedStudentId.value = null
    inboxChoice = null
    clearInbox()
    loadFirstPage({ keepView: true })
  }
})

onPullDownRefresh(() => switching.value ? uni.stopPullDownRefresh() : loadFirstPage({ keepView: true }))
onReachBottom(loadMore)
</script>

<template>
  <DnaPage bottom-space="48rpx" max-width="430px" flush-top>
    <view class="page-head">
      <view class="page-title-group">
        <text class="page-title">消息</text>
        <button
          v-if="currentStudent || canChooseChild"
          class="child-chip"
          :aria-expanded="childSheetOpen"
          :disabled="switching"
          @click="openChildSheet"
        >
          <text class="child-chip-text">{{ currentStudent ? childLabel : "选择孩子" }}</text>
          <text v-if="switching || canSwitchChild || !currentStudent" class="child-chip-action">
            {{ switching ? "切换中…" : !currentStudent ? "选择" : "切换" }}
          </text>
        </button>
      </view>
      <text v-if="showSummary" class="unread-count" aria-live="polite">{{ unreadText }}</text>
    </view>

    <DnaCard v-if="consentRequired" :padded="false" custom-class="state-card">
      <DnaStateBlock
        state="error"
        title="请先同意隐私政策"
        description="同意后才能查看包含幼儿信息的消息"
        action-text="去同意"
        @action="goConsent"
      />
    </DnaCard>
    <DnaCard v-else-if="showSkeleton" :padded="false" custom-class="state-card">
      <DnaStateBlock state="loading" title="正在加载消息" />
    </DnaCard>
    <DnaCard v-else-if="showBlockingError" :padded="false" custom-class="state-card">
      <DnaStateBlock
        state="error"
        title="消息加载失败"
        :description="loadError"
        :action-text="errorActionText"
        @action="handleErrorAction"
      />
    </DnaCard>

    <template v-else>
      <DnaCard v-if="showInlineError" :padded="false" custom-class="state-card">
        <DnaStateBlock
          state="error"
          title="刷新失败，已保留当前消息"
          :description="loadError"
          :action-text="errorActionText"
          @action="handleErrorAction"
        />
      </DnaCard>
      <DnaCard v-if="showMarkAllError" :padded="false" custom-class="state-card">
        <DnaStateBlock
          state="error"
          title="全部已读未完成"
          :description="markAllError"
          action-text="重试"
          @action="handleMarkAllRead"
        />
      </DnaCard>
      <view v-if="showSummary" class="inbox-rule" />
      <view v-if="showGroups" class="filter-block">
        <view class="seg" role="group" aria-label="筛选消息">
          <button
            v-for="filter in FILTERS"
            :key="filter.key"
            class="seg-item"
            :class="{ 'is-active': activeFilter === filter.key }"
            :aria-pressed="activeFilter === filter.key"
            @click="setFilter(filter.key)"
          >{{ filter.label }}</button>
        </view>
        <view class="filter-meta">
          <text class="filter-unread">本组 {{ visibleUnread }} 条未读 · {{ totalText }}</text>
          <DnaButton
            type="ghost"
            size="sm"
            :block="false"
            :disabled="markingAll || (unreadKnown && unread === 0)"
            @click="handleMarkAllRead"
          >{{ markingAll ? "处理中…" : "全部已读" }}</DnaButton>
        </view>
      </view>

      <view v-if="showGroups" class="inbox-groups">
        <DnaCard
          v-for="group in groups"
          :key="group.key"
          :padded="false"
          custom-class="message-group"
        >
          <text class="group-title">{{ group.label }}</text>
          <view
            v-for="item in group.items"
            :key="item.id"
            class="msg-row"
            :class="{ 'is-read': item.is_read }"
            hover-class="msg-row--active"
            @click="openMessage(item)"
          >
            <view class="msg-tile" :class="'tone-' + typeMetaOf(item).tone">
              <text class="msg-tile-glyph">{{ typeMetaOf(item).icon }}</text>
            </view>
            <view class="msg-body">
              <view class="msg-head">
                <text class="msg-title">{{ item.title }}</text>
                <text class="context-badge">{{ item.context === "global" ? "园所" : "孩子" }}</text>
                <text
                  v-if="taskStateOf(item)"
                  class="context-badge"
                  :class="'task-state-' + taskStateOf(item)"
                >{{ taskStateLabelOf(item) }}</text>
                <view v-if="!item.is_read" class="unread-dot" />
              </view>
              <text class="msg-summary">{{ item.content }}</text>
              <view class="msg-meta">
                <text class="msg-type">{{ typeLabelOf(item) }}</text>
                <text class="msg-time">{{ messageTimeText(item.created_at) }}</text>
              </view>
            </view>
            <text class="msg-chevron" aria-hidden="true">›</text>
          </view>
        </DnaCard>
        <view v-if="loadingMore || showNoMore" class="list-foot">
          <text class="list-foot-text">{{ loadingMore ? "加载中…" : "没有更多了" }}</text>
        </view>
      </view>

      <DnaCard v-if="showEmpty" :padded="false" custom-class="state-card">
        <DnaStateBlock
          state="empty"
          title="暂时没有新消息"
          description="老师和园所的消息会出现在这里"
          action-text="回到首页"
          @action="goHome"
        />
      </DnaCard>
    </template>

    <view v-if="childSheetOpen" class="sheet-layer">
      <view class="sheet-scrim" @click="closeChildSheet" />
      <view class="sheet child-sheet" role="dialog" aria-modal="true" aria-label="选择孩子">
        <view class="sheet-handle" />
        <view class="sheet-heading">
          <text class="sheet-title">选择孩子</text>
          <button class="sheet-close" aria-label="关闭" @click="closeChildSheet">×</button>
        </view>
        <button
          v-for="student in students"
          :key="student.id"
          class="child-option"
          :class="{ 'is-selected': Number(student.id) === Number(currentStudentId) }"
          :aria-pressed="Number(student.id) === Number(currentStudentId)"
          :disabled="switching"
          @click="handleSwitchStudent(student)"
        >
          <view class="child-option-copy">
            <text class="child-option-name">{{ student.name || "孩子" }}</text>
            <text class="child-option-meta">{{ student.album_read_only ? "班级相册只读" : student.class_name || "未分班" }}</text>
          </view>
          <text v-if="Number(student.id) === Number(currentStudentId)" class="option-check">✓</text>
        </button>
      </view>
    </view>

    <view v-if="detailOpen" class="sheet-layer">
      <view class="sheet-scrim" @click="closeDetail" />
      <view class="sheet detail-sheet" role="dialog" aria-modal="true" aria-label="消息详情">
        <view class="sheet-handle" />
        <view class="sheet-heading">
          <text class="sheet-title">消息详情</text>
          <button class="sheet-close" aria-label="关闭" @click="closeDetail">×</button>
        </view>
        <DnaStateBlock v-if="detailLoading" state="loading" title="正在加载详情" />
        <view v-else-if="detailError" class="detail-error">
          <text class="detail-error-text">{{ detailError }}</text>
          <DnaButton type="secondary" size="sm" @click="openMessage(detailSource)">重试</DnaButton>
        </view>
        <view v-else-if="detailItem" class="detail-body">
          <view class="detail-meta">
            <text class="detail-context">{{ detailContextLabel }}</text>
            <text class="detail-time">{{ messageTimeText(detailItem.created_at) }}</text>
          </view>
          <text class="detail-title">{{ detailItem.title }}</text>
          <text class="detail-content">{{ detailItem.content }}</text>
          <DnaButton
            v-if="isInternalPath(detailItem.action_path)"
            type="secondary"
            size="md"
            @click="handleDetailAction"
          >查看相关内容</DnaButton>
        </view>
      </view>
    </view>
  </DnaPage>
</template>

<style scoped lang="scss">
.page-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: $spacing-md;
  padding: $spacing-xs 0 $spacing-lg;
}

.page-title-group {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: $spacing-sm;
  min-width: 0;
}

.page-title {
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h1;
  font-weight: $typography-font-weight-normal;
  line-height: 1.35;
}

.child-chip {
  display: flex;
  align-items: center;
  gap: $spacing-sm;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  line-height: 1.4;
  text-align: left;
}

.child-chip-text {
  min-width: 0;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  overflow-wrap: break-word;
}

.child-chip-action {
  flex: none;
  color: $color-identity-dna-sage-deep;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-semibold;
}

.unread-count {
  flex: none;
  padding-bottom: 6rpx;
  color: $color-identity-dna-orange-text;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  font-variant-numeric: tabular-nums;
}

.inbox-rule {
  height: 1rpx;
  background: $color-identity-dna-hair;
}

.filter-block {
  padding: $spacing-lg 0 $spacing-sm;
}

.seg {
  display: flex;
  gap: $spacing-xs;
  padding: $spacing-xs;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-full;
  background: $color-identity-dna-card-soft;
}

.seg-item {
  flex: 1;
  height: 64rpx;
  padding: 0 $spacing-sm;
  border: 0;
  border-radius: $border-radius-full;
  background: transparent;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  line-height: 64rpx;
}

.seg-item.is-active {
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
  font-weight: $typography-font-weight-semibold;
}

.filter-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-sm;
  min-height: 80rpx;
}

.filter-unread {
  min-width: 0;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.inbox-groups {
  display: flex;
  flex-direction: column;
  gap: $spacing-md;
}

.message-group {
  overflow: hidden;
}

.group-title {
  display: block;
  padding: $spacing-sm $spacing-lg $spacing-xs;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-xs;
  line-height: 1.4;
}

.msg-row {
  display: flex;
  align-items: flex-start;
  gap: $spacing-md;
  padding: $spacing-lg;
  border-top: 1rpx solid $color-identity-dna-hair-soft;
  transition: background-color $animation-duration-fast $animation-easing-default;
}

.msg-row--active {
  background: $color-identity-dna-card-soft;
}

.msg-tile {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 80rpx;
  height: 80rpx;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-bone-cool;
}

.msg-tile-glyph {
  color: $color-identity-dna-ink-bone;
  font-family: remixicon;
  font-size: $typography-font-size-3xl;
  line-height: 1;
}

.tone-notice {
  background: $color-identity-dna-sage-pale;
  .msg-tile-glyph { color: $color-identity-dna-sage-deep; }
}

.tone-leave {
  background: $color-identity-dna-marigold-soft;
  .msg-tile-glyph { color: $color-identity-dna-orange-text; }
}

.tone-pickup {
  background: $color-identity-dna-sage-pale;
  .msg-tile-glyph { color: $color-identity-dna-sage-deep; }
}

.tone-growth,
.tone-task {
  background: $color-identity-dna-orange-soft;
  .msg-tile-glyph { color: $color-identity-dna-orange-text; }
}

.tone-system {
  background: $color-identity-dna-bone-cool;
  .msg-tile-glyph { color: $color-identity-dna-ink-bone; }
}

.msg-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 6rpx;
  min-width: 0;
}

.msg-head {
  display: flex;
  align-items: flex-start;
  gap: $spacing-sm;
  min-width: 0;
}

.msg-title {
  flex: 0 1 auto;
  min-width: 0;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.45;
  overflow-wrap: break-word;
}

.context-badge {
  flex: none;
  padding: 2rpx $spacing-xs;
  border-radius: $border-radius-full;
  background: $color-identity-dna-card-soft;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-xs;
  line-height: 1.4;
}

.context-badge.task-state-pending {
  background: $color-semantic-warning-bg;
  color: $color-semantic-warning;
}

.context-badge.task-state-responded {
  background: $color-semantic-info-bg;
  color: $color-semantic-info;
}

.unread-dot {
  flex: none;
  width: 12rpx;
  height: 12rpx;
  margin-top: 14rpx;
  border-radius: $border-radius-full;
  background: $color-identity-dna-orange-text;
}

.msg-summary {
  display: -webkit-box;
  overflow: hidden;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  line-height: 1.65;
  overflow-wrap: break-word;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.msg-meta {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: $spacing-sm;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-xs;
  line-height: 1.4;
}

.msg-time {
  flex: none;
  font-variant-numeric: tabular-nums;
}

.msg-chevron {
  flex: none;
  align-self: center;
  color: $color-identity-dna-ink-soft;
  font-size: $typography-font-size-xl;
  line-height: 1;
}

.msg-row.is-read .msg-title {
  color: $color-identity-dna-ink-bone;
  font-weight: $typography-font-weight-medium;
}

.msg-row.is-read .msg-tile {
  background: $color-identity-dna-card-soft;
}

.list-foot {
  padding: $spacing-lg 0 $spacing-xs;
  text-align: center;
}

.list-foot-text {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-xs;
}

.state-card {
  margin-top: $spacing-lg;
}

.sheet-layer {
  position: fixed;
  inset: 0;
  z-index: 40;
  display: flex;
  align-items: flex-end;
  justify-content: center;
}

.sheet-scrim {
  position: absolute;
  inset: 0;
  background: $color-identity-dna-pine-soft;
}

.sheet {
  position: relative;
  box-sizing: border-box;
  width: 100%;
  max-width: 430px;
  max-height: 82vh;
  overflow-y: auto;
  padding: $spacing-lg $spacing-xl calc($spacing-xl + env(safe-area-inset-bottom));
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-dna-lg $border-radius-dna-lg 0 0;
  background: $color-identity-dna-card;
}

.sheet-handle {
  width: 72rpx;
  height: 8rpx;
  margin: 0 auto $spacing-lg;
  border-radius: $border-radius-full;
  background: $color-identity-dna-hair-strong;
}

.sheet-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
  margin-bottom: $spacing-lg;
}

.sheet-title {
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h2;
  font-weight: $typography-font-weight-normal;
}

.sheet-close {
  width: 64rpx;
  height: 64rpx;
  border-radius: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-xl;
  line-height: 64rpx;
  text-align: center;
}

.child-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
  width: 100%;
  padding: $spacing-lg $spacing-md;
  border: 0;
  border-top: 1rpx solid $color-identity-dna-hair-soft;
  background: transparent;
  text-align: left;
}

.child-option.is-selected {
  background: $color-identity-dna-sage-pale;
}

.child-option-copy {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: $spacing-xs;
  min-width: 0;
}

.child-option-name {
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-md;
}

.child-option-meta {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
}

.option-check {
  color: $color-identity-dna-sage-deep;
  font-size: $typography-font-size-lg;
}

.detail-body {
  display: flex;
  flex-direction: column;
  gap: $spacing-lg;
}

.detail-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-sm;
}

.detail-context,
.detail-time {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
}

.detail-title {
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h2;
  font-weight: $typography-font-weight-normal;
  line-height: 1.45;
}

.detail-content {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-base;
  line-height: 1.8;
  white-space: pre-wrap;
  overflow-wrap: break-word;
}

.detail-error {
  display: flex;
  flex-direction: column;
  gap: $spacing-lg;
  align-items: center;
  padding: $spacing-xl 0;
}

.detail-error-text {
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-base;
  line-height: 1.6;
  text-align: center;
}

@media (prefers-reduced-motion: reduce) {
  .msg-row {
    transition: none;
  }
}
</style>
