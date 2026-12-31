<template>
  <div class="space-y-6">
    <!-- 统计卡片行 -->
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <StatCard
        title="总学生数"
        :value="stats.totalStudents"
        :icon="UserFilled"
        icon-bg="bg-blue-50"
        icon-color="#3B82F6"
      />
      <StatCard
        title="今日出勤"
        :value="stats.todayAttendance"
        :icon="Tickets"
        icon-bg="bg-emerald-50"
        icon-color="#10B981"
        :trend="stats.attendanceRate"
        trend-direction="flat"
        trend-label="今日出勤率"
      />
      <StatCard
        v-if="canVisit('/notices')"
        title="本月通知已读率"
        :value="noticeRate"
        :icon="Document"
        icon-bg="bg-violet-50"
        icon-color="#8B5CF6"
      />
      <StatCard
        v-if="canVisit('/tasks')"
        title="本月任务待回应"
        :value="pendingTasks"
        :icon="List"
        icon-bg="bg-amber-50"
        icon-color="#F59E0B"
      />
    </div>

    <!-- 图表行：出勤趋势 + 请假原因分布 -->
    <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <!-- 出勤趋势图 -->
      <el-card :class="canVisit('/leaves') ? 'lg:col-span-2' : 'lg:col-span-3'" shadow="never">
        <template #header>
          <div class="flex items-center justify-between">
            <span class="text-base font-semibold text-slate-800">出勤趋势</span>
            <div class="flex gap-1">
              <el-button
                :type="trendPeriod === '7d' ? 'primary' : 'default'"
                size="small"
                @click="switchTrendPeriod('7d')"
              >
                周
              </el-button>
              <el-button
                :type="trendPeriod === '30d' ? 'primary' : 'default'"
                size="small"
                @click="switchTrendPeriod('30d')"
              >
                月
              </el-button>
            </div>
          </div>
        </template>
        <AttendanceTrendChart :data="trendData" />
      </el-card>

      <!-- 请假原因分布 -->
      <el-card v-if="canVisit('/leaves')" shadow="never">
        <template #header>
          <span class="text-base font-semibold text-slate-800">请假原因分布</span>
          <p class="mt-1 text-xs text-slate-500">近 30 天 · 按已批准请假单的开始日统计</p>
        </template>
        <div v-if="leaveStatus !== 'ready'" class="flex h-60 items-center justify-center text-sm text-slate-500" role="status">
          <span v-if="leaveStatus === 'loading'">加载中…</span>
          <el-button v-else text type="primary" @click="loadLeaveReasons">加载失败，点击重试</el-button>
        </div>
        <LeaveReasonPieChart v-else :data="leaveReasons" :total="leaveTotal" />
      </el-card>
    </div>

    <!-- 底部行：班级活跃度 + 待办事项 -->
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <!-- 班级活跃度排名 -->
      <el-card shadow="never">
        <template #header>
          <div class="flex items-center justify-between">
            <span class="text-base font-semibold text-slate-800">班级活跃度排名</span>
            <el-button size="small" text type="primary" @click="router.push('/classes')">查看全部</el-button>
          </div>
        </template>
        <ClassRankingTable :list="classActivity" />
      </el-card>

      <!-- 待办事项 -->
      <el-card shadow="never">
        <template #header>
          <div class="flex items-center justify-between">
            <span class="text-base font-semibold text-slate-800">待办事项</span>
            <el-tag v-if="pendingCount" size="small" type="danger" round>{{ pendingCount }} 条待处理</el-tag>
          </div>
        </template>
        <TodoList v-if="pendingCount" :items="visibleTodos" />
        <p v-else class="text-sm text-slate-500">{{ today ? '暂无待办事项' : '暂无统计' }}</p>
        <div v-if="activity.length" class="mt-4 border-t border-slate-100 pt-3">
          <h3 class="text-sm font-medium text-slate-700">今日动态</h3>
          <div class="mt-1 flex flex-wrap gap-x-4">
            <button
              v-for="item in activity"
              :key="item.path"
              type="button"
              class="py-2 text-sm text-blue-600 hover:underline"
              @click="router.push(item.path)"
            >{{ item.label }} {{ item.count }} {{ item.unit }}</button>
          </div>
        </div>
      </el-card>
    </div>
  </div>
</template>

<script setup lang="ts">
import { Document, List, Tickets, UserFilled } from '@element-plus/icons-vue'
import { getTaskPendingCount } from '~/api/tasks'
import { dashboardStats } from '~/utils/dashboardStats'
import { matchMenuByPath } from '~/constants/menus'
import type {
  AttendanceTrendPoint,
  ClassActivityItem,
  DashboardOverview,
  LeaveReasonItem,
  TodoItem,
} from '~/types/api'
import {
  getAttendanceTrend,
  getClassActivity,
  getClassRanking,
  getDashboardOverview,
  getLeaveReasons,
  getNoticeReadRate,
} from '~/api/dashboard'

const router = useRouter()
const perm = usePermissionStore()

const today = ref<DashboardOverview['today']>()

function canVisit(path: string) {
  const entry = matchMenuByPath(path)
  return !entry?.permission || perm.can(entry.permission)
}

const activity = computed(() => [
  { label: '新增通知', count: today.value?.new_notices, unit: '条', path: '/notices' },
  { label: '成长记录', count: today.value?.growth_logs, unit: '条', path: '/growth' },
  { label: '新增亲子任务', count: today.value?.new_tasks, unit: '个', path: '/tasks' },
].filter(item => (item.count ?? 0) > 0 && canVisit(item.path)))

const pendingCount = computed(() => canVisit('/leaves') ? today.value?.pending_leaves ?? 0 : 0)
const visibleTodos = computed<TodoItem[]>(() => pendingCount.value > 0 ? [{
  id: 2,
  title: `${pendingCount.value} 条请假申请待审核`,
  description: '家长提交的请假申请需要及时处理',
  time_ago: '',
  action_type: 'audit',
  target: '/leaves?status=pending',
}] : [])

// ---- 统计卡片数据 ----
const stats = ref(dashboardStats())
const noticeRate = ref('加载中…')
const pendingTasks = ref<string | number>('加载中…')

async function loadNoticeRate() {
  try {
    const { read_rate } = await getNoticeReadRate()
    noticeRate.value = read_rate === null ? '暂无统计' : read_rate || '加载失败'
  } catch {
    noticeRate.value = '加载失败'
  }
}

async function loadPendingTasks() {
  try {
    const { pending_count } = await getTaskPendingCount()
    pendingTasks.value = pending_count ?? '暂无统计'
  } catch {
    pendingTasks.value = '加载失败'
  }
}

// ---- 出勤趋势 ----
const trendPeriod = ref<'7d' | '30d'>('30d')
const trendData = ref<AttendanceTrendPoint[]>([])

// ---- 请假原因 ----
const leaveReasons = ref<LeaveReasonItem[]>([])
const leaveTotal = ref(0)
const leaveStatus = ref<'loading' | 'ready' | 'error'>('loading')

// ---- 班级活跃度 ----
const classActivity = ref<ClassActivityItem[]>([])

async function loadTrend(period: '7d' | '30d') {
  try {
    const res = await getAttendanceTrend(period)
    trendData.value = res.data || []
  } catch {
    trendData.value = []
  }
}

async function loadLeaveReasons() {
  leaveStatus.value = 'loading'
  try {
    const res = await getLeaveReasons('30d')
    if (!Array.isArray(res.reasons) || !Number.isInteger(res.total)) throw new Error('无效的请假统计')
    leaveReasons.value = res.reasons
    leaveTotal.value = res.total
    leaveStatus.value = 'ready'
  } catch {
    leaveStatus.value = 'error'
  }
}

async function loadClassActivity() {
  try {
    const res = await getClassActivity()
    classActivity.value = res.list || []
  } catch {
    // 回退：使用 getClassRanking 并映射数据
    try {
      const res = await getClassRanking()
      classActivity.value = (res.list || []).map((item) => ({
        class_id: item.class_id,
        class_name: item.class_name,
        activity_rate: parseFloat(item.rate) || 0,
        trend: 'flat' as const,
        activity_score: item.present,
      }))
    } catch {
      classActivity.value = []
    }
  }
}

function switchTrendPeriod(period: '7d' | '30d') {
  trendPeriod.value = period
  loadTrend(period)
}

async function loadOverview() {
  try {
    const overview = await getDashboardOverview()
    stats.value = dashboardStats(overview.realtime)
    today.value = overview.today
  } catch (e: unknown) {
    ElMessage.error(e instanceof Error ? e.message : '加载看板失败')
  }
}

onMounted(() => {
  void loadOverview()
  void loadTrend(trendPeriod.value)
  void loadClassActivity()
  if (canVisit('/notices')) void loadNoticeRate()
  if (canVisit('/tasks')) void loadPendingTasks()
  if (canVisit('/leaves')) void loadLeaveReasons()
})
</script>
