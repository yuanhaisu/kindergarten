/**
 * #223 家长端待确认标签口径（01 / 06 / 30）。
 *
 * 02 工作台 / 08b 名单由老师端检查负责；本文件只断言家长端三处：
 * 通知入口、筛选 chip、消息 badge 都写「待我确认」，不用「未读 / 待处理」。
 * 30 的通知 badge 由 #220 交付，这里只做一致性断言，不改 30 文案。
 */
export default {
  checks: [
    // 01 通知入口：数字是数量，sr-only 标清单位「条」。
    {
      slug: "01-home",
      within: '[data-od-id="quick-notifications"]',
      must: ["通知", "1 条待我确认"],
      mustNot: ["未读", "待处理", "位家长"],
    },
    // 06 筛选 chip 与卡内 badge 同一口径。
    {
      slug: "06-notice-index",
      within: '[data-od-id="filter-pending"]',
      must: ["待我确认"],
      mustNot: ["未读", "待处理"],
    },
    {
      slug: "06-notice-index",
      within: '[data-od-id="notice-card-flu-vaccine"] [data-confirm-badge]',
      must: ["待我确认"],
      mustNot: ["未读", "待处理", "截止"],
    },
    // 30 通知消息 badge；未读点属于消息状态，不在 badge 口径里。
    {
      slug: "30-messages",
      within: '[data-od-id="message-row-confirm-flu"] .msg-badge--pending',
      must: ["待我确认"],
      mustNot: ["未读", "待处理", "截止"],
    },
  ],
  crossPage: [
    {
      label: "06 待确认筛选与 30 通知 badge 同文案",
      a: { slug: "06-notice-index", selector: '[data-od-id="filter-pending"]', measure: "text" },
      b: { slug: "30-messages", selector: '[data-od-id="message-row-confirm-flu"] .msg-badge--pending', measure: "text" },
      relation: "eq",
    },
  ],
};
