<template>
  <el-card shadow="never">
    <template #header>
      <div class="flex justify-between">
        <span>家长管理</span>
        <el-button v-if="canManage" type="primary" :disabled="!canCreate" @click="openDialog">添加家长</el-button>
      </div>
      <p v-if="canManage && !canCreate" class="mt-2 text-sm text-text-muted">添加家长需要查看学生的权限，请联系园长。</p>
    </template>
    <SearchBar v-model:keyword="keyword" @search="() => { resetPage(); load() }" />
    <div v-if="listError" class="space-y-3">
      <p role="alert" class="text-semantic-danger">{{ listError }}</p>
      <el-button :loading="loading" @click="load">重试</el-button>
    </div>
    <DataTable
      v-else
      v-model:page="page"
      v-model:page-size="pageSize"
      :data="list as unknown as Record<string, unknown>[]"
      :loading="loading"
      :total="total"
      @page-change="load"
      @size-change="load"
    >
      <el-table-column label="昵称" width="90" fixed="left">
        <template #default="{ row }">
          <div>{{ row.nickname }}</div>
          <el-button link type="primary" @click="openDetail(row.id)">详情</el-button>
        </template>
      </el-table-column>
      <el-table-column label="手机" width="146">
        <template #default="{ row }">
          <div>{{ row.phone || '未预录' }}</div>
          <el-tag v-if="canManage && row.contact" size="small" :type="row.contact.confirmed ? 'success' : 'warning'">
            {{ row.contact.confirmed ? '已确认' : '待复核' }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="孩子" min-width="200">
        <template #default="{ row }">
          {{
            (row as ParentItem).children
              ?.map((c) => `${c.student_name}(${c.class_name})`)
              .join('、') || '-'
          }}
        </template>
      </el-table-column>
      <el-table-column prop="status_label" label="状态" width="90" />
    </DataTable>
    <el-dialog v-if="canManage" v-model="visible" :before-close="dismissCreate" title="添加家长" width="min(480px, 94vw)">
      <el-form :model="form" label-width="100px">
        <el-form-item label="真实姓名" required><el-input v-model="form.real_name" aria-label="家长姓名" /></el-form-item>
        <el-form-item label="昵称" required><el-input v-model="form.nickname" aria-label="家长昵称" /></el-form-item>
        <el-form-item label="手机" required><el-input v-model="form.phone" aria-label="家长手机号" type="tel" /></el-form-item>
        <el-form-item label="班级" required>
          <el-select v-model="bindClassId" class="!w-full" placeholder="请选择班级" @change="onClassChange">
            <el-option v-for="c in classList" :key="c.id" :label="`${c.name}(${c.grade})`" :value="c.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="学生" required>
          <el-select
            v-model="bindStudentId" class="!w-full" :placeholder="bindClassId ? '请选择学生' : '请先选择班级'"
            :disabled="!bindClassId || studentState !== 'ready' || !studentList.length"
          >
            <el-option v-for="s in studentList" :key="s.id" :label="`${s.name}(${s.student_no})`" :value="s.id" />
          </el-select>
          <p v-if="studentState === 'loading'" role="status" class="text-text-muted">正在读取学生名册…</p>
          <p v-else-if="studentState === 'error'" role="alert" class="text-semantic-danger">
            未能读取学生名册。
            <el-button link type="primary" @click="onClassChange(bindClassId)">重新查询学生</el-button>
          </p>
          <p v-else-if="studentState === 'ready' && !studentList.length" role="status" class="text-text-muted">
            该班暂无可选学生，请核对班级。
          </p>
        </el-form-item>
        <el-form-item label="关系">
          <el-select v-model="bindRelation" class="!w-full">
            <el-option label="爸爸" value="father" />
            <el-option label="妈妈" value="mother" />
            <el-option label="爷爷" value="grandfather" />
            <el-option label="奶奶" value="grandmother" />
            <el-option label="其他" value="other" />
          </el-select>
        </el-form-item>
        <el-form-item label="主要联系人">
          <el-switch v-model="bindIsPrimary" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="visible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="submit">保存</el-button>
      </template>
    </el-dialog>
    <MemberContactDrawer
      v-if="detailId" :key="detailId" role="parent" :user-id="detailId"
      @close="detailId = null" @changed="load"
    />
  </el-card>
</template>

<script setup lang="ts">
import type { ParentItem } from '~/types/api'
import { createParent, getParents } from '~/api/parents'
import MemberContactDrawer from '~/components/roster/MemberContactDrawer.vue'
import { getClasses } from '~/api/classes'
import { getStudents } from '~/api/students'
import { rosterError, rosterPhone } from '~/utils/rosterContact'

const { page, pageSize, total, resetPage } = usePagination()
const loading = ref(false)
const listError = ref('')
const list = ref<ParentItem[]>([])
const route = useRoute()
// 顶栏人员速查跳转过来时预填关键词（/parents?keyword=xxx）
const keyword = ref(typeof route.query.keyword === 'string' ? route.query.keyword : '')

// 同页再次速查时组件被复用，须跟随 query 更新并重查
watch(
  () => route.query.keyword,
  (kw) => {
    const next = typeof kw === 'string' ? kw : ''
    if (next !== keyword.value) {
      keyword.value = next
      resetPage()
      load()
    }
  },
)

// 换号、解绑或复核后的名册状态只以最近一次查询为准。
let listRequest = 0
let lastKeyword = ''
async function load() {
  const request = ++listRequest
  // 原条件重试保留页码，改过关键词则按新查询从第一页开始。
  if (listError.value && lastKeyword !== keyword.value) resetPage()
  lastKeyword = keyword.value
  loading.value = true
  try {
    const res = await getParents({
      page: page.value,
      page_size: pageSize.value,
      keyword: lastKeyword || undefined,
    })
    if (request !== listRequest) return
    list.value = res.list
    total.value = res.total
    listError.value = ''
  } catch (e: unknown) {
    if (request !== listRequest) return
    list.value = []
    total.value = 0
    listError.value = rosterError(e, '暂时无法读取家长名册，请重新查询。')
    ElMessage.error(listError.value)
  } finally {
    if (request === listRequest) loading.value = false
  }
}

const auth = useAuthStore()
const perm = usePermissionStore()
const canManage = computed(() => perm.loaded && perm.can('parent:manage'))
const canCreate = computed(() => canManage.value && perm.can('student:view'))
const detailId = ref<number | null>(null)
const visible = ref(false)
const saving = ref(false)
let accessVersion = 0
let formRequest = 0
let studentRequest = 0
const classList = ref<{ id: number; name: string; grade: string }[]>([])
const studentList = ref<{ id: number; name: string; student_no: string }[]>([])
const bindClassId = ref<number | null>(null)
const studentState = ref<'idle' | 'loading' | 'ready' | 'error'>('idle')
const bindStudentId = ref<number | null>(null)
const bindRelation = ref('mother')
const bindIsPrimary = ref(true)
const form = reactive({
  real_name: '',
  nickname: '',
  phone: '',
  gender: 2,
  student_bindings: [] as { student_id: number; relation: string; is_primary: boolean }[],
})

function dismissCreate(done: () => void) {
  // 在关闭动画开始时停止接收本次新增的结果。
  visible.value = false
  done()
}

function resetCreate() {
  ++formRequest
  ++studentRequest
  visible.value = false
  saving.value = false
  classList.value = []
  Object.assign(form, { real_name: '', nickname: '', phone: '' })
  bindRelation.value = 'mother'
  bindIsPrimary.value = true
  bindClassId.value = null
  studentState.value = 'idle'
  bindStudentId.value = null
  studentList.value = []
}

function openDetail(id: number) {
  // 班级目录返回前，用户可能已经改看其他档案。
  resetCreate()
  detailId.value = id
}

async function openDialog() {
  if (!canCreate.value) return
  resetCreate()
  const request = formRequest
  const res = await getClasses({ page: 1, page_size: 200 }).catch(() => null)
  if (request !== formRequest || !canCreate.value) return
  if (!res || !Array.isArray(res.list)) {
    ElMessage.error('未能读取班级目录，请核对权限后重试。')
    return
  }
  if (!res.list.length) {
    ElMessage.warning('暂无可选班级，请核对班级目录后重试。')
    return
  }
  classList.value = res.list
  visible.value = true
}

async function onClassChange(classId: number | null) {
  // 切班后选回同一班，班级 ID 相同也要以最近一次查询为准。
  const request = ++studentRequest
  bindStudentId.value = null
  studentList.value = []
  studentState.value = 'idle'
  if (!classId || !visible.value || !canCreate.value) return
  const current = () => request === studentRequest && bindClassId.value === classId && visible.value && canCreate.value
  studentState.value = 'loading'
  try {
    const res = await getStudents({ class_id: classId, page: 1, page_size: 200 })
    if (!current()) return
    if (!Array.isArray(res.list)) {
      studentState.value = 'error'
      return
    }
    studentList.value = res.list
    studentState.value = 'ready'
  } catch {
    if (current()) studentState.value = 'error'
  }
}

async function submit() {
  if (!visible.value || !canCreate.value || saving.value) return
  if (!form.real_name.trim() || !form.nickname.trim()) {
    ElMessage.warning('请核对家长姓名和昵称。')
    return
  }
  if (!bindClassId.value || !studentList.value.some(s => s.id === bindStudentId.value)) {
    ElMessage.warning('请选择学生')
    return
  }
  const phone = rosterPhone(form.phone)
  if (!phone) {
    ElMessage.warning('请核对家长手机号。')
    return
  }
  const access = accessVersion
  const request = formRequest
  const current = () => request === formRequest && visible.value && canCreate.value
  saving.value = true
  try {
    const result = await createParent({
      ...form,
      phone,
      student_bindings: [{ student_id: bindStudentId.value, relation: bindRelation.value, is_primary: bindIsPrimary.value }],
    })
    if (current()) {
      ElMessage.success('已添加')
      visible.value = false
      detailId.value = result.id
    }
    // 取消不撤销已发出的新增。仍在原账号、园所和权限下时，只刷新当前名册。
    if (access === accessVersion && canCreate.value) void load()
  } catch (e: unknown) {
    if (current()) ElMessage.error(rosterError(e, '添加失败，请核对家长资料和监护关系。'))
  } finally {
    if (request === formRequest) saving.value = false
  }
}

function resetFormAccess() {
  ++accessVersion
  resetCreate()
}

watch(canCreate, resetFormAccess, { flush: 'sync' })
watch(canManage, () => { detailId.value = null }, { flush: 'sync' })

function invalidateSession() {
  resetFormAccess()
  detailId.value = null
  ++listRequest
  list.value = []
  total.value = 0
  listError.value = ''
  keyword.value = lastKeyword = ''
  resetPage()
}

watch([
  () => auth.sessionVersion,
  () => auth.user?.id,
  () => auth.user?.roles.find(role => role.role === 'admin')?.kindergarten_id,
], async () => {
  invalidateSession()
  const request = listRequest
  loading.value = !!auth.user
  // 登录代次和资料会分步写入，先清除旧名单，更新完成后只查一次新园。
  await nextTick()
  if (request === listRequest && auth.user) void load()
}, { flush: 'sync' })

onUnmounted(invalidateSession)
onMounted(load)
</script>
