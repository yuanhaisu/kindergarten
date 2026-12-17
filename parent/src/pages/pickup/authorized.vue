<script setup>
/**
 * 授权接送人（家长端子页）
 *
 * 导航栏已承担标题，页内不再重复大标题；内容区是「可信名单 + 历史记录」：
 * 安全提示 → 工具行 → 今日接走人横幅 → 人员卡 → 历史记录 → 页脚说明。
 *
 * 有效性 = 未撤销 + 园所已通过 + 未过期 + 允许接走（与后端 designate 的校验保持一致），
 * 四者缺一时按钮置灰并给出具体原因，避免用户点出一个 403。
 * 「编辑」复用 20 页：列表快照经 storage 传给 20，不新增详情接口。
 */
import { computed, ref } from "vue"
import { onShow } from "@dcloudio/uni-app"
import { ensureLogin } from "@/utils/login"
import { resolvePickupStudentId } from "@/utils/pickupStudent"
import { getCurrentStudentId } from "@/utils/currentStudent"
import {
  fetchAllAuthorizedPersons,
  deleteAuthorizedPerson,
  designatePickupPerson,
  fetchDesignatedPerson,
  fetchPickupRecords,
  fetchPickupToday
} from "@/api/parent-pickup"
import {
  authorizedPersonBadge,
  authorizedTypeLabel,
  expiryDateLabel,
  isAuthorizedPersonEffective,
  isAuthorizedPersonExpired
} from "@/utils/pickup.mjs"
import { relationLabel } from "@/utils/relation"
import { groupPickupHistory } from "@/utils/pickupHistory.mjs"
import { cacheAuthorizedPersonSnapshot } from "@/utils/pickup-cache"
import DnaPage from "@/dna/DnaPage.vue"
import DnaCard from "@/dna/DnaCard.vue"
import DnaButton from "@/dna/DnaButton.vue"
import DnaStateBlock from "@/dna/DnaStateBlock.vue"

const ICON = {
  check: "/static/icons/dna/pine/icon-check.svg",
  alert: "/static/icons/dna/muted/icon-error.svg",
  info: "/static/icons/dna/muted/icon-clock.svg"
}

const persons = ref([])
const studentId = ref(null)
const activeTab = ref("people")
const loading = ref(false)
const retrying = ref(false)
const hasLoaded = ref(false)
const loadError = ref("")
// 当前指定的授权人 ID（null = 今日尚未指定/未知）
const designatedId = ref(null)
// 今日指定的服务端状态：none / active / auth_invalid；
// 与 designatedId 分开存，auth_invalid 时不能当成「已指定某人」展示姓名。
const designationState = ref("none")
const designatedName = ref("")
// 指定查询失败：不能折叠成「尚未指定」，否则换人会静默作废旧接送码
const designationError = ref("")
const records = ref([])
const recordsError = ref("")
const recordsLoading = ref(false)
const todayState = ref("")
const todayError = ref("")
let recordsSeq = 0
let loadSeq = 0
let designationVersion = 0
let todayVersion = 0
let loadedStudentId = null
// 指定/删除在途时忽略重复点击，避免并发请求互相覆盖
const actingId = ref(null)
// 详情面板：只存 id，列表刷新后自动跟随最新数据；人被删掉时面板自动关闭
const detailId = ref(null)
const nowMs = ref(Date.now())
const confirmation = ref(null)
let confirmationResolve = null

function permissionTags(person) {
  const tags = []
  if (person.allow_pickup) tags.push({ key: "pickup", label: "可接送" })
  if (person.allow_view_record) tags.push({ key: "record", label: "看记录" })
  if (person.allow_view_status) tags.push({ key: "status", label: "看状态" })
  if (person.allow_growth_view) tags.push({ key: "growth", label: "看成长" })
  return tags
}

function reviewText(person) {
  const label = String(person.review_status_label || "").trim()
  if (Number(person.status) === 0) return "已撤销"
  if (Number(person.review_status) === 2) return label || "已拒绝"
  if (Number(person.review_status) === 1) return label || "已通过"
  return label || "待审核"
}

const cards = computed(() =>
  persons.value.map(p => {
    const badge = authorizedPersonBadge(p, nowMs.value)
    const canEdit = Number(p.status) === 1 && Number(p.review_status) !== 0
    return {
      raw: p,
      id: p.id,
      name: p.name || "未命名",
      initial: String(p.name || "?").trim().slice(0, 1) || "?",
      avatar: p.avatar || "",
      authTypeLabel: authorizedTypeLabel(p),
      relation: relationLabel(p.relation),
      phone: p.phone || "—",
      effective: isAuthorizedPersonEffective(p, nowMs.value),
      badge,
      designated: p.id === designatedId.value,
      perms: permissionTags(p),
      expiryText: p.expire_at ? `有效期至 ${expiryDateLabel(p.expire_at)}` : "长期有效",
      reviewText: reviewText(p),
      canEdit,
      editLabel: Number(p.review_status) === 2 ? "重新提交" : "编辑信息"
    }
  })
)

const designatedCard = computed(() => cards.value.find(c => c.designated) || null)
const designatedDisplayName = computed(
  () => designatedName.value || designatedCard.value?.name || "已指定"
)
const detailCard = computed(() => cards.value.find(c => c.id === detailId.value) || null)
const isFirstLoading = computed(() => loading.value && !hasLoaded.value)
const showError = computed(() => Boolean(loadError.value))
const showEmpty = computed(() => hasLoaded.value && !showError.value && persons.value.length === 0)
const showContent = computed(() => !isFirstLoading.value && !showError.value && !showEmpty.value)
const detailHint = computed(() => {
  const person = detailCard.value?.raw
  if (!person) return ""
  if (Number(person.status) === 0) return "该授权已撤销，如需恢复请删除后重新添加。"
  if (Number(person.review_status) === 0) return "园所审核通过后，才能指定为今日接走人。"
  if (Number(person.review_status) === 2) return "修改信息后重新提交，园所审核通过即可使用。"
  if (isAuthorizedPersonExpired(person, nowMs.value)) return "授权已过期，可编辑有效期后继续使用。"
  return ""
})
const historyGroups = computed(() => groupPickupHistory(records.value))
const canDesignate = computed(
  () => ["not_arrived", "in_park"].includes(todayState.value) &&
    ["none", "active", "auth_invalid"].includes(designationState.value) &&
    !designationError.value
)

function markAvatarError(card) {
  // 加载失败退回头像首字，不触发整页重拉
  card.raw.avatar = ""
}

function isStudentAccessDenied(err) {
  return Number(err?.statusCode) === 403 || [40300, 40301, 40302].includes(Number(err?.code))
}

function clearStudentData(message) {
  // 取消在途刷新，避免旧响应写回或首屏骨架遮住整页错误。
  loadSeq += 1
  loading.value = false
  retrying.value = false
  activeTab.value = "people"
  persons.value = []
  designationState.value = "none"
  designatedId.value = null
  designatedName.value = ""
  designationError.value = ""
  records.value = []
  recordsError.value = ""
  recordsLoading.value = false
  todayState.value = ""
  todayError.value = ""
  detailId.value = null
  loadedStudentId = null
  hasLoaded.value = false
  recordsSeq += 1
  loadError.value = message
}

async function loadRecords(sid, parentSeq = loadSeq) {
  if (!sid) return
  const seq = ++recordsSeq
  recordsLoading.value = true
  recordsError.value = ""
  try {
    const res = await fetchPickupRecords(
      { student_id: sid, page: 1, page_size: 50 },
      { silent: true }
    )
    if (seq !== recordsSeq || parentSeq !== loadSeq || sid !== getCurrentStudentId()) return
    records.value = res?.data?.list || []
  } catch (err) {
    if (seq !== recordsSeq || parentSeq !== loadSeq || sid !== getCurrentStudentId()) return
    console.warn("[pickup-authorized] records failed:", err?.message || err)
    if (isStudentAccessDenied(err)) {
      clearStudentData(err?.message || "当前孩子已失效，请重新选择")
      return
    }
    recordsError.value = "历史记录加载失败"
  } finally {
    if (seq === recordsSeq && parentSeq === loadSeq) recordsLoading.value = false
  }
}

async function loadData() {
  const seq = ++loadSeq
  const designationSeq = designationVersion
  const todaySeq = todayVersion
  const requestedSid = getCurrentStudentId()
  loading.value = true
  loadError.value = ""
  todayError.value = ""
  todayState.value = ""
  designationState.value = ""
  designatedId.value = null
  designatedName.value = ""
  designationError.value = ""
  nowMs.value = Date.now()
  if (loadedStudentId !== requestedSid) {
    activeTab.value = "people"
    persons.value = []
    designationState.value = "none"
    designatedId.value = null
    designatedName.value = ""
    designationError.value = ""
    records.value = []
    recordsError.value = ""
    recordsLoading.value = false
    hasLoaded.value = false
    todayState.value = ""
    detailId.value = null
    recordsSeq += 1
    studentId.value = requestedSid || null
  }
  try {
    await ensureLogin()
    const sid = await resolvePickupStudentId({ validateCurrent: true })
    if (seq !== loadSeq) return
    if (!sid) throw new Error("请先选择孩子")
    if (loadedStudentId !== sid) {
      activeTab.value = "people"
      persons.value = []
      designationState.value = "none"
      designatedId.value = null
      designatedName.value = ""
      designationError.value = ""
      records.value = []
      recordsError.value = ""
      recordsLoading.value = false
      hasLoaded.value = false
      todayState.value = ""
      detailId.value = null
      recordsSeq += 1
    }
    studentId.value = sid
    loadedStudentId = sid
    // 并行拉名单、当前指定与今日状态；指定/状态失败不阻断名单，但必须单独暴露。
    const [all, desigRes, todayRes] = await Promise.all([
      fetchAllAuthorizedPersons(sid, {}, { silent: true }),
      fetchDesignatedPerson(sid, { silent: true }).then(
        res => ({ ok: true, data: res?.data || null }),
        err => {
          if (seq === loadSeq) console.warn("[pickup-authorized] designation failed:", err?.message || err)
          if (isStudentAccessDenied(err)) throw err
          return { ok: false, data: null }
        }
      ),
      fetchPickupToday(sid, { silent: true }).then(
        res => ({ ok: true, data: res?.data || null }),
        err => {
          if (seq === loadSeq) console.warn("[pickup-authorized] today failed:", err?.message || err)
          if (isStudentAccessDenied(err)) throw err
          return { ok: false, data: null }
        }
      )
    ])
    if (seq !== loadSeq || sid !== getCurrentStudentId()) return
    persons.value = Array.isArray(all.list) ? all.list : []
    if (designationSeq === designationVersion) {
      if (desigRes.ok) {
        const data = desigRes.data || {}
        let state = ["none", "active", "auth_invalid"].includes(data.state) ? data.state : ""
        if (state === "active") {
          const activeId = data.authorization_id || data.person?.id
          const activeName = String(data.person?.name || "").trim()
          if (!activeId || !activeName) state = ""
        }
        if (!state) {
          designationError.value = "今日接走人加载失败"
          designationState.value = "none"
          designatedId.value = null
          designatedName.value = ""
        } else {
          designationError.value = ""
          designationState.value = state
          // auth_invalid 说明原指定已失效：不保留姓名/ID，否则横幅会把失效的授权当成有效接走人
          designatedId.value =
            state === "active" ? data.authorization_id || data.person?.id || null : null
          designatedName.value = state === "active" ? String(data.person?.name || "") : ""
        }
      } else {
        designationError.value = "今日接走人加载失败"
        designationState.value = "none"
        designatedId.value = null
        designatedName.value = ""
      }
    }
    if (todaySeq === todayVersion) {
      if (todayRes.ok) {
        const state = String(todayRes.data?.state || "")
        const known = ["not_arrived", "in_park", "picked_up"].includes(state)
        todayState.value = known ? state : ""
        todayError.value = known ? "" : "今日状态加载失败"
      } else {
        todayState.value = ""
        todayError.value = "今日状态加载失败"
      }
    }
    hasLoaded.value = true
    loadRecords(sid, seq)
  } catch (err) {
    if (seq !== loadSeq) return
    console.warn("[pickup-authorized] load failed:", err?.message || err)
    // 当前孩子失效或严格接口拒绝时，旧孩数据必须立即退出页面，不能只 toast。
    clearStudentData(err?.message || "授权接送人加载失败")
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

async function refreshToday() {
  const sid = getCurrentStudentId() || studentId.value
  if (!sid || loading.value) return
  const seq = loadSeq
  const requestVersion = ++todayVersion
  todayError.value = ""
  try {
    const res = await fetchPickupToday(sid, { silent: true })
    if (requestVersion !== todayVersion || seq !== loadSeq || sid !== getCurrentStudentId()) return
    const state = String(res?.data?.state || "")
    if (!["not_arrived", "in_park", "picked_up"].includes(state)) throw new Error("unknown today state")
    todayState.value = state
  } catch (err) {
    if (requestVersion !== todayVersion || seq !== loadSeq || sid !== getCurrentStudentId()) return
    console.warn("[pickup-authorized] today retry failed:", err?.message || err)
    if (isStudentAccessDenied(err)) {
      clearStudentData(err?.message || "当前孩子已失效，请重新选择")
      return
    }
    todayState.value = ""
    todayError.value = "今日状态加载失败"
  }
}

function requestConfirmation(title, content, danger = false) {
  if (confirmationResolve) confirmationResolve(false)
  return new Promise(resolve => {
    confirmationResolve = resolve
    confirmation.value = { title, content, danger, confirmText: danger ? "删除" : "确定" }
  })
}

function resolveConfirmation(confirmed) {
  const resolve = confirmationResolve
  confirmationResolve = null
  confirmation.value = null
  if (resolve) resolve(Boolean(confirmed))
}

function openDetail(card) {
  detailId.value = card.id
}

function closeDetail() {
  detailId.value = null
}

async function handleDesignate(card) {
  if (actingId.value) return
  if (!canDesignate.value) {
    uni.showToast({
      title: todayState.value === "picked_up" ? "今日接送已完成，无需更改" : "今日状态暂不可用，请稍后重试",
      icon: "none"
    })
    return
  }
  const person = card.raw
  if (person.allow_pickup === false) {
    uni.showToast({ title: "暂时不能接走", icon: "none" })
    return
  }
  // 点按仍给出原因，不让用户靠试探猜「为什么按钮是灰的」
  if (Number(person.status) === 0) {
    uni.showToast({ title: "该接送人授权已撤销", icon: "none" })
    return
  }
  if (Number(person.review_status) === 2) {
    uni.showToast({ title: "园所审核未通过，请修改后重新提交", icon: "none" })
    return
  }
  if (Number(person.review_status) !== 1) {
    uni.showToast({ title: "该接送人尚未通过园所审核", icon: "none" })
    return
  }
  if (isAuthorizedPersonExpired(person, nowMs.value)) {
    uni.showToast({ title: "该接送人授权已过期，请先编辑有效期", icon: "none" })
    return
  }
  if (card.designated) return

  // 换人会作废今日已生成的凭证 —— 必须讲清楚
  const tip = designationState.value === "active"
    ? `换为 ${person.name} 后，今日已生成的接送二维码将全部失效，需要重新获取。确定继续？`
    : `确定指定 ${person.name} 为今日接走人吗？`
  const ok = await requestConfirmation("设为今日接走人", tip)
  if (!ok) return

  actingId.value = person.id
  const sid = studentId.value
  const seq = loadSeq
  try {
    let latestToday
    try {
      latestToday = await fetchPickupToday(sid, { silent: true })
    } catch (err) {
      if (seq !== loadSeq || sid !== getCurrentStudentId()) return
      console.warn("[pickup-authorized] preflight today failed:", err?.message || err)
      todayVersion += 1
      if (isStudentAccessDenied(err)) {
        clearStudentData(err?.message || "当前孩子已失效，请重新选择")
        return
      }
      todayState.value = ""
      todayError.value = "今日状态加载失败"
      uni.showToast({ title: "今日状态确认失败，请稍后重试", icon: "none" })
      return
    }
    if (seq !== loadSeq || sid !== getCurrentStudentId()) return
    todayVersion += 1
    const latestState = latestToday?.data?.state
    if (latestState === "picked_up") {
      todayState.value = latestState
      todayError.value = ""
      uni.showToast({ title: "今日接送已完成，无需更改", icon: "none" })
      return
    }
    if (!["not_arrived", "in_park"].includes(latestState)) {
      todayState.value = ""
      todayError.value = "今日状态加载失败"
      uni.showToast({ title: "今日状态暂不可用，请稍后重试", icon: "none" })
      return
    }
    todayState.value = latestState
    todayError.value = ""
    const designateRes = await designatePickupPerson(person.id, sid)
    designationVersion += 1
    if (seq !== loadSeq || sid !== getCurrentStudentId()) {
      await loadData()
      return
    }
    const nextPerson = { ...person, ...(designateRes?.data?.person || {}) }
    persons.value = persons.value.map(item =>
      Number(item.id) === Number(person.id) ? { ...item, ...nextPerson } : item
    )
    designationError.value = ""
    designationState.value = "active"
    designatedId.value = designateRes?.data?.authorization_id || person.id
    designatedName.value = nextPerson.name || person.name || ""
    uni.showToast({ title: `今日接走人：${designatedName.value}`, icon: "success" })
  } catch (err) {
    if (seq !== loadSeq || sid !== getCurrentStudentId()) return
    console.warn("[pickup-authorized] designate failed:", err?.message || err)
    if (Number(err?.code) === 40300) {
      // 40300 同时可能表示孩子访问失效或授权人失效；复核 overview 后再决定。
      try {
        const currentSid = await resolvePickupStudentId({ validateCurrent: true })
        if (seq !== loadSeq || currentSid !== sid || currentSid !== getCurrentStudentId()) return
        designationVersion += 1
        designationError.value = ""
        designationState.value = "auth_invalid"
        designatedId.value = null
        designatedName.value = ""
      } catch (accessErr) {
        if (seq !== loadSeq || sid !== getCurrentStudentId()) return
        console.warn("[pickup-authorized] access recheck failed:", accessErr?.message || accessErr)
        clearStudentData(accessErr?.message || "当前孩子已失效，请重新选择")
      }
      return
    }
    if (isStudentAccessDenied(err)) {
      clearStudentData(err?.message || "当前孩子已失效，请重新选择")
      return
    }
    if (Number(err?.code) === 40900) {
      // 预检后老师已完成接走：服务端终态优先，立即收起指定 CTA。
      todayVersion += 1
      todayState.value = "picked_up"
      todayError.value = ""
      designationError.value = ""
    }
  } finally {
    actingId.value = null
  }
}

async function handleDelete(card) {
  if (actingId.value) return
  const person = card.raw
  const isDesignated = card.designated
  // 删除今日指定的接走人会让已发给门卫的二维码失效，必须提前说明
  const content = `删除 ${person.name} 后，该授权人将从名单移除；若今日已指定该接走人，接送码会失效。确定删除吗？`
  const ok = await requestConfirmation("确认删除", content, true)
  if (!ok) return

  actingId.value = person.id
  const seq = loadSeq
  let sid
  try {
    sid = studentId.value || (await resolvePickupStudentId())
    await deleteAuthorizedPerson(person.id, sid)
    if (isDesignated) designationVersion += 1
    if (seq !== loadSeq || sid !== getCurrentStudentId()) {
      await loadData()
      return
    }
    if (isDesignated) {
      designatedId.value = null
      designationState.value = "none"
      designatedName.value = ""
    }
    if (detailId.value === person.id) closeDetail()
    uni.showToast({ title: "已删除", icon: "success" })
    // 重新拉名单与今日指定；返回接送首页/二维码页时 onShow 会再次刷新
    await loadData()
  } catch (err) {
    if (seq !== loadSeq || (sid && sid !== getCurrentStudentId())) return
    console.warn("[pickup-authorized] delete failed:", err?.message || err)
    if (isStudentAccessDenied(err)) {
      clearStudentData(err?.message || "当前孩子已失效，请重新选择")
    }
  } finally {
    actingId.value = null
  }
}

async function handleRetry() {
  if (loading.value) return
  retrying.value = true
  await loadData()
  retrying.value = false
  if (loadError.value) {
    uni.showToast({ title: "仍无法加载，请稍后再试", icon: "none" })
  } else {
    uni.showToast({ title: "已重新加载", icon: "none" })
  }
}

function switchTab(tab) {
  if (tab !== "people" && tab !== "history") return
  activeTab.value = tab
}

function goBack() {
  uni.navigateBack({
    fail: () => uni.switchTab({ url: "/pages/pickup/index" })
  })
}

function goAdd() {
  uni.navigateTo({ url: "/pages/pickup/authorized-create" })
}

function goEdit(card) {
  // 快照只用于预填；20 页拿不到时会回退到列表按 id 查找
  cacheAuthorizedPersonSnapshot(studentId.value, card.raw)
  uni.navigateTo({ url: `/pages/pickup/authorized-create?mode=edit&id=${card.id}` })
}

// 用 onShow 而非 onLoad：从新增/编辑页返回时要重新拉列表，否则改动看不见。
onShow(() => {
  nowMs.value = Date.now()
  loadData()
})
</script>

<template>
  <DnaPage bottom-space="48rpx" max-width="430px" custom-header>
    <view class="page-head">
      <view class="page-bar">
        <view class="back-button" aria-label="返回接送页" @click="goBack">
          <image class="back-icon" src="/static/icons/dna/icon-chevron-left.svg" mode="aspectFit" />
        </view>
        <text class="page-bar-title">接送</text>
        <view class="page-bar-side" />
      </view>
      <text class="page-title">接送管理</text>
      <text class="page-subtitle">可接送人与历史记录，都在这里</text>
    </view>

    <view class="manage-tabs" role="tablist" aria-label="接送管理">
      <button
        class="manage-tab"
        :class="{ 'is-active': activeTab === 'people' }"
        type="button"
        role="tab"
        :aria-selected="activeTab === 'people'"
        data-tab="people"
        @click="switchTab('people')"
      >可接送人</button>
      <button
        class="manage-tab"
        :class="{ 'is-active': activeTab === 'history' }"
        type="button"
        role="tab"
        :aria-selected="activeTab === 'history'"
        data-tab="history"
        @click="switchTab('history')"
      >历史记录</button>
    </view>

    <view v-if="activeTab === 'people'" class="people-panel">
    <!-- 安全提示：白卡 + 发丝线，正文用骨色次级文字保证可读 -->
    <DnaCard custom-class="safety-card">
      <image class="safety-icon" :src="ICON.info" mode="aspectFit" />
      <view class="safety-copy">
        <text class="safety-title">安全提示</text>
        <text class="safety-text">授权接送人信息仅供门卫核验身份，请确保信息真实有效。</text>
      </view>
    </DnaCard>

    <!-- 工具行：失败态不谎报数量，空态整行隐藏（空态自带添加入口） -->
    <view v-if="!showEmpty" class="toolbar">
      <view v-if="isFirstLoading" class="toolbar-skeleton" />
      <text v-else-if="!showError" class="toolbar-count">{{ cards.length }} 位授权接送人</text>
      <DnaButton type="primary" size="sm" :block="false" pill class="add-button" @click="goAdd">
        添加授权人
      </DnaButton>
    </view>

    <!-- 今日接走人：已接走终态 / 查询失败 / 授权失效 / 已指定 / 未指定 -->
    <view v-if="isFirstLoading" class="banner-skeleton" />
    <template v-else-if="!isFirstLoading && !showError">
      <view v-if="todayState === 'picked_up'" class="banner banner--unassigned">
        <image class="banner-icon" :src="ICON.check" mode="aspectFit" />
        <view class="banner-copy">
          <text class="banner-main">今日接送已完成</text>
          <text class="banner-sub">已接走是终态，不能再更改今日接走人。</text>
        </view>
      </view>
      <view v-else-if="todayError" class="banner banner--unassigned">
        <image class="banner-icon" :src="ICON.alert" mode="aspectFit" />
        <view class="banner-copy">
          <text class="banner-main">今日状态加载失败</text>
          <text class="banner-sub">重试成功后再指定或更换今日接走人</text>
        </view>
        <button type="button" class="banner-action" @click="refreshToday">重试</button>
      </view>
      <view v-else-if="designationError" class="banner banner--unassigned">
        <image class="banner-icon" :src="ICON.alert" mode="aspectFit" />
        <view class="banner-copy">
          <text class="banner-main">今日接走人加载失败</text>
          <text class="banner-sub">当前指定状态未知，重试成功后再指定</text>
        </view>
        <text class="banner-action" @click="loadData">重试</text>
      </view>
      <view v-else-if="!designationState" class="banner banner--unassigned">
        <image class="banner-icon" :src="ICON.info" mode="aspectFit" />
        <view class="banner-copy">
          <text class="banner-main">正在确认今日接走人</text>
          <text class="banner-sub">确认后再指定或更换，避免误作废已生成的接送码</text>
        </view>
      </view>
      <view v-else-if="designationState === 'auth_invalid'" class="banner banner--unassigned">
        <image class="banner-icon" :src="ICON.alert" mode="aspectFit" />
        <view class="banner-copy">
          <text class="banner-main">今日接走人授权已失效</text>
          <text class="banner-sub">请重新指定一位有效授权人，接送码暂不可用</text>
        </view>
      </view>
      <view v-else-if="designationState === 'active'" class="banner banner--assigned">
        <image class="banner-icon" :src="ICON.check" mode="aspectFit" />
        <view class="banner-copy">
          <text class="banner-kicker">今日接走人</text>
          <text class="banner-name">{{ designatedDisplayName }}</text>
        </view>
      </view>
      <view v-else class="banner banner--unassigned">
        <image class="banner-icon" :src="ICON.alert" mode="aspectFit" />
        <view class="banner-copy">
          <text class="banner-main">今日尚未指定接走人</text>
          <text class="banner-sub">指定后才能获取接送二维码</text>
        </view>
      </view>
    </template>

    <!-- 加载：3 张骨架卡 -->
    <view v-if="isFirstLoading" class="roster-skeleton">
      <view v-for="i in 3" :key="i" class="skeleton-card">
        <view class="sk-avatar" />
        <view class="skeleton-body">
          <view class="sk-line sk-line--name" />
          <view class="sk-line sk-line--meta" />
          <view class="skeleton-tags">
            <view class="sk-tag" />
            <view class="sk-tag" />
          </view>
          <view class="skeleton-action">
            <view class="sk-line sk-line--action" />
          </view>
        </view>
      </view>
    </view>

    <!-- 错误：先于空态判定 -->
    <DnaStateBlock
      v-else-if="showError"
      class="pickup-state"
      state="error"
      title="授权接送人加载失败"
      :description="loadError || '网络不太稳定，请稍后再试'"
      :action-text="retrying ? '重试中…' : '重试'"
      @action="handleRetry"
    />

    <!-- 空 -->
    <DnaStateBlock
      v-else-if="showEmpty"
      class="pickup-state"
      state="empty"
      title="还没有添加其他接送人"
      description="添加后，家人可在园门口凭码接走孩子。"
      action-text="添加授权人"
      @action="goAdd"
    />

    <!-- 名单 -->
    <view v-else class="roster">
      <view
        v-for="card in cards"
        :key="card.id"
        class="person-card"
        :class="{ 'is-designated': card.designated }"
        @click="openDetail(card)"
      >
        <view class="person-avatar" :class="{ 'is-designated': card.designated }">
          <image
            v-if="card.avatar"
            class="person-avatar-img"
            :src="card.avatar"
            mode="aspectFill"
            @error="markAvatarError(card)"
          />
          <text v-else>{{ card.initial }}</text>
        </view>
        <view class="person-body">
          <view class="person-name-row">
            <text class="person-name">{{ card.name }}</text>
            <text class="badge badge--type">{{ card.authTypeLabel }}</text>
            <text v-if="card.badge" class="badge" :class="'badge--' + card.badge.tone">{{ card.badge.label }}</text>
            <text v-if="card.designated" class="badge badge--today">今日接走人</text>
          </view>
          <text class="person-meta">{{ card.relation }} · {{ card.authTypeLabel }}</text>
          <text class="person-meta person-phone">{{ card.phone }}</text>
          <text class="person-meta person-meta--expiry" :class="{ 'is-expired': card.badge?.key === 'expired' }">
            {{ card.expiryText }}
          </text>
          <view v-if="card.perms.length" class="permission-tags">
            <text
              v-for="perm in card.perms"
              :key="perm.key"
              class="permission-tag"
              :class="'permission-tag--' + perm.key"
            >{{ perm.label }}</text>
          </view>
          <view class="card-actions">
            <view
              v-if="!card.designated && canDesignate"
              class="designate-button"
              :class="{ 'is-unavailable': !card.effective }"
              @click.stop="handleDesignate(card)"
            >设为今日接走人</view>
            <view class="detail-button" @click.stop="openDetail(card)">详情</view>
          </view>
        </view>
        <image class="person-chevron" src="/static/icons/dna/icon-chevron-right.svg" mode="aspectFit" />
      </view>
    </view>

    <!-- 页脚说明：加载/正常保留，空态与错误态隐藏 -->
    <view v-if="!showEmpty && !showError" class="footer-note">
      <image class="footer-icon" :src="ICON.info" mode="aspectFit" />
      <text class="footer-text">新添加的接送人需园所审核通过，才能指定为今日接走人；临时授权到期后自动失效。</text>
    </view>

    </view>

    <!-- 历史记录：从今日接送页移出，按当前孩子独立加载 -->
    <view v-if="activeTab === 'history'" class="history-section">
      <view class="history-heading">
        <text class="history-title">历史记录</text>
        <text v-if="!showError && !isFirstLoading" class="history-meta">{{ recordsLoading ? "加载中…" : "最近 50 条" }}</text>
      </view>

      <view v-if="showError || recordsError" class="history-error">
        <text class="history-error-copy">{{ loadError || recordsError }}</text>
        <button type="button" class="history-retry" @click="showError ? handleRetry() : loadRecords(studentId)">重试</button>
      </view>
      <view v-else-if="isFirstLoading || recordsLoading" class="history-empty">正在加载历史记录…</view>
      <view v-else-if="historyGroups.length === 0" class="history-empty">暂无接送记录</view>
      <view v-else class="history-list">
        <view v-for="group in historyGroups" :key="group.key" class="history-day">
          <view class="history-day-head">
            <text class="history-day-title">{{ group.label }}</text>
            <text v-if="group.weekday" class="history-day-week">{{ group.weekday }}</text>
          </view>
          <view v-for="row in group.rows" :key="row.id" class="history-row">
            <text class="history-type" :class="row.isOut ? 'history-type--out' : 'history-type--in'">{{ row.typeLabel }}</text>
            <view class="history-person">
              <text class="history-name" :class="{ 'is-missing': row.isOut && !row.name }">{{ row.name || "接送人未记录" }}</text>
              <text v-if="row.relation && row.relation !== row.name" class="history-relation">{{ row.relation }}</text>
            </view>
            <text v-if="row.abnormal" class="history-abnormal">异常</text>
            <text class="history-time">{{ row.time }}</text>
          </view>
        </view>
      </view>
    </view>

    <!-- 详情 / 操作面板 -->
    <view v-if="detailCard" class="sheet-mask" @click="closeDetail">
      <view class="sheet" @click.stop>
        <view class="sheet-head">
          <view class="sheet-avatar">
            <image
              v-if="detailCard.avatar"
              class="person-avatar-img"
              :src="detailCard.avatar"
              mode="aspectFill"
              @error="markAvatarError(detailCard)"
            />
            <text v-else>{{ detailCard.initial }}</text>
          </view>
          <view class="sheet-head-copy">
            <text class="sheet-name">{{ detailCard.name }}</text>
            <text class="sheet-meta">{{ detailCard.relation }}</text>
          </view>
          <image class="sheet-close" src="/static/icons/dna/icon-close.svg" mode="aspectFit" @click="closeDetail" />
        </view>

        <view class="sheet-rows">
          <view class="sheet-row">
            <text class="sheet-label">手机号</text>
            <text class="sheet-value">{{ detailCard.phone }}</text>
          </view>
          <view class="sheet-row">
            <text class="sheet-label">授权类型</text>
            <text class="sheet-value">{{ detailCard.authTypeLabel }}</text>
          </view>
          <view class="sheet-row">
            <text class="sheet-label">有效期</text>
            <text class="sheet-value" :class="{ 'is-expired': detailCard.badge?.key === 'expired' }">
              {{ detailCard.expiryText }}
            </text>
          </view>
          <view class="sheet-row">
            <text class="sheet-label">审核状态</text>
            <text class="sheet-value">{{ detailCard.reviewText }}</text>
          </view>
          <view v-if="detailCard.perms.length" class="sheet-row">
            <text class="sheet-label">已开放权限</text>
            <view class="sheet-tags">
              <text
                v-for="perm in detailCard.perms"
                :key="perm.key"
                class="permission-tag"
                :class="'permission-tag--' + perm.key"
              >{{ perm.label }}</text>
            </view>
          </view>
        </view>

        <text v-if="detailHint" class="sheet-hint">{{ detailHint }}</text>

        <view class="sheet-actions">
          <DnaButton v-if="detailCard.canEdit" type="primary" size="md" pill @click="goEdit(detailCard)">
            {{ detailCard.editLabel }}
          </DnaButton>
          <DnaButton
            type="danger"
            size="md"
            pill
            :disabled="actingId === detailCard.id"
            @click="handleDelete(detailCard)"
          >
            {{ actingId === detailCard.id ? "处理中…" : "删除" }}
          </DnaButton>
        </view>
      </view>
    </view>

    <view v-if="confirmation" class="sheet-mask confirm-mask" @click="resolveConfirmation(false)" @touchmove.stop.prevent>
      <view
        class="sheet confirm-sheet"
        role="dialog"
        aria-modal="true"
        :aria-label="confirmation.title"
        @click.stop
      >
        <view class="confirm-handle" />
        <text class="confirm-title">{{ confirmation.title }}</text>
        <text class="confirm-copy">{{ confirmation.content }}</text>
        <view class="confirm-actions">
          <DnaButton type="secondary" size="md" pill @click="resolveConfirmation(false)">取消</DnaButton>
          <DnaButton
            :type="confirmation.danger ? 'danger' : 'primary'"
            size="md"
            pill
            @click="resolveConfirmation(true)"
          >{{ confirmation.confirmText }}</DnaButton>
        </view>
      </view>
    </view>
  </DnaPage>
</template>

<style scoped lang="scss">
// ============================================================
// 接送管理 · DNA B
// bone 画布、pine 主色、发丝线分层；卡片不用阴影或渐变。
// ============================================================

:deep(.dna-button)::after {
  border: none;
}

.page-head {
  margin-bottom: $spacing-xl;
}

.page-bar {
  display: grid;
  grid-template-columns: $component-input-height minmax(0, 1fr) $component-input-height;
  align-items: center;
  min-height: $component-input-height;
}

.back-button {
  display: flex;
  align-items: center;
  justify-content: center;
  width: $component-input-height;
  height: $component-input-height;
  border-radius: $border-radius-full;

  &:active {
    background: $color-identity-dna-hair-soft;
  }
}

.back-icon {
  width: $typography-font-size-xl;
  height: $typography-font-size-xl;
}

.page-bar-title {
  min-width: 0;
  overflow: hidden;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.page-bar-side {
  width: $component-input-height;
  height: $component-input-height;
}

.page-title {
  display: block;
  margin-top: $spacing-xs;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h1;
  font-weight: $typography-font-weight-normal;
  line-height: 1.35;
}

.page-subtitle {
  display: block;
  margin-top: $spacing-sm;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  line-height: 1.6;
}

.manage-tabs {
  display: flex;
  gap: $spacing-xs;
  margin-bottom: $spacing-lg;
  padding: $spacing-xs;
  border-radius: $border-radius-full;
  background: $color-identity-dna-bone-cool;
}

.manage-tab {
  flex: 1;
  min-height: $component-input-height;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1rpx solid transparent;
  border-radius: $border-radius-full;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1;
}

.manage-tab.is-active {
  border-color: $color-identity-dna-hair;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
}

.people-panel {
  min-width: 0;
}

// ---- 安全提示 ------------------------------------------------
.safety-card {
  display: flex;
  align-items: center;
  gap: 20rpx;
  margin-bottom: $spacing-lg;
  padding: $spacing-lg 28rpx;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $component-card-radius;
  background: $color-identity-dna-card;
}

.safety-icon {
  flex: none;
  width: 40rpx;
  height: 40rpx;
}

.safety-copy {
  min-width: 0;
}

.safety-title {
  display: block;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
}

// 正文不用 hint：门卫核验场景下这行必须可读（设计审查 P2-5）
.safety-text {
  display: block;
  margin-top: 4rpx;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-base;
  line-height: 1.55;
  overflow-wrap: anywhere;
}

// ---- 工具行 --------------------------------------------------
.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-lg;
  min-height: 88rpx;
  margin-bottom: $spacing-lg;
}

.toolbar-count {
  min-width: 0;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
}

.toolbar-skeleton {
  width: 176rpx;
  height: 28rpx;
  flex: none;
  border-radius: $border-radius-full;
  background: $color-identity-dna-bone-cool;
}

.add-button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6rpx;
  height: 88rpx;
  padding: 0 32rpx;
  margin-left: auto;
  border-radius: $border-radius-full;
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  line-height: 1;
}

// ---- 今日接走人横幅 ------------------------------------------
.banner {
  display: flex;
  align-items: center;
  gap: 20rpx;
  margin-bottom: $spacing-lg;
  padding: $spacing-lg 28rpx;
  border-radius: $component-card-radius;
}

.banner--assigned {
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-sage-deep;
}

.banner--unassigned {
  background: $color-identity-dna-orange-soft;
  color: $color-identity-dna-orange;
}

.banner-icon {
  flex: none;
  width: 40rpx;
  height: 40rpx;
}

.banner-copy {
  min-width: 0;
}

.banner-kicker {
  display: block;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
}

.banner-name {
  display: block;
  margin-top: 2rpx;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.banner-main {
  display: block;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.banner-sub {
  display: block;
  margin-top: 2rpx;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.banner-action {
  flex: none;
  min-width: 88rpx;
  min-height: 88rpx;
  margin-left: auto;
  padding: 0 $spacing-sm;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  background: transparent;
  border: 0;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
  text-decoration: underline;
}

.banner-action::after {
  border: none;
}

// ---- 人员卡 --------------------------------------------------
.roster {
  overflow: hidden;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card;
}

.person-card {
  display: grid;
  grid-template-columns: 88rpx minmax(0, 1fr) 32rpx;
  align-items: center;
  gap: $spacing-lg;
  padding: 28rpx 32rpx;
  background: $color-identity-dna-card;
}

.person-card + .person-card {
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.person-card.is-designated {
  outline: 2rpx solid $color-identity-dna-pine;
  outline-offset: -2rpx;
}

.person-chevron {
  width: 32rpx;
  height: 32rpx;
}

.person-avatar {
  width: 80rpx;
  height: 80rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: $border-radius-full;
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-semibold;
  line-height: 1;
  overflow: hidden;
}

.person-avatar.is-designated {
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-pine;
}

.person-avatar-img {
  width: 100%;
  height: 100%;
}

.person-body {
  min-width: 0;
}

.person-name-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4rpx $spacing-sm;
  min-width: 0;
}

.person-name {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 40rpx;
  max-width: 100%;
  padding: 0 $component-badge-padding-x;
  border-radius: $border-radius-md;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-medium;
  line-height: 1;
}

.badge--type {
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-pine-soft;
}

.badge--pending,
.badge--warning {
  background: $color-identity-dna-orange-soft;
  color: $color-identity-dna-pine;
}

.badge--rejected,
.badge--danger {
  background: $color-identity-dna-terracotta-soft;
  color: $color-identity-dna-pine;
}

.badge--revoked,
.badge--expired,
.badge--muted {
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-ink-bone;
}

.badge--today {
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
}

.badge--success {
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-sage-deep;
}

// 关系/脱敏手机号是需要被门卫核对的正文，用 13px 而非 12px（设计审查 P2-5）
.person-meta {
  display: block;
  margin-top: 10rpx;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.person-meta--expiry {
  margin-top: 4rpx;
  font-size: $typography-font-size-sm;
}

.person-phone {
  color: $color-identity-dna-pine-soft;
  font-variant-numeric: tabular-nums;
}

.person-meta--expiry.is-expired {
  color: $color-identity-dna-danger;
}

.permission-tags {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-sm;
  margin-top: $spacing-md;
  min-width: 0;
}

.permission-tag {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 40rpx;
  padding: 0 16rpx;
  border-radius: $border-radius-full;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-medium;
  line-height: 1;
}

.permission-tag--pickup {
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-sage-deep;
}

.permission-tag--record {
  background: $color-identity-dna-blue-soft;
  color: $color-identity-dna-info;
}

.permission-tag--status {
  background: $color-identity-dna-marigold-soft;
  color: $color-identity-dna-pine;
}

.permission-tag--growth {
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-pine-soft;
}

.card-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: $spacing-sm;
  margin-top: $spacing-lg;
  padding-top: $spacing-md;
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.designate-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 88rpx;
  padding: 0 32rpx;
  border: 1rpx solid $color-identity-dna-pine;
  border-radius: $border-radius-full;
  background: transparent;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.35;
}

.designate-button.is-unavailable {
  border-color: transparent;
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-ink-soft;
}

.detail-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 88rpx;
  padding: 0 24rpx;
  border-radius: $border-radius-full;
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.35;
}

// ---- 页脚说明 ------------------------------------------------
.footer-note {
  display: flex;
  align-items: flex-start;
  gap: $spacing-sm;
  margin-top: $spacing-sm;
  padding: 0 4rpx;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  line-height: 1.55;
}

.footer-icon {
  flex: none;
  width: 32rpx;
  height: 32rpx;
  margin-top: 2rpx;
}

.footer-text {
  min-width: 0;
  overflow-wrap: anywhere;
}

// 状态态主操作沿用 DNA 视觉层级，但命中区域至少 44px。
.pickup-state :deep(.dna-button.is-sm) {
  height: 104rpx;
}

// ---- 历史记录 ------------------------------------------------
.history-section {
  margin-top: $spacing-xl;
}

.history-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
  padding: 0 4rpx $spacing-sm;
}

.history-title {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xl;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
}

.history-meta,
.history-empty {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.history-empty {
  padding: $spacing-xl 0;
  text-align: center;
}

.history-list {
  overflow: hidden;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $component-card-radius;
  background: $color-identity-dna-card;
}

.history-day + .history-day {
  border-top: 1rpx solid $color-identity-dna-hair;
}

.history-day-head {
  display: flex;
  align-items: center;
  gap: $spacing-sm;
  min-height: 88rpx;
  padding: $spacing-xs $spacing-lg;
  background: $color-identity-dna-bone-cool;
}

.history-day-title {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
}

.history-day-week {
  padding: 4rpx $spacing-sm;
  border-radius: $border-radius-full;
  background: $color-identity-dna-card;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-xs;
  line-height: 1.4;
}

.history-row {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  min-height: 104rpx;
  padding: $spacing-sm $spacing-lg;
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.history-type {
  flex: none;
  padding: 6rpx $spacing-md;
  border-radius: $border-radius-full;
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-sage-deep;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-medium;
  line-height: 1.2;
}

.history-type--out {
  background: $color-identity-dna-orange-soft;
  color: $color-identity-dna-orange;
}

.history-person {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2rpx;
  min-width: 0;
}

.history-name {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.history-name.is-missing {
  color: $color-identity-dna-danger;
}

.history-relation {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-xs;
  line-height: 1.4;
}

.history-abnormal {
  flex: none;
  padding: 2rpx $spacing-sm;
  border-radius: $border-radius-full;
  background: $color-identity-dna-danger-soft;
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-xs;
  line-height: 1.4;
}

.history-time {
  flex: none;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
}

.history-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
  padding: $spacing-sm $spacing-lg;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $component-card-radius;
  background: $color-identity-dna-card;
}

.history-error-copy {
  min-width: 0;
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.history-retry {
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  flex: none;
  min-width: 128rpx;
  min-height: 88rpx;
  padding: 0 $spacing-lg;
  border: 1rpx solid $color-identity-dna-pine;
  border-radius: $border-radius-full;
  background: transparent;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
}

.history-retry::after {
  border: none;
}

// ---- 详情面板 ------------------------------------------------
.sheet-mask {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 60;
  display: flex;
  align-items: flex-end;
  justify-content: center;
}

.sheet-mask::before {
  content: "";
  position: absolute;
  inset: 0;
  background: $color-identity-dna-pine;
  opacity: 0.55;
}

.sheet {
  position: relative;
  z-index: 1;
  width: 100%;
  max-width: 430px;
  max-height: 82vh;
  padding: $spacing-xl $component-page-padding-x calc($spacing-xl + env(safe-area-inset-bottom));
  border-radius: $border-radius-2xl $border-radius-2xl 0 0;
  background: $color-identity-dna-card;
}

.sheet-head {
  display: flex;
  align-items: center;
  gap: 20rpx;
}

.sheet-avatar {
  flex: none;
  width: 96rpx;
  height: 96rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: $border-radius-full;
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-2xl;
  font-weight: $typography-font-weight-semibold;
  line-height: 1;
  overflow: hidden;
}

.sheet-head-copy {
  flex: 1;
  min-width: 0;
}

.sheet-name {
  display: block;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xl;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.sheet-meta {
  display: block;
  margin-top: 4rpx;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.sheet-close {
  flex: none;
  width: 64rpx;
  height: 64rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  color: $color-identity-dna-ink-soft;
  font-size: 44rpx;
  line-height: 1;
}

.sheet-rows {
  margin-top: $spacing-lg;
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.sheet-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: $spacing-lg;
  padding: 20rpx 0;
  border-bottom: 1rpx solid $color-identity-dna-hair-soft;
}

.sheet-label {
  flex: none;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  line-height: 1.5;
}

.sheet-value {
  flex: 1;
  min-width: 0;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.5;
  text-align: right;
  overflow-wrap: anywhere;
}

.sheet-value.is-expired {
  color: $color-identity-dna-danger;
}

.sheet-tags {
  flex: 1;
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: $spacing-sm;
  min-width: 0;
}

.sheet-hint {
  display: block;
  margin-top: $spacing-lg;
  padding: 20rpx 24rpx;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-sm;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.sheet-actions {
  display: flex;
  gap: $spacing-md;
  margin-top: $spacing-xl;
}

// ---- 底部确认 sheet ------------------------------------------
.confirm-mask {
  z-index: 80;
}

.confirm-handle {
  width: 72rpx;
  height: 8rpx;
  margin: 0 auto $spacing-lg;
  border-radius: $border-radius-full;
  background: $color-identity-dna-hair;
}

.confirm-title {
  display: block;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
  text-align: center;
}

.confirm-copy {
  display: block;
  margin-top: $spacing-md;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-base;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.confirm-actions {
  display: flex;
  gap: $spacing-md;
  margin-top: $spacing-xl;
}

// ---- 骨架 ----------------------------------------------------
.sk-avatar {
  width: 80rpx;
  height: 80rpx;
  border-radius: $border-radius-full;
}

.sk-line {
  background: $color-identity-dna-bone-cool;
  border-radius: $border-radius-full;
}

.banner-skeleton {
  display: flex;
  align-items: center;
  min-height: 108rpx;
  margin-bottom: $spacing-lg;
  padding: $spacing-lg 28rpx;
  border-radius: $component-card-radius;
  background: $color-identity-dna-card;
}

.banner-skeleton::after {
  content: "";
  display: block;
  width: 58%;
  height: 28rpx;
  border-radius: $border-radius-full;
  background: $color-identity-dna-bone-cool;
}

.roster-skeleton {
  display: flex;
  flex-direction: column;
  gap: $spacing-lg;
}

.skeleton-card {
  display: grid;
  grid-template-columns: 80rpx minmax(0, 1fr);
  gap: $spacing-lg;
  padding: 28rpx 32rpx;
  border-radius: $component-card-radius;
  background: $color-identity-dna-card;
}

.skeleton-card .sk-avatar {
  background: $color-identity-dna-bone-cool;
}

.skeleton-body {
  min-width: 0;
}

.sk-line--name {
  width: 116rpx;
  height: 24rpx;
}

.sk-line--meta {
  width: 256rpx;
  height: 20rpx;
  margin-top: $spacing-md;
}

.skeleton-tags {
  display: flex;
  gap: $spacing-sm;
  margin-top: 20rpx;
}

.sk-tag {
  width: 92rpx;
  height: 40rpx;
  border-radius: $border-radius-full;
  background: $color-identity-dna-bone-cool;
}

.skeleton-action {
  display: flex;
  justify-content: flex-end;
  margin-top: $spacing-lg;
  padding-top: $spacing-md;
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.sk-line--action {
  width: 208rpx;
  height: 32rpx;
}

</style>
