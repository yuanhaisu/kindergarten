<template>
  <el-drawer
    v-model="visible" :title="title + '详情'" size="min(490px, 96vw)" :close-on-click-modal="!saving"
    :show-close="!saving" :close-on-press-escape="!saving" @closed="emit('close')"
  >
    <el-skeleton v-if="loading" :rows="4" animated />
    <div v-else-if="member" class="space-y-5 text-sm">
      <p v-if="feedback" role="status" class="font-medium text-semantic-success">{{ feedback }}</p>
      <section class="space-y-2">
        <h3 class="break-all text-base font-semibold">{{ member.real_name || member.nickname }} · {{ member.status_label }}</h3>
        <p>昵称 {{ member.nickname }} · {{ title }} ID {{ member.id }}</p>
        <p>手机号 {{ displayPhone || '未预录' }}</p>
        <template v-if="'classes' in member">
          <p v-if="member.education">学历 {{ member.education }}</p>
          <p v-for="item in member.classes" :key="item.class_id">{{ item.class_name }} · {{ item.title_label }}</p>
        </template>
        <template v-else>
          <p v-for="child in member.children" :key="child.student_id">
            {{ child.student_name }} · {{ child.class_name }} · {{ child.relation_label }}
          </p>
          <el-button v-if="canLink && !linking" :disabled="saving" @click="linking = true">关联孩子</el-button>
        </template>
      </section>
      <ParentStudentLink
        v-if="linking && canLink && 'children' in member"
        :children="member.children" :parent-name="member.real_name || member.nickname" :saving="saving"
        @cancel="linking = false" @confirm="linkStudent"
      />
      <template v-else-if="canManage && support">
        <section class="space-y-3 border-t border-border-subtle pt-4">
          <h3 class="font-semibold">微信绑定</h3>
          <p v-if="!support.identities.length" class="text-text-muted">未绑定微信</p>
          <div v-for="identity in support.identities" :key="identity.id" class="flex items-center justify-between gap-2">
            <span class="break-all">{{ identity.app_id }} · {{ identity.open_id_masked }}</span>
            <el-button link type="danger" :disabled="saving" @click="unbind(identity)">解绑</el-button>
          </div>
          <p v-for="(item, index) in support.memberships" :key="index" class="text-text-muted">
            {{ item.kindergarten_name }} · {{ title }} {{ item.class_name }}
          </p>
        </section>
        <section v-if="member.contact" class="space-y-3 border-t border-border-subtle pt-4">
          <div class="flex items-center gap-2">
            <h3 class="font-semibold">本园预录联系方式</h3>
            <el-tag :type="member.contact.confirmed ? 'success' : 'warning'">
              {{ member.contact.confirmed ? '已确认' : '待复核' }}
            </el-tag>
          </div>
          <p v-if="member.status !== 1">请先核实{{ title }}的在园状态，恢复后再复核。</p>
          <p v-else-if="support.identities.length">需更正号码或重新绑定时，请先核实身份并解绑原微信。</p>
          <p v-else-if="member.contact.confirmed">{{ role === 'teacher' ? '请从名册领取有效邀请，再由老师本人绑定。' : '请由家长本人在本园家长端绑定。' }}</p>
          <el-form v-else label-position="top" :disabled="saving" @submit.prevent>
            <p class="mb-3 leading-6">
              请核实本人身份、{{ role === 'teacher' ? '任教' : '监护' }}关系和号码归属。
              {{ initialContact ? '首次登记，请输入本人手机号。' : '请输入与当前预录一致的号码。' }}
            </p>
            <el-form-item label="复核手机号" required>
              <el-input v-model="phone" type="tel" aria-label="复核手机号" autocomplete="off" placeholder="重新输入核实后的手机号" />
            </el-form-item>
            <el-form-item label="核实方式" required>
              <el-radio-group v-model="method">
                <el-radio value="in_person">当面核实</el-radio>
                <el-radio value="records_checked">核对园方资料</el-radio>
              </el-radio-group>
            </el-form-item>
            <el-button type="primary" :loading="saving" @click="review">确认复核</el-button>
          </el-form>
          <p v-if="role === 'teacher' && !initialContact" class="text-text-muted">号码有误时，请从老师名册选择「编辑」更正。</p>
        </section>
        <section v-if="role === 'parent' && !initialContact" class="space-y-3 border-t border-border-subtle pt-4">
          <h3 class="font-semibold">更正手机号</h3>
          <p v-if="member.contact" class="leading-6 text-text-muted">换号或解绑将撤回本园班级相册共享同意。请重新复核，家长再次绑定后需重新同意。</p>
          <p v-else class="leading-6 text-text-muted">请先解绑错误的微信，再更正号码。若该账号在本园同时任教，解绑和改号均需老师和家长管理权限。改号后未使用的老师邀请将失效。</p>
          <el-form :disabled="saving || !!support.identities.length" @submit.prevent>
            <el-input v-model="newPhone" type="tel" aria-label="更正手机号" autocomplete="off" placeholder="正确手机号" />
            <el-button class="mt-3" :loading="saving" @click="correct">保存新号码</el-button>
          </el-form>
        </section>
        <p v-if="problem" role="alert" class="text-semantic-danger">{{ problem }}</p>
      </template>
      <div v-else-if="canManage" role="alert" class="space-y-3">
        <p>{{ problem || '无法核对微信绑定，请重新读取后操作。' }}</p>
        <el-button @click="load">重新读取</el-button>
      </div>
    </div>
    <div v-else role="alert" class="space-y-3">
      <p>{{ problem || '无法读取本园成员资料，请核对权限后重试。' }}</p>
      <el-button @click="load">重新读取</el-button>
    </div>
  </el-drawer>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import ParentStudentLink from './ParentStudentLink.vue'
import {
  addParentStudent, getParent, correctParentPhone, getParentSupport, unbindParentIdentity,
  type MemberSupportView, type ParentStudentLinkInput, type SupportIdentity,
} from '~/api/parents'
import { getTeacher, getTeacherSupport, unbindTeacherIdentity } from '~/api/teachers'
import { confirmContact, type ReviewMethod } from '~/api/contacts'
import { needsFirstContact, rosterError, rosterPhone } from '~/utils/rosterContact'
import type { TeacherDetail, ParentDetail } from '~/types/api'

const props = defineProps<{ role: 'teacher' | 'parent'; userId: number }>()
const emit = defineEmits<{ close: []; changed: [] }>()
const perm = usePermissionStore()
const canManage = computed(() => perm.loaded && perm.can(props.role + ':manage'))
const title = props.role === 'teacher' ? '老师' : '家长'
const visible = ref(true)
const loading = ref(false)
const saving = ref(false)
const support = ref<MemberSupportView | null>(null)
const phone = ref('')
const newPhone = ref('')
const method = ref<ReviewMethod>()
const problem = ref('')
const feedback = ref('')
const member = ref<ParentDetail | TeacherDetail | null>(null)
const initialContact = computed(() => needsFirstContact(member.value))
const linking = ref(false)
const canLink = computed(() => {
  const parent = member.value
  return visible.value && props.role === 'parent' && canManage.value && perm.can('student:view') &&
    parent?.id === props.userId && support.value?.user_id === parent.id && 'children' in parent &&
    Array.isArray(parent.children) && parent.status === 1 && parent.contact?.confirmed === true &&
    Number.isSafeInteger(parent.contact.auth_version) && parent.contact.auth_version > 0
})
watch(canLink, allowed => { if (!allowed) linking.value = false }, { flush: 'sync' })

function linkStudent(input: ParentStudentLinkInput) {
  if (!linking.value || !canLink.value || !member.value?.contact) return
  const body = { ...input, auth_version: member.value.contact.auth_version }
  return change(() => addParentStudent(props.userId, body), '已关联孩子，原有关联不变。请家长重新登录后查看。')
}

let disposed = false
onBeforeUnmount(() => { disposed = true })

const displayPhone = computed(() => {
  const phone = member.value?.phone || ''
  if (canManage.value) return phone
  return /^1\d{2}[\d*]{4}\d{4}$/.test(phone) ? phone.slice(0, 3) + '****' + phone.slice(-4) : ''
})

async function load() {
  if (disposed || !visible.value || loading.value) return
  loading.value = true
  member.value = null
  support.value = null
  feedback.value = problem.value = phone.value = newPhone.value = ''
  method.value = undefined
  try {
    const result = props.role === 'teacher' ? await getTeacher(props.userId) : await getParent(props.userId)
    if (disposed || result.id !== props.userId || !visible.value) return
    member.value = result
    // 共享老师也需要从老师入口解绑。支持接口失败时仅保留有权读取的基本档案。
    if (canManage.value) {
      const info = props.role === 'parent' ? await getParentSupport(props.userId) : await getTeacherSupport(props.userId)
      if (disposed || !visible.value || !canManage.value || info.user_id !== result.id || !Array.isArray(info.identities)) {
        member.value = null
        return
      }
      support.value = info
    }
  } catch (error) {
    const status = (error as { status?: number })?.status
    if (status === 401 || status === 403 || status === 404) member.value = null
    problem.value = rosterError(error, member.value ? '无法核对微信绑定，请重新读取后操作。' : '无法读取成员资料，请核对权限后重试。')
  } finally {
    loading.value = false
  }
}

async function change(request: () => Promise<unknown>, success: string) {
  if (disposed || !canManage.value || !visible.value || saving.value || !member.value || !support.value) return
  saving.value = true
  try {
    await request()
    if (disposed || !visible.value || !canManage.value) return
    await load()
    if (!problem.value && member.value) feedback.value = success
  } catch (error) {
    // 不能在未知结果或过期版本上继续写入。
    member.value = null
    support.value = null
    problem.value = rosterError(error, '无法确认操作结果，请重新读取档案后核实。')
  } finally {
    saving.value = false
    if (!disposed && visible.value && canManage.value) emit('changed')
  }
}

function review() {
  const contact = member.value?.contact
  if (!contact || contact.confirmed || member.value?.status !== 1 || support.value?.identities.length) return
  const number = rosterPhone(phone.value)
  if (!number || (!initialContact.value && number !== member.value.phone)) {
    problem.value = '请核对本人手机号。已有预录时号码必须一致。'
    return
  }
  const reason = method.value
  if (!reason || !Number.isSafeInteger(contact.auth_version) || contact.auth_version < 0) {
    problem.value = '请核实档案并选择核实方式。'
    return
  }
  const body = { phone: number, auth_version: contact.auth_version, reason }
  return change(() => confirmContact(props.role, props.userId, body), '联系方式已确认，请由本人重新绑定。')
}

async function unbind(identity: SupportIdentity) {
  const consequence = member.value?.contact
    ? props.role === 'parent' ? '本园班级相册共享同意将撤回，需重新复核、绑定并取得同意。' : '旧邀请将失效，需重新复核并领取邀请。'
    : props.role === 'teacher' ? '本园未使用的邀请将失效。需要再次绑定时，请重新邀请。' : '账号和孩子关系保留。'
  const impact = member.value?.contact ? '该微信将无法继续访问此账号。' : '该微信不能再续期，现有登录可能短时有效。'
  try {
    await ElMessageBox.confirm(
      `解绑「${member.value?.nickname}」的微信 ${identity.open_id_masked} 后，${impact}${consequence}`,
      '确认解绑', { type: 'warning', confirmButtonText: '确认解绑', cancelButtonText: '取消' },
    )
  } catch { return }
  const remove = props.role === 'teacher' ? unbindTeacherIdentity : unbindParentIdentity
  await change(() => remove(props.userId, identity.id), '微信已解绑')
}

function correct() {
  if (props.role !== 'parent' || initialContact.value || support.value?.identities.length) return
  const number = rosterPhone(newPhone.value)
  if (!number || number === member.value?.phone) {
    problem.value = '请输入正确的新手机号。'
    return
  }
  return change(() => correctParentPhone(props.userId, number), '手机号已更正')
}

onMounted(load)
</script>
