<template>
  <el-drawer
    v-model="visible"
    title="专属小程序"
    size="min(720px, 96vw)"
    :close-on-click-modal="false"
    :close-on-press-escape="!saving"
    :show-close="!saving"
    @closed="emit('close')"
  >
    <div class="space-y-5 text-sm text-platform-textBody">
      <header class="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 class="break-all text-lg font-semibold text-platform-textPrimary">{{ garden.name }}</h2>
          <p class="text-platform-textMuted">园所 ID {{ garden.id }}<span v-if="pair"> · 修订号 {{ pair.revision }}</span></p>
        </div>
        <el-button :disabled="saving || checkingGarden" :loading="loading" @click="refresh">刷新状态</el-button>
      </header>
      <p v-if="feedback" role="alert" class="text-platform-dangerStrong">{{ feedback }}</p>
      <p v-if="success" role="status" class="text-platform-successStrong">{{ success }}</p>
      <el-skeleton v-if="loading" :rows="4" animated />
      <template v-else-if="pair">
        <p v-if="checkingGarden" role="status" class="text-platform-textMuted">正在核对园所状态…</p>
        <p v-else-if="garden.status !== 'active'" class="text-platform-warningStrong">园所已停用，仅可查看登记信息。</p>
        <div class="flex flex-wrap items-center gap-3">
          <h3 class="font-semibold">本园双端业务</h3>
          <el-tag :type="pair.business_open ? 'success' : 'info'">{{ pair.business_open ? '已开放' : '未开放' }}</el-tag>
          <template v-if="canManage && pair.revision && !operation">
            <el-button v-if="pair.business_open" type="danger" @click="choose({ action: 'close' })">关闭业务</el-button>
            <el-button v-else type="primary" :disabled="!ready" @click="choose({ action: 'open' })">开放业务</el-button>
          </template>
        </div>
        <template v-if="pair.revision && !operation">
          <p v-if="!ready && !pair.business_open" class="text-platform-textMuted">
            两端都需完成核验和发行版本登记，并解除停用。开放时将再次检查兼容性。
          </p>
          <section v-for="{ role, app } in endpoints" :key="role" class="space-y-3 border-t border-platform-border pt-4">
            <div class="flex flex-wrap items-center gap-2">
              <h3 class="break-all text-base font-semibold text-platform-textPrimary">{{ labels[role] }} · {{ app.name }}</h3>
              <el-tag v-if="app.suspended" type="danger">已停用</el-tag>
              <el-tag :type="app.verified ? 'success' : 'warning'">{{ app.verified ? '已核验' : '待核验' }}</el-tag>
            </div>
            <dl class="grid gap-3 sm:grid-cols-2">
              <div><dt>AppID</dt><dd class="font-mono">{{ app.app_id }}</dd></div>
              <div><dt>上次核验通过</dt><dd>{{ app.verified_at ? new Date(app.verified_at).toLocaleString('zh-CN') : '暂无' }}</dd></div>
              <div><dt>实际发行版本</dt><dd>{{ app.release_version || '未登记' }}</dd></div>
              <div><dt>可回退版本</dt><dd>{{ app.rollback_version || '无' }}</dd></div>
              <div><dt>审核记录</dt><dd>{{ app.review_ref || '未登记' }}</dd></div>
              <div><dt>品牌版本</dt><dd>{{ app.brand_version || '未登记' }}</dd></div>
              <div class="sm:col-span-2"><dt>构建指纹 SHA-256</dt><dd class="font-mono">{{ app.build_sha256 || '未登记' }}</dd></div>
            </dl>
            <div v-if="canManage" class="flex flex-wrap gap-2">
              <el-button @click="choose({ action: 'verify', role })">核验{{ labels[role] }}</el-button>
              <el-button
                class="!ml-0"
                :disabled="!app.verified || app.suspended"
                @click="choose({ action: 'release', role })"
              >登记{{ labels[role] }}版本</el-button>
              <el-button
                v-if="app.rollback_version"
                class="!ml-0"
                :disabled="!app.verified || app.suspended"
                @click="choose({ action: 'rollback', role })"
              >回退{{ labels[role] }}</el-button>
              <el-button v-if="app.suspended" class="!ml-0" type="primary" @click="choose({ action: 'resume', role })">恢复{{ labels[role] }}</el-button>
              <el-button v-else class="!ml-0" type="danger" @click="choose({ action: 'suspend', role })">停用{{ labels[role] }}</el-button>
            </div>
          </section>
          <p v-if="pair.business_open && missingRollback" class="text-platform-textMuted">
            没有可回退版本时，如需停止服务，请关闭本园双端业务。
          </p>
        </template>
        <el-form v-else-if="canManage" label-position="top" :disabled="saving" @submit.prevent>
          <template v-if="operation">
            <h3 class="text-base font-semibold">{{ actionLabel }}</h3>
            <p v-if="target" class="mt-1 break-all">{{ target.name }} · {{ target.app_id }}</p>
            <p class="my-3 leading-6">{{ effect[operation.action] }}</p>
            <p v-if="target && !target.verified_at && (operation.action === 'verify' || operation.action === 'resume')" class="mb-3 leading-6">
              如原凭据已作废，请先在受控配置中换用更高版本的凭据。
            </p>
            <el-form-item v-if="operation.action === 'release'" label="实际发行版本" required>
              <el-input v-model="version" aria-label="实际发行版本" maxlength="64" placeholder="已发布的版本号" />
            </el-form-item>
            <p v-if="operation.action === 'rollback'" class="mb-3 break-all font-semibold">
              {{ target?.release_version }} → {{ target?.rollback_version }}
            </p>
          </template>
          <template v-else>
            <p class="mb-4 leading-6">请核对两个小程序的归属。登记后 AppID 不能转给其他园，完成核验和发行版本核对后才能开放。</p>
            <div v-for="role in roles" :key="role" class="grid gap-x-4 sm:grid-cols-2">
              <el-form-item :label="labels[role] + '名称'" required>
                <el-input v-model="draft[role].name" :aria-label="labels[role] + '名称'" placeholder="与发行名称一致，1–64 个字符" />
              </el-form-item>
              <el-form-item :label="labels[role] + ' AppID'" required>
                <el-input v-model="draft[role].app_id" :aria-label="labels[role] + ' AppID'" placeholder="wx 开头，后接 16 位小写十六进制字符" />
              </el-form-item>
            </div>
          </template>
          <el-form-item label="操作原因" required>
            <el-input v-model="reason" aria-label="操作原因" maxlength="160" show-word-limit placeholder="请勿填写个人信息、密钥或网址" />
          </el-form-item>
          <p v-if="problem" role="alert" class="mb-3 text-platform-dangerStrong">{{ problem }}</p>
          <el-button v-if="operation" @click="choose(null)">取消</el-button>
          <el-button :type="dangerous ? 'danger' : 'primary'" :loading="saving" @click="submit">确认{{ actionLabel }}</el-button>
        </el-form>
      </template>
    </div>
  </el-drawer>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import type { PlatformKindergartenRow } from '~/api/platform/kindergartens'
import { applyPairAction, getPair, registerPair, type PairDetails, type PairOperation } from '~/api/platform/miniapps'
import { actionLabel as auditLabel } from '~/utils/platformLogs'

const props = defineProps<{ garden: PlatformKindergartenRow; checkingGarden?: boolean }>()
const emit = defineEmits<{ changed: []; close: [] }>()
const roles = ['teacher', 'parent'] as const
const labels = { teacher: '老师端', parent: '家长端' }
const visible = ref(true)
const saving = ref(false)
const loading = ref(false)
const pair = ref<PairDetails | null>(null)
const draft = reactive({ teacher: { name: '', app_id: '' }, parent: { name: '', app_id: '' } })
const feedback = ref('')
const success = ref('')
const problem = ref('')
const reason = ref('')
const operation = ref<PairOperation | null>(null)
const version = ref('')
const canManage = computed(() => !props.checkingGarden && props.garden.status === 'active' && props.garden.app_channel === 'dedicated')
const endpoints = computed(() => roles.flatMap(role => {
  const app = pair.value?.[role]
  return app ? [{ role, app }] : []
}))
const ready = computed(() => endpoints.value.length === 2 &&
  endpoints.value.every(({ app }) => app.verified && !app.suspended && app.release_version))
const missingRollback = computed(() => endpoints.value.some(({ app }) => !app.rollback_version))
const target = computed(() => {
  const op = operation.value
  return op && 'role' in op ? pair.value?.[op.role] : null
})
const dangerous = computed(() => ['suspend', 'close', 'rollback'].includes(operation.value?.action || ''))
const actionLabel = computed(() => {
  const op = operation.value
  if (!op) return '登记'
  if (!('role' in op)) return op.action === 'open' ? '开放业务' : '关闭业务'
  return auditLabel(op.action + '/' + op.role)
})
const effect = {
  verify: '系统将核验当前应用的凭据。凭据更换后，该端用户需重新登录。',
  release: '请先核对微信实际发布记录。系统将检查审核、品牌、构建和兼容证据，登记后该端用户需重新登录。',
  suspend: '该端会话和依赖它的跨端功能将立即失效，另一端的独立业务保留。',
  resume: '系统将重新核验该端，用户需重新登录。本园业务开放状态不变。',
  rollback: '请确认微信仍可使用下列旧版。系统只接受本园该端已验证且兼容的版本，用户需重新登录。',
  open: '核对两端发行记录、凭据与兼容性后，将允许本园老师和家长登录。',
  close: '本园两端将停止服务，已有登录失效。登记、审计和业务数据保留。',
}

function choose(next: PairOperation | null) {
  success.value = ''
  feedback.value = ''
  operation.value = next
  problem.value = ''
  reason.value = ''
  version.value = ''
}

function refresh() {
  emit('changed')
  void reload()
}

async function reload() {
  if (loading.value) return
  loading.value = true
  pair.value = null
  feedback.value = ''
  choose(null)
  try {
    const data = await getPair(props.garden.id)
    const empty = data.revision === 0 && data.teacher === null && data.parent === null && !data.business_open
    if (!empty && !(Number.isSafeInteger(data.revision) && data.revision > 0 && data.teacher && data.parent)) {
      throw new Error('登记信息不完整')
    }
    pair.value = data
  } catch {
    feedback.value = '暂时无法读取双端状态，请刷新重试。'
  } finally {
    loading.value = false
  }
}

const appID = /^wx[0-9a-f]{16}$/
const privateReason = /secret|password|[a-z0-9_+/=-]{24}/iu

// 与登记和发行校验一致。按 Unicode 空白修剪，保留原文，兼容字符只用于识别敏感内容。
function trimName(name: string) {
  return name.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '')
}

function validName(name: string) {
  if (!name || [...name].length > 64 || /[\p{C}\ufffd<>/\\]/u.test(name)) return false
  const normalized = name.normalize('NFKC')
  return !/https?:/iu.test(normalized) && safePairText(normalized)
}

// 名称和原因共用服务端的敏感信息规则。原因允许版本、工单号等正常业务说明。
function safePairText(normalized: string) {
  if (!normalized.trim() || /\d{11}|[a-z0-9_+/=-]{32}|wx[0-9a-f]{16}|[a-z][a-z0-9+.-]*:\/\/|www\.|weixin\.qq\.com|servicewechat\.com/iu.test(normalized) ||
    /(?:app|client)[_ -]*secret|(?:bearer|token)\s|(?:access|refresh)[_ -]*token|(?:api|session|private)[_ -]*key/iu.test(normalized) ||
    /(?:token|authorization|secret|password|open[_ -]?id|(?:js|login)[_ -]?code|登录码|密码|密钥|秘钥|令牌|凭据|凭证)\s*[:=]/iu.test(normalized)) return false
  const compact = normalized.replace(/[\p{White_Space}\p{Pd}().]/gu, '')
  return !/1[3-9]\d{9}|\d{17}[\dx]/i.test(compact)
}

// 修订号只证明有变更。还需核对本次操作对应的应用及结果。
function matchesAction(result: PairDetails, op: PairOperation, release?: string) {
  if (!('role' in op)) return true
  const app = result[op.role]
  if (!app) return false
  switch (op.action) {
    case 'suspend': return app.suspended === true
    case 'resume': return app.suspended === false && app.verified === true
    case 'verify': return app.verified === true
    case 'release':
    case 'rollback': return app.release_version === release
  }
}

async function submit() {
  const state = pair.value
  if (!state || saving.value || !canManage.value || !visible.value) return
  const explanation = reason.value.trim()
  if (/\p{Cc}/u.test(explanation) || privateReason.test(explanation) ||
    !safePairText(explanation.normalize('NFKC').replace(/\p{Cf}/gu, ''))) {
    problem.value = '请填写不含个人信息、密钥或网址的操作原因。'
    return
  }
  const teacher = { name: trimName(draft.teacher.name), app_id: draft.teacher.app_id.trim() }
  const parent = { name: trimName(draft.parent.name), app_id: draft.parent.app_id.trim() }
  const op = operation.value
  const apps = { teacher, parent }
  const invalidRole = !op && roles.find(role => !validName(apps[role].name))
  if (invalidRole) {
    problem.value = labels[invalidRole] + '名称须为 1–64 个字符。请移除尖括号、斜杠、反斜杠、不可见字符、链接、AppID 和敏感信息。'
    return
  }
  if (!op && ![teacher, parent].every(app => appID.test(app.app_id))) {
    problem.value = 'AppID 应为 wx 后接 16 位小写十六进制字符。'
    return
  }
  if (!op && teacher.app_id === parent.app_id) {
    problem.value = '两个 AppID 不能相同。'
    return
  }
  const release = op?.action === 'rollback' ? target.value?.rollback_version : version.value.trim()
  const needsVersion = op?.action === 'release' || op?.action === 'rollback'
  if (needsVersion && (!release || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(release) ||
    release.includes('..') || release.endsWith('.') || release === target.value?.release_version)) {
    problem.value = '请核对发行版本。须与当前版本不同，以字母或数字开头，仅含字母、数字、短横线、下划线或点，不能连续用点或以点结尾。'
    return
  }
  if (Boolean(op) !== (state.revision > 0)) return
  let refreshGarden = false
  saving.value = true
  try {
    const result = op
      ? await applyPairAction(props.garden.id, {
          revision: state.revision, reason: explanation, ...op, ...(needsVersion ? { release_version: release } : {}),
        })
      : await registerPair(props.garden.id, { revision: 0, reason: explanation, teacher, parent })
    const expectedOpen = op?.action === 'open' || (op?.action !== 'close' && state.business_open)
    if (result.revision !== state.revision + 1 || result.business_open !== expectedOpen ||
      result.teacher?.app_id !== (state.teacher || teacher).app_id ||
      result.parent?.app_id !== (state.parent || parent).app_id ||
      (op && !matchesAction(result, op, release))) {
      throw new Error('需核对修订号、双端应用和操作结果')
    }
    pair.value = result
    refreshGarden = true
    const message = op ? actionLabel.value + '成功' : '双端已登记'
    choose(null)
    success.value = message
  } catch (error) {
    const status = (error as { status?: number })?.status
    if (status === 401) {
      pair.value = null
      feedback.value = '登录已失效，请重新登录后核对本园状态。'
      return
    }
    if (status === 422) {
      problem.value = '请检查名称、版本和操作原因，不要填写敏感信息。'
      return
    }
    refreshGarden = true
    await reload()
    if (op && (op.action === 'verify' || op.action === 'resume')) {
      const app = pair.value?.[op.role]
      const previous = state[op.role]
      if (pair.value && pair.value.revision > state.revision && previous?.verified_at &&
        app && app.app_id === previous.app_id && !app.verified && app.verified_at === null) {
        feedback.value = labels[op.role] + '核验已失效，旧授权不可用。请先配置更高版本的凭据，再重新核验。'
      }
    }
    feedback.value ||= status === 403 ? '当前园所或环境未允许这项操作，请联系平台核实。'
      : status === 409 ? '操作有冲突，已刷新。请核对应用归属、修订号及发行条件。'
      : '未能确认操作结果，已刷新。请先核对当前状态及审计记录。'
  } finally {
    saving.value = false
    if (refreshGarden) emit('changed')
  }
}

onMounted(reload)
</script>

<style scoped>
dt { color: var(--color-platform-text-muted); }
dd { overflow-wrap: anywhere; }
</style>
