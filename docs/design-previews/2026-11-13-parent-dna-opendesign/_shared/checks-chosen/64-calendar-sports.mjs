/**
 * T08 · 班级日历 11/14 运动会（26 → 07）。
 *
 * 口径（spec #229 / ticket #237）：
 * - 26 默认（11/12）不显示运动会；点 11/14 后议程卡显示活动名「秋季亲子运动会」。
 * - 议程卡提供「查看通知」链路，点击落到 07 通知详情（默认只读，无需确认）。
 * - 01 的运动会卡已由 60-v1-notice-boundary.mjs 锁定为只读、不暗示报名。
 */
export default {
  checks: [
    {
      slug: "26-calendar",
      mustNot: ["秋季亲子运动会"],
    },
    {
      slug: "26-calendar",
      interaction: {
        click: '[data-od-id="day-2026-11-14"]',
        expectStayOn: "26-calendar",
        expectVisible: '[data-od-id="agenda-card"]',
        expectVisibleText: "秋季亲子运动会",
      },
    },
    {
      slug: "26-calendar",
      interaction: {
        steps: [{ click: '[data-od-id="day-2026-11-14"]' }],
        click: '[data-od-id="agenda-notice-link"]',
        expectNavigateTo: "07-notice-detail",
      },
    },
  ],
};
