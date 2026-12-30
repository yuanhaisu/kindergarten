<template>
  <el-card shadow="never">
    <template #header>
      <div class="flex justify-between">
        <span>老师管理</span>
        <el-button v-if="canManage" type="primary" :disabled="!canListClasses" @click="openCreate">添加老师</el-button>
      </div>
      <p v-if="canManage && !canListClasses" class="mt-2 text-sm text-text-muted">添加老师和调整带班需要查看班级的权限，请联系园长。</p>
    </template>
    <SearchBar v-model:keyword="keyword" @search="() => { resetPage(); load() }" @reset="() => { resetPage(); load() }" />
    <DataTable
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
          <el-button link type="primary" @click="detailId = row.id">详情</el-button>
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
      <el-table-column label="带班" min-width="200">
        <template #default="{ row }">
          {{
            (row as TeacherItem).classes
              ?.map((c) => `${c.class_name}(${c.title_label})`)
              .join('、') || '-'
          }}
        </template>
      </el-table-column>
      <el-table-column prop="status_label" label="状态" width="90" />
      <el-table-column v-if="canManage" label="操作" width="146">
        <template #default="{ row }">
          <div v-if="row.id" class="grid grid-cols-2 gap-x-1 gap-y-2 [&_.el-button]:!ml-0 [&_.el-button]:!px-0">
            <el-button link @click="openEdit(row as TeacherItem)">编辑</el-button>
            <el-button
              v-if="!loading && row.status === 1 && (!row.contact || row.contact.confirmed)"
              link type="success" @click="invitation = { id: row.id, name: row.nickname }"
            >邀请</el-button>
            <el-button link @click="changeStatus(row as TeacherItem)">
              {{ statusAction(row as TeacherItem) }}
            </el-button>
            <el-button link type="danger" @click="remove(row.id)">删除</el-button>
          </div>
        </template>
      </el-table-column>
    </DataTable>
    <el-dialog v-if="canManage" v-model="visible" :before-close="dismissForm" :title="editingId ? '编辑老师' : '添加老师'" width="min(480px, 94vw)">
      <el-form :model="form" label-width="100px">
        <el-form-item label="真实姓名" :required="!editingId">
          <el-input v-model="form.real_name" aria-label="老师姓名" :readonly="!!editingId" />
        </el-form-item>
        <el-form-item label="昵称" :required="!canKeepEmptyNickname">
          <el-input v-model="form.nickname" aria-label="老师昵称" />
        </el-form-item>
        <el-form-item label="手机" :required="!editingId || !!currentPhone">
          <p v-if="initialContact" class="text-sm leading-5 text-text-muted">请在详情中首次登记并复核联系方式。</p>
          <el-input v-else v-model="form.phone" type="tel" aria-label="老师手机号" autocomplete="off" />
          <p v-if="editingContact && !initialContact" class="mt-1 text-sm leading-5 text-text-muted">换号前请先在详情解绑原微信，换号后需重新复核并领取邀请。</p>
          <p v-else-if="editingId && !editingContact" class="mt-1 text-sm leading-5 text-text-muted">{{ sharedTeacherGuidance }}</p>
        </el-form-item>
        <el-form-item label="性别">
          <el-radio-group v-model="form.gender">
            <el-radio :value="1">男</el-radio>
            <el-radio :value="2">女</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="带班" :required="!editingId">
          <div v-if="assignmentsLocked" class="w-full text-sm leading-5">
            <p v-for="item in originalClasses" :key="item.class_id">{{ item.class_name }} · {{ item.title_label }}</p>
            <p v-if="departed" class="mt-1 text-text-muted">老师已离职，恢复在职后才能调整带班。</p>
            <p v-else class="mt-1 text-text-muted">未能读取班级目录，当前仅可查看带班信息。</p>
          </div>
          <div v-else class="w-full">
            <div v-for="(item, i) in form.class_assignments" :key="i" class="mb-2 flex flex-wrap gap-2">
              <el-select v-model="item.class_id" placeholder="选择班级" class="min-w-28 flex-1">
                <el-option v-for="c in classList" :key="c.id" :label="c.name" :value="c.id" />
              </el-select>
              <el-select v-model="item.title" placeholder="职称" class="!w-28">
                <el-option v-for="t in titleOptions" :key="t.value" :label="t.label" :value="t.value" />
              </el-select>
              <el-button
                :disabled="form.class_assignments.length <= 1"
                @click="removeClassAssignment(i)"
              >删除</el-button>
            </div>
            <el-button link type="primary" @click="addClassAssignment">+ 添加班级</el-button>
          </div>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="visible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="submit">保存</el-button>
      </template>
    </el-dialog>
    <MemberContactDrawer
      v-if="detailId" :key="detailId" role="teacher" :user-id="detailId"
      @close="detailId = null" @changed="load"
    />

    <TeacherInviteDialog
      v-if="canManage && invitation" :key="invitation.id" :user-id="invitation.id"
      :name="invitation.name" :initial="invitation.initial" @close="invitation = null"
    />
  </el-card>
</template>

<script setup lang="ts">
import { nextTick } from 'vue'
import MemberContactDrawer from '~/components/roster/MemberContactDrawer.vue'
import TeacherInviteDialog from '~/components/roster/TeacherInviteDialog.vue'
import { needsFirstContact, rosterError, rosterPhone, sharedTeacherGuidance } from '~/utils/rosterContact'
import type { ClassItem, TeacherItem } from '~/types/api'
import { getClasses } from '~/api/classes'
import {
  createTeacher,
  deleteTeacher,
  getTeacher,
  getTeachers,
  updateTeacher,
  updateTeacherStatus,
} from '~/api/teachers'

const { page, pageSize, total, resetPage } = usePagination()
const loading = ref(false)
const list = ref<TeacherItem[]>([])
const route = useRoute()
// 顶栏人员速查跳转过来时预填关键词（/teachers?keyword=xxx）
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

// 离职、改号或复核后不得由旧查询恢复已经失效的邀请入口。
let listRequest = 0
async function load() {
  const request = ++listRequest
  loading.value = true
  try {
    const res = await getTeachers({
      page: page.value,
      page_size: pageSize.value,
      keyword: keyword.value || undefined,
    })
    if (request !== listRequest) return
    list.value = res.list
    total.value = res.total
  } catch (e: unknown) {
    if (request !== listRequest) return
    list.value = []
    total.value = 0
    ElMessage.error(rosterError(e, '暂时无法读取老师名册，请重新查询。'))
  } finally {
    if (request === listRequest) loading.value = false
  }
}

const auth = useAuthStore()
const perm = usePermissionStore()
const canManage = computed(() => perm.loaded && perm.can('teacher:manage'))
const canListClasses = computed(() => perm.loaded && perm.can('student:view'))
const detailId = ref<number | null>(null)
const invitation = ref<{ id: number; name: string; initial?: { token: string; expires_at: string; status: number } } | null>(null)
// 只保留编辑所需的基准，不缓存完整档案或证件字段。
const original = ref<Pick<TeacherItem, 'classes' | 'contact' | 'status' | 'phone' | 'nickname' | 'gender'> | null>(null)
const editingContact = computed(() => !!original.value?.contact)
const initialContact = computed(() => needsFirstContact(original.value))
const departed = computed(() => editingContact.value && original.value?.status !== 1)
const originalClasses = computed(() => original.value?.classes || [])
const currentPhone = computed(() => original.value?.phone || '')
let formRequest = 0
let disposed = false
let accessVersion = 0
function activeAccess(version: number) {
  return !disposed && accessVersion === version && canManage.value
}
onUnmounted(() => {
  disposed = true
  ++listRequest
  ++formRequest
  statusNotice?.close()
})
let statusNotice: { close(): void } | undefined
const visible = ref(false)
const saving = ref(false)
const editingId = ref<number | null>(null)
const canKeepEmptyNickname = computed(() =>
  !!editingId.value && editingContact.value && original.value?.nickname === '')
type ClassAssignment = Pick<TeacherItem['classes'][number], 'class_id' | 'title'>
const form = reactive({
  real_name: '',
  nickname: '',
  phone: '',
  gender: 2,
  education: '本科',
  major: '学前教育',
  certificate_no: '',
  join_date: '',
  class_assignments: [] as ClassAssignment[],
})

const classList = ref<ClassItem[]>([])
const assignmentsLocked = computed(() => departed.value || !canListClasses.value ||
  (!!editingId.value && classList.value.length === 0))
const titleOptions = [
  { value: 'head', label: '班主任' },
  { value: 'assistant', label: '配班老师' },
  { value: 'nursery', label: '保育员' },
]

async function loadClassOptions(request: number) {
  if (!canListClasses.value) return false
  if (classList.value.length) return true
  try {
    const res = await getClasses({ page_size: 200 })
    if (request !== formRequest || !canListClasses.value || !Array.isArray(res.list)) return false
    classList.value = res.list
    return true
  } catch {
    // 没有目录时，已有档案仍可换号。新老师必须先指派带班。
    return false
  }
}

function dismissForm(done: () => void) {
  visible.value = false
  done()
}

async function openCreate() {
  if (!canManage.value || !canListClasses.value) return
  statusNotice?.close()
  const request = ++formRequest
  editingId.value = null
  original.value = null
  Object.assign(form, {
    real_name: '',
    nickname: '',
    phone: '',
    gender: 2,
    education: '本科',
    major: '学前教育',
    certificate_no: '',
    join_date: new Date().toISOString().slice(0, 10),
    class_assignments: [{ class_id: 0, title: 'assistant' }],
  })
  const loaded = await loadClassOptions(request)
  if (request !== formRequest || !canManage.value || !canListClasses.value) return
  if (!loaded) {
    ElMessage.error('未能读取班级目录，请核对权限后重试。')
    return
  }
  if (!classList.value.length) {
    ElMessage.warning('暂无可选班级，请核对班级目录后重试。')
    return
  }
  visible.value = true
}

function addClassAssignment() {
  form.class_assignments.push({ class_id: 0, title: 'assistant' })
}
function removeClassAssignment(i: number) {
  form.class_assignments.splice(i, 1)
}

function sameClassAssignments(current: ClassAssignment[], original: ClassAssignment[]) {
  if (current.length !== original.length) return false
  const sortedKeys = (assignments: ClassAssignment[]) =>
    assignments.map(({ class_id, title }) => `${class_id}:${title}`).sort()
  const originalKeys = sortedKeys(original)
  return sortedKeys(current).every((key, index) => key === originalKeys[index])
}

async function openEdit(row: TeacherItem) {
  if (!canManage.value) return
  statusNotice?.close()
  const request = ++formRequest
  try {
    const detail = await getTeacher(row.id)
    if (request !== formRequest || !canManage.value || detail.id !== row.id) return
    if (!detail.contact || detail.status === 1) await loadClassOptions(request)
    if (request !== formRequest || !canManage.value) return
    editingId.value = row.id
    const { classes, contact, status, phone, nickname, gender } = detail
    original.value = { classes, contact, status, phone, nickname, gender }
    Object.assign(form, {
      real_name: detail.real_name || '',
      nickname: detail.nickname || '',
      phone: currentPhone.value,
      gender: detail.gender || 0,
      education: detail.education || '',
      class_assignments: detail.classes.map((item) => ({
        class_id: item.class_id,
        title: item.title,
      })),
    })
    visible.value = true
  } catch (e: unknown) {
    if (request === formRequest && canManage.value) ElMessage.error(rosterError(e, '加载老师详情失败'))
  }
}

async function submit() {
  if (!canManage.value || saving.value || (!editingId.value && !canListClasses.value)) return
  const keepEmptyNickname = canKeepEmptyNickname.value && form.nickname === ''
  if ((!editingId.value && !form.real_name.trim()) || (!keepEmptyNickname && !form.nickname.trim())) {
    ElMessage.warning('请核对老师姓名和昵称。')
    return
  }
  // 仅在新增或主动编辑时规范化。保留旧档案的原始号码和绑定。
  const id = editingId.value
  const phoneEdited = !id || (!initialContact.value && form.phone !== currentPhone.value)
  const number = phoneEdited ? rosterPhone(form.phone) : currentPhone.value
  if (phoneEdited && !number) {
    ElMessage.warning('请核对老师手机号。')
    return
  }
  if (!editingId.value && !form.class_assignments.some(a => a.class_id > 0)) {
    ElMessage.warning('请至少选择一个任教班级。')
    return
  }
  const request = formRequest
  const access = accessVersion
  const current = () => activeAccess(access) && request === formRequest && visible.value && id === editingId.value
  const reloadRoster = () => {
    if (activeAccess(access)) void load()
  }
  saving.value = true
  try {
    const payload = {
      ...form,
      phone: number,
      class_assignments: form.class_assignments.filter((a) => a.class_id > 0),
    }
    if (id) {
      const { nickname, phone, gender, class_assignments } = payload
      const changed = phoneEdited && phone !== currentPhone.value
      const reopenDetail = changed && !!editingContact.value
      // 换号等普通编辑不应撤回其他管理员刚刚完成的调班。
      const replaceClasses = !assignmentsLocked.value && !sameClassAssignments(class_assignments, originalClasses.value)
      const updates = {
        ...(nickname !== original.value?.nickname ? { nickname } : {}),
        ...(gender && gender !== original.value?.gender ? { gender } : {}),
        ...(replaceClasses ? { class_assignments } : {}),
        ...(changed ? { phone, original_phone: currentPhone.value } : {}),
      }
      if (!Object.keys(updates).length) {
        visible.value = false
        editingId.value = null
        return reloadRoster()
      }
      await updateTeacher(id, updates)
      if (!current()) return reloadRoster()
      if (reopenDetail) detailId.value = id
      ElMessage.success('已更新')
    } else {
      const res = await createTeacher(payload)
      if (!current()) return reloadRoster()
      if (res.invite_code && res.expires_at) {
        invitation.value = {
          id: res.id, name: payload.nickname,
          initial: { token: res.invite_code, expires_at: res.expires_at, status: 1 },
        }
      } else {
        detailId.value = res.id
      }
      ElMessage.success(res.invite_code ? '已添加' : '已添加，请在老师详情中复核联系方式。')
    }
    visible.value = false
    editingId.value = null
    reloadRoster()
  } catch (e: unknown) {
    if (current()) ElMessage.error(rosterError(e, '保存失败，请检查老师资料及带班信息。'))
  } finally {
    if (request === formRequest) saving.value = false
  }
}

function resetActions() {
  ++accessVersion
  ++formRequest
  statusNotice?.close()
  statusNotice = undefined
  detailId.value = null
  invitation.value = null
  visible.value = false
  form.phone = ''
  original.value = null
  classList.value = []
}

watch(canManage, (allowed) => {
  resetActions()
  // 仅查看的响应省略 contact，权限提升时不能将旧名单当成共享园。
  if (allowed) void load()
}, { flush: 'sync' })

watch([
  () => auth.sessionVersion,
  () => auth.user?.id,
  () => auth.user?.roles.find(role => role.role === 'admin')?.kindergarten_id,
], async () => {
  resetActions()
  const request = ++listRequest
  list.value = []
  total.value = 0
  keyword.value = ''
  resetPage()
  loading.value = false
  // 同一轮登录的用户、园所和权限可能分几步同步。只重新读取最后一个身份。
  await nextTick()
  if (!disposed && request === listRequest && auth.user && perm.loaded && perm.can('teacher:view')) void load()
}, { flush: 'sync' })

watch(canListClasses, (allowed) => {
  if (allowed) return
  classList.value = []
  if (!editingId.value) visible.value = false
})

watch(visible, (open) => {
  if (open) return
  ++formRequest
  saving.value = false
  original.value = null
  form.phone = ''
}, { flush: 'sync' })

function statusAction(row: TeacherItem) {
  return row.status === 1 ? '设为离职' : '恢复在职'
}

async function changeStatus(row: TeacherItem) {
  if (!canManage.value) return
  const access = accessVersion
  statusNotice?.close()
  const leaving = row.status === 1
  const action = statusAction(row)
  const message = leaving
    ? `确定将「${row.nickname}」设为离职吗？本园发给该老师的未使用邀请将失效，复职后需重新邀请才能绑定微信。`
    : `确定将「${row.nickname}」恢复为在职吗？旧邀请不会恢复，${row.contact ? '请先复核联系方式，再重新邀请。' : '如需绑定微信，请重新邀请。'}`
  try {
    await ElMessageBox.confirm(message, action, { type: 'warning', confirmButtonText: action, cancelButtonText: '取消' })
  } catch {
    return
  }
  if (!activeAccess(access)) return
  try {
    await updateTeacherStatus(row.id, { status: leaving ? 2 : 1 })
    if (!activeAccess(access)) return
    statusNotice = ElMessage.success(leaving ? '已设为离职' : '已恢复在职')
    await load()
  } catch (error) {
    if (activeAccess(access)) ElMessage.error(rosterError(error, '更新老师状态失败'))
  }
}

async function remove(id: number) {
  if (!canManage.value) return
  const access = accessVersion
  try {
    await ElMessageBox.confirm('确定删除该老师？', '提示', { type: 'warning' })
    if (!activeAccess(access)) return
    await deleteTeacher(id)
    if (!activeAccess(access)) return
    ElMessage.success('已删除')
    load()
  } catch (error) {
    if (activeAccess(access) && error !== 'cancel' && error !== 'close') ElMessage.error(rosterError(error, '操作失败，请重新核对老师档案。'))
  }
}

onMounted(load)
</script>
