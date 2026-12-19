<template>
  <section class="rounded-xl border border-platform-borderLight bg-white p-5 shadow-sm" aria-label="演示工作台">
    <header class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <div class="flex flex-wrap items-center gap-2">
          <h2 class="font-semibold text-platform-textPrimary">演示工作台</h2>
          <el-tag size="small" :type="active ? 'success' : 'info'">{{ active ? '演示中' : '独立环境' }}</el-tag>
        </div>
        <p v-if="report" class="mt-1 text-sm text-platform-textMuted">
          {{ report.School }} · {{ report.Template === 'link' ? '四端联动' : '标准园' }} · {{ report.Date }}
        </p>
      </div>
      <div class="flex flex-wrap gap-2">
        <el-button :loading="busy === 'check'" :disabled="!!busy" @click="run('check')">重新检查</el-button>
        <el-button v-if="!active" :loading="busy === 'prepare'" :disabled="!!busy || !report" @click="run('prepare')">准备今日数据</el-button>
        <el-button type="primary" :disabled="!!busy || !report || (!active && !!report.Checks.length)" @click="run(active ? 'end' : 'start')">
          {{ active ? '结束演示' : '开始演示' }}
        </el-button>
      </div>
    </header>
    <p v-if="error" role="alert" class="mt-3 text-sm text-platform-textPrimary">{{ error }}</p>
    <template v-if="report">
      <div class="my-5 grid grid-cols-2 gap-4 border-y border-platform-borderLight py-4 sm:grid-cols-5">
        <div v-for="item in metrics" :key="item[0]">
          <p class="text-xs text-platform-textMuted">{{ item[0] }}</p>
          <p class="mt-1 text-xl font-semibold tabular-nums text-platform-textPrimary">{{ item[1] }}</p>
        </div>
      </div>
      <el-alert v-if="report.Checks.length" type="warning" :closable="false" :title="report.Checks.join(' · ')" />
      <p v-if="active" class="mb-3 text-sm text-platform-textMuted">已暂停数据维护，至 {{ time(report.Until || '') }} 自动结束。现场操作会保留。</p>
      <p v-else class="mb-3 text-sm text-platform-textMuted">准备只补缺失数据。恢复会补一条待办，保留已完成记录。</p>
      <div class="grid gap-4 lg:grid-cols-3">
        <article v-for="scene in scenes" :key="scene.action" class="rounded-lg border border-platform-borderLight p-4">
          <div class="flex items-center justify-between gap-2">
            <h3 class="font-medium text-platform-textPrimary">{{ scene.title }}</h3>
            <el-tag :type="scene.ready ? 'success' : 'warning'" size="small">{{ scene.ready ? '有待办' : '待准备' }}</el-tag>
          </div>
          <p class="mt-2 text-sm leading-6 text-platform-textMuted">{{ scene.steps }}</p>
          <el-button v-if="!scene.ready && !active" link type="primary" :disabled="!!busy" @click="restore(scene.action, scene.title)">恢复此场景</el-button>
        </article>
      </div>
      <details class="mt-4 text-sm text-platform-textMuted">
        <summary class="cursor-pointer font-medium text-platform-brand">演示身份与最近操作</summary>
        <p class="my-3">园长赵晴 13900001000 · 中一班林晓老师 13900002000 · 林小满妈妈 13900003000。小程序需事先绑定专用微信，本页仅检查库内关系。成长配图请在家长端复核。</p>
        <ul class="space-y-1">
          <li v-for="row in report.History" :key="row.ID">{{ time(row.CreatedAt) }} · 管理员 {{ row.Actor }} · {{ labels[row.Action] }}</li>
        </ul>
      </details>
    </template>
    <p role="status" class="mt-2 text-xs text-platform-textMuted">{{ message }}</p>
  </section>
</template>

<script setup lang="ts">
import { ElMessageBox } from 'element-plus'
import { usePlatformHttp } from '~/composables/usePlatformHttp'

const labels = { check: '检查', prepare: '准备今日数据', start: '开始演示', end: '结束演示', leave: '恢复请假', notice: '恢复通知', task: '恢复任务' }
type Action = keyof typeof labels
interface Report {
  Date: string
  School: string
  Template: string
  Classes: number
  Students: number
  Teachers: number
  Parents: number
  Attendance: number
  Revision: number
  Until: string | null
  Checks: string[]
  Leave: boolean
  Notice: boolean
  Task: boolean
  History: { ID: number, CreatedAt: string, Actor: string, Action: Action }[]
}
const http = usePlatformHttp()
const report = ref<Report>()
const busy = ref<Action | ''>('')
const error = ref('')
const message = ref('')
const active = computed(() => !!report.value?.Until)
const metrics = computed(() => {
  const r = report.value
  return r ? [['班级', r.Classes], ['教职工', r.Teachers], ['在园幼儿', r.Students], ['家长', r.Parents], ['今日考勤记录', r.Attendance]] : []
})
const scenes = computed(() => [
  { action: 'leave', title: '请假审批', ready: report.value?.Leave, steps: '林老师审批小满的请假，妈妈查看结果，园长核对请假明细。' },
  { action: 'notice', title: '自然角通知', ready: report.value?.Notice, steps: '园长审核通知，家长阅读并确认，老师查看回执。' },
  { action: 'task', title: '寻找叶片', ready: report.value?.Task, steps: '家长提交观察记录，老师回应，再回到家长端查看。' },
] as const)
function time(value: string) {
  return new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
}
async function restore(action: Action, title: string) {
  try {
    await ElMessageBox.confirm('仅为中一班补充一条待办。已有记录、人员和绑定均保留。', '恢复「' + title + '」', { confirmButtonText: '确认恢复', cancelButtonText: '取消' })
  } catch { return }
  await run(action)
}
async function run(action: Action) {
  if (busy.value) return
  busy.value = action
  error.value = ''
  message.value = labels[action] + '中…'
  try {
    report.value = await http.post<Report>('/platform/demo', { action, revision: report.value?.Revision ?? 0 })
    message.value = labels[action] + '完成'
  } catch (e) {
    error.value = e instanceof Error ? e.message : '操作失败，请重新检查'
    report.value = undefined
    message.value = ''
  } finally {
    busy.value = ''
  }
}
onMounted(() => run('check'))
</script>
