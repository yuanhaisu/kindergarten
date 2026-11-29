/**
 * 票 #91 / T3：今日任务轻量化（01 / 21 / 22）；23、24 本期不接入。
 *
 * 口径（#88 Today's task，2026-11-18）：
 * - 亲子任务 v1（2026-11-20）：01 / 21 / 22 收敛为轻量完成回路。
 * - 01 任务卡：「今天已记录 · 老师会在群里回应」，CTA「看看详情」跳到 22。
 * - 21 列表：今日已记录 + 两条待完成 + 一条已结束任务；无积分、无连续打卡、无班级墙入口。
 * - 22 landing：完成型一键完成、观看型按资源进度记录、未绑定先绑定、已结束锁定；不上传媒体。
 * - 23 班级墙：本期不接入任务主路径，页面保留为后续能力。
 * - 24 积分：本期不动；任务不产生积分。
 *
 * 「8 张卡」用 8 个孩子名字锁定：innerText 不含隐藏节点，只能来自真实卡片。
 */
export default {
  checks: [
    // ---- 01 首页：今晚一件事按任务状态切换（T06b） ----
    {
      slug: "01-home",
      within: '[data-od-id="tonight-task"]',
      must: ["收集十片叶子", "待提交", "截止 11 月 23 日", "去提交"],
      mustNot: ["等老师看到", "已提交", "今天还没提交", "去完成"],
    },
    {
      slug: "01-home",
      query: "tonight=submitted",
      within: '[data-od-id="tonight-task"]',
      must: ["收集十片叶子", "已提交", "今天 08:20", "看看详情"],
      mustNot: ["待提交", "等老师看到"],
    },
    {
      slug: "01-home",
      query: "tonight=waiting",
      within: '[data-od-id="tonight-task"]',
      must: ["收集十片叶子", "等老师看到", "仅本班老师可见", "看看详情"],
      mustNot: ["待提交", "已提交"],
    },
    {
      slug: "01-home",
      interaction: {
        click: '[data-od-id="task-cta"]',
        expectNavigateTo: "22-tasks-detail",
      },
    },
    {
      slug: "01-home",
      query: "tonight=waiting",
      interaction: {
        click: '[data-od-id="task-cta"]',
        expectNavigateTo: "22-tasks-detail",
      },
    },

    // ---- 21 亲子任务：轻量列表 ----
    {
      slug: "21-tasks",
      within: '[data-od-id="today-card"]',
      must: ["给家人讲一件今天开心的事", "已记录", "看看"],
      mustNot: ["本周", "+10", "已打卡"],
    },
    {
      slug: "21-tasks",
      within: '[data-od-id="task-list"]',
      must: ["一起看秋天落叶", "待完成", "睡前整理书包"],
      mustNot: ["积分", "班级墙"],
    },

    // ---- 22 亲子任务 landing：完成型 / 观看型 / 绑定 ----
    {
      slug: "22-tasks-detail",
      within: '[data-od-id="task-state-card"]',
      must: ["已记录", "不需要上传照片或视频"],
    },
    {
      slug: "22-tasks-detail",
      state: "pending",
      within: '[data-od-id="task-state-card"]',
      must: ["今天完成了吗？", "完成了", "也可以直接在群里回复老师"],
    },
    {
      slug: "22-tasks-detail",
      state: "pending",
      interaction: {
        click: "#complete-btn",
        expectStayOn: "22-tasks-detail",
        expectVisible: "#state-done",
        expectVisibleText: "已记录",
      },
    },
    {
      slug: "22-tasks-detail",
      state: "view",
      within: '[data-od-id="task-resource-card"]',
      must: ["观看型任务", "秋天为什么落叶", "查看资源"],
    },
    {
      slug: "22-tasks-detail",
      state: "view",
      interaction: {
        click: "#resource-btn",
        expectStayOn: "22-tasks-detail",
        expectVisible: "#viewer-layer",
        expectVisibleText: "秋天为什么落叶",
      },
    },
    // 打开资源不算完成；播放到 90% 后才记录。原型用 6 秒模拟 2:30 播放。
    {
      slug: "22-tasks-detail",
      state: "view",
      interaction: {
        steps: [{ click: "#resource-btn" }],
        click: "#viewer-play",
        settleMs: 7500,
        expectStayOn: "22-tasks-detail",
        expectVisible: "#viewer-status",
        expectVisibleText: "已记录",
      },
    },
    {
      slug: "22-tasks-detail",
      state: "unbound",
      within: '[data-od-id="task-state-card"]',
      must: ["先绑定孩子", "绑定孩子", "了解入园", "选择这次任务记录给哪个孩子"],
    },
    {
      slug: "22-tasks-detail",
      state: "child",
      within: "#child-sheet",
      must: ["这次任务记录给谁？", "乐乐", "朵朵", "只影响本次任务"],
    },
    // 绑定后必须选孩子，选完才进入待完成；完成记录落到所选孩子。
    {
      slug: "22-tasks-detail",
      state: "unbound",
      interaction: {
        steps: [{ click: "#bind-child" }, { click: '[data-child="朵朵"]' }],
        click: "#complete-btn",
        expectStayOn: "22-tasks-detail",
        expectVisible: "#state-done",
        expectVisibleText: "已记录",
      },
    },
    // 家长误点后可撤销回到待完成。
    {
      slug: "22-tasks-detail",
      interaction: {
        click: "#undo-complete",
        expectStayOn: "22-tasks-detail",
        expectVisible: "#state-pending",
        expectVisibleText: "今天完成了吗？",
      },
    },
    {
      slug: "22-tasks-detail",
      state: "ended",
      within: '[data-od-id="task-state-card"]',
      must: ["任务已结束", "未完成不再记录", "统计已锁定"],
      mustNot: ["完成了"],
    },

    // ---- 23 班级墙：摘要 8 位，没有 18 ----
    {
      slug: "23-tasks-wall",
      within: '[data-od-id="wall-summary"]',
      must: ["8 位小朋友"],
      mustNot: ["18"],
    },
    // 8 张卡、无赞/赞数；「小一班」筛选重复了页头班级，已删除。
    {
      slug: "23-tasks-wall",
      within: '[data-od-id="wall-grid"]',
      must: ["乐乐", "豆豆", "朵朵", "小宇", "安然", "辰辰", "果果", "阳阳"],
      mustNot: ["赞"],
    },
    {
      slug: "23-tasks-wall",
      within: '[data-od-id="wall-filters"]',
      must: ["全部", "我的"],
      mustNot: ["小一班"],
    },
    // 乐乐的卡与 01 / 21 / 22 是同一任务、同一打卡时间。
    {
      slug: "23-tasks-wall",
      within: '[data-od-id="card-lele"]',
      must: ["乐乐", "给家人讲一件今天开心的事", "19:20 已打卡"],
    },
    // 「我的」筛选只留下自己的卡。
    {
      slug: "23-tasks-wall",
      interaction: {
        click: '[data-filter="mine"]',
        expectStayOn: "23-tasks-wall",
        expectVisible: '[data-od-id="card-lele"]',
        expectVisibleText: "19:20 已打卡",
        expectHidden: '[data-od-id="card-doudou"]',
      },
    },
    // 卡片详情底板也显示打卡状态，不再有赞。
    {
      slug: "23-tasks-wall",
      interaction: {
        click: '[data-od-id="card-lele"]',
        expectStayOn: "23-tasks-wall",
        expectVisible: "#sheet-layer",
        expectVisibleText: "今天 19:20 已打卡",
      },
    },

    // ---- 24 积分：1245 / +10 / 查看全部 / 暂不支持兑换 ----
    {
      slug: "24-points",
      within: '[data-od-id="points-overview"]',
      must: ["1245", "本周获得 +45", "暂不支持兑换"],
    },
    {
      slug: "24-points",
      within: '[data-od-id="recent-points"]',
      must: ["任务打卡", "11 月 12 日", "+10", "查看全部"],
    },
    // 「查看全部」打开完整一周流水：多出的 11/10 +10 让正向合计等于 +45。
    {
      slug: "24-points",
      interaction: {
        click: '[data-od-id="points-all-btn"]',
        expectStayOn: "24-points",
        expectVisible: "#sheet-ledger",
        expectVisibleText: "本周 +45",
      },
    },
    {
      slug: "24-points",
      interaction: {
        click: '[data-od-id="points-all-btn"]',
        expectStayOn: "24-points",
        expectVisible: "#sheet-ledger",
        expectVisibleText: "11 月 10 日",
      },
    },
  ],
};
