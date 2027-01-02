<template>
  <div class="space-y-4">
    <!-- 接送概览 -->
    <el-card shadow="never">
      <template #header>
        <div class="flex items-center gap-3">
          <span>接送概览</span>
          <el-date-picker v-model="date" value-format="YYYY-MM-DD" @change="onDateChange" />
        </div>
      </template>
      <div v-if="ov" class="grid grid-cols-2 md:grid-cols-5 gap-3">
        <StatCard title="已到园" :value="ov.arrived" />
        <StatCard title="已接走" :value="ov.picked_up" />
        <StatCard title="未接走" :value="ov.not_picked_up" />
        <StatCard title="超时未接" :value="ov.overdue_not_picked ?? (overdueReady ? overdueCount : '—')" color="#EF4444" />
        <StatCard title="异常" :value="ov.abnormal_count" />
      </div>
    </el-card>

    <!-- Tab 切换 -->
    <el-card shadow="never">
      <el-tabs v-model="activeTab" @tab-change="onTabChange">
        <!-- Tab 1: 接送记录 -->
        <el-tab-pane label="接送记录" name="records">
          <DataTable
            v-model:page="recPage"
            v-model:page-size="recPageSize"
            :data="recList as unknown as Record<string, unknown>[]"
            :loading="recLoading"
            :total="recTotal"
            @page-change="loadRecords"
            @size-change="loadRecords"
          >
            <el-table-column label="学生" width="120">
              <template #default="{ row }">
                {{ (row as any).student?.name }}
              </template>
            </el-table-column>
            <el-table-column prop="type_label" label="类型" width="90" />
            <el-table-column prop="pickup_name" label="接送人" />
            <el-table-column prop="method_label" label="方式" width="90" />
            <el-table-column label="核验人" width="110">
              <template #default="{ row }">
                {{ (row as any).operator?.nickname || "—" }}
              </template>
            </el-table-column>
            <el-table-column prop="recorded_at" label="时间" width="170" />
          </DataTable>
        </el-tab-pane>

        <!-- Tab 2: 异常记录 -->
        <el-tab-pane label="异常记录" name="abnormal">
          <DataTable
            v-model:page="abPage"
            v-model:page-size="abPageSize"
            :data="(abList as any)"
            :loading="abLoading"
            :total="abTotal"
            @page-change="loadAbnormal"
            @size-change="loadAbnormal"
          >
            <el-table-column label="学生" width="120">
              <template #default="{ row }">
                {{ (row as any).student?.name }}
              </template>
            </el-table-column>
            <el-table-column label="班级" width="120">
              <template #default="{ row }">
                {{ (row as any).student?.class_name }}
              </template>
            </el-table-column>
            <el-table-column prop="type_label" label="类型" width="90" />
            <el-table-column prop="pickup_name" label="接送人" />
            <el-table-column label="授权状态" width="100">
              <template #default="{ row }">
                <el-tag
                  :type="(row as any).is_authorized ? 'success' : 'danger'"
                  size="small"
                >
                  {{ (row as any).is_authorized ? "已授权" : "未授权" }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column prop="abnormal_reason" label="异常原因" min-width="150" show-overflow-tooltip />
            <el-table-column prop="recorded_at" label="时间" width="170" />
          </DataTable>
        </el-tab-pane>

        <!-- Tab 3: 授权审核 -->
        <el-tab-pane label="授权审核" name="audit">
          <div class="mb-3 flex items-center gap-2">
            <span class="text-sm text-text-muted">筛选：</span>
            <el-select v-model="auditStatusFilter" placeholder="审核状态" class="w-32" @change="loadAuditList">
              <el-option label="待审核" value="pending" />
              <el-option label="全部" value="" />
            </el-select>
          </div>
          <el-table :data="auditList" v-loading="auditLoading" stripe>
            <el-table-column label="学生" width="100">
              <template #default="{ row }">
                {{ row.student_name }}
              </template>
            </el-table-column>
            <el-table-column label="班级" width="100">
              <template #default="{ row }">
                {{ row.class_name }}
              </template>
            </el-table-column>
            <el-table-column prop="name" label="接送人姓名" width="120" />
            <el-table-column prop="relation" label="关系" width="80" />
            <el-table-column prop="phone" label="电话" width="130" />
            <el-table-column label="授权类型" width="90">
              <template #default="{ row }">
                <el-tag size="small" :type="row.auth_type === 'permanent' ? 'success' : 'warning'">
                  {{ row.auth_type === 'permanent' ? '长期' : '临时' }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="审核状态" width="90">
              <template #default="{ row }">
                <el-tag size="small" :type="row.review_status === 0 ? 'warning' : row.review_status === 1 ? 'success' : 'danger'">
                  {{ row.review_status === 0 ? '待审核' : row.review_status === 1 ? '已通过' : '已拒绝' }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column prop="created_at" label="申请时间" width="170" />
            <el-table-column label="操作" width="180" fixed="right">
              <template #default="{ row }">
                <template v-if="row.review_status === 0">
                  <el-button type="success" size="small" @click="handleAudit(row, 'approve')">通过</el-button>
                  <el-button type="danger" size="small" @click="handleAudit(row, 'reject')">拒绝</el-button>
                </template>
                <span v-else class="text-xs text-text-hint">
                  {{ row.audited_at?.slice(0, 10) }} {{ row.audit_remark || "—" }}
                </span>
              </template>
            </el-table-column>
          </el-table>
          <div class="mt-3 flex justify-end">
            <el-pagination
              v-model:current-page="auditPage"
              v-model:page-size="auditPageSize"
              :total="auditTotal"
              layout="total, prev, pager, next"
              @current-change="loadAuditList"
            />
          </div>
        </el-tab-pane>
        <!-- Tab 4: 滞留名单 -->
        <el-tab-pane label="滞留名单" name="overdue">
          <div class="mb-3 flex flex-wrap items-center gap-2">
            <el-button type="warning" size="small" disabled aria-describedby="overdue-bulk-hint">
              一键通知全部滞留家长
            </el-button>
            <span id="overdue-bulk-hint" class="text-sm text-text-muted">暂不支持批量通知</span>
            <span v-if="!date" class="text-sm text-text-muted">
              当前查看北京时间 {{ selectedPickupDate }} 的滞留名单
            </span>
            <span v-if="!isCurrentPickupDate" class="text-sm text-text-muted">
              仅可提醒北京时间当日的滞留名单
            </span>
            <span v-else-if="!permissions.loaded" class="text-sm text-text-muted">
              正在等待接送权限，当前仅可查看滞留名单
            </span>
            <span v-else-if="!canManagePickup" class="text-sm text-text-muted">
              当前账号仅可查看滞留名单
            </span>
            <span v-if="overdueReady" class="text-sm text-text-muted">共 {{ overdueList.length }} 人滞留</span>
            <template v-else-if="isOverdueSessionCurrent && overdueLoadFailed">
              <span role="status" class="text-sm text-text-muted">滞留名单加载失败</span>
              <el-button size="small" @click="loadOverdue">重试</el-button>
            </template>
            <el-pagination
              v-if="isOverdueSessionCurrent && overdueList.length > overduePageSize"
              class="ml-auto"
              aria-label="滞留名单分页"
              v-model:current-page="overduePage"
              :page-size="overduePageSize"
              :total="overdueList.length"
              :disabled="overdueLoading"
              layout="prev, pager, next"
            />
          </div>
          <el-table
            v-if="isOverdueSessionCurrent && (overdueSnapshot || overdueLoading)"
            :data="overduePageRows"
            v-loading="overdueLoading"
            stripe
          >
            <el-table-column prop="name" label="学生" width="120" />
            <el-table-column prop="class_name" label="班级" width="120" />
            <el-table-column prop="pickup_deadline" label="放学时间" width="100" />
            <el-table-column prop="arrive_time" label="到园时间" width="100" />
            <el-table-column label="滞留时长" width="120">
              <template #default="{ row }">
                <el-tag type="danger" size="small">{{ row.overdue_minutes }} 分钟</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="120">
              <template #default="{ row }">
                <el-button
                  type="warning"
                  size="small"
                  :disabled="!canNotifyOverdue || !isOverdueStudentId(row.student_id)"
                  :loading="notifyingStudentId === row.student_id"
                  @click="handleNotifyOne(row)"
                >
                  通知家长
                </el-button>
              </template>
            </el-table-column>
          </el-table>
          <div v-if="overdueReady && overdueByClass.length > 0" class="mt-4">
            <h4 class="text-sm font-medium text-text-body mb-2">各班滞留计数</h4>
            <div class="flex flex-wrap gap-2">
              <el-tag v-for="c in overdueByClass" :key="c.class_id" type="warning">
                {{ c.class_name }}：{{ c.count }}人
              </el-tag>
            </div>
          </div>
        </el-tab-pane>
      </el-tabs>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, watch } from 'vue'
import type { PickupOverview, PickupRecordItem } from '~/types/api'
import { getPickupOverview, getPickupRecords, getPickupAbnormal, auditPickupAuthorizedPerson, getAuthorizedPersons, getPickupOverdue, notifyPickupOverdue } from '~/api/pickup'

// ---- 概览 ----
const route = useRoute()
const auth = useAuthStore()
const beijingOffsetMs = 8 * 60 * 60 * 1000
const dayMs = 24 * 60 * 60 * 1000

function pickupDate(now = Date.now()) {
  return new Date(now + beijingOffsetMs).toISOString().slice(0, 10)
}

const pickupToday = ref(pickupDate())
const date = ref(pickupToday.value)
// 异常记录依然用空日期查询全部，概览和滞留名单用明确的业务日期。
const selectedPickupDate = computed(() => date.value || pickupToday.value)
const isCurrentPickupDate = computed(() => selectedPickupDate.value === pickupToday.value)
let pickupDayTimer: ReturnType<typeof setTimeout> | undefined

function schedulePickupDayUpdate() {
  const now = Date.now()
  const previousDay = pickupToday.value
  pickupToday.value = pickupDate(now)
  if (pickupToday.value !== previousDay) {
    if (!date.value) loadOv()
    if (activeTab.value === 'overdue' && isCurrentPickupDate.value) loadOverdue()
  }
  const elapsedToday = (now + beijingOffsetMs) % dayMs
  pickupDayTimer = setTimeout(schedulePickupDayUpdate, dayMs - elapsedToday)
}
const overviewSnapshot = ref<{ data: PickupOverview; date: string; sessionVersion: number } | null>(null)
const ov = computed(() => {
  const snapshot = overviewSnapshot.value
  return snapshot && matchesPickupContext(snapshot.date, snapshot.sessionVersion) ? snapshot.data : null
})
const overdueCount = ref(0)
let overviewRequest = 0

function matchesPickupContext(requestedDate: string, sessionVersion: number) {
  return requestedDate === selectedPickupDate.value && sessionVersion === auth.sessionVersion
}

async function loadOv() {
  const request = ++overviewRequest
  const requestedDate = selectedPickupDate.value
  const sessionVersion = auth.sessionVersion
  const isCurrentRequest = () =>
    !disposed && request === overviewRequest && matchesPickupContext(requestedDate, sessionVersion)
  try {
    const data = await getPickupOverview({ date: requestedDate })
    if (isCurrentRequest()) overviewSnapshot.value = { data, date: requestedDate, sessionVersion }
  } catch (e: unknown) {
    if (!isCurrentRequest()) return
    ElMessage.error(e instanceof Error ? e.message : '加载失败')
  }
}

// ---- Tab ----
// 壳层紧急横幅深链 /pickup?tab=overdue 直达滞留名单
const TAB_NAMES = ['records', 'abnormal', 'audit', 'overdue'] as const
const queryTab = typeof route.query.tab === 'string' ? route.query.tab : 'records'
const activeTab = ref<string>(
  (TAB_NAMES as readonly string[]).includes(queryTab) ? queryTab : 'records',
)

// ---- 接送记录 ----
const { page: recPage, pageSize: recPageSize, total: recTotal } = usePagination()
const recLoading = ref(false)
const recList = ref<PickupRecordItem[]>([])

async function loadRecords() {
  recLoading.value = true
  try {
    const res = await getPickupRecords({
      page: recPage.value,
      page_size: recPageSize.value,
      date: date.value,
    })
    recList.value = res.list
    recTotal.value = res.total
  } catch (e: unknown) {
    ElMessage.error(e instanceof Error ? e.message : '加载失败')
  } finally {
    recLoading.value = false
  }
}

// ---- 异常记录 ----
const { page: abPage, pageSize: abPageSize, total: abTotal } = usePagination()
const abLoading = ref(false)
const abList = ref<Record<string, unknown>[]>([])

async function loadAbnormal() {
  abLoading.value = true
  try {
    const res = await getPickupAbnormal({
      page: abPage.value,
      page_size: abPageSize.value,
      date: date.value,
    })
    abList.value = res.list as unknown as Record<string, unknown>[]
    abTotal.value = res.total
  } catch (e: unknown) {
    ElMessage.error(e instanceof Error ? e.message : '加载失败')
  } finally {
    abLoading.value = false
  }
}

// ---- 授权审核 ----
interface AuditRow {
  id: number
  student_id: number
  student_name: string
  class_name: string
  name: string
  relation: string
  phone: string
  auth_type: string
  review_status: number
  audited_at: string | null
  audit_remark: string
  created_at: string
}

const auditStatusFilter = ref('pending')
const auditList = ref<AuditRow[]>([])
const auditLoading = ref(false)
const auditPage = ref(1)
const auditPageSize = ref(15)
const auditTotal = ref(0)

async function loadAuditList() {
  auditLoading.value = true
  try {
    const params: Record<string, unknown> = {
      page: auditPage.value,
      page_size: auditPageSize.value,
    }
    if (auditStatusFilter.value === 'pending') {
      params.status = 'pending'
    }
    const res = await getAuthorizedPersons(params as { page: number; page_size: number; status?: string })
    auditList.value = (res.list as unknown as AuditRow[]) || []
    auditTotal.value = res.total || 0
  } catch (e: unknown) {
    auditList.value = []
    auditTotal.value = 0
    ElMessage.error(e instanceof Error ? e.message : '加载授权列表失败')
  } finally {
    auditLoading.value = false
  }
}

async function handleAudit(row: AuditRow, action: 'approve' | 'reject') {
  try {
    const label = action === 'approve' ? '通过' : '拒绝'
    await ElMessageBox.confirm(`确定${label}该授权申请吗？`, '审核确认', {
      confirmButtonText: label,
      cancelButtonText: '取消',
      type: 'warning',
    })
    await auditPickupAuthorizedPerson(row.id, { action })
    ElMessage.success(`已${label}`)
    loadAuditList()
  } catch (e: unknown) {
    if (e !== 'cancel' && e !== 'close') {
      ElMessage.error(e instanceof Error ? e.message : '审核失败')
    }
  }
}

// ---- 滞留名单 ----
interface OverdueRow {
  student_id: number
  name: string
  class_name: string
  pickup_deadline: string
  arrive_time: string
  overdue_minutes: number
}
const overdueList = ref<OverdueRow[]>([])
const overduePage = ref(1)
watch(selectedPickupDate, () => {
  overduePage.value = 1
}, { flush: 'sync' })
const overduePageSize = 30
const overduePageRows = computed(() => {
  const start = (overduePage.value - 1) * overduePageSize
  return overdueList.value.slice(start, start + overduePageSize)
})
const overdueByClass = ref<Array<{ class_id: number; class_name: string; count: number }>>([])
const overdueLoading = ref(false)
const overdueLoadFailed = ref(false)
const overdueSnapshot = ref<{ date: string; requestedOn: string } | null>(null)
const reminderAction = ref<{ studentId: number; sessionVersion: number } | null>(null)
const notifyingStudentId = computed(() => {
  const action = reminderAction.value
  return action?.sessionVersion === auth.sessionVersion ? action.studentId : null
})
// 路由重挂后仍需等待本次登录的核验/发送完成。共享状态只持有登录代次。
const pendingReminderSession = useState<number | null>('pickup-overdue-reminder-pending-session', () => null)
const permissions = usePermissionStore()
const overdueSessionVersion = ref(auth.sessionVersion)
const isOverdueSessionCurrent = computed(() => overdueSessionVersion.value === auth.sessionVersion)
const overdueReady = computed(() =>
  isOverdueSessionCurrent.value && !overdueLoading.value && overdueSnapshot.value?.date === selectedPickupDate.value,
)
const canManagePickup = computed(() => permissions.loaded && permissions.can('pickup:manage'))
let pickupPermissionVersion = 0
watch(canManagePickup, () => { pickupPermissionVersion++ }, { flush: 'sync' })
const canNotifyOverdue = computed(() =>
  activeTab.value === 'overdue' && isCurrentPickupDate.value && canManagePickup.value
  && overdueReady.value && overdueSnapshot.value?.requestedOn === selectedPickupDate.value
  && overdueList.value.length > 0 && notifyingStudentId.value === null
  && pendingReminderSession.value !== auth.sessionVersion,
)
let overdueRequest = 0
let disposed = false

function isOverdueStudentId(id: number) {
  return Number.isSafeInteger(id) && id > 0
}

/** 滞留时长（分钟）：后端未返回该字段，按班级放学时刻 HH:MM 与当前时间推算 */
function overdueMinutesOf(deadlineHM: string): number {
  const [h, m] = String(deadlineHM || '').split(':').map(Number)
  if (Number.isNaN(h) || Number.isNaN(m)) return 0
  const deadline = new Date()
  deadline.setHours(h, m, 0, 0)
  return Math.max(0, Math.floor((Date.now() - deadline.getTime()) / 60_000))
}

async function loadOverdue() {
  const request = ++overdueRequest
  const requestedDate = selectedPickupDate.value
  const requestedOn = pickupDate()
  const sessionVersion = auth.sessionVersion
  const isCurrentRequest = () =>
    request === overdueRequest && matchesPickupContext(requestedDate, sessionVersion)
  if (!isOverdueSessionCurrent.value) {
    overduePage.value = 1
    overdueList.value = []
    overdueByClass.value = []
  }
  overdueSessionVersion.value = sessionVersion
  overdueSnapshot.value = null
  overdueLoadFailed.value = false
  overdueLoading.value = true
  try {
    const res = await getPickupOverdue({ date: requestedDate })
    if (!isCurrentRequest()) return
    if (res.date !== requestedDate) {
      throw new Error('滞留名单日期与所选日期不一致，请重新加载。')
    }
    // 后端把学生挂在 by_class[].students 下（无扁平 list），这里摊平供表格使用
    const rows: OverdueRow[] = []
    const byClass: Array<{ class_id: number; class_name: string; count: number }> = []
    for (const g of res.by_class || []) {
      byClass.push({ class_id: g.class_id, class_name: g.class_name, count: g.overdue_count })
      for (const s of g.students || []) {
        rows.push({
          student_id: s.student_id,
          name: s.name,
          class_name: g.class_name,
          pickup_deadline: s.pickup_deadline,
          arrive_time: s.arrive_time,
          overdue_minutes: overdueMinutesOf(s.pickup_deadline),
        })
      }
    }
    overduePage.value = Math.min(overduePage.value, Math.max(1, Math.ceil(rows.length / overduePageSize)))
    overdueList.value = rows
    overdueByClass.value = byClass
    overdueCount.value = res.overdue_total || 0
    overdueSnapshot.value = { date: res.date, requestedOn }
  } catch (e: unknown) {
    if (!isCurrentRequest()) return
    overduePage.value = 1
    overdueList.value = []
    overdueByClass.value = []
    overdueLoadFailed.value = true
    ElMessage.error(e instanceof Error ? e.message : '加载滞留名单失败')
  } finally {
    if (request === overdueRequest) overdueLoading.value = false
  }
}

async function handleNotifyOne(row: OverdueRow) {
  const selectedDay = selectedPickupDate.value
  const request = overdueRequest
  const roster = overdueList.value
  const studentId = row.student_id
  const sessionVersion = auth.sessionVersion
  const permissionVersion = pickupPermissionVersion
  const isCurrentReminder = () =>
    !disposed && activeTab.value === 'overdue'
    && canManagePickup.value && permissionVersion === pickupPermissionVersion
    && matchesPickupContext(selectedDay, sessionVersion) && pickupDate() === selectedDay
    && overdueReady.value && overdueSnapshot.value?.requestedOn === selectedDay
    && overdueRequest === request && overdueList.value === roster && roster.includes(row)
    && auth.ownsSession(sessionVersion)
  function canContinueReminder() {
    if (isCurrentReminder()) return true
    if (!disposed && activeTab.value === 'overdue' && sessionVersion === auth.sessionVersion) {
      ElMessage.warning(permissionVersion === pickupPermissionVersion
        ? '滞留名单已更新，请重新确认。'
        : '接送管理权限已变更，本次提醒未发送。')
    }
    return false
  }
  if (!canNotifyOverdue.value || !isOverdueStudentId(studentId) || !isCurrentReminder()) return

  reminderAction.value = { studentId, sessionVersion }
  let ownsPendingReminder = false
  try {
    await ElMessageBox.confirm(`确定为 ${row.name} 的家长发送站内提醒吗？`, '通知家长', {
      confirmButtonText: '通知',
      cancelButtonText: '取消',
      type: 'warning',
    })
    if (!canContinueReminder() || pendingReminderSession.value === sessionVersion) return
    pendingReminderSession.value = sessionVersion
    ownsPendingReminder = true
    try {
      await auth.fetchProfile()
    } catch {
      if (isCurrentReminder()) {
        ElMessage.error('无法核对接送管理权限，本次提醒未发送，请重试。')
      }
      return
    }
    if (!canContinueReminder()) return
    const result = await notifyPickupOverdue({ student_id: studentId })
    if (!isCurrentReminder()) return
    if (result?.student_id === studentId && result.notified === true
      && Number.isSafeInteger(result.sent_count) && result.sent_count > 0) {
      ElMessage.success(`已向 ${row.name} 的家长发送 ${result.sent_count} 条站内提醒`)
    } else if (result?.student_id === studentId && result.notified === false && result.sent_count === 0) {
      ElMessage.warning('本次未发送站内提醒，可以重试。')
    } else {
      ElMessage.error('提醒结果不明确，请核对站内消息后重试。')
    }
  } catch (e: unknown) {
    if (e === 'cancel' || e === 'close' || !isCurrentReminder()) return
    const detail = e instanceof Error ? e.message : '通知请求失败'
    ElMessage.error(`${detail}，请核对站内消息后重试。`)
  } finally {
    if (ownsPendingReminder && pendingReminderSession.value === sessionVersion) {
      pendingReminderSession.value = null
    }
    if (reminderAction.value?.sessionVersion === sessionVersion) reminderAction.value = null
  }
}

function onTabChange(tabName: string | number) {
  if (tabName === 'records') loadRecords()
  else if (tabName === 'abnormal') loadAbnormal()
  else if (tabName === 'audit') loadAuditList()
  else if (tabName === 'overdue') loadOverdue()
}

function onDateChange() {
  loadOv()
  // 级联刷新当前可见表格，避免日期切换后其他 Tab 仍显示旧数据
  if (activeTab.value === 'records') loadRecords()
  else if (activeTab.value === 'abnormal') loadAbnormal()
  else if (activeTab.value === 'overdue') loadOverdue()
}

watch(() => auth.sessionVersion, () => {
  if (activeTab.value !== 'overdue' || !auth.user || !auth.ownsSession()) return
  loadOv()
  loadOverdue()
})

// ---- Init ----
onMounted(async () => {
  schedulePickupDayUpdate()
  await loadOv()
  if (disposed) return
  loadRecords()
  loadOverdue()
  // 深链到其他 tab 时补载该 tab 的数据，避免空表
  if (activeTab.value === 'abnormal') loadAbnormal()
  else if (activeTab.value === 'audit') loadAuditList()
})
onBeforeUnmount(() => {
  disposed = true
  overdueRequest++
  clearTimeout(pickupDayTimer)
})
</script>
