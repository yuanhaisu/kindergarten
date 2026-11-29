/**
 * T06a · 30 消息页的成长记录消息改为 v1 可兑现内容。
 *
 * 口径（spec #229）：成长报告/反馈消息不再指向 hidden 的 14-growth-report /
 * 28-feedback，改为一句话「成长记录已更新」，并链到 v1 的 11 成长时光。
 * 点击路径由 interaction 断言：落点是 11-growth，不是 14/28。
 */
export default {
  checks: [
    {
      slug: "30-messages",
      within: '[data-od-id="message-row-system-growth-report"]',
      must: ["这学期的成长记录已更新，可在成长时光查看", "11-10"],
      mustNot: ["成长报告", "反馈", "14-growth-report", "28-feedback"],
    },
    {
      slug: "30-messages",
      interaction: {
        click: '[data-od-id="message-row-system-growth-report"]',
        expectNavigateTo: "11-growth",
      },
    },
  ],
};
