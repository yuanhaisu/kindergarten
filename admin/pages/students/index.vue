<template>
  <el-card shadow="never">
    <template #header>
      <div class="flex flex-wrap justify-between gap-2">
        <span>学生管理</span>
        <div class="flex flex-wrap gap-2">
          <el-upload
            v-if="canImport"
            :key="importVersion"
            :disabled="importing"
            :auto-upload="false"
            :show-file-list="false"
            accept=".xlsx,.xls"
            :on-change="onImportFile"
          >
            <el-button :loading="importing">导入 Excel</el-button>
          </el-upload>
          <el-button @click="doExport">导出名册</el-button>
          <el-button v-if="canManage" type="primary" @click="openCreate">添加学生</el-button>
        </div>
      </div>
    </template>
    <div v-if="canImport" class="mb-4 space-y-2 text-sm leading-6 text-text-muted">
      <p><strong>{{ importRule }}</strong>其他关系请{{ canManage ? '' : '联系有学生管理权限的人员' }}通过「添加学生」逐个录入，并选择实际关系。</p>
      <p>{{ importChecks }}</p>
      <el-alert v-if="importError" type="warning" :closable="false" :title="importError">
        <ul v-if="failedRows.length" class="max-h-44 overflow-y-auto">
          <li v-for="item in failedRows" :key="item.row">第 {{ item.row }} 行 · {{ item.hint }}</li>
        </ul>
      </el-alert>
    </div>
    <SearchBar v-model:keyword="keyword" @search="() => { resetPage(); load() }" @reset="() => { resetPage(); load() }" />
    <el-select v-model="status" placeholder="状态" clearable class="!w-28 mb-4 mr-2" @change="load">
      <el-option label="在读" :value="1" />
      <el-option label="毕业" :value="2" />
      <el-option label="退学" :value="3" />
    </el-select>
    <DataTable
      v-model:page="page"
      v-model:page-size="pageSize"
      :data="list as unknown as Record<string, unknown>[]"
      :loading="loading"
      :total="total"
      @page-change="load"
      @size-change="load"
    >
      <el-table-column prop="name" label="姓名" width="90" fixed="left" />
      <el-table-column prop="student_no" label="学号" width="110" />
      <el-table-column prop="class_name" label="班级" />
      <el-table-column prop="status_label" label="状态" width="90" />
      <el-table-column label="人脸底库" width="100">
        <template #default="{ row }">
          <el-tag :type="faceTagType((row as StudentItem).face_status)" size="small" effect="light">
            {{ (row as StudentItem).face_status_label }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="enroll_date" label="入园日" width="120" />
      <el-table-column label="操作" width="144">
        <template #default="{ row }">
          <el-button link type="primary" @click="openDetail((row as StudentItem).id)">详情</el-button>
          <el-button v-if="canManage" link @click="openEdit(row as StudentItem)">编辑</el-button>
          <el-button link @click="openFaces(row as StudentItem)">底库</el-button>
        </template>
      </el-table-column>
    </DataTable>

    <el-dialog v-model="facesVisible" :before-close="dismissFaces" title="人脸底库照片" width="600px" destroy-on-close>
      <div v-if="faces" class="space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 text-sm">
            <span>注册状态：</span>
            <el-tag :type="faceTagType(faces.status)" size="small">{{ faces.status_label }}</el-tag>
            <span class="text-text-muted">{{ faces.total }}/{{ faces.max_count }} 张</span>
          </div>
          <div v-if="canManage" class="flex items-center gap-2">
            <el-upload
              :key="faceVersion"
              :auto-upload="false"
              :show-file-list="false"
              accept="image/*"
              multiple
              :disabled="!canAddFaces"
              :on-change="onFacePicked"
            >
              <el-button size="small" :disabled="!canAddFaces" :loading="facesBusy">上传照片</el-button>
            </el-upload>
            <el-button v-if="faces.status === 2" size="small" :loading="facesBusy" @click="doRetryFaces">
              重试注册
            </el-button>
          </div>
        </div>
        <el-alert
          v-if="!faces.enabled"
          type="info"
          :closable="false"
          title="本园所未开启人脸识别，暂不能录入底库照片"
        />
        <div v-if="faces.total === 0" class="text-text-muted text-sm py-6 text-center">
          尚未录入人脸照片。<span v-if="canManage">上传 1-5 张正面清晰照片后自动注册到识别底库。</span>
        </div>
        <div v-else class="grid grid-cols-3 gap-3">
          <div
            v-for="f in faces.list"
            :key="f.id"
            class="relative border border-border-hairline rounded-lg overflow-hidden bg-bg-card"
          >
            <img @error="onMediaError" :src="f.face_url" class="w-full h-28 object-cover" alt="底库照片" />
            <div class="p-2 space-y-1">
              <el-tag :type="faceTagType(f.status)" size="small">{{ f.status_label }}</el-tag>
              <div v-if="f.last_error" class="text-xs text-semantic-danger truncate" :title="f.last_error">
                {{ f.last_error }}
              </div>
            </div>
            <el-button
              v-if="canManage"
              class="!absolute top-1 right-1"
              size="small"
              type="danger"
              circle
              :icon="Delete"
              :loading="facesBusy"
              @click="removeFace(f)"
            />
          </div>
        </div>
      </div>
    </el-dialog>
    <el-dialog v-model="detailVisible" title="学生详情" width="560px" destroy-on-close>
      <el-descriptions v-if="detail" :column="1" border size="small">
        <el-descriptions-item label="姓名">{{ detail.name }}</el-descriptions-item>
        <el-descriptions-item label="学号">{{ detail.student_no }}</el-descriptions-item>
        <el-descriptions-item label="班级">{{ detail.class_name }}</el-descriptions-item>
        <el-descriptions-item label="家长">
          <div v-for="p in detail.parents" :key="p.user_id" class="text-sm">
            {{ p.relation_label }} {{ p.name }} {{ p.phone }}
          </div>
        </el-descriptions-item>
      </el-descriptions>
    </el-dialog>
    <el-dialog v-if="canManage" v-model="formVisible" :before-close="dismissCreate" title="添加学生" width="min(520px, 94vw)" top="5vh">
      <el-form :model="studentForm" label-width="90px">
        <el-form-item label="姓名" required><el-input v-model="studentForm.name" aria-label="学生姓名" /></el-form-item>
        <el-form-item label="性别">
          <el-radio-group v-model="studentForm.gender">
            <el-radio :value="1">男</el-radio>
            <el-radio :value="2">女</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="生日" required>
          <el-date-picker v-model="studentForm.birthday" type="date" placeholder="选择日期" value-format="YYYY-MM-DD" class="!w-full" />
        </el-form-item>
        <el-form-item label="班级" required>
          <el-select v-model="studentForm.class_id" class="!w-full" placeholder="请选择班级">
            <el-option v-for="c in classList" :key="c.id" :label="`${c.name} (${c.grade})`" :value="c.id" />
          </el-select>
        </el-form-item>
        <el-divider content-position="left">主要联系人</el-divider>
        <el-form-item label="家长姓名" required>
          <el-input v-model="guardian.name" aria-label="家长姓名" />
        </el-form-item>
        <el-form-item label="家长手机" required>
          <el-input v-model="guardian.phone" aria-label="家长手机号" type="tel" />
        </el-form-item>
        <el-form-item label="关系" required>
          <el-select v-model="guardian.relation" placeholder="请选择与学生的关系">
            <el-option label="爸爸" value="father" />
            <el-option label="妈妈" value="mother" />
            <el-option label="爷爷" value="grandfather" />
            <el-option label="奶奶" value="grandmother" />
            <el-option label="其他" value="other" />
          </el-select>
        </el-form-item>
        <el-form-item label="家长 ID">
          <el-input v-model="guardian.id" aria-label="本园家长 ID" inputmode="numeric" placeholder="仅专属园关联已有家长时填写" />
          <p class="mt-1 text-sm leading-5 text-text-muted">请核实监护关系、家长详情中的 ID 和手机号。专属园留空将新建家长，号码已占用时会拒绝。</p>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="formVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="saveStudent">保存</el-button>
      </template>
    </el-dialog>
  </el-card>
</template>

<script setup lang="ts">
import { Delete } from '@element-plus/icons-vue'
import { rosterError, rosterPhone } from '~/utils/rosterContact'
import type { StudentDetail, StudentFace, StudentFacesResult, StudentItem } from '~/types/api'
import { downloadBlob } from '~/utils/export'
import { getClasses } from '~/api/classes'
import { uploadFile } from '~/api/common'
import {
  addStudentFaces,
  createStudent,
  deleteStudentFace,
  exportStudentsBlob,
  getStudent,
  getStudentFaces,
  getStudents,
  importStudents,
  retryStudentFaces,
} from '~/api/students'
import { useMediaRefresh } from '~/composables/useMediaRefresh'
const onMediaError = useMediaRefresh(() => (load()))

const { page, pageSize, total, resetPage } = usePagination()
const auth = useAuthStore()
const identity = [
  () => auth.sessionVersion,
  () => auth.user?.id,
  () => auth.user?.roles.find(role => role.role === 'admin')?.kindergarten_id,
]
const perm = usePermissionStore()
const canView = computed(() => !!auth.user && perm.loaded && perm.can('student:view'))
const canManage = computed(() => canView.value && perm.can('student:manage'))
const canImport = computed(() => canView.value && perm.can('student:import'))
const loading = ref(false)
const list = ref<StudentItem[]>([])
let listRequest = 0
let session = 0
const route = useRoute()
// 顶栏人员速查跳转过来时预填关键词（/students?keyword=xxx）
const keyword = ref(typeof route.query.keyword === 'string' ? route.query.keyword : '')
const status = ref<number | undefined>()

// 只有建档涉及家长预录。读取、导出和底库错误只复用登录、权限提示。
function studentError(error: unknown, fallback: string, validation = fallback) {
  const status = (error as { status?: number })?.status
  if (status === 401 || status === 403) return rosterError(error, fallback)
  return status === 422 ? validation : fallback
}

// 同页再次速查时组件被复用，须跟随 query 更新并重查
watch(
  () => route.query.keyword,
  (kw) => {
    if (!canView.value) return
    const next = typeof kw === 'string' ? kw : ''
    if (next !== keyword.value) {
      keyword.value = next
      resetPage()
      load()
    }
  },
  { flush: 'sync' },
)

async function load() {
  if (!canView.value) return
  const request = ++listRequest
  loading.value = true
  try {
    const res = await getStudents({
      page: page.value,
      page_size: pageSize.value,
      keyword: keyword.value || undefined,
      status: status.value,
    })
    if (request !== listRequest) return
    list.value = res.list
    total.value = res.total
  } catch (e: unknown) {
    if (request !== listRequest) return
    list.value = []
    total.value = 0
    ElMessage.error(studentError(e, '暂时无法读取学生名册，请重新查询。'))
  } finally {
    if (request === listRequest) loading.value = false
  }
}

const detailVisible = ref(false)
const detail = ref<StudentDetail | null>(null)
let detailRequest = 0
function resetDetail() {
  ++detailRequest
  detailVisible.value = false
  detail.value = null
}

async function openDetail(id: number) {
  if (!canView.value || !list.value.some(row => row.id === id)) return
  resetCreate()
  resetFaces()
  resetDetail()
  const request = detailRequest
  try {
    const result = await getStudent(id)
    if (request !== detailRequest) return
    detail.value = result
    detailVisible.value = true
  } catch (e: unknown) {
    if (request === detailRequest) ElMessage.error(studentError(e, '暂时无法读取学生详情，请重试。'))
  }
}

const classList = ref<{ id: number; name: string; grade: string }[]>([])
const formVisible = ref(false)
const saving = ref(false)
let formAccess = 0
let formRequest = 0
const studentForm = reactive({
  name: '',
  gender: 1,
  birthday: '',
  class_id: null as number | null,
  enroll_date: '',
})
const guardian = reactive({ name: '', phone: '', relation: '', id: '' })

function dismissCreate(done: () => void) {
  formVisible.value = false
  done()
}

function resetCreate() {
  ++formRequest
  formVisible.value = false
  saving.value = false
  classList.value = []
  Object.assign(guardian, { name: '', phone: '', relation: '', id: '' })
  Object.assign(studentForm, {
    name: '',
    gender: 1,
    birthday: '',
    class_id: null,
    enroll_date: new Date().toISOString().slice(0, 10),
  })
}

function invalidateCreate() {
  ++formAccess
  resetCreate()
}

watch([...identity, canManage], invalidateCreate, { flush: 'sync' })
onUnmounted(invalidateCreate)

async function openCreate() {
  if (!canManage.value) return
  resetDetail()
  resetFaces()
  resetCreate()
  const request = formRequest
  const res = await getClasses({ page: 1, page_size: 200 }).catch(() => null)
  if (request !== formRequest || !canManage.value) return
  if (!res || !Array.isArray(res.list)) {
    ElMessage.error('未能读取班级目录，请核对权限后重试。')
    return
  }
  if (!res.list.length) {
    ElMessage.warning('暂无可选班级，请核对班级目录后重试。')
    return
  }
  classList.value = res.list
  studentForm.class_id = res.list[0].id
  formVisible.value = true
}

function openEdit(row: { id: number }) {
  openDetail(row.id)
}

async function saveStudent() {
  if (!formVisible.value || !canManage.value || saving.value) return
  const number = rosterPhone(guardian.phone)
  const name = guardian.name.trim()
  const id = guardian.id.trim()
  if (!studentForm.name.trim() || !studentForm.class_id || !studentForm.birthday) {
    ElMessage.warning('请填写学生姓名、生日和班级。')
    return
  }
  if (!number || !name || !guardian.relation) {
    ElMessage.warning('请核对家长姓名、手机号以及与学生的关系。')
    return
  }
  if (id && (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)))) {
    ElMessage.warning('请填写本园已有家长的有效 ID。')
    return
  }
  const access = formAccess
  const request = formRequest
  const current = () => request === formRequest && formVisible.value && canManage.value
  saving.value = true
  try {
    await createStudent({
      ...studentForm,
      parents: [{
        name, phone: number, relation: guardian.relation, is_primary: true,
        ...(id ? { parent_user_id: Number(id) } : {}),
      }],
    })
    if (current()) {
      ElMessage.success('已创建')
      formVisible.value = false
    }
    // 取消无法撤销已发出的请求。仍在原账号、园所和权限下时，只刷新当前名册。
    if (access === formAccess && canManage.value) void load()
  } catch (e: unknown) {
    if (current()) ElMessage.error(rosterError(e, '保存失败，请核实学生及家长资料。'))
  } finally {
    if (request === formRequest) saving.value = false
  }
}

// ── 人脸底库 ────────────────────────────────────────────────────────
// face_status: 0未录入 1已注册 2注册失败 3注册中
function faceTagType(status: number) {
  switch (status) {
    case 1:
      return 'success'
    case 2:
      return 'danger'
    case 3:
      return 'warning'
    default:
      return 'info'
  }
}

const facesVisible = ref(false)
const faces = ref<StudentFacesResult | null>(null)
const facesBusy = ref(false)
const faceVersion = ref(0)
const faceStudentId = ref(0)
const canAddFaces = computed(
  () => canManage.value && !facesBusy.value && !!faces.value && faces.value.enabled && faces.value.total < faces.value.max_count,
)

function resetFaces() {
  ++faceVersion.value
  facesVisible.value = false
  faceStudentId.value = 0
  faces.value = null
  facesBusy.value = false
}

function dismissFaces(done: () => void) {
  resetFaces()
  done()
}

watch(canManage, resetFaces, { flush: 'sync' })

async function openFaces(row: StudentItem) {
  if (!canView.value || !list.value.some(item => item.id === row.id)) return
  resetCreate()
  resetDetail()
  resetFaces()
  faceStudentId.value = row.id
  facesVisible.value = true
  await refreshFaces()
}

async function refreshFaces() {
  const version = faceVersion.value
  try {
    const result = await getStudentFaces(faceStudentId.value)
    if (version === faceVersion.value) faces.value = result
  } catch (e: unknown) {
    if (version === faceVersion.value) ElMessage.error(studentError(e, '暂时无法读取底库，请重新打开。'))
  }
}

// 每次打开都有独立的文件队列。即使关闭后重开同一名学生，也不能沿用上次操作。
const onFacePicked = computed(() => {
  const version = faceVersion.value
  const studentId = faceStudentId.value
  const files: File[] = []
  return ({ raw }: { raw?: File }) => {
    if (!raw || version !== faceVersion.value || !canAddFaces.value) return
    files.push(raw)
    // ElUpload 多选时逐文件触发，合并同一次选择，只提交一次关联。
    if (files.length === 1) queueMicrotask(() => flushFaceUploads(version, studentId, files.splice(0)))
  }
})

async function flushFaceUploads(version: number, studentId: number, files: File[]) {
  if (version !== faceVersion.value || !canAddFaces.value) return
  facesBusy.value = true
  try {
    const uploaded = await Promise.all(files.map((f) => uploadFile(f, 'face')))
    if (version !== faceVersion.value) return
    const result = await addStudentFaces(studentId, uploaded.map(u => u.id))
    if (version !== faceVersion.value) return
    faces.value = result
    ElMessage.success('已提交注册')
    load()
  } catch (e: unknown) {
    if (version !== faceVersion.value) return
    ElMessage.error(studentError(e, '上传失败，请重试。', '请核对文件格式和照片内容后重试。'))
    await refreshFaces()
  } finally {
    if (version === faceVersion.value) facesBusy.value = false
  }
}

async function doRetryFaces() {
  if (!canManage.value || facesBusy.value || faces.value?.status !== 2) return
  const version = faceVersion.value
  facesBusy.value = true
  try {
    const result = await retryStudentFaces(faceStudentId.value)
    if (version !== faceVersion.value) return
    faces.value = result
    ElMessage.success('已重试注册')
    load()
  } catch (e: unknown) {
    if (version === faceVersion.value) ElMessage.error(studentError(e, '注册失败，请核对底库照片后重试。'))
  } finally {
    if (version === faceVersion.value) facesBusy.value = false
  }
}

async function removeFace(f: StudentFace) {
  if (!canManage.value || facesBusy.value || !faces.value?.list.includes(f)) return
  const version = faceVersion.value
  facesBusy.value = true
  try {
    await deleteStudentFace(faceStudentId.value, f.id)
    if (version !== faceVersion.value) return
    ElMessage.success('已移除')
    await refreshFaces()
    if (version === faceVersion.value) void load()
  } catch (e: unknown) {
    if (version === faceVersion.value) ElMessage.error(studentError(e, '移除失败，请重新打开底库后重试。'))
  } finally {
    if (version === faceVersion.value) facesBusy.value = false
  }
}

const importing = ref(false)
const importVersion = ref(0)
const importRule = '仅当爸爸担任主要联系人时才能批量导入。系统会按此关系登记整份文件中的每一行。'
const importChecks = '请逐行核实真实监护关系。第 3 列填写爸爸的手机号。第 5 列生日可留空，填写时请用 YYYY-MM-DD。专属园关联已有家长时，第 6 列须填核实过的本园家长 ID，第 3 列须与已确认的预录手机号一致。'
const importError = ref('')
const failedRows = ref<{ row: number; hint: string }[]>([])
const importHints = new Map([
  ['姓名不能为空', '请补充学生姓名。'],
  ['班级不能为空', '请补充班级名称。'],
  ['班级不存在', '请核实本园班级名称。'],
  ['手机号格式错误', '请核实爸爸的手机号（第 3 列）。'],
  ['生日格式错误', '请核实第 5 列的生日，按 YYYY-MM-DD 填写有效日期，不能晚于今天。'],
  ['请核对园内家长 ID', '请核实第 6 列的本园家长 ID。'],
  ['请核对本园家长 ID 与已确认手机号，或在家长详情关联孩子', '请在家长详情核实本园家长 ID、手机号及复核状态。'],
])

function invalidateImport() {
  ++importVersion.value
  importing.value = false
  importError.value = ''
  failedRows.value = []
}

watch([...identity, canImport], invalidateImport, { flush: 'sync' })
onUnmounted(invalidateImport)

// ElUpload 延后触发 onChange。选文件时就绑定本轮身份，旧组件排队的事件也要失效。
const onImportFile = computed(() => {
  const version = importVersion.value
  return ({ raw }: { raw?: File }) => confirmImport(version, raw)
})

async function confirmImport(version: number, file?: File) {
  const current = () => version === importVersion.value && canImport.value
  if (!file || !current() || importing.value) return
  importing.value = true
  try {
    const action = await ElMessageBox.confirm(importRule + importChecks, '确认全表监护关系', {
      type: 'warning', confirmButtonText: '已逐行核实，确认导入', cancelButtonText: '取消',
    }).catch(() => null)
    if (action !== 'confirm' || !current()) return
    importError.value = ''
    failedRows.value = []
    const r = await importStudents(file)
    if (!current()) return
    if (r.fail_count) {
      importError.value = `已导入 ${r.success_count} 行，失败 ${r.fail_count} 行。请修正后仅重试失败行。`
      failedRows.value = (r.fail_details || []).map(({ row, reason }) => ({
        row, hint: importHints.get(reason) || '保存失败，请核对本行资料与本园家长档案。',
      }))
    } else {
      ElMessage.success(`已导入 ${r.success_count} 行`)
    }
    load()
  } catch (err: unknown) {
    if (!current()) return
    importError.value = (err as { status?: number })?.status === 422
      ? '请核对 Excel 文件格式和模板列，修正后再导入。'
      : rosterError(err, '未能确认导入结果。请先核对名册和文件格式，避免重复导入。')
  } finally {
    if (current()) importing.value = false
  }
}

async function doExport() {
  const current = session
  try {
    const blob = await exportStudentsBlob({ status: status.value, format: 'xlsx' })
    if (current === session) downloadBlob(blob, '学生名册.xlsx')
  } catch (e: unknown) {
    if (current === session) ElMessage.error(studentError(e, '导出失败'))
  }
}

function invalidateSession() {
  ++session
  ++listRequest
  resetDetail()
  resetFaces()
  keyword.value = ''
  status.value = undefined
  resetPage()
  list.value = []
  total.value = 0
  loading.value = false
}

watch([...identity, canView], async () => {
  invalidateSession()
  const request = listRequest
  // 切换登录可能连续更新身份、权限和园所，清空旧条件后只查一次新名册。
  await nextTick()
  if (request === listRequest && canView.value) void load()
}, { flush: 'sync' })

onUnmounted(invalidateSession)
onMounted(load)
</script>
