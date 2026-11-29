/**
 * chosen 验收页集唯一清单。
 *
 * 口径（spec #229 / ticket #230）：
 * - v1 = 29 个页面（含 07a）；hidden = 14 / 23 / 24 / 28 四个页面。
 * - hidden 页保留文件，但不进 v1 画廊、不计入 v1 通过数、不被 v1 入口引用。
 * - 07 的报名 B/C 只在 chosen 07 自己的 `?variant=signup` 深链保留，
 *   不在 v1 画廊、不进 v1 pass；B/C 断言由 T02 处理（ticket #230 只做页集与 inventory）。
 *
 * 消费者：`build-gallery.mjs --chosen`、`check-variants.mjs --chosen`、
 * `shots-chosen.mjs`、`audit.mjs --chosen`、`font-check.mjs --chosen`。
 * 新增/删除页面时先改这里，再改页面目录；`expected` 是页数契约。
 */
const groups = [
  {
    title: "核心页面",
    note: "四个 tab，先看这四页的基调",
    pages: [
      { dir: "01-home", title: "首页", tab: true },
      { dir: "11-growth", title: "成长时光", tab: true, variants: [{ file: "index.html?state=empty", img: "preview-empty.png", label: "空态" }] },
      {
        dir: "17-pickup",
        title: "接送",
        tab: true,
        variants: [
          { file: "index.html?state=away", img: "preview-away.png", label: "未入园" },
          { file: "index.html?state=done", img: "preview-done.png", label: "已接走" },
        ],
      },
      { dir: "31-profile", title: "我的", tab: true },
    ],
  },
  {
    title: "登录与协议",
    note: "首次进入的完整路径",
    pages: [
      { dir: "02-login", title: "登录" },
      { dir: "03-bind", title: "绑定孩子" },
      { dir: "04-consent", title: "同意与协议" },
      { dir: "05-policy", title: "政策全文" },
    ],
  },
  {
    title: "通知与请假",
    note: "通知只保留已读与确认；请假列表含空态、表单含校验错误态",
    pages: [
      { dir: "06-notice-index", title: "通知列表", variants: [{ file: "index.html?state=empty", img: "preview-empty.png", label: "空态" }] },
      // 07 默认只读，是 v1 页面；报名 B/C 深链（preview-bc-signup.png）不进画廊。
      { dir: "07-notice-detail", title: "通知详情（只读）" },
      { dir: "07a-notice-confirm", title: "确认收到（need_confirm）", idx: "07a" },
      { dir: "08-leave-index", title: "请假记录", variants: [{ file: "index.html?state=empty", img: "preview-empty.png", label: "空态" }] },
      { dir: "09-leave-create", title: "新建请假", variants: [{ file: "index.html?state=error", img: "preview-error.png", label: "校验错误" }] },
      { dir: "10-leave-detail", title: "请假详情" },
    ],
  },
  {
    title: "成长与相册",
    note: "记录与影像；成长报告暂不展示",
    pages: [
      { dir: "12-growth-detail", title: "成长详情" },
      { dir: "13-growth-album", title: "成长相册" },
      { dir: "15-album-index", title: "班级相册", variants: [{ file: "index.html?state=empty", img: "preview-empty.png", label: "空态" }] },
      { dir: "16-album-detail", title: "相册详情" },
    ],
  },
  {
    title: "接送与授权人",
    note: "门口场景与授权人管理",
    pages: [
      { dir: "18-pickup-qrcode", title: "接送二维码" },
      { dir: "19-pickup-authorized", title: "接送管理", variants: [{ file: "index.html?state=empty", img: "preview-empty.png", label: "空态" }] },
      { dir: "20-pickup-authorized-create", title: "新增授权人" },
    ],
  },
  {
    title: "任务与班级",
    note: "v1 只展示记录型任务；任务墙暂不展示",
    pages: [
      {
        dir: "21-tasks",
        title: "亲子任务（记录型）",
        mainFile: "index.html?fixture=record",
        mainImg: "preview-record.png",
        variants: [
          { file: "index.html?fixture=record&state=unbound", img: "preview-record-unbound.png", label: "未绑定" },
          { file: "index.html?fixture=record&state=duoduo", img: "preview-record-duoduo.png", label: "切换孩子" },
        ],
      },
      {
        dir: "22-tasks-detail",
        title: "任务详情（记录型）",
        mainFile: "index.html?fixture=record",
        mainImg: "preview-record-pending.png",
        variants: [
          { file: "index.html?fixture=record&state=ready", img: "preview-record-ready.png", label: "记录 · 已填" },
          { file: "index.html?fixture=record&state=waiting", img: "preview-record-waiting.png", label: "记录 · 等老师看到" },
          { file: "index.html?fixture=record&state=responded", img: "preview-record-responded.png", label: "记录 · 老师回应" },
          { file: "index.html?fixture=record&state=edit", img: "preview-record-edit.png", label: "记录 · 修改提交" },
          { file: "index.html?fixture=record&state=ended-missing", img: "preview-record-ended-missing.png", label: "记录 · 已结束未提交" },
          { file: "index.html?fixture=record&state=ended-unanswered", img: "preview-record-ended-unanswered.png", label: "记录 · 已结束未回应" },
          { file: "index.html?fixture=record&state=ended-answered", img: "preview-record-ended-answered.png", label: "记录 · 已结束已回应" },
          { file: "index.html?fixture=record&state=unbound", img: "preview-record-unbound.png", label: "记录 · 未绑定" },
          { file: "index.html?fixture=record&state=missing", img: "preview-record-missing.png", label: "记录 · 多孩缺交" },
          { file: "index.html?fixture=record&state=pending&child=duoduo", img: "preview-record-duoduo.png", label: "记录 · 朵朵" },
        ],
      },
      { dir: "25-class", title: "班级信息" },
      { dir: "26-calendar", title: "班级日历" },
    ],
  },
  {
    title: "档案与设置",
    note: "资料、设置与消息；反馈暂不展示",
    pages: [
      { dir: "27-student", title: "幼儿信息" },
      { dir: "29-settings", title: "设置" },
      { dir: "30-messages", title: "消息", variants: [{ file: "index.html?state=empty", img: "preview-empty.png", label: "空态" }] },
      { dir: "32-unavailable", title: "暂未开放" },
    ],
  },
];

// chosen 模式补齐的评审态；画廊缩略图与截图清单共用。
const chosenVariants = {
  "10-leave-detail": [{ file: "index.html?state=cancelled", img: "preview-cancelled.png", label: "已取消" }],
  "19-pickup-authorized": [{ file: "index.html?state=detail", img: "preview-detail.png", label: "授权详情" }],
  "30-messages": [{ file: "index.html?state=detail", img: "preview-detail.png", label: "消息详情" }],
  "06-notice-index": [
    { file: "index.html?filter=pending", img: "preview-filter-pending.png", label: "待我确认筛选" },
    { file: "index.html?state=confirmed", img: "preview-confirmed.png", label: "已确认" },
  ],
  "07a-notice-confirm": [
    { file: "index.html?state=confirmed", img: "preview-confirmed.png", label: "已确认" },
    // spec #229：07a 的失败 / 提交中 / 已撤回也要在图库可见并随代码重出。
    { file: "index.html?state=submitting", img: "preview-submitting.png", label: "提交中" },
    { file: "index.html?state=error", img: "preview-error.png", label: "确认失败" },
    { file: "index.html?state=revoked", img: "preview-revoked.png", label: "通知已撤回" },
  ],
  // #217：重复绑定是独立错误态，成功态不显示「关系」。
  "03-bind": [
    { file: "index.html?state=bound", img: "preview-bound.png", label: "已绑定" },
    { file: "index.html?state=success", img: "preview-success.png", label: "绑定成功" },
  ],
  // 评审补充态：不进入 13 个契约状态清单，只是便于并排看抽屉 / 改撤态。
  "11-growth": [{ file: "index.html?state=photo", img: "preview-photo.png", label: "照片查看" }],
  "31-profile": [{ file: "index.html?state=switch", img: "preview-switch.png", label: "切换孩子" }],
  // A wave（#185）：30 = A6。
  "30-messages": [{ file: "index.html?child=duoduo", img: "preview-task-duoduo.png", label: "朵朵的任务回应" }],
  // v1 改/撤：改后等老师看到，撤回后保留旧回应为历史。
  "22-tasks-detail": [
    { file: "index.html?fixture=record&state=waiting-edited", img: "preview-record-waiting-edited.png", label: "记录 · 已修改" },
    { file: "index.html?fixture=record&state=withdrawn", img: "preview-record-withdrawn.png", label: "记录 · 已撤回" },
  ],
};

for (const group of groups) {
  for (const page of group.pages) {
    const extra = chosenVariants[page.dir];
    if (extra) page.variants = [...(page.variants ?? []), ...extra];
  }
}

// v1 外的 hidden 页：保留目录与文件，单独列清单，不进画廊 / 不进 v1 通过数。
const hiddenMeta = [
  { dir: "14-growth-report", title: "成长报告" },
  { dir: "23-tasks-wall", title: "班级墙" },
  { dir: "24-points", title: "积分与成就" },
  { dir: "28-feedback", title: "意见反馈" },
];

// 画廊与截图需要、但不在 13 个契约状态里的补充态。
const extraShots = [
  { slug: "22-tasks-detail", query: "fixture=record&state=late", file: "preview-record-late.png" },
  { slug: "22-tasks-detail", query: "fixture=record&state=late-waiting", file: "preview-record-late-waiting.png" },
];

// 07 报名 B/C 深链：不在 v1 画廊 / v1 通过数；截图单独出，断言归 T02。
const bcShots = [{ slug: "07-notice-detail", query: "variant=signup", file: "preview-bc-signup.png" }];

const states = [
  { slug: "06-notice-index", state: "empty", file: "preview-empty.png" },
  { slug: "08-leave-index", state: "empty", file: "preview-empty.png" },
  { slug: "09-leave-create", state: "error", file: "preview-error.png" },
  { slug: "10-leave-detail", state: "cancelled", file: "preview-cancelled.png" },
  { slug: "11-growth", state: "empty", file: "preview-empty.png" },
  { slug: "15-album-index", state: "empty", file: "preview-empty.png" },
  { slug: "17-pickup", state: "away", file: "preview-away.png" },
  { slug: "17-pickup", state: "done", file: "preview-done.png" },
  { slug: "19-pickup-authorized", state: "empty", file: "preview-empty.png" },
  { slug: "19-pickup-authorized", state: "detail", file: "preview-detail.png" },
  { slug: "21-tasks", state: "empty", file: "preview-empty.png" },
  { slug: "30-messages", state: "empty", file: "preview-empty.png" },
  { slug: "30-messages", state: "detail", file: "preview-detail.png" },
];

const pages = groups.flatMap((group) => group.pages.map((page) => page.dir));

export default {
  expected: { pages: 29, hidden: 4, states: 13 },
  pages,
  hidden: hiddenMeta.map((page) => page.dir),
  hiddenMeta,
  states,
  groups,
  extraShots,
  bcShots,
};
