/**
 * 票 #46：分类与孩子身份口径（06 / 27 / 28）。
 *
 * 筛选组、性别字段、类型网格都用 within 限定，避免正文里的同名词误命中。
 * 「通知」是前端聚合视图，这里只断言卡片 eyebrow 已同步为任务/活动/通知口径；
 * 聚合过滤实现（不发 category=notice 请求）由 app.js 的注释与过滤逻辑保证。
 */
import inventory from "./inventory.mjs";

// 票 #46 明确要求孩子代词用「他」，chosen 页集统一不出现「她」。
const noFemalePronoun = inventory.pages.map((slug) => ({ slug, mustNot: ["她"] }));

export default {
  checks: [
    // 06：筛选组正好五个，园所/班级退场。
    {
      slug: "06-notice-index",
      within: ".filter-row",
      must: ["全部", "未读", "待我确认"],
      mustNot: ["园所", "班级", "任务", "活动", "通知"],
    },
    // 06：v1 只保留通知卡片；置顶/报名/任务分类已移出。
    {
      slug: "06-notice-index",
      within: ".notice-stack",
      must: ["通知"],
      mustNot: ["置顶", "报名", "任务", "活动", "园所通知", "班级通知"],
    },
    // 27：性别为「男」，性别字段内不再出现「女」。
    {
      slug: "27-student",
      within: ".fact-grid",
      must: ["性别", "男"],
      mustNot: ["女"],
    },
    // 27：保留 4 岁 2 个月 / 小一班，整页无「女」（#98 调整生日与入园年份）。
    {
      slug: "27-student",
      must: ["小一班", "4 岁 2 个月"],
      mustNot: ["女"],
    },
    // 28：类型只剩三类，删掉「其他」。
    {
      slug: "28-feedback",
      within: ".type-chips",
      must: ["功能建议", "使用问题", "内容投诉"],
      mustNot: ["其他"],
    },
    ...noFemalePronoun,
  ],
  // 01 的通知角标表示「待我确认」，必须与 06 需要确认且未确认的卡片数一致。
  // 未读不是口径：未读但不需要确认的通知不计入。
  crossPage: [
    {
      label: "通知待我确认数",
      a: { slug: "06-notice-index", selector: '.notice-card[data-need-confirm="true"]', measure: "count" },
      b: { slug: "01-home", selector: ".pending-badge", measure: "number" },
    },
  ],
};
