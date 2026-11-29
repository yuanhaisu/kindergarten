/**
 * #219 / #220 v1 通知边界（01 / 06 / 07 / 07a / 30）。
 *
 * 口径（A7 v1 boundary，2026-11-25）：
 * - 01 运动会卡只读并链到 07；通知角标表示「待我确认」，不再用「未读」。
 * - 07 默认只读有正文；报名 B/C 深链（?variant=signup）不在 v1 pass，
 *   由 T02 单独断言，不进入 v1 画廊。
 * - 06 无 overdue / 「已截止」；「待我确认」= 需要确认且未确认（含未读）。
 * - 30 通知消息不写确认截止，badge 用「待我确认」；任务消息保留任务截止。
 * - 07a 无确认截止。
 */
export default {
  checks: [
    // ---- 01 首页：只读安排卡 + 待我确认角标 ----
    {
      slug: "01-home",
      within: '[data-od-id="update-sports-day"]',
      must: ["通知", "秋季亲子运动会安排", "本周六上午 9:00", "李老师"],
      mustNot: ["报名", "截止"],
    },
    {
      slug: "01-home",
      interaction: {
        click: '[data-od-id="update-sports-day"]',
        expectNavigateTo: "07-notice-detail",
      },
    },
    {
      slug: "01-home",
      must: ["1 条待我确认"],
      mustNot: ["未读", "请在本周四前完成报名"],
    },

    // ---- 06 通知列表：无 overdue；「待我确认」含未读未确认 ----
    {
      slug: "06-notice-index",
      mustNot: ["已截止", "确认截止", "overdue"],
    },
    // 06 活动通知卡（秋季亲子运动会安排）必须真的打开 07，且 07 明确「无需确认」。
    {
      slug: "06-notice-index",
      within: '[data-od-id="notice-card-sports-day"]',
      must: ["秋季亲子运动会安排", "无需确认"],
      mustNot: ["报名", "截止"],
    },
    {
      slug: "06-notice-index",
      interaction: {
        click: '[data-od-id="notice-card-sports-day"]',
        expectNavigateTo: "07-notice-detail",
        expectVisible: ".mp-app",
        expectVisibleText: "无需确认",
      },
    },
    {
      slug: "06-notice-index",
      within: '[data-od-id="notice-card-flu-vaccine"]',
      must: ["待我确认", "昨天 16:20"],
      mustNot: ["已截止", "18:00"],
    },
    {
      slug: "06-notice-index",
      interaction: {
        click: '[data-filter="pending"]',
        expectStayOn: "06-notice-index",
        expectVisible: '[data-od-id="notice-card-flu-vaccine"]',
        expectHidden: '[data-od-id="notice-card-parent-meeting"]',
      },
    },
    // 已确认后不再属于「待我确认」，筛选应落到空态。
    {
      slug: "06-notice-index",
      state: "confirmed",
      interaction: {
        click: '[data-filter="pending"]',
        expectStayOn: "06-notice-index",
        expectVisible: '[data-od-id="notice-filter-empty"]',
        expectVisibleText: "没有待我确认的通知",
      },
    },

    // ---- 07 默认只读；报名 B/C 深链不在 v1 pass（T02） ----
    {
      slug: "07-notice-detail",
      must: ["秋季亲子运动会安排", "11 月 14 日（周六）上午 9:00", "活动海报.jpg", "已读 · 今天 10:20", "无需确认"],
      mustNot: ["B/C 参考", "我要报名", "报名流程参考", "报名截止", "确认截止"],
    },

    // ---- 07a 确认页：从 06 的待我确认卡进入，无确认截止 ----
    {
      slug: "06-notice-index",
      interaction: {
        click: '[data-od-id="notice-card-flu-vaccine"]',
        expectNavigateTo: "07a-notice-confirm",
        expectVisible: ".mp-app",
        expectVisibleText: "请确认收到",
        expectVisibleNotText: "截止",
      },
    },

    // ---- 30 消息：通知摘要无截止，任务截止保留 ----
    {
      slug: "30-messages",
      within: '[data-od-id="message-row-confirm-flu"]',
      must: ["待我确认", "提醒你确认：流感疫苗接种安排"],
      mustNot: ["18:00", "截止"],
    },
    {
      slug: "30-messages",
      within: '[data-message-kind="task-publish"]',
      must: ["收集十片叶子", "11/23 截止", "任务"],
    },
    {
      slug: "30-messages",
      within: '[data-message-kind="task-response"]',
      must: ["秋天的叶子拼贴", "老师已回应"],
      mustNot: ["收集十片叶子"],
    },
  ],
};
