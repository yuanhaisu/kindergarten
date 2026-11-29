/**
 * 第二轮 P1：撤回 / 提交后的列表回写与来源返回（2026-11-27）。
 *
 * 断言的是家长真实走完一次操作后看到的下一页，不是静态文案：
 * - 10 撤回后审批进度不能再显示「等待李老师审批」；
 * - 10 撤回后回 08，被撤回那张卡显示「已取消」；
 * - 22 提交后回 21，对应任务卡显示「等老师看到」；
 * - 07 / 12 按入口来源返回，直接打开仍回各自列表。
 */
export default {
  checks: [
    // ---- 10 撤回后时间线 ----
    {
      slug: "10-leave-detail",
      interaction: {
        steps: [{ click: "#withdraw-trigger" }],
        click: "#withdraw-confirm",
        expectStayOn: "10-leave-detail",
        expectVisible: '[data-od-id="timeline-teacher-review"]',
        expectVisibleText: "申请已取消",
        expectVisibleNotText: "等待李老师审批",
      },
    },
    // ---- 10 撤回 → 08 列表回写 ----
    {
      slug: "10-leave-detail",
      interaction: {
        steps: [{ click: "#withdraw-trigger" }, { click: "#withdraw-confirm" }],
        click: '[data-od-id="back-button"]',
        expectNavigateTo: "08-leave-index",
        expectVisible: '[data-od-id="leave-record-fever"]',
        expectVisibleText: "已取消",
      },
    },

    // ---- 22 提交 → 21 列表回写 ----
    {
      slug: "22-tasks-detail",
      query: "fixture=record&task=collect-leaves&state=pending",
      interaction: {
        steps: [{ click: "#record-add-photo" }, { click: "#record-submit" }],
        click: "#back-btn",
        expectNavigateTo: "21-tasks",
        expectVisible: '[data-od-id="task-record-pending"]',
        expectVisibleText: "等老师看到",
      },
    },

    // ---- 07 / 12 按来源返回 ----
    {
      slug: "07-notice-detail",
      query: "from=01",
      interaction: {
        click: '[data-od-id="back-button"]',
        expectNavigateTo: "01-home",
      },
    },
    {
      slug: "07-notice-detail",
      query: "from=26",
      interaction: {
        click: '[data-od-id="back-button"]',
        expectNavigateTo: "26-calendar",
      },
    },
    {
      slug: "12-growth-detail",
      query: "from=01",
      interaction: {
        click: '[data-od-id="growth-detail-back"]',
        expectNavigateTo: "01-home",
      },
    },
  ],
};
