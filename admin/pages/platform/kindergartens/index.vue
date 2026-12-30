<template>
  <div class="space-y-4">
    <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div>
        <h1 class="text-2xl font-semibold tracking-tight text-platform-textPrimary">园所</h1>
        <p class="mt-1 text-sm text-platform-textMuted">开通园所后可试用 30 天。专属小程序需另行登记和开放。</p>
      </div>
      <el-button type="primary" class="self-start" @click="openCreate">开通园所</el-button>
    </div>

    <div class="flex flex-wrap items-center gap-2 rounded-xl border border-platform-border bg-platform-card p-4 shadow-platformXs">
      <el-input
        v-model="keyword"
        placeholder="搜索园所 / 园长"
        clearable
        class="!w-56"
        @keyup.enter="search"
        @clear="search"
      />
      <el-select v-model="statusFilter" clearable placeholder="全部状态" class="!w-32" @change="search">
        <el-option label="在营" value="active" />
        <el-option label="停用" value="suspended" />
      </el-select>
      <el-button @click="search">查询</el-button>
    </div>

    <el-table v-loading="loading" :data="rows">
      <el-table-column prop="name" label="园所" min-width="160" />
      <el-table-column label="小程序" min-width="180">
        <template #default="{ row }">
          <template v-if="row.app_channel === 'dedicated'">
            <div>专属 · {{ row.pair_registered ? '已登记' : '待登记' }} · {{ row.business_open ? '已开放' : '未开放' }}</div>
            <el-button link type="primary" @click="openPair(row)">管理双端</el-button>
          </template>
          <span v-else>{{ row.app_channel === 'shared' ? '共享' : row.app_channel === 'group' ? '集团' : '—' }}</span>
        </template>
      </el-table-column>
      <el-table-column prop="principal" label="园长" width="110" />
      <el-table-column label="状态" width="90">
        <template #default="{ row }">
          <el-tag :type="row.status === 'active' ? 'success' : 'primary'" size="small">
            {{ row.status === 'active' ? '在营' : '停用' }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="幼儿数" width="110" align="right">
        <template #default="{ row }">
          <span>{{ row.student_count }}</span>
          <el-tag v-if="row.over_limit" type="warning" size="small" class="ml-1">超档</el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="active_plan_name" label="当前套餐" width="130">
        <template #default="{ row }">{{ row.active_plan_name || '—' }}</template>
      </el-table-column>
      <el-table-column label="最早到期" width="120">
        <template #default="{ row }">{{ formatDate(row.soonest_expire_at) }}</template>
      </el-table-column>
      <el-table-column label="操作" width="170">
        <template #default="{ row }">
          <el-button link type="primary" @click="openDetail(row)">详情</el-button>
          <el-button link :type="row.status === 'active' ? 'danger' : 'success'" @click="toggleStatus(row)">
            {{ row.status === 'active' ? '停用' : '启用' }}
          </el-button>
        </template>
      </el-table-column>
    </el-table>

    <div class="flex justify-end">
      <el-pagination
        v-model:current-page="page"
        v-model:page-size="pageSize"
        :page-sizes="[10, 20, 50]"
        :total="total"
        layout="total, sizes, prev, pager, next"
        background
        @current-change="load"
        @size-change="onSizeChange"
      />
    </div>

    <el-dialog
      v-model="createVisible" title="开通园所" width="min(480px, 92vw)" top="5vh"
      :show-close="!submitting" :close-on-click-modal="!submitting" :close-on-press-escape="!submitting"
      @close="closeCreate"
    >
      <el-form ref="formRef" :model="form" :rules="formRules" label-position="top" :disabled="submitting">
        <el-form-item label="小程序通道">
          <el-radio-group v-model="form.app_channel" :disabled="submitting">
            <el-radio value="shared">共享</el-radio>
            <el-radio value="dedicated">专属双端</el-radio>
          </el-radio-group>
          <p class="w-full text-sm leading-5 text-platform-textMuted">开通后不能更换通道。专属园需独立的老师端和家长端。</p>
        </el-form-item>
        <el-form-item label="园所名称" prop="name">
          <el-input v-model="form.name" placeholder="如：阳光幼儿园" />
        </el-form-item>
        <el-form-item label="园长姓名" prop="principal">
          <el-input v-model="form.principal" placeholder="园长称呼" />
        </el-form-item>
        <el-form-item label="园长手机号" prop="phone">
          <el-input v-model="form.phone" maxlength="11" placeholder="用于登录园所后台" />
        </el-form-item>
        <el-form-item label="初始密码" prop="admin_password">
          <el-input v-model="form.admin_password" type="password" show-password placeholder="含大写、小写与数字，至少 8 位" />
        </el-form-item>
        <el-form-item label="地址">
          <el-input v-model="form.address" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button :disabled="submitting" @click="closeCreate">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="submitCreate">开通</el-button>
      </template>
    </el-dialog>

    <!-- 入口码是开通链路最后一环：toast 会消失，这里保持到显式关闭。 -->
    <el-dialog
      v-model="successVisible"
      title="开通成功"
      width="min(480px, 92vw)"
      :close-on-click-modal="false"
    >
      <div class="space-y-4">
        <p v-if="onboardedDedicated" class="text-sm text-platform-textBody">
          园所已开通，专属小程序尚未开放。请在该园的「管理双端」中完成登记、核验和发行版本核对，开放后再交付入口码。
        </p>
        <p v-else class="text-sm text-platform-textBody">
          园所已开通。请把家长入口码交给园长；园长登录园所后台后可生成家长扫码入口。
        </p>
        <div class="rounded-xl border border-platform-borderLight bg-platform-brandBg p-4">
          <div class="text-sm text-platform-textMuted">园所 ID</div>
          <div class="mt-1 text-lg font-semibold tabular-nums text-platform-textPrimary">
            {{ onboarded?.kindergarten_id }}
          </div>
          <div class="mt-4 text-sm text-platform-textMuted">家长入口码</div>
          <div class="mt-1 flex items-center gap-2">
            <el-input
              readonly
              :model-value="successCodeText"
              class="font-mono"
              aria-label="家长入口码"
            />
            <el-button type="primary" :disabled="!successHasCode" @click="copySuccessCode">复制</el-button>
          </div>
          <p v-if="successCopyHint" class="mt-2 text-sm text-platform-warningStrong" aria-live="polite">
            {{ successCopyHint }}
          </p>
        </div>
      </div>
      <template #footer>
        <el-button @click="successVisible = false">关闭</el-button>
        <el-button type="primary" @click="viewSuccessDetail">查看该园详情</el-button>
      </template>
    </el-dialog>

    <el-drawer v-model="detailVisible" title="园所详情" size="min(520px, 92vw)">
      <div v-loading="detailLoading" class="space-y-5">
        <div v-if="detail">
          <div class="text-lg font-semibold text-platform-textPrimary">{{ detail.name }}</div>
          <div class="mt-1 text-sm text-platform-textMuted">
            园长 {{ detail.principal }} · 在园 {{ detail.student_count }} 人 ·
            {{ detail.status === 'active' ? '在营' : '停用' }}
          </div>
        </div>
        <div v-if="detail">
          <div class="mb-2 text-sm font-medium text-platform-textPrimary">家长入口码</div>
          <div class="flex items-center gap-2">
            <el-input
              readonly
              :model-value="publicCodeText(detail.public_code)"
              class="font-mono"
              aria-label="家长入口码"
            />
            <el-button link type="primary" :disabled="!hasPublicCode(detail.public_code)" @click="copyDetailCode">
              复制
            </el-button>
          </div>
          <p v-if="detailCopyHint" class="mt-1 text-sm text-platform-warningStrong" aria-live="polite">
            {{ detailCopyHint }}
          </p>
        </div>
        <div>
          <div class="mb-2 text-sm font-medium text-platform-textPrimary">功能授权</div>
          <el-table :data="detail?.entitlements || []" size="small">
            <el-table-column prop="module_name" label="模块" />
            <el-table-column prop="source" label="来源" width="80" />
            <el-table-column label="状态" width="80">
              <template #default="{ row }">
                <el-tag size="small" :type="stateType(row.state)">{{ stateLabel(row.state) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="到期" width="110">
              <template #default="{ row }">{{ formatDate(row.expires_at) }}</template>
            </el-table-column>
          </el-table>
        </div>
        <div>
          <div class="mb-2 text-sm font-medium text-platform-textPrimary">最近订单</div>
          <el-table :data="detail?.recent_orders || []" size="small">
            <el-table-column prop="order_no" label="订单号" />
            <el-table-column label="应收" width="100" align="right">
              <template #default="{ row }">{{ formatMoney(row.amount_due_cents) }}</template>
            </el-table-column>
            <el-table-column prop="status" label="状态" width="90" />
          </el-table>
        </div>
      </div>
    </el-drawer>
    <MiniappPairDrawer
      v-if="pairTarget"
      :key="pairTarget.id"
      :garden="pairTarget"
      :checking-garden="loading"
      @changed="load"
      @close="pairTarget = null"
    />
  </div>
</template>

<script setup lang="ts">
import type { FormInstance, FormRules } from 'element-plus'
import { onBeforeUnmount, watch, type Ref } from 'vue'
import MiniappPairDrawer from '~/components/platform/MiniappPairDrawer.vue'
import { usePlatformAuthStore } from '~/stores/platformAuth'
import {
  getKindergarten,
  listKindergartens,
  onboardKindergarten,
  setKindergartenStatus,
  type OnboardKindergartenResult,
  type PlatformKindergartenDetail,
  type PlatformKindergartenRow,
} from '~/api/platform/kindergartens'
import {
  buildKindergartenListQuery,
  validateAdminPassword,
  validatePhone,
} from '~/utils/platformKindergarten'
import { copyPublicCode, hasPublicCode, publicCodeText } from '~/utils/publicCode'
import { formatMoney } from '~/utils/format'

definePageMeta({ layout: 'platform' })

const auth = usePlatformAuthStore()
const sessionVersion = auth.sessionVersion
let disposed = false
onBeforeUnmount(() => { disposed = true })

function ownsPageSession() {
  return !disposed && auth.ownsSession(sessionVersion)
}

const keyword = ref('')
const statusFilter = ref('')
const page = ref(1)
const pageSize = ref(20)
const total = ref(0)
const rows = ref<PlatformKindergartenRow[]>([])
const pairTarget = ref<PlatformKindergartenRow | null>(null)
const loading = ref(false)

watch(() => auth.sessionVersion, () => {
  pairTarget.value = null
}, { flush: 'sync' })

function openPair(row: PlatformKindergartenRow) {
  if (ownsPageSession()) pairTarget.value = row
}

const createVisible = ref(false)
const submitting = ref(false)
const formRef = ref<FormInstance>()
const EMPTY_FORM = { name: '', principal: '', phone: '', admin_password: '', address: '', app_channel: 'shared' }
const form = reactive({ ...EMPTY_FORM })
const formRules: FormRules = {
  name: [{ required: true, message: '请输入园所名称', trigger: 'blur' }],
  principal: [{ required: true, message: '请输入园长姓名', trigger: 'blur' }],
  phone: [
    { required: true, message: '请输入手机号', trigger: 'blur' },
    {
      validator: (_rule, value, callback) => {
        const error = validatePhone(String(value ?? ''))
        if (error) callback(new Error(error))
        else callback()
      },
      trigger: 'blur',
    },
  ],
  admin_password: [
    { required: true, message: '请输入初始口令', trigger: 'blur' },
    {
      validator: (_rule, value, callback) => {
        const error = validateAdminPassword(String(value ?? ''))
        if (error) callback(new Error(error))
        else callback()
      },
      trigger: 'blur',
    },
  ],
}

const detailVisible = ref(false)
const detailLoading = ref(false)
const detail = ref<PlatformKindergartenDetail | null>(null)
const detailId = ref<number | null>(null)
const detailCopyHint = ref('')

const successVisible = ref(false)
const onboardedDedicated = ref(false)
const onboarded = ref<OnboardKindergartenResult | null>(null)
const successCopyHint = ref('')
const successCodeText = computed(() => publicCodeText(onboarded.value?.public_code))
const successHasCode = computed(() => hasPublicCode(onboarded.value?.public_code))

let listRequest = 0
async function load() {
  const request = ++listRequest
  loading.value = true
  try {
    const data = await listKindergartens(
      buildKindergartenListQuery({
        page: page.value,
        pageSize: pageSize.value,
        keyword: keyword.value,
        status: statusFilter.value,
      }),
    )
    if (request !== listRequest) return
    rows.value = data.list || []
    const target = pairTarget.value
    if (target) {
      // 双端登记接口可读取已停用园所，操作权限还须以最新园所状态为准。
      pairTarget.value = rows.value.find(row => row.id === target.id && row.app_channel === 'dedicated') ?? null
    }
    total.value = data.total || 0
  } catch {
    if (request === listRequest) {
      pairTarget.value = null
      rows.value = []
      total.value = 0
      ElMessage.error('暂时无法读取园所列表，请重新查询。')
    }
  } finally {
    if (request === listRequest) loading.value = false
  }
}

/** 关键词或状态筛选变化时回到第 1 页，避免落在不存在的页码上看到空列表。 */
function search() {
  page.value = 1
  void load()
}

function onSizeChange() {
  page.value = 1
  void load()
}

function openCreate() {
  Object.assign(form, EMPTY_FORM)
  formRef.value?.clearValidate()
  createVisible.value = true
}

function closeCreate() {
  form.admin_password = ''
  createVisible.value = false
}

async function submitCreate() {
  const valid = await formRef.value?.validate().catch(() => false)
  if (!valid || submitting.value || !createVisible.value || !ownsPageSession()) return
  submitting.value = true
  const dedicated = form.app_channel === 'dedicated'
  try {
    const res = await onboardKindergarten({ ...form })
    onboardedDedicated.value = dedicated
    // 成功弹窗只交付入口码；清空表单（含初始口令）避免口令残留在页面上。
    Object.assign(form, EMPTY_FORM)
    formRef.value?.clearValidate()
    createVisible.value = false
    onboarded.value = res
    successCopyHint.value = ''
    successVisible.value = true
    ElMessage.success('已开通')
    await load()
  } catch (e) {
    const status = (e as { status?: number })?.status
    if (dedicated && status === 403) ElMessage.error('当前环境尚未允许开通专属园，请联系平台确认。')
    else if (status === 409) ElMessage.error('该手机号已有关联账号，请核对园长资料。')
    else if (status === 422) ElMessage.error('请核对园所资料、手机号和初始密码。')
    else ElMessage.error('未能确认开通结果，请先核对园所列表和审计记录。')
  } finally {
    submitting.value = false
  }
}

const COPY_UNAVAILABLE_HINT = '当前环境无法访问剪贴板，请手动选中入口码复制'

/** 成功弹窗与详情抽屉共用同一套复制反馈，避免两处文案/行为漂移。 */
async function copyCode(code: string | null | undefined, hint: Ref<string>) {
  const outcome = await copyPublicCode(code)
  hint.value = outcome === 'copied' ? '已复制家长入口码' : COPY_UNAVAILABLE_HINT
  if (outcome !== 'copied') ElMessage.warning(COPY_UNAVAILABLE_HINT)
}

function copySuccessCode() {
  return copyCode(onboarded.value?.public_code, successCopyHint)
}

function copyDetailCode() {
  return copyCode(detail.value?.public_code, detailCopyHint)
}

async function viewSuccessDetail() {
  const id = onboarded.value?.kindergarten_id
  successVisible.value = false
  if (id == null) return
  await openDetailById(id)
}

function openDetail(row: PlatformKindergartenRow) {
  return openDetailById(row.id)
}

async function openDetailById(id: number) {
  detailId.value = id
  // 先清空上一所园的数据，避免加载期间抽屉里短暂显示错误的授权/订单。
  detail.value = null
  detailCopyHint.value = ''
  detailVisible.value = true
  await refreshDetail()
}

async function refreshDetail() {
  if (detailId.value == null) return
  detailLoading.value = true
  try {
    detail.value = await getKindergarten(detailId.value)
  } catch {
    ElMessage.error('暂时无法读取园所详情，请重新核对。')
  } finally {
    detailLoading.value = false
  }
}

async function toggleStatus(row: PlatformKindergartenRow) {
  const next = row.status === 'active' ? 'suspended' : 'active'
  if (next === 'suspended') {
    try {
      await ElMessageBox.confirm(
        `停用「${row.name}」后，该园全部园所端会话立即不可用。确定停用？`,
        '停用园所',
        { type: 'warning', confirmButtonText: '停用', cancelButtonText: '取消' },
      )
    } catch {
      return
    }
  }
  if (!ownsPageSession()) return
  try {
    await setKindergartenStatus(row.id, next)
    ElMessage.success(next === 'active' ? '已启用' : '已停用')
    await load()
  } catch {
    ElMessage.error('未能确认园所状态，请先核对园所列表和审计记录。')
  }
}

function formatDate(value?: string | null) {
  if (!value) return '—'
  return String(value).slice(0, 10)
}
function stateLabel(state: string) {
  return state === 'active' ? '在期' : state === 'grace' ? '宽限' : '已降级'
}
function stateType(state: string) {
  return state === 'active' ? 'success' : state === 'grace' ? 'warning' : 'danger'
}

onMounted(load)
</script>
