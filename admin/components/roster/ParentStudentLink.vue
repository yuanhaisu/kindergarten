<template>
  <section aria-labelledby="link-student-title" class="space-y-3 border-t border-border-subtle pt-4">
    <h3 id="link-student-title" class="font-semibold">关联本园在读孩子</h3>
    <p class="leading-6 text-text-muted">请先核实监护关系。关联后，家长可查看该孩子的本园资料，原有关联不变。</p>
    <form class="flex gap-2" @submit.prevent="search(1)">
      <el-input
        v-model="keyword" aria-label="孩子姓名或学号" placeholder="输入孩子姓名或学号"
        autocomplete="off" clearable :disabled="saving"
      />
      <el-button :loading="searching" :disabled="saving || !keyword.trim()" @click="search(1)">查询</el-button>
    </form>
    <p v-if="problem" role="alert" class="text-semantic-danger">{{ problem }}</p>
    <template v-if="searched">
      <p v-if="!results.length" role="status" class="text-text-muted">本页没有可关联的在读孩子，已关联的孩子不会重复列出。</p>
      <button
        v-for="row in results" :key="row.id" type="button"
        class="flex w-full items-center justify-between gap-2 rounded-lg border border-border-subtle p-3 text-left"
        :aria-label="'选择' + summary(row)" :aria-pressed="selected?.id === row.id"
        :disabled="saving" @click="choose(row)"
      >
        <span class="break-all"><strong>{{ row.name }}</strong> · {{ row.class_name }} · {{ row.student_no }}</span>
        <span class="shrink-0 font-medium" :class="{ 'text-semantic-success': selected?.id === row.id }">
          {{ selected?.id === row.id ? '已选择' : '选择' }}
        </span>
      </button>
      <div v-if="total > pageSize" class="flex items-center justify-between">
        <el-button size="small" :disabled="saving || page <= 1" @click="search(page - 1)">上一页</el-button>
        <span>第 {{ page }} 页</span>
        <el-button size="small" :disabled="saving || page * pageSize >= total" @click="search(page + 1)">下一页</el-button>
      </div>
    </template>
    <el-form v-if="selected" label-position="top" :disabled="saving" @submit.prevent>
      <el-form-item label="这位家长是孩子的" required>
        <el-radio-group v-model="relation">
          <el-radio value="father">爸爸</el-radio>
          <el-radio value="mother">妈妈</el-radio>
          <el-radio value="grandfather">爷爷</el-radio>
          <el-radio value="grandmother">奶奶</el-radio>
          <el-radio value="other">其他</el-radio>
        </el-radio-group>
      </el-form-item>
      <el-form-item label="是否为主要联系人" required>
        <el-radio-group v-model="primary">
          <el-radio value="yes">是</el-radio>
          <el-radio value="no">否</el-radio>
        </el-radio-group>
      </el-form-item>
      <p class="break-all leading-6">将「{{ parentName }}」与「{{ summary(selected) }}」关联，请核对姓名、班级和学号。</p>
    </el-form>
    <div class="flex justify-end">
      <el-button :disabled="saving" @click="emit('cancel')">取消关联</el-button>
      <el-button type="primary" :disabled="!ready" :loading="saving" @click="confirm">确认关联</el-button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { getStudents } from '~/api/students'
import type { ParentStudentLinkInput } from '~/api/parents'
import type { ParentItem, StudentItem } from '~/types/api'

const props = defineProps<{ children: ParentItem['children']; parentName: string; saving: boolean }>()
const emit = defineEmits<{ cancel: []; confirm: [data: ParentStudentLinkInput] }>()
const keyword = ref('')
const results = ref<StudentItem[]>([])
const searching = ref(false)
const searched = ref(false)
const pageSize = 10
const page = ref(1)
const total = ref(0)
const problem = ref('')
const selected = ref<StudentItem>()
const primary = ref<'yes' | 'no'>()
const relation = ref<ParentStudentLinkInput['relation']>()
const ready = computed(() => !props.saving && !!selected.value && !!relation.value && !!primary.value)
let queryId = 0

function summary(row: StudentItem) {
  return [row.class_name, row.name, row.student_no].join(' ')
}

function choose(row?: StudentItem) {
  if (props.saving) return
  selected.value = row
  relation.value = undefined
  primary.value = undefined
}

function clearSearch() {
  queryId++
  searching.value = searched.value = false
  results.value = []
  problem.value = ''
  choose()
}

watch(keyword, clearSearch, { flush: 'sync' })
onBeforeUnmount(() => { queryId++ })

function eligible(row: StudentItem) {
  return row.status === 1 && Number.isSafeInteger(row.id) && row.id > 0 &&
    Number.isSafeInteger(row.class_id) && row.class_id > 0 &&
    !props.children.some(child => child.student_id === row.id)
}

async function search(target: number) {
  const query = keyword.value.trim()
  if (!query || props.saving || searching.value || target < 1) return
  clearSearch()
  const current = queryId
  searching.value = true
  try {
    const data = await getStudents({ keyword: query, page: target, page_size: pageSize, status: 1 })
    if (current !== queryId) return
    results.value = data.list.filter(eligible)
    page.value = target
    total.value = data.total
    searched.value = true
  } catch {
    if (current === queryId) problem.value = '未能查询在读孩子，请核对权限后重新查询。'
  } finally {
    if (current === queryId) searching.value = false
  }
}

function confirm() {
  const row = selected.value
  if (!ready.value || !row || !eligible(row) || !relation.value || !primary.value) return
  emit('confirm', {
    student_id: row.id, class_id: row.class_id, relation: relation.value, is_primary: primary.value === 'yes',
  })
}
</script>
