/**
 * v1 通知确认页 07a（spec #229 / T01 页集收口）。
 *
 * 07a 只负责「确认收到」，不是 07 的报名。v1 口径：
 * - 默认态有正文、附件与单一「确认收到」CTA，无确认截止。
 * - 错误态可重试，且不再出现已删除的确认截止时间。
 * - 已撤回态明确「无需确认」，不显示确认动作。
 * - 一次真实点击后留在本页，出现已确认横幅并收起动作条。
 */
export default {
  checks: [
    {
      slug: "07a-notice-confirm",
      must: ["流感疫苗接种安排", "请确认收到，老师会看到", "确认收到", "知情同意书.jpg", "已读 · 今天 10:20"],
      mustNot: ["截止", "报名", "B/C 参考", "提案", "接口"],
    },
    {
      slug: "07a-notice-confirm",
      state: "error",
      must: ["确认失败，请重试", "确认收到"],
      mustNot: ["截止", "18:00"],
    },
    {
      slug: "07a-notice-confirm",
      state: "revoked",
      within: '[data-od-id="revoked-note"]',
      must: ["该通知已撤回，无需确认。"],
    },
    {
      slug: "07a-notice-confirm",
      interaction: {
        click: "#confirm-cta",
        expectStayOn: "07a-notice-confirm",
        expectVisible: "#confirm-banner",
        expectVisibleText: "已确认收到",
        expectHidden: "#action-bar",
      },
    },
  ],
};
