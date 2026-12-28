<script setup>
import { computed, ref } from "vue"
import { onLoad, onShow, onUnload, onPullDownRefresh, onShareAppMessage } from "@dcloudio/uni-app"
import { fetchTeacherHomeOverview, fetchTeacherTodos, updateTeacherTodoAction } from "@/api/teacher-home"
import { fetchTeacherClassStudents } from "@/api/teacher-class"
import { fetchTeacherGrowthLogs } from "@/api/teacher-growth"
import { ensureLogin } from "@/utils/login"
import { school } from "@/utils/dedicatedBrand.mjs"
import { canWriteModule, entitlementExpiresAt, entitlementModuleCodes, expiryHintText, hasModule, loadEntitlements, watchModuleBoundary } from "@/utils/entitlements"
import { goTab } from "@/utils/nav"
import { formatClock, formatDateLabel, formatWeekdayShort, shanghaiTodayKey } from "@/utils/time"
import { filterHomeGrowth, homeClassLine, homeFeedSub, homeGrowthCard, homeInviteRow, homeTodoKey, homeTodoSub, mergeHomeTodos } from "@/utils/teacher-home.mjs"
import BottomNav from "@/components/BottomNav.vue"
import PageShell from "@/components/PageShell.vue"

const homeLoading = ref(true)
const homeLoaded = ref(false)
const homeError = ref("")
const feedLoading = ref(true)
const feedLoaded = ref(false)
const feedError = ref("")
const overview = ref({})
const todos = ref([])
const logs = ref([])
const processed = ref({})
const todoPending = ref({})
const feedFilter = ref("today")
const activeSheet = ref("")
const pageQuery = ref({})
let initialSheetOpened = false

const rosterLoading = ref(false)
const rosterLoaded = ref(false)
const rosterError = ref("")
const roster = ref([])

const entVersion = ref(0)
const boundaryWatch = watchModuleBoundary(entitlementModuleCodes, () => {
  entVersion.value += 1
})
const teacherName = computed(() => String(overview.value.teacher_name || "").trim() || "老师")
const teacherInitial = computed(() => Array.from(teacherName.value)[0] || "师")
const className = computed(() => String(overview.value.class_info?.name || overview.value.class_name || "").trim())
const classLine = computed(() => homeClassLine(overview.value))
const businessDate = computed(() => String(overview.value.date || "").slice(0, 10) || shanghaiTodayKey())
const todayLabel = computed(() => `今天 · ${formatDateLabel(businessDate.value)} ${formatWeekdayShort(businessDate.value)}`)
const unreadCount = computed(() => Number(overview.value.unread_notices || 0))

function metricValue(value) {
  if (!homeLoaded.value) return homeLoading.value ? "" : "—"
  if (value === null || value === undefined || value === "") return "—"
  const count = Number(value)
  return Number.isFinite(count) ? count : "—"
}

const presentCount = computed(() => metricValue(overview.value.attendance?.present ?? overview.value.present_count))
const leaveCount = computed(() => metricValue(overview.value.attendance?.leave ?? overview.value.leave_count))

const todoKey = homeTodoKey
const growthWritable = computed(() => {
  entVersion.value
  return canWriteModule("growth")
})
const visibleTodos = computed(() => mergeHomeTodos(todos.value, processed.value)
  .filter(todo => todo.type !== "growth_pending" || growthWritable.value))
const openTodos = computed(() => visibleTodos.value.filter(todo => !processed.value[todoKey(todo)]))
const pendingCount = computed(() => metricValue(openTodos.value.length))
const filteredLogs = computed(() => filterHomeGrowth(logs.value, feedFilter.value, businessDate.value))
const feedCards = computed(() => filteredLogs.value.map(log => homeGrowthCard(log, className.value, businessDate.value)))
const feedSub = computed(() => homeFeedSub({
  loading: feedLoading.value,
  loaded: feedLoaded.value,
  error: feedError.value,
  filter: feedFilter.value,
  count: feedCards.value.length
}))
const todoSheetSub = computed(() => homeTodoSub({
  loading: homeLoading.value,
  loaded: homeLoaded.value,
  error: homeError.value,
  pendingCount: openTodos.value.length
}))
const rosterTitle = school ? "家长绑定情况" : "邀请家长绑定"
const rosterRows = computed(() => roster.value.map(student => {
  const row = homeInviteRow(student)
  return school ? { id:row.id, name:row.name, boundText:row.boundText } : row
}))

const quickActions = [
  { title: "发通知", icon: "\uef94", path: "/pages/notice/create" },
  { title: "接送", icon: "\uec86", path: "/pages/pickup/index" },
  { title: "审批", icon: "\ueca1", path: "/pages/leave/index" },
  { title: "相册", icon: "\uee4b", path: "/pages/album/index", module: "album" }
]

const visibleQuickActions = computed(() => {
  entVersion.value
  return quickActions.filter(action => hasModule(action.module))
})

const showGrowthLink = computed(() => {
  entVersion.value
  return hasModule("growth")
})

const expiryHint = computed(() => {
  entVersion.value
  return expiryHintText(entitlementExpiresAt())
})

const todoLabels = {
  leave_approval: "请假审批",
  notice_unread_remind: "通知未读提醒",
  growth_pending: "成长记录待提交"
}

function todoLabel(todo) {
  return todo.type_name || todoLabels[todo.type] || "待处理事项"
}

function todoActionLabel(action) {
  if (school && action === "share") return "查看回执"
  const labels = { approve: "通过", reject: "驳回", share: "转发提醒", remind: "去提醒", go_record: "去记录" }
  return labels[action] || "处理"
}

function isProcessed(todo) {
  return Boolean(processed.value[todoKey(todo)]?.action)
}

function isTodoPending(todo) {
  return Boolean(todoPending.value[todoKey(todo)])
}

function processedLabel(todo) {
  const action = processed.value[todoKey(todo)]?.action
  if (action === "approve") return "已通过"
  if (action === "reject") return "已驳回"
  return "已处理"
}

async function loadHomeSummary() {
  homeLoading.value = true
  homeError.value = ""
  try {
    const [overviewRes, todosRes] = await Promise.all([
      fetchTeacherHomeOverview(),
      fetchTeacherTodos({ page: 1, page_size: 20 })
    ])
    overview.value = overviewRes.data || {}
    const todoList = todosRes.data?.list ?? todosRes.data
    todos.value = Array.isArray(todoList) ? todoList : []
    homeLoaded.value = true
  } catch (err) {
    console.warn("[home] load summary failed:", err?.message || err)
    homeError.value = err?.message || "首页数据加载失败"
    if (homeLoaded.value) uni.showToast({ title: "刷新失败，请重试", icon: "none" })
  } finally {
    homeLoading.value = false
  }
}

async function loadFeed() {
  if (!hasModule("growth")) {
    logs.value = []
    feedLoaded.value = true
    feedLoading.value = false
    feedError.value = ""
    return
  }
  feedLoading.value = true
  feedError.value = ""
  try {
    const res = await fetchTeacherGrowthLogs({ page: 1, page_size: 20 })
    logs.value = Array.isArray(res.data?.list) ? res.data.list : []
    feedLoaded.value = true
  } catch (err) {
    console.warn("[home] load feed failed:", err?.message || err)
    feedError.value = err?.message || "作品加载失败"
    if (feedLoaded.value) uni.showToast({ title: "作品刷新失败，请重试", icon: "none" })
  } finally {
    feedLoading.value = false
  }
}

async function loadHome() {
  try {
    await ensureLogin()
    await loadEntitlements().finally(() => {
      entVersion.value += 1
      boundaryWatch.restart()
    })
    await Promise.all([loadHomeSummary(), loadFeed()])
  } catch (err) {
    console.warn("[home] load failed:", err?.message || err)
    homeError.value = err?.message || "首页数据加载失败"
    feedError.value = err?.message || "作品加载失败"
    homeLoading.value = false
    feedLoading.value = false
  } finally {
    uni.stopPullDownRefresh()
  }
}

async function loadRoster() {
  if (rosterLoading.value) return
  rosterLoading.value = true
  rosterError.value = ""
  try {
    const res = await fetchTeacherClassStudents({}, { silent: true })
    roster.value = Array.isArray(res.data?.list) ? res.data.list : []
    rosterLoaded.value = true
  } catch (err) {
    console.warn("[home] load roster failed:", err?.message || err)
    rosterError.value = err?.message || "班级名单加载失败"
  } finally {
    rosterLoading.value = false
  }
}

function openSheet(name) {
  activeSheet.value = name
  if (name === "roster") loadRoster()
}

function closeSheet() {
  activeSheet.value = ""
}

function navigateTo(path) {
  goTab(path)
}

function openPath(path) {
  uni.navigateTo({ url: path })
}

async function goRecord() {
  await loadEntitlements(true).finally(() => {
    entVersion.value += 1
    boundaryWatch.restart()
  })
  if (!canWriteModule("growth")) {
    uni.showToast({ title: "成长记录已到期或未开通，暂不可发布", icon: "none" })
    return
  }
  closeSheet()
  openPath("/pages/growth/create?from=02")
}

function goNoticeReceipts(todo) {
  const id = Number(todo.reference_id)
  if (!Number.isSafeInteger(id) || id <= 0) {
    uni.showToast({ title: school ? "请从本园通知列表查看回执" : "该提醒暂无具体通知，可转发到班级群", icon: "none" })
    return
  }
  closeSheet()
  openPath(`/pages/notice/index?id=${id}&tab=unread&from=02`)
}

function askRejectReason() {
  return new Promise(resolve => {
    uni.showModal({
      title: "驳回原因",
      editable: true,
      placeholderText: "请填写驳回原因",
      success(res) {
        resolve(res.confirm ? res.content || "" : "")
      },
      fail() {
        resolve("")
      }
    })
  })
}

async function handleTodoAction(todo, action) {
  if (action === "go_record") {
    goRecord()
    return
  }
  if (action === "remind" || school && action === "share") {
    goNoticeReceipts(todo)
    return
  }
  if (action === "share") return

  const key = todoKey(todo)
  if (todoPending.value[key]) return
  todoPending.value[key] = true
  try {
    let remark = ""
    if (action === "reject") {
      remark = await askRejectReason()
      if (!remark.trim()) {
        uni.showToast({ title: "请填写驳回原因", icon: "none" })
        return
      }
    }

    const res = await updateTeacherTodoAction(todo.reference_id || todo.id, action, remark)
    processed.value[key] = { action, todo }
    uni.showToast({ title: res.data?.message || "处理成功", icon: "none" })
    await loadHomeSummary()
  } catch (err) {
    uni.showToast({ title: err?.message || "处理失败", icon: "none" })
  } finally {
    delete todoPending.value[key]
  }
}

function copyStudentNo(row) {
  if (school || !row.canCopy) return
  uni.setClipboardData({
    data: row.studentNo,
    success() {
      uni.showToast({ title: `已复制 ${row.studentNo}`, icon: "none" })
    },
    fail(err) {
      console.warn("[home] copy student no failed:", err?.message || err)
      uni.showToast({ title: "复制失败，请长按学号手动复制", icon: "none" })
    }
  })
}

function selectFeedFilter(value) {
  feedFilter.value = value
}

onLoad(query => {
  pageQuery.value = query || {}
})

onShow(async () => {
  await loadHome()
  if (!initialSheetOpened) {
    initialSheetOpened = true
    if (pageQuery.value.sheet === "todos" || pageQuery.value.sheet === "roster") {
      openSheet(pageQuery.value.sheet)
    }
  }
})

onPullDownRefresh(loadHome)

onUnload(() => boundaryWatch.stop())

onShareAppMessage(res => {
  if (school) return { title:"本园老师端", path:"/pages/auth/login", imageUrl:school.logo }
  if (res.from === "button") {
    return {
      title: `班级通知 - ${className.value || "本班"}`,
      path: "/pages/notice/index"
    }
  }
  return {
    title: "养成星球",
    path: "/pages/index/index"
  }
})
</script>

<template>
  <PageShell
    bottom-space="220rpx"
    max-width="430px"
    flush-top
    background="var(--color-identity-dna-canvas-light)"
  >
    <view class="home-content" :class="{ 'is-inert': activeSheet }" :aria-hidden="activeSheet ? 'true' : 'false'">
      <header class="home-head">
        <view class="teacher">
          <image v-if="overview.teacher_avatar" class="avatar" :src="overview.teacher_avatar" mode="aspectFill" />
          <view v-else class="avatar avatar--fallback"><text>{{ teacherInitial }}</text></view>
          <view class="teacher-copy">
            <text v-if="school" class="school-name">{{ school.name }}</text>
            <text class="page-title">你好，{{ teacherName }}</text>
            <button class="class-line" @click="navigateTo('/pages/class/index')">
              <text>{{ classLine }}</text>
              <text class="icon chevron">&#xea6e;</text>
            </button>
          </view>
        </view>
        <button class="icon-btn bell" aria-label="消息" @click="navigateTo('/pages/messages/index')">
          <text class="icon">&#xef94;</text>
          <view v-if="unreadCount > 0" class="bell-dot" />
        </button>
      </header>

      <view v-if="expiryHint" class="expiry-banner">
        <text class="expiry-text">{{ expiryHint }}</text>
      </view>

      <button class="today-card" aria-haspopup="dialog" @click="openSheet('todos')">
        <view class="today-top">
          <text>{{ todayLabel }}</text>
          <text class="today-link">查看 <text class="icon">&#xea6e;</text></text>
        </view>
        <view v-if="homeError && !homeLoaded" class="today-error" role="alert">
          <text class="today-error-title">首页数据加载失败</text>
          <text class="today-error-copy">{{ homeError }}，点击查看后重试。</text>
        </view>
        <view v-else class="today-main">
          <view class="today-stat">
            <text v-if="presentCount !== ''" class="today-number">{{ presentCount }}</text>
            <view v-else class="sk sk-number" />
            <text class="today-label">人在园</text>
          </view>
          <view class="today-stat">
            <text v-if="leaveCount !== ''" class="today-number">{{ leaveCount }}</text>
            <view v-else class="sk sk-number" />
            <text class="today-label">人请假</text>
          </view>
          <view class="today-todo">
            <view class="todo-dot" />
            <text>{{ pendingCount === "" ? "待处理" : `${pendingCount} 件待处理` }}</text>
          </view>
        </view>
      </button>

      <view class="quick-row" aria-label="常用功能">
        <button
          v-for="action in visibleQuickActions"
          :key="action.title"
          class="quick"
          @click="openPath(action.path)"
        >
          <text class="icon quick-icon">{{ action.icon }}</text>
          <text>{{ action.title }}</text>
        </button>
      </view>

      <nav class="more-row" aria-label="更多模块">
        <text class="more-link more-label" role="button" aria-label="全部功能" @click="openPath('/pages/more/index')">更多 ›</text>
        <text v-if="showGrowthLink" class="more-link" @click="openPath('/pages/growth/index?from=02')">成长记录</text>
        <text class="more-link" @click="openPath('/pages/notice/index?from=02')">全部通知</text>
        <text class="more-link" @click="openPath('/pages/tasks/index?from=02')">亲子任务</text>
        <button v-if="!activeSheet" class="fab" :class="{ 'is-disabled': !growthWritable }" aria-label="写成长记录" :aria-disabled="!growthWritable" @click="goRecord">
          <text class="icon">&#xeb31;</text>
        </button>
      </nav>

      <button class="invite-card" aria-haspopup="dialog" @click="openSheet('roster')">
        <view class="invite-icon"><text class="icon">&#xee0f;</text></view>
        <view class="invite-copy">
          <text class="invite-title">{{ rosterTitle }}</text>
          <text class="invite-desc">{{ school ? "查看本班孩子的家长绑定人数" : "查看本班孩子的学号，邀请家长绑定" }}</text>
        </view>
        <text class="invite-cta">查看名单</text>
      </button>

      <section v-if="showGrowthLink" class="feed" aria-labelledby="feed-title">
        <view class="feed-head">
          <view>
            <text id="feed-title" class="feed-title">班级作品</text>
            <text class="feed-sub">{{ feedSub }}</text>
          </view>
          <button class="link-btn" @click="openPath('/pages/growth/index?from=02')">全部 <text class="icon">&#xea6e;</text></button>
        </view>

        <view class="chips feed-filter" role="tablist" aria-label="时间范围">
          <button
            class="chip"
            :class="{ 'is-on': feedFilter === 'today' }"
            role="tab"
            :aria-selected="feedFilter === 'today'"
            @click="selectFeedFilter('today')"
          >今天</button>
          <button
            class="chip"
            :class="{ 'is-on': feedFilter === 'week' }"
            role="tab"
            :aria-selected="feedFilter === 'week'"
            @click="selectFeedFilter('week')"
          >本周</button>
        </view>

        <view v-if="feedLoading && !feedLoaded" class="feed-list">
          <view v-for="item in 2" :key="item" class="post card post--skeleton">
            <view class="sk sk-avatar" />
            <view class="sk sk-line" />
            <view class="sk sk-media" />
            <view class="sk sk-line sk-line--short" />
          </view>
        </view>

        <view v-else-if="feedError && !feedLoaded" class="feed-state card" role="alert">
          <view class="state-icon state-icon--error"><text class="icon">&#xeca1;</text></view>
          <text class="state-title">作品加载失败</text>
          <text class="state-copy">{{ feedError }}</text>
          <button class="state-btn" @click="loadFeed">重试</button>
        </view>

        <view v-else-if="feedCards.length === 0" class="feed-state card">
          <view class="state-icon"><text class="icon">&#xee4b;</text></view>
          <text class="state-title">{{ feedFilter === "week" ? "本周还没有作品" : "今天还没有作品" }}</text>
          <text class="state-copy">记录孩子的瞬间，家长就能在这里看到。</text>
          <button class="state-btn" :class="{ 'is-disabled': !growthWritable }" :aria-disabled="!growthWritable" @click="goRecord">写第一条记录</button>
        </view>

        <view v-else class="feed-list">
          <view
            v-for="card in feedCards"
            :key="card.id"
            class="post card"
            role="button"
            @click="openPath(`/pages/growth/detail?id=${card.id}`)"
          >
            <view class="post-head">
              <view class="child-avatar"><text>{{ card.title.slice(0, 1) }}</text></view>
              <view class="post-who">
                <text class="child-name">{{ card.title }}</text>
                <text class="post-meta">{{ card.meta }}</text>
              </view>
            </view>
            <view v-if="card.media.length" class="post-media" :class="{ 'post-media--multi': card.media.length > 1 }">
              <image
                v-for="(media, index) in card.media.slice(0, 2)"
                :key="`${card.id}-${index}`"
                class="post-image"
                :src="media.thumb_url"
                mode="aspectFill"
              />
            </view>
            <text class="post-caption">{{ card.content }}</text>
            <view class="post-foot">
              <text class="post-tag"><view class="tag-dot" />{{ card.tag }}</text>
              <text class="post-comments">{{ card.commentsText }}</text>
            </view>
          </view>
        </view>
        <text v-if="feedFilter === 'week' && feedCards.length" class="feed-footnote">仅统计已加载的最新 20 条作品</text>
      </section>
    </view>

    <view v-if="activeSheet" class="sheet-layer">
      <view class="sheet-scrim" @click="closeSheet" />
      <view
        class="sheet-panel"
        role="dialog"
        aria-modal="true"
        :aria-label="activeSheet === 'todos' ? '今日待处理' : rosterTitle"
        @click.stop
      >
        <view class="sheet-grip" />
        <view class="sheet-head">
          <view class="sheet-copy">
            <text class="sheet-title">{{ activeSheet === "todos" ? "今日待处理" : rosterTitle }}</text>
            <text class="sheet-sub">
              {{ activeSheet === "todos" ? todoSheetSub : school ? "家长请从本园家长端登录，使用园方核实过的手机号绑定。" : "复制孩子的学号发给家长，家长在绑定页输入学号即可。" }}
            </text>
          </view>
          <button class="icon-btn sheet-close" aria-label="关闭" @click="closeSheet"><text class="icon">&#xeb99;</text></button>
        </view>

        <scroll-view scroll-y class="sheet-body">
          <template v-if="activeSheet === 'todos'">
            <view v-if="homeLoading && !homeLoaded" class="sheet-loading">
              <view v-for="item in 3" :key="item" class="sk sk-todo" />
            </view>
            <view v-else-if="homeError && !homeLoaded" class="sheet-state" role="alert">
              <view class="state-icon state-icon--error"><text class="icon">&#xeca1;</text></view>
              <text class="state-title">待处理事项加载失败</text>
              <text class="state-copy">{{ homeError }}</text>
              <button class="state-btn" @click="loadHomeSummary">重试</button>
            </view>
            <view v-else-if="visibleTodos.length === 0" class="sheet-state">
              <view class="state-icon"><text class="icon">&#xeb7b;</text></view>
              <text class="state-title">今天没有待处理事项</text>
              <text class="state-copy">可以轻松安排接下来的工作。</text>
            </view>
            <view v-else class="todo-list">
              <view v-for="todo in visibleTodos" :key="todoKey(todo)" class="todo-item">
                <view class="todo-top">
                  <text class="todo-tag">{{ todoLabel(todo) }}</text>
                  <text v-if="todo.created_at" class="todo-time">{{ formatClock(todo.created_at) }}</text>
                </view>
                <text class="todo-title">{{ todo.title || "待处理事项" }}</text>
                <text class="todo-desc">{{ todo.description || todo.content || "请及时处理班级事务" }}</text>
                <view v-if="isProcessed(todo)" class="todo-result" role="status">{{ processedLabel(todo) }}</view>
                <view v-else class="todo-actions">
                  <template v-for="action in todo.actions || []" :key="action">
                    <button
                      v-if="action === 'share' && !school"
                      class="todo-btn"
                      open-type="share"
                      :disabled="isTodoPending(todo)"
                    >{{ isTodoPending(todo) ? "处理中…" : todoActionLabel(action) }}</button>
                    <button
                      v-else
                      class="todo-btn"
                      :class="{ 'todo-btn--primary': action === 'approve', 'todo-btn--danger': action === 'reject' }"
                      :disabled="isTodoPending(todo)"
                      @click="handleTodoAction(todo, action)"
                    >{{ isTodoPending(todo) ? "处理中…" : todoActionLabel(action) }}</button>
                  </template>
                </view>
              </view>
            </view>
            <text class="sheet-glossary">待处理 = 今天要处理的事项；未读 = 家长还没打开通知；待确认 = 家长已读但没点确认。</text>
          </template>

          <template v-else>
            <view v-if="rosterLoading" class="sheet-loading">
              <view v-for="item in 4" :key="item" class="sk sk-roster" />
            </view>
            <view v-else-if="rosterError" class="sheet-state" role="alert">
              <view class="state-icon state-icon--error"><text class="icon">&#xeca1;</text></view>
              <text class="state-title">班级名单加载失败</text>
              <text class="state-copy">{{ rosterError }}</text>
              <button class="state-btn" @click="loadRoster">重试</button>
            </view>
            <view v-else-if="rosterLoaded && rosterRows.length === 0" class="sheet-state">
              <view class="state-icon"><text class="icon">&#xee0f;</text></view>
              <text class="state-title">本班暂无在读学生</text>
              <text class="state-copy">{{ school ? "学生名单更新后，可在这里查看绑定情况。" : "学生名单更新后，可在这里复制学号邀请家长绑定。" }}</text>
            </view>
            <view v-else class="roster-list">
              <view v-for="row in rosterRows" :key="row.id" class="roster-item">
                <view class="roster-main">
                  <view class="roster-name-row">
                    <text class="roster-name">{{ row.name }}</text>
                    <text v-if="!school" class="roster-no">{{ row.studentNo || "学号暂不可用" }}</text>
                  </view>
                  <text class="roster-bound">{{ school ? row.boundText : row.boundText + " · " + row.primaryText }}</text>
                </view>
                <button
                  v-if="!school"
                  class="copy-btn"
                  :disabled="!row.canCopy"
                  @click="copyStudentNo(row)"
                >{{ row.canCopy ? "复制学号" : "暂不可复制" }}</button>
              </view>
            </view>
            <text class="sheet-glossary">家长绑定后，就能看到这个孩子的成长记录。</text>
          </template>
        </scroll-view>
      </view>
    </view>

    <template #bottom>
      <view :class="{ 'is-inert': activeSheet }" :aria-hidden="activeSheet ? 'true' : 'false'">
        <BottomNav :active="0" />
      </view>
    </template>
  </PageShell>
</template>

<style scoped lang="scss">
.home-content {
  padding: $spacing-md 0 $spacing-3xl;
}

.home-content.is-inert,
.is-inert {
  pointer-events: none;
}

.home-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: $spacing-md;
  padding: $spacing-xs 0 $spacing-lg;
}

.teacher {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  min-width: 0;
}

.avatar {
  flex: none;
  width: $component-avatar-sm;
  height: $component-avatar-sm;
  border: 1rpx solid $color-identity-dna-hair-strong;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-marigold-soft;
}

.avatar--fallback {
  display: flex;
  align-items: center;
  justify-content: center;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-xl;
}

.teacher-copy {
  min-width: 0;
}

.school-name {
  display: block;
  margin-bottom: $spacing-xs;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-caption;
  line-height: 1.45;
  word-break: break-all;
}

.page-title {
  display: block;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h2;
  font-weight: $typography-font-weight-normal;
  line-height: 1.25;
}

.class-line {
  display: inline-flex;
  align-items: center;
  gap: $spacing-xs;
  margin-top: $spacing-xs;
  padding: $spacing-xs 0;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  line-height: 1.4;
}

.chevron {
  font-size: $typography-font-size-caption;
}

.icon {
  font-family: remixicon;
  font-style: normal;
  line-height: 1;
}

.icon-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: $component-avatar-sm;
  height: $component-avatar-sm;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xl;
}

.bell {
  position: relative;
  flex: none;
}

.bell-dot {
  position: absolute;
  top: $spacing-sm;
  right: $spacing-sm;
  width: $spacing-xs;
  height: $spacing-xs;
  border: 2rpx solid var(--color-identity-dna-canvas-light);
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-orange;
}

.expiry-banner {
  margin-bottom: $spacing-lg;
  padding: $spacing-sm $spacing-md;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-marigold-soft;
}

.expiry-text {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.today-card {
  font-size: calc($typography-font-size-2xl / 2rpx * 1px);
  display: block;
  width: 100%;
  margin-bottom: $spacing-lg;
  padding: $spacing-lg;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
  text-align: left;
}

.today-top,
.today-main,
.today-stat,
.today-link,
.today-todo {
  display: flex;
  align-items: center;
}

.today-top {
  justify-content: space-between;
  color: $color-identity-dna-sage-soft;
  font-size: $typography-font-size-caption;
}

.today-link {
  gap: $spacing-xs;
}

.today-main {
  align-items: baseline;
  gap: $spacing-lg;
  margin-top: $spacing-md;
}

.today-error {
  display: grid;
  gap: $spacing-xs;
  margin-top: $spacing-md;
}

.today-error-title {
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
}

.today-error-copy {
  color: $color-identity-dna-sage-soft;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.today-stat {
  gap: $spacing-xs;
}

.today-number {
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h2;
  line-height: 1;
}

.today-label {
  color: $color-identity-dna-sage-soft;
  font-size: $typography-font-size-sm;
}

.today-todo {
  gap: $spacing-xs;
  margin-left: auto;
  padding: $spacing-xs $spacing-md;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-marigold-soft;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-semibold;
}

.todo-dot,
.tag-dot {
  width: $spacing-xs;
  height: $spacing-xs;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-terracotta;
}

.quick-row {
  display: flex;
  gap: $spacing-md;
  margin-bottom: $spacing-lg;
}

.quick {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: $spacing-xs;
  min-width: 0;
  min-height: $component-input-height;
  padding: 0 $spacing-xs;
  white-space: nowrap;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-card;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
}

.quick-icon {
  color: $color-identity-dna-ink-soft;
  font-size: $typography-font-size-base;
}

.more-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: $spacing-lg;
  margin: -$spacing-xs 0 $spacing-lg;
  padding: 0 $spacing-xs;
  font-size: $typography-font-size-caption;
}

.more-row .more-label {
  font-weight: $typography-font-weight-semibold;
  color: $color-identity-dna-pine;
}

.more-link {
  padding: $spacing-sm 0;
  border-bottom: 1rpx solid $color-identity-dna-hair;
  color: $color-identity-dna-ink-mid;
}

.invite-card {
  font-size: calc($typography-font-size-2xl / 2rpx * 1px);
  display: flex;
  align-items: center;
  gap: $spacing-md;
  width: 100%;
  margin-bottom: $spacing-xl;
  padding: $spacing-lg;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
  text-align: left;
}

.invite-icon {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: $component-avatar-sm;
  height: $component-avatar-sm;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-bone-cool;
  font-size: $typography-font-size-xl;
}

.invite-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: $spacing-xs;
}

.invite-title {
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
}

.invite-desc,
.invite-cta {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  line-height: 1.45;
}

.invite-cta {
  flex: none;
  color: $color-identity-dna-pine;
  font-weight: $typography-font-weight-semibold;
}

.feed-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: $spacing-md;
}

.feed-title {
  display: block;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xl;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.3;
}

.feed-sub {
  display: block;
  margin-top: $spacing-xs;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
}

.link-btn {
  display: inline-flex;
  align-items: center;
  gap: $spacing-xs;
  min-height: $component-input-height;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-semibold;
}

.chips {
  display: flex;
  gap: $spacing-md;
}

.feed-filter {
  margin: $spacing-md 0;
}

.chip {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: $component-input-height;
  padding: 0 $spacing-xl;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-card;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
}

.chip.is-on {
  border-color: $color-identity-dna-sage-soft;
  background: $color-identity-dna-sage-soft;
  color: $color-identity-dna-pine;
}

.feed-list {
  display: grid;
  gap: $spacing-lg;
}

.card {
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card;
}

.post {
  overflow: hidden;
}

.post-head {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  padding: $spacing-lg $spacing-lg $spacing-md;
}

.child-avatar {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: $component-avatar-sm;
  height: $component-avatar-sm;
  border: 2rpx solid $color-identity-dna-sage-deep;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-marigold-soft;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-lg;
}

.post-who {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: $spacing-xs;
}

.child-name {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
}

.post-meta {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
}

.post-media {
  display: grid;
  grid-template-columns: 1fr;
  gap: 2rpx;
  height: 352rpx; /* 批准原型的单图比例；非通用间距 token */
  overflow: hidden;
  background: $color-identity-dna-bone-cool;
}

.post-media--multi {
  grid-template-columns: 1fr 1fr;
  height: 240rpx; /* 批准原型的双图比例；非通用间距 token */
}

.post-image {
  width: 100%;
  height: 100%;
}

.post-caption {
  display: block;
  padding: $spacing-md $spacing-lg 0;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
  line-height: 1.6;
}

.post-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
  padding: $spacing-md $spacing-lg $spacing-lg;
}

.post-tag {
  display: inline-flex;
  align-items: center;
  gap: $spacing-xs;
  color: $color-identity-dna-sage-deep;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-medium;
}

.tag-dot {
  background: $color-identity-dna-sage-deep;
}

.post-comments {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
}

.feed-footnote {
  display: block;
  margin-top: $spacing-md;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  text-align: center;
}

.feed-state,
.sheet-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: $spacing-md;
  padding: $spacing-3xl $spacing-xl;
  text-align: center;
}

.state-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: $component-avatar-lg;
  height: $component-avatar-lg;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-ink-soft;
  font-size: $typography-font-size-2xl;
}

.state-icon--error {
  background: $color-identity-dna-danger-soft;
  color: $color-identity-dna-danger;
}

.state-title {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-semibold;
}

.state-copy {
  max-width: 28em;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-base;
  line-height: 1.6;
}

.state-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: $component-input-height;
  padding: 0 $spacing-xl;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
}

.fab {
  flex: none;
  margin-left: auto;
  display: flex;
  align-items: center;
  justify-content: center;
  width: $component-input-height;
  height: $component-input-height;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-2xl;
}

.state-btn.is-disabled,
.fab.is-disabled {
  opacity: 0.55;
}

.sheet-layer {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: flex-end;
  justify-content: center;
}

.sheet-scrim {
  position: absolute;
  inset: 0;
  background: $color-identity-dna-pine;
  opacity: 0.32;
}

.sheet-panel {
  position: relative;
  width: 100%;
  max-width: 430px;
  max-height: 82vh;
  display: flex;
  flex-direction: column;
  padding: $spacing-md $spacing-xl calc($spacing-xl + env(safe-area-inset-bottom));
  border-radius: $border-radius-dna-lg $border-radius-dna-lg 0 0;
  background: $color-identity-dna-card;
}

.sheet-grip {
  width: 64rpx;
  height: $spacing-xs;
  margin: 0 auto $spacing-lg;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-hair-strong;
}

.sheet-head {
  display: flex;
  align-items: flex-start;
  gap: $spacing-md;
  margin-bottom: $spacing-lg;
}

.sheet-copy {
  flex: 1;
  min-width: 0;
}

.sheet-title {
  display: block;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h2;
  font-weight: $typography-font-weight-normal;
}

.sheet-sub {
  display: block;
  margin-top: $spacing-xs;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.sheet-close {
  flex: none;
  width: $component-avatar-sm;
  height: $component-avatar-sm;
}

.sheet-body {
  max-height: 62vh;
}

.sheet-loading,
.todo-list,
.roster-list {
  display: grid;
  gap: $spacing-md;
}

.todo-item {
  display: grid;
  gap: $spacing-sm;
  padding: $spacing-lg;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-bone-cool;
}

.todo-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
}

.todo-tag {
  padding: $spacing-xs $spacing-md;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-marigold-soft;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-semibold;
}

.todo-time {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  font-variant-numeric: tabular-nums;
}

.todo-title {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.45;
}

.todo-desc {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
  line-height: 1.55;
}

.todo-actions {
  display: flex;
  gap: $spacing-md;
  margin-top: $spacing-xs;
}

.todo-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: $component-input-height;
  padding: 0 $spacing-xl;
  border: 1rpx solid $color-identity-dna-hair-strong;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-card;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-semibold;
}

.todo-btn:disabled {
  opacity: 0.55;
}

.todo-btn--primary {
  border-color: $color-identity-dna-pine;
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
}

.todo-btn--danger {
  border-color: $color-identity-dna-terracotta;
  background: $color-identity-dna-terracotta;
  color: $color-identity-dna-bone;
}

.todo-result {
  justify-self: start;
  padding: $spacing-sm $spacing-md;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-sage-soft;
  color: $color-identity-dna-sage-deep;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-semibold;
}

.sheet-glossary {
  display: block;
  margin-top: $spacing-lg;
  padding-top: $spacing-md;
  border-top: 1rpx dashed $color-identity-dna-hair;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  line-height: 1.6;
}

.roster-item {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  padding: $spacing-lg 0;
  border-bottom: 1rpx solid $color-identity-dna-hair;
}

.roster-main {
  flex: 1;
  min-width: 0;
}

.roster-name-row {
  display: flex;
  align-items: center;
  gap: $spacing-md;
}

.roster-name {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
}

.roster-no {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  font-variant-numeric: tabular-nums;
}

.roster-bound {
  display: block;
  margin-top: $spacing-xs;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
}

.copy-btn {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  margin: 0;
  line-height: 1.4;
  min-height: $component-input-height;
  padding: 0 $spacing-lg;
  border: 1rpx solid $color-identity-dna-hair-strong;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-semibold;
}

.copy-btn:disabled {
  opacity: 0.45;
}

.sk {
  display: block;
  border-radius: $border-radius-md;
  background: $color-identity-dna-skeleton;
  opacity: 0.55;
  animation: skPulse 1.6s $animation-easing-default infinite;
}

.sk-number {
  width: 64rpx;
  height: 48rpx;
}

.sk-avatar {
  width: $component-avatar-sm;
  height: $component-avatar-sm;
  border-radius: calc($border-radius-full / 2rpx * 1px);
}

.sk-line {
  width: 78%;
  height: $spacing-lg;
}

.sk-line--short {
  width: 46%;
}

.sk-media {
  height: 352rpx;
}

.sk-todo {
  height: 160rpx;
}

.sk-roster {
  height: 112rpx;
}

.post--skeleton {
  display: grid;
  gap: $spacing-md;
  padding: $spacing-lg;
}

@keyframes skPulse {
  0%, 100% { opacity: 0.55; }
  50% { opacity: 0.28; }
}

@media (prefers-reduced-motion: reduce) {
  .sk {
    animation: none;
  }
}

</style>
