<template>
  <el-dialog
    v-model="visible"
    title="邀请老师加入小程序"
    width="min(480px, 94vw)"
    @close="clear"
    @closed="emit('close')"
  >
    <div class="space-y-3">
      <p ref="teacherLabel" tabindex="-1" class="font-medium">{{ name }} · 老师 ID {{ userId }}</p>
      <el-skeleton v-if="loading" :rows="3" animated />
      <template v-else-if="invite">
        <p>请核对老师身份，只向本人交付邀请。</p>
        <img
          v-if="qrUrl" :src="qrUrl" alt="邀请小程序码"
          class="mx-auto h-48 w-48 max-w-full" @error="qrUnavailable"
        />
        <el-input readonly :model-value="link" aria-label="邀请路径">
          <template #append><el-button @click="copy">复制</el-button></template>
        </el-input>
        <p class="break-all">邀请码 {{ invite.token }}</p>
        <p class="text-text-muted">有效期至 {{ new Date(invite.expires_at).toLocaleString('zh-CN') }}</p>
      </template>
      <p v-else-if="!problem">暂无有效邀请。请确认老师在职、联系方式已核实且未绑定其他微信。</p>
      <p v-if="problem" role="alert" class="leading-6 text-semantic-danger">{{ problem }}</p>
    </div>
    <template #footer>
      <el-button @click="visible = false">关闭</el-button>
      <el-button v-if="!loading && (!problem || invite)" type="primary" @click="load(true)">
        {{ invite ? '重新生成' : '生成邀请码' }}
      </el-button>
      <el-button v-if="problem" @click="load(false)">重新读取</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { getTeacherInvitation, getTeacherInviteCode, regenerateTeacherInvitation } from '~/api/teachers'
import { rosterError } from '~/utils/rosterContact'

type Invite = { token: string; expires_at: string; status: number }
const props = defineProps<{ userId: number; name: string; initial?: Invite }>()
const emit = defineEmits<{ close: [] }>()
const perm = usePermissionStore()
const teacherLabel = ref<HTMLElement | null>(null)
const visible = ref(true)
const loading = ref(false)
const problem = ref('')
const qrUrl = ref('')
const invite = ref<Invite | null>(null)
const link = computed(() => invite.value ? 'pages/index/index?invite_code=' + encodeURIComponent(invite.value.token) : '')
let disposed = false

function active() {
  return !disposed && visible.value && perm.loaded && perm.can('teacher:manage')
}

function clear() {
  invite.value = null
  if (qrUrl.value) URL.revokeObjectURL(qrUrl.value)
  qrUrl.value = ''
}

function qrUnavailable() {
  if (qrUrl.value) URL.revokeObjectURL(qrUrl.value)
  qrUrl.value = ''
  problem.value = '二维码暂不可用，请核对本园老师端状态。若持续失败，请联系平台。'
}

async function load(rotate: boolean, initial?: Invite) {
  if (!active() || loading.value) return
  // 加载时操作按钮会移除，先将焦点移回弹窗内始终可见的老师信息。
  if (rotate || problem.value) teacherLabel.value?.focus({ preventScroll: true })
  loading.value = true
  clear()
  problem.value = ''
  try {
    const info = initial ?? await (rotate ? regenerateTeacherInvitation(props.userId) : getTeacherInvitation(props.userId))
    if (!active()) return
    // 只有查询明确返回 invitation: null 时才允许按无邀请处理。
    if (!rotate && info && typeof info === 'object' && 'invitation' in info && info.invitation === null) return
    if (!info || typeof info !== 'object' || 'invitation' in info || typeof info.token !== 'string' ||
      !info.token.trim() || info.status !== 1 || typeof info.expires_at !== 'string' ||
      !(Date.parse(info.expires_at) > Date.now())) {
      throw new Error('邀请状态无效')
    }
    let image: Blob | undefined
    try {
      const result = await getTeacherInviteCode(props.userId)
      if (!active()) return
      if (result.data?.type === 'image/png' && result.data.size) image = result.data
    } catch (error) {
      if (!active()) return
      const status = (error as { status?: number })?.status
      if (status === 409) {
        problem.value = '暂时无法生成邀请二维码。请核对本园老师端是否已开放，并在老师详情核对任职与绑定状态。'
        return
      }
      if (status === 401 || status === 403 || status === 404 || status === 422) throw error
    }

    // 取码按当时的有效邀请生成，另一名管理员可能已在两次请求之间换发。
    // 只读复核通过前，不创建图片地址，也不向操作员展示路径。
    const current = await getTeacherInvitation(props.userId)
    if (!active()) return
    if (!current || 'invitation' in current || current.status !== 1 || current.token !== info.token ||
      !(Date.parse(current.expires_at) > Date.now()) || Date.parse(current.expires_at) !== Date.parse(info.expires_at)) {
      problem.value = '邀请状态已变化，请重新读取并核对后再交付老师。'
      return
    }
    if (image) qrUrl.value = URL.createObjectURL(image)
    else qrUnavailable()
    invite.value = current
  } catch (error) {
    problem.value = rosterError(error, '无法确认邀请状态，请重新读取并核对老师详情。')
  } finally {
    loading.value = false
  }
}

async function copy() {
  if (!active() || !invite.value) return
  if (!(Date.parse(invite.value.expires_at) > Date.now())) {
    clear()
    problem.value = '邀请已过期，请重新读取。'
    return
  }
  try {
    await navigator.clipboard.writeText(link.value)
    ElMessage.success('已复制邀请路径')
  } catch {
    ElMessage.warning('复制失败，请手动选中邀请路径复制。')
  }
}

onMounted(() => load(false, props.initial))
onBeforeUnmount(() => {
  disposed = true
  clear()
})
</script>
