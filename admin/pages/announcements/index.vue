<template>
  <el-card shadow="never">
    <template #header>
      <div class="flex justify-between">
        <span>园所公告</span>
        <div>
          <el-button v-if="!loading && coverUploadRequired === null" @click="load">重新加载</el-button>
          <el-button v-if="canManage" type="primary" :disabled="coverUploadRequired === null" @click="openCreate">发布公告</el-button>
        </div>
      </div>
    </template>
    <DataTable
      v-model:page="page"
      v-model:page-size="pageSize"
      :data="list as unknown as Record<string, unknown>[]"
      :loading="loading"
      :total="total"
      @page-change="load"
      @size-change="load"
    >
      <el-table-column prop="title" label="标题" min-width="200" show-overflow-tooltip />
      <el-table-column prop="status_label" label="状态" width="100" />
      <el-table-column prop="view_count" label="浏览" width="80" />
      <el-table-column label="操作" :width="canManage ? 260 : 100">
        <template #default="{ row }">
          <el-button link type="primary" @click="openDetail(row.id)">详情</el-button>
          <template v-if="canManage">
            <el-button link type="primary" @click="openEdit(row.id)">编辑</el-button>
            <el-button link @click="toggleTop(row.id, !row.is_top)">
              {{ row.is_top ? '取消置顶' : '置顶' }}
            </el-button>
            <el-button link type="danger" @click="remove(row.id)">删除</el-button>
          </template>
        </template>
      </el-table-column>
    </DataTable>
    <el-dialog
      v-if="canManage"
      v-model="visible"
      :key="dialogVersion"
      :title="editId ? '编辑公告' : '发布公告'"
      :before-close="closeDialog"
      width="min(560px, calc(100% - 24px))"
      destroy-on-close
    >
      <el-form :model="form" label-width="100px">
        <el-form-item label="标题"><el-input v-model="form.title" /></el-form-item>
        <el-form-item label="内容"><el-input v-model="form.content" type="textarea" :rows="6" /></el-form-item>
        <el-form-item v-if="coverUploadRequired" label="封面">
          <div class="space-y-1">
            <div class="flex flex-wrap items-center gap-3">
              <img
                v-if="form.cover_url"
                :src="form.cover_url"
                alt="公告封面"
                class="h-16 w-24 rounded-lg border border-border-subtle object-contain"
              />
              <el-upload
                :auto-upload="false"
                :show-file-list="false"
                accept=".jpg,.jpeg,.png,.gif,.webp"
                :disabled="uploading || saving"
                :on-change="onCoverPicked"
              >
                <el-button :loading="uploading" :disabled="saving">
                  {{ form.cover_url ? '更换封面' : '上传封面' }}
                </el-button>
              </el-upload>
              <el-button
                v-if="form.cover_url"
                link
                type="danger"
                :disabled="uploading || saving"
                @click="form.cover_url = ''"
              >
                移除封面
              </el-button>
            </div>
            <div class="text-xs text-text-muted">支持 JPG、PNG、GIF、WebP，最大 20 MB</div>
          </div>
        </el-form-item>
        <el-form-item v-else-if="coverUploadRequired === false" label="封面URL"><el-input v-model="form.cover_url" /></el-form-item>
        <el-form-item label="重要">
          <el-switch v-model="form.is_important" />
        </el-form-item>
        <el-form-item label="置顶">
          <el-switch v-model="form.is_top" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="closeDialog">取消</el-button>
        <el-button type="primary" :loading="saving" :disabled="uploading" @click="submit">
          {{ editId ? '保存' : '发布' }}
        </el-button>
      </template>
    </el-dialog>
    <el-dialog v-model="detailVisible" title="公告详情" width="min(640px, calc(100% - 24px))" destroy-on-close :before-close="closeDialog">
      <div v-loading="detailLoading" class="space-y-3">
        <template v-if="detail">
          <div>
            <div class="text-base font-semibold text-slate-800">{{ detail.title }}</div>
            <div class="mt-1 text-xs text-slate-500">
              <span class="mr-3">状态：{{ getStatusLabel(detail.status) }}</span>
              <span class="mr-3">浏览：{{ detail.view_count }}</span>
              <span>发布：{{ detail.published_at || '-' }}</span>
            </div>
          </div>
          <div class="rounded bg-slate-50 p-3 text-sm leading-6 text-slate-700 whitespace-pre-wrap">
            {{ detail.content || '暂无内容' }}
          </div>
          <div class="text-xs text-slate-500">
            创建人：{{ detail.creator?.nickname || '-' }} · 创建时间：{{ detail.created_at || '-' }}
          </div>
        </template>
      </div>
      <template #footer>
        <el-button @click="closeDialog">关闭</el-button>
      </template>
    </el-dialog>
  </el-card>
</template>

<script setup lang="ts">
import type { AnnouncementDetail, AnnouncementItem } from '~/types/api'
import { uploadFile } from '~/api/common'
import {
  createAnnouncement,
  deleteAnnouncement,
  getAnnouncement,
  getAnnouncements,
  setAnnouncementTop,
  updateAnnouncement,
} from '~/api/announcements'

const auth = useAuthStore()
const permissions = usePermissionStore()
const canManage = computed(() => permissions.loaded && permissions.can('announcement:manage'))
const { page, pageSize, total } = usePagination()
let sessionVersion = 0
let listVersion = 0
const loading = ref(true)
const list = ref<AnnouncementItem[]>([])
const coverUploadRequired = ref<boolean | null>(null)
const dialogVersion = ref(0)
const uploading = ref(false)
const editId = ref<number | null>(null)
const saving = ref(false)
const detailVisible = ref(false)
const detailLoading = ref(false)
const detail = ref<AnnouncementDetail | null>(null)

function clearList() {
  coverUploadRequired.value = null
  list.value = []
  total.value = 0
}

async function load() {
  const version = ++listVersion
  loading.value = true
  try {
    const res = await getAnnouncements({ page: page.value, page_size: pageSize.value })
    if (version !== listVersion) return
    coverUploadRequired.value = res.cover_upload_required === true
    list.value = res.list
    total.value = res.total
  } catch (e: unknown) {
    if (version !== listVersion) return
    clearList()
    closeDialog()
    ElMessage.error(e instanceof Error ? e.message : '加载失败')
  } finally {
    if (version === listVersion) loading.value = false
  }
}

const visible = ref(false)
const emptyForm = () => ({
  title: '',
  content: '',
  cover_url: '',
  is_important: false,
  is_top: false,
})
const form = reactive(emptyForm())
let initial = emptyForm()

// 重新打开同一条公告也属于新的编辑，旧请求不得写回表单或解除新上传的保存限制。
function closeDialog() {
  dialogVersion.value++
  visible.value = false
  detailVisible.value = false
  detail.value = null
  editId.value = null
  uploading.value = false
  saving.value = false
  initial = emptyForm()
  Object.assign(form, initial)
}

async function onCoverPicked({ raw }: { raw?: File }) {
  if (!canManage.value || !visible.value || !coverUploadRequired.value || !raw || uploading.value || saving.value) return
  if (!/\.(jpe?g|png|gif|webp)$/i.test(raw.name)) {
    ElMessage.warning('请使用 JPG、PNG、GIF 或 WebP 图片')
    return
  }
  if (raw.size > 20 * 1024 * 1024) {
    ElMessage.warning('封面不能超过 20 MB')
    return
  }
  const version = dialogVersion.value
  uploading.value = true
  try {
    const uploaded = await uploadFile(raw, 'announcement')
    if (version !== dialogVersion.value) return
    if (!uploaded.file_url?.trim()) throw new Error('未取得封面地址')
    form.cover_url = uploaded.file_url
  } catch {
    if (version === dialogVersion.value) ElMessage.error('封面上传失败，请重试')
  } finally {
    if (version === dialogVersion.value) uploading.value = false
  }
}

function openCreate() {
  if (!canManage.value || coverUploadRequired.value === null) return
  closeDialog()
  visible.value = true
}

async function openEdit(id: number) {
  if (!canManage.value || coverUploadRequired.value === null) return
  closeDialog()
  const version = dialogVersion.value
  try {
    const res = await getAnnouncement(id)
    if (version !== dialogVersion.value) return
    if (res.id !== id) throw new Error('公告信息不一致，请重新加载')
    editId.value = id
    initial = {
      title: res.title ?? '',
      content: res.content ?? '',
      cover_url: res.cover_url ?? '',
      is_important: !!res.is_important,
      is_top: !!res.is_top,
    }
    Object.assign(form, initial)
    visible.value = true
  } catch (e: unknown) {
    if (version === dialogVersion.value) ElMessage.error(e instanceof Error ? e.message : '加载详情失败')
  }
}

function getStatusLabel(status: number) {
  if (status === 0) return '草稿'
  if (status === 1) return '定时发布'
  if (status === 2) return '已发布'
  if (status === 3) return '已撤回'
  return `状态${status}`
}

async function openDetail(id: number) {
  closeDialog()
  const version = dialogVersion.value
  detailVisible.value = true
  detailLoading.value = true
  try {
    const res = await getAnnouncement(id)
    if (version === dialogVersion.value) detail.value = res
  } catch (e: unknown) {
    if (version !== dialogVersion.value) return
    ElMessage.error(e instanceof Error ? e.message : '加载详情失败')
    detailVisible.value = false
  } finally {
    if (version === dialogVersion.value) detailLoading.value = false
  }
}

async function submit() {
  if (!canManage.value || !visible.value || uploading.value || saving.value || coverUploadRequired.value === null) return
  if (!form.title.trim()) {
    ElMessage.warning('请填写标题')
    return
  }
  const version = dialogVersion.value
  saving.value = true
  const body: Record<string, unknown> = { ...form, title: form.title.trim() }
  try {
    if (editId.value) {
      // 只发送本次编辑的字段。上传封面期间其他人可能已改过正文或置顶。
      for (const [key, value] of Object.entries({ ...initial, title: initial.title.trim() })) {
        if (body[key] === value) delete body[key]
      }
      if (!Object.keys(body).length) {
        closeDialog()
        void load()
        return
      }
      await updateAnnouncement(editId.value, body)
    } else {
      await createAnnouncement({ ...body, target_roles: ['parent', 'teacher'], attachments: [], scheduled_at: null })
    }
    if (version !== dialogVersion.value) return
    ElMessage.success(editId.value ? '已更新' : '已发布')
    closeDialog()
    load()
  } catch (e: unknown) {
    if (version === dialogVersion.value) ElMessage.error(e instanceof Error ? e.message : '失败')
  } finally {
    if (version === dialogVersion.value) saving.value = false
  }
}

async function toggleTop(id: number, is_top: boolean) {
  if (!canManage.value) return
  const session = sessionVersion
  try {
    await setAnnouncementTop(id, { is_top })
    if (session === sessionVersion) load()
  } catch (e: unknown) {
    if (session === sessionVersion) ElMessage.error(e instanceof Error ? e.message : '失败')
  }
}

async function remove(id: number) {
  if (!canManage.value) return
  const session = sessionVersion
  try {
    await ElMessageBox.confirm('确定删除？', '提示', { type: 'warning' })
    if (!canManage.value || session !== sessionVersion) return
    await deleteAnnouncement(id)
    if (session !== sessionVersion) return
    ElMessage.success('已删除')
    load()
  } catch {
    /* */
  }
}

watch(canManage, allowed => {
  if (allowed) return
  sessionVersion++
  // 即使详情还在加载，也使之前发起的编辑、选图和保存全部失效。
  if (!detailVisible.value) closeDialog()
}, { flush: 'sync' })

function invalidateSession() {
  sessionVersion++
  listVersion++
  clearList()
  closeDialog()
}

watch([
  () => auth.sessionVersion,
  () => auth.user?.id,
  () => auth.user?.roles.find(role => role.role === 'admin')?.kindergarten_id,
], async () => {
  invalidateSession()
  const session = sessionVersion
  page.value = 1
  loading.value = true
  // setSession 先更新登录代次，再写入凭据与资料。立即撤下旧内容，等本次更新完成后再请求。
  await nextTick()
  if (session === sessionVersion && auth.user) load()
}, { flush: 'sync' })

onMounted(load)
onUnmounted(invalidateSession)
</script>
