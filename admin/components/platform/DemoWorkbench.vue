<template>
  <section class="rounded-xl border border-platform-borderLight bg-white p-5 shadow-sm" aria-label="演示工作台">
    <header class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <div class="flex flex-wrap items-center gap-2">
          <h2 class="font-semibold text-platform-textPrimary">演示工作台</h2>
          <el-tag size="small" :type="active ? 'success' : 'info'">{{ active ? (portrait ? '内部试演中' : '演示中') : '独立环境' }}</el-tag>
        </div>
        <p v-if="report && !report.BrandMismatch" class="mt-1 text-sm text-platform-textMuted">
          {{ report.School }} · {{ portrait ? '桃园写实样本' : taoyuan ? '桃园样板' : report.Template === 'link' ? '四端联动' : '标准园' }} · {{ report.Date }}
        </p>
      </div>
      <div class="flex flex-wrap gap-2">
        <el-button :loading="busy === 'check'" :disabled="!!busy" @click="run('check')">重新检查</el-button>
        <el-button v-if="!active && !report?.BrandMismatch" :loading="busy === 'prepare'" :disabled="!!busy || !report" @click="run('prepare')">准备今日数据</el-button>
        <el-button type="primary" :disabled="!!busy || !report || (!active && !!report.Checks.length)" @click="run(active ? 'end' : 'start')">
          {{ portrait ? (active ? '结束内部试演' : '锁定内部试演') : (active ? '结束演示' : '开始演示') }}
        </el-button>
      </div>
    </header>
    <p v-if="report?.BrandMismatch" role="alert" class="mt-3 text-sm text-platform-textPrimary">{{ report.Checks.join(' · ') }}</p>
    <p v-if="error" role="alert" class="mt-3 text-sm text-platform-textPrimary">{{ error }}</p>
    <template v-if="report && !report.BrandMismatch">
      <div class="my-5 grid grid-cols-2 gap-4 border-y border-platform-borderLight py-4 sm:grid-cols-5">
        <div v-for="item in metrics" :key="item[0]">
          <p class="text-xs text-platform-textMuted">{{ item[0] }}</p>
          <p class="mt-1 text-xl font-semibold tabular-nums text-platform-textPrimary">{{ item[1] }}</p>
        </div>
      </div>
      <el-alert v-if="report.Checks.length" type="warning" :closable="false" :title="report.Checks.join(' · ')" />
      <p v-if="active" class="mb-3 text-sm text-platform-textMuted">已暂停数据维护，至 {{ time(report.Until || '') }} 自动结束。现场操作会保留。</p>
      <p v-else class="mb-3 text-sm text-platform-textMuted">准备只补缺失数据。恢复会补一条待办，保留已完成记录。</p>
      <section v-if="portrait" class="mb-4 rounded-lg border border-platform-borderLight p-4" aria-label="演示环境核对">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-3">
            <img v-if="report.LocalLogo" class="h-12 w-20 object-contain" :src="report.LocalLogo" alt="桃园幼儿园标志">
            <h3 class="font-medium text-platform-textPrimary">本机预演 · 虚构数据</h3>
          </div>
          <div class="flex flex-wrap gap-2">
            <DemoStorybook v-if="report.Gallery?.length" :slides="report.Gallery" :names="castNames" :logo="report.LocalLogo" />
            <el-button v-if="!active" :disabled="!!busy" :loading="busy === 'refresh'" @click="updateContent">更新样板内容</el-button>
          </div>
        </div>
        <div class="mt-3 grid gap-3 text-sm leading-6 md:grid-cols-2">
          <div>
            <p class="font-medium">{{ channelStatus }}</p>
            <p v-if="report.Identity" class="text-platform-textMuted">
              {{ report.Identity.RosterReady ? '名单及关系核对通过' : '请复核名单及授权' }}
              <template v-if="report.Identity.Channel === 'dedicated'"> · 待核对预录 {{ report.Identity.PendingContacts }} 条</template>
            </p>
            <p v-for="finding in report.Identity?.Findings" :key="finding">{{ finding }}</p>
          </div>
          <div>
            <p v-if="report.Assets" class="font-medium">
              写实素材已核对 · {{ report.Assets.Avatars }} 张头像，{{ report.Assets.Solo }} 张单人照，{{ report.Assets.Group }} 张合影
            </p>
            <p v-else>写实素材未核验</p>
            <p v-if="report.Assets?.MissingSolo?.length">缺少单人照：{{ report.Assets.MissingSolo.map(key => castNames[key] || key).join('、') }}。请核对增补包。</p>
            <p v-if="report.Rehearsal?.CopyPending">可更新 {{ report.Rehearsal.CopyPending }} 条原始图注。</p>
            <p v-if="report.Rehearsal?.CopyPreserved">已保留 {{ report.Rehearsal.CopyPreserved }} 条现场改稿。</p>
            <p class="text-platform-textMuted">照片需老师逐张确认出镜幼儿。合影请完整点名。</p>
          </div>
        </div>
        <p class="mt-3 text-sm text-platform-textMuted">本机仅供核对数据和练习操作。预录不代表已绑定微信。微信登录、专属品牌和手机显示需另行验收。</p>
      </section>
      <section v-if="(taoyuan || portrait) && report.Rehearsal" aria-label="两班教学样本" class="mb-4 rounded-lg border border-platform-borderLight p-4">
        <h3 class="font-medium text-platform-textPrimary">{{ portrait ? '中一班 · 写实活动与家庭互动' : '中一班和小一班 · 三周教学样本' }}</h3>
        <p v-if="portrait" class="mt-2 text-sm leading-6 text-platform-textMuted">
          {{ report.Rehearsal.GrowthReady ? '已登记 ' + (report.Assets?.Scenes || 12) + ' 条活动及配图。' : '请复核活动记录、家庭和图片。' }}
          活动配图为 AI 生成。
          <template v-if="report.MonthlyClasses != null">
            本月已有 {{ report.MonthlyClasses }}/6 个班发布班级动态。以往图文请按原日期查看。
          </template>
        </p>
        <p v-else class="mt-2 text-sm leading-6 text-platform-textMuted">
          {{ report.Rehearsal.GrowthReady ? '6 条班级记录，4 名幼儿各有 3 条个人观察。' : '教学记录尚未就绪。' }}
          两户家长可见插图 {{ report.Rehearsal.VisibleImages }}/2。
          <span v-if="report.Rehearsal.VisibleImages < 2">未确认出镜的插图不会展示给家长。请林老师在成长记录中逐张核对。</span>
        </p>
        <div v-if="portrait" class="my-3 text-sm leading-6" aria-live="polite">
          <template v-if="coverage">
            <strong>{{ coverage.Gaps.length || report.Checks.length ? '暂不建议对客演示' : '家庭内容检查通过，真机体验待核对' }}</strong>
            <p>主家长已核验 {{ coverage.Checked }}/{{ coverage.Total }} · 有动态 {{ coverage.WithPosts }} · 有照片 {{ coverage.WithPhotos }}</p>
            <p v-for="gap in coverage.Gaps" :key="gap">{{ gap }}</p>
            <div class="mt-2 grid gap-4 md:grid-cols-2">
              <table class="w-full text-left">
                <caption class="text-left font-medium">各班家庭覆盖</caption>
                <thead><tr><th>班级</th><th>核验</th><th>有动态</th><th>有照片</th></tr></thead>
                <tbody><tr v-for="c in coverage.Classes" :key="c.Name" class="border-t border-platform-borderLight">
                  <td>{{ c.Name }}</td><td>{{ c.Checked }}/{{ c.Total }}</td><td>{{ c.WithPosts }}</td><td>{{ c.WithPhotos }}</td>
                </tr></tbody>
              </table>
              <table class="w-full text-left">
                <caption class="text-left font-medium">核心家庭可见内容</caption>
                <thead><tr><th>幼儿</th><th>个人</th><th>班级</th><th>照片</th></tr></thead>
                <tbody><tr v-for="f in coverage.Core" :key="f.Key" class="border-t border-platform-borderLight">
                  <td>{{ castNames[f.Key] || f.Key }}</td>
                  <template v-if="f.Checked"><td>{{ f.Individual }}</td><td>{{ f.Shared }}</td><td>{{ f.Photos }}</td></template>
                  <td v-else colspan="3">未核验</td>
                </tr></tbody>
              </table>
            </div>
            <p class="mt-2 text-platform-textMuted">按每名幼儿的主家长身份读取最近 20 条成长动态。照片按接口返回计数，实际加载需在手机上核对。锁定仅暂停数据维护。</p>
          </template>
          <p v-else>家庭内容未核验，暂不建议对客演示。点「重新检查」逐户读取最新动态。</p>
        </div>
        <p class="mt-1 text-sm leading-6 text-platform-textMuted">
          本月两条示例提交中，有效 {{ report.Rehearsal.Submissions }} 条，待回应 {{ report.Rehearsal.Pending }} 条。
          <span v-if="report.Rehearsal.Submissions !== 2">先准备今日数据。如已撤回，保留现场操作。</span>
          <span v-else-if="report.Rehearsal.Pending">在园长端查看任务统计，老师回应后刷新。对照中一班「怎样让纸筒慢下来？」和小一班「给玩具找个家」。</span>
          <span v-else>两班示例已回应，可回看家长收到的内容。</span>
        </p>
      </section>
      <div class="grid gap-4" :class="portrait ? 'md:grid-cols-2' : 'lg:grid-cols-3'">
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
        <p v-if="portrait" class="my-3">园长赵晴 13900001000 · 林老师 13900002000 · 周老师 13900002001 · 何老师 13900002002 · 朵朵妈妈 13900003000 · 小满爸爸 13900003002 · 米粒爸爸 13900003004 · 安安妈妈 13900003006。小程序需绑定专用测试微信。</p>
        <p v-else class="my-3">园长赵晴 13900001000 · 中一班林晓老师 13900002000 · 林小满妈妈 13900003000<template v-if="taoyuan"> · 周小宇妈妈 13900003002 · 许知夏妈妈 13900003004 · 小一班周蕾老师 13900002003 · 李小宇妈妈 13900003042 · 郑知夏妈妈 13900003044。七日成长记录仅小满家长可看</template>。小程序需事先绑定专用微信，本页仅检查库内关系。成长配图请在家长端复核。</p>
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
import DemoStorybook from './DemoStorybook.vue'
import { usePlatformHttp } from '~/composables/usePlatformHttp'

const labels = { check: '检查', prepare: '准备今日数据', start: '开始演示', end: '结束演示', leave: '恢复请假', notice: '恢复通知', task: '恢复任务', reply: '恢复教师回应', refresh: '更新样板内容', brand: '初始化本机品牌' }
type Action = keyof typeof labels
interface Report {
  Date: string
  School: string
  BrandMismatch?: boolean
  LocalLogo?: string
  Gallery?: Array<{ Key: string, Title: string, Body: string, Image: string, Children: string[] }>
  Template: string
  MonthlyClasses?: number
  Classes: number
  Students: number
  Teachers: number
  Parents: number
  Attendance: number
  Revision: number
  Until: string | null
  Checks: string[]
  Identity?: { Channel: string, RosterReady: boolean, PendingContacts: number, PairRegistered: boolean, BusinessOpen: boolean, Findings: string[] }
  Assets?: { Avatars: number, Scenes: number, Solo: number, Group: number, MissingSolo: string[] }
  Rehearsal?: { ReplyReady?: boolean, ReplyTitle?: string, CopyPending?: number, CopyPreserved?: number, Coverage?: Coverage, GrowthReady: boolean, VisibleImages: number, Submissions: number, Pending: number }
  LeavePreview?: { Child: string, Date: string, Expired: number, Preserved: number }
  Leave: boolean
  Notice: boolean
  Task: boolean
  History: { ID: number, CreatedAt: string, Actor: string, Action: Action }[]
}
interface Counts { Total: number, Checked: number, WithPosts: number, WithPhotos: number }
interface Coverage extends Counts {
  Classes: (Counts & { Name: string })[]
  Core: { Key: string, Checked: boolean, Individual: number, Shared: number, Photos: number }[]
  Gaps: string[]
}
const castNames: Record<string, string> = { K1: '朵朵', K2: '小满', K3: '米粒', K4: '安安', K5: '桐桐', K6: '阿禾' }
const http = usePlatformHttp()
const report = ref<Report>()
const busy = ref<Action | ''>('')
const error = ref('')
const message = ref('')
const coverage = computed(() => report.value?.Rehearsal?.Coverage)
const active = computed(() => !!report.value?.Until)
const portrait = computed(() => report.value?.Template === 'portrait')
const taoyuan = computed(() => report.value?.Template === 'taoyuan')
const metrics = computed(() => {
  const r = report.value
  return r ? [['班级', r.Classes], ['教职工', r.Teachers], ['在园幼儿', r.Students], ['家长', r.Parents], ['今日考勤记录', r.Attendance]] : []
})
const channelStatus = computed(() => {
  const identity = report.value?.Identity
  if (identity?.Channel === 'shared') return '旧版共享样板 · 仅供回看'
  if (identity?.Channel !== 'dedicated') return '专属应用状态未核验'
  if (!identity.PairRegistered) return '专属双端 · 尚未登记'
  return identity.BusinessOpen ? '专属双端 · 平台开关已开，双端可用性待验' : '专属双端 · 已登记，业务未开放'
})
const leaveSteps = computed(() => {
  const item = report.value?.LeavePreview
  if (!item) return '小满爸爸申请整天假，林老师审批后，爸爸查看结果。'
  const current = item.Child ? (castNames[item.Child] || item.Child) + ' · ' + item.Date + '。园长在请假管理核对姓名、日期后审批。' : '恢复时按在园日和已有请假安排选择下一户。完成的审批保留。'
  return current + (item.Expired ? '有 ' + item.Expired + ' 条已过期，请检查历史待审记录。' : '') + (item.Preserved ? '另有 ' + item.Preserved + ' 条需人工核对，已排除在试演之外。' : '')
})
const scenes = computed(() => [
  ...(portrait.value ? [{
    action: 'reply' as const, title: '回应小满爸爸', ready: report.value?.Rehearsal?.ReplyReady,
    steps: report.value?.Rehearsal?.ReplyTitle
      ? '请林老师打开「' + report.value.Rehearsal.ReplyTitle + '」，回应小满爸爸。园长刷新待回应统计，家长查看老师的建议。'
      : report.value?.Rehearsal?.ReplyReady ? '请林老师在亲子任务中找到小满爸爸的待回应提交。' : '恢复后会追加一份家庭提交。原任务、回应和撤回记录都保留。',
  }] : []),
  { action: 'leave', title: '请假审批', ready: report.value?.Leave, steps: portrait.value ? leaveSteps.value : taoyuan.value ? '小宇妈妈申请下一个在园日的整天假，林老师审批后，妈妈查看结果，园长核对明细。' : '林老师审批小满的请假，妈妈查看结果，园长核对请假明细。' },
  { action: 'notice', title: portrait.value || taoyuan.value ? '绘本地图分享日' : '自然角通知', ready: report.value?.Notice, steps: '园长审核通知，家长阅读并确认，老师查看回执。' },
  { action: 'task', title: portrait.value || taoyuan.value ? '画一张家里的地图' : '寻找叶片', ready: report.value?.Task, steps: portrait.value ? '朵朵妈妈提交地图，林老师回应。' : taoyuan.value ? '林小满妈妈提交家庭地图，林老师回应，妈妈回到家长端查看。' : '家长提交观察记录，老师回应，再回到家长端查看。' },
] as const)
function time(value: string) {
  return new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
}
async function updateContent() {
  if (!portrait.value || active.value || busy.value) return
  try {
    await ElMessageBox.confirm('只修订未改动的原始图注，并按已核对的素材补充阿禾的单人活动。保留现场改稿、出镜确认和家庭关系。', '更新样板内容', { confirmButtonText: '确认更新', cancelButtonText: '取消' })
  } catch { return }
  await run('refresh')
}
async function restore(action: Action, title: string) {
  try {
    const detail = action === 'leave' && report.value?.LeavePreview
      ? '为中一班补充一条不重叠的请假。过期且未改动的本版样例将撤回，保留历史审批、人工修改和附件。请按新姓名和日期核对。'
      : '仅为中一班补充一条待办。已有记录、人员和绑定均保留。'
    await ElMessageBox.confirm(detail, '恢复「' + title + '」', { confirmButtonText: '确认恢复', cancelButtonText: '取消' })
  } catch { return }
  await run(action)
}
async function run(action: Action) {
  if (busy.value) return
  busy.value = action
  error.value = ''
  message.value = labels[action] + '中…' + (portrait.value && ['prepare', 'check'].includes(action) ? '正在逐户核对家庭可见内容。' : '')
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
