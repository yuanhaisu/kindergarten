<template>
  <el-card shadow="never">
    <template #header>
      <div class="flex justify-between">
        <span>家长管理</span>
        <el-button v-if="canManage" type="primary" @click="openDialog">添加家长</el-button>
      </div>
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
    <el-dialog v-if="canManage" v-model="visible" title="添加家长" width="min(480px, 94vw)">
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
          <el-select v-model="bindStudentId" class="!w-full" placeholder="请先选择班级" :disabled="!bindClassId">
            <el-option v-for="s in studentList" :key="s.id" :label="`${s.name}(${s.student_no})`" :value="s.id" />
          </el-select>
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

const perm = usePermissionStore()
const canManage = computed(() => perm.loaded && perm.can('parent:manage'))
const detailId = ref<number | null>(null)
const visible = ref(false)
const saving = ref(false)
const classList = ref<{ id: number; name: string; grade: string }[]>([])
const studentList = ref<{ id: number; name: string; student_no: string }[]>([])
const bindClassId = ref<number | null>(null)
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

async function openDialog() {
  if (!canManage.value) return
  Object.assign(form, { real_name: '', nickname: '', phone: '' })
  bindRelation.value = 'mother'
  bindIsPrimary.value = true
  bindClassId.value = null
  bindStudentId.value = null
  studentList.value = []
  // 加载班级列表
  try {
    const res = await getClasses({ page: 1, page_size: 200 })
    classList.value = (res.list || []) as unknown as { id: number; name: string; grade: string }[]
  } catch { /* keep empty */ }
  visible.value = true
}

async function onClassChange(classId: number | null) {
  bindStudentId.value = null
  studentList.value = []
  if (!classId) return
  try {
    const res = await getStudents({ class_id: classId, page: 1, page_size: 200 })
    if (bindClassId.value !== classId || !canManage.value) return
    studentList.value = ((res.list || []) as unknown as { id: number; name: string; student_no: string }[])
  } catch { /* keep empty */ }
}

async function submit() {
  if (!canManage.value || saving.value) return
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
  saving.value = true
  try {
    const result = await createParent({
      ...form,
      phone,
      student_bindings: [{ student_id: bindStudentId.value, relation: bindRelation.value, is_primary: bindIsPrimary.value }],
    })
    ElMessage.success('已添加')
    visible.value = false
    if (canManage.value) detailId.value = result.id
    load()
  } catch (e: unknown) {
    ElMessage.error(rosterError(e, '添加失败，请核对家长资料和监护关系。'))
  } finally {
    saving.value = false
  }
}

watch(canManage, () => {
  detailId.value = null
  visible.value = false
})

onMounted(load)
</script>
