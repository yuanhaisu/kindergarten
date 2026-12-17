<template>
  <el-card shadow="never">
    <template #header>
      <div class="flex flex-wrap items-center gap-3">
        <span>出勤管理</span>
        <el-date-picker v-model="date" value-format="YYYY-MM-DD" :clearable="false" @change="reloadDay" />
      </div>
    </template>
    <div v-if="overview" class="grid grid-cols-2 md:grid-cols-5 gap-3 mb-6">
      <StatCard title="应到" :value="overview.total_students" />
      <StatCard title="出勤" :value="overview.present" />
      <StatCard title="请假" :value="overview.leave" />
      <StatCard title="缺勤" :value="overview.absent" />
      <StatCard title="出勤率" :value="overview.attendance_rate" />
    </div>
    <el-alert v-if="overview?.conflicts?.length" type="warning" show-icon :closable="false" class="mb-4">
      <template #title>{{ overview.conflicts.length }} 名已请假学生有到园记录，请园长核对</template>
      <div v-for="item in overview.conflicts" :key="item.attendance_id" class="flex flex-wrap items-center gap-2">
        {{ item.class_name }} · {{ item.name }} · {{ item.arrive_time || '已记出勤' }}
        <el-button v-if="perm.loaded && perm.can('attendance:resolve')" link type="primary" @click="openReview(item)">核对处理</el-button>
      </div>
      <div>当前按请假统计，原签到已保留。<NuxtLink to="/leaves?status=approved" class="underline">查看已批准请假</NuxtLink></div>
    </el-alert>
    <el-collapse v-if="overview?.reviews?.length" class="mb-4">
      <el-collapse-item :title="'已核对 ' + overview.reviews.length + ' 人'">
        <div v-for="(item, index) in overview.reviews" :key="index" class="mb-1">
          {{ item.class_name }} · {{ item.name }} · {{ item.decision === 'present' ? '改计出勤' : '保留请假' }}
          <span class="ml-2">{{ item.reviewer }} 于 {{ item.resolved_at }} 处理</span>
        </div>
      </el-collapse-item>
    </el-collapse>
    <el-dialog v-model="reviewVisible" title="核对到园记录" width="min(440px, 92vw)" :close-on-click-modal="false"
      :show-close="!saving" :close-on-press-escape="!saving" destroy-on-close>
      <div v-if="selected">
        <strong>{{ selected.class_name }} · {{ selected.name }}</strong>
        <p class="mt-2">{{ reviewDay }} 已批准请假，{{ selected.arrive_time ? selected.arrive_time + ' 签到' : '有到园记录' }}。</p>
        <el-form label-position="top" class="mt-4" :disabled="saving">
          <el-form-item label="当日统计" required>
            <el-radio-group v-model="decision">
              <el-radio value="leave">保留请假</el-radio>
              <el-radio value="present">改计出勤</el-radio>
            </el-radio-group>
          </el-form-item>
          <el-form-item label="处理原因" required>
            <el-input v-model="reason" type="textarea" :rows="3" maxlength="300" show-word-limit placeholder="请记录核对依据和处理原因" />
          </el-form-item>
        </el-form>
        <p>仅影响这一天。原请假单和签到保留，提交后不能重复处理。</p>
      </div>
      <template #footer>
        <el-button :disabled="saving" @click="reviewVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" :disabled="!decision || !reason.trim()" @click="saveReview">确认结案</el-button>
      </template>
    </el-dialog>
    <el-table v-loading="loading" :data="overview?.by_class || []" stripe border>
      <el-table-column prop="class_name" label="班级" />
      <el-table-column prop="total" label="应到" width="80" />
      <el-table-column prop="present" label="出勤" width="80" />
      <el-table-column prop="leave" label="请假" width="80" />
      <el-table-column prop="absent" label="缺勤" width="80" />
      <el-table-column prop="rate" label="出勤率" width="100" />
    </el-table>
    <div class="mt-6">
      <div class="font-medium mb-2">出勤明细</div>
      <DataTable
        v-model:page="page"
        v-model:page-size="pageSize"
        :data="records as unknown as Record<string, unknown>[]"
        :loading="recLoading"
        :total="total"
        @page-change="loadRecords"
        @size-change="loadRecords"
      >
        <el-table-column label="学生" min-width="140">
          <template #default="{ row }">
            {{ (row as { student?: { name: string } }).student?.name }}
          </template>
        </el-table-column>
        <el-table-column prop="date" label="日期" width="120" />
        <el-table-column prop="status_label" label="状态" width="100" />
      </DataTable>
    </div>
  </el-card>
</template>

<script setup lang="ts">
import type { AttendanceConflict, AttendanceOverview } from '~/types/api'
import { getAttendanceOverview, getAttendanceRecords, resolveAttendanceConflict } from '~/api/attendance'

const date = ref(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date()))
const overview = ref<AttendanceOverview | null>(null)
const loading = ref(false)

const perm = usePermissionStore()
const reviewVisible = ref(false)
const saving = ref(false)
const selected = ref<AttendanceConflict>()
const reviewDay = ref('')
const decision = ref<'present' | 'leave' | ''>('')
const reason = ref('')

function openReview(item: AttendanceConflict) {
  selected.value = item
  reviewDay.value = date.value
  reason.value = ''
  decision.value = ''
  reviewVisible.value = true
}

async function saveReview() {
  if (saving.value || !selected.value || !decision.value || !reason.value.trim()) return
  saving.value = true
  try {
    await resolveAttendanceConflict({
      date: reviewDay.value,
      attendance_id: selected.value.attendance_id,
      student_id: selected.value.student_id,
      decision: decision.value,
      reason: reason.value.trim(),
    })
    reviewVisible.value = false
    ElMessage.success('核对结果已记录')
    reloadDay()
  } catch (e: unknown) {
    ElMessage.error(e instanceof Error ? e.message : '提交失败，请重试')
  } finally {
    saving.value = false
  }
}

let overviewRequest = 0
async function loadOverview() {
  const request = ++overviewRequest
  loading.value = true
  try {
    const result = await getAttendanceOverview({ date: date.value })
    if (request === overviewRequest) overview.value = result
  } catch (e: unknown) {
    ElMessage.error(e instanceof Error ? e.message : '加载失败')
  } finally {
    if (request === overviewRequest) loading.value = false
  }
}

const { page, pageSize, total } = usePagination()
const recLoading = ref(false)
const records = ref<Record<string, unknown>[]>([])

let recordsRequest = 0
async function loadRecords() {
  const request = ++recordsRequest
  recLoading.value = true
  try {
    const res = await getAttendanceRecords({
      page: page.value,
      page_size: pageSize.value,
      date: date.value,
    })
    if (request !== recordsRequest) return
    records.value = res.list as Record<string, unknown>[]
    total.value = res.total
  } catch (e: unknown) {
    ElMessage.error(e instanceof Error ? e.message : '加载失败')
  } finally {
    if (request === recordsRequest) recLoading.value = false
  }
}

function reloadDay() {
  page.value = 1
  overview.value = null
  records.value = []
  total.value = 0
  void loadOverview()
  void loadRecords()
}
onMounted(reloadDay)
</script>
