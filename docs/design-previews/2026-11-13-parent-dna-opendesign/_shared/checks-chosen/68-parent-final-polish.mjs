/**
 * 最后一轮收口：跨页状态穿透详情 + 空态 CTA 落地（2026-11-27）。
 *
 * 撤回 / 提交的状态不能只回写列表卡，还要在从列表再次进入详情时继续生效：
 * - 10 撤回 → 08 卡片「已取消」→ 再次点进 10 仍是「已取消」；
 *   但显式 state=cancelled 深链优先级最高，见下方两条反向断言；
 * - 22 提交 → 21「等老师看到」→ 再次点进 22 直接是等待态，不再出现提交表单；
 *   waiting 只覆盖待提交，responded 等终态仍以 URL 为准；
 * - 06 / 08 / 11 / 15 空态 CTA 按各自文案落地；
 * - 13 成长相册有 11 的站内入口，返回也回 11。
 */
export default {
  checks: [
    // ---- 10 撤回 → 08 → 再进 10 ----
    {
      slug: "10-leave-detail",
      interaction: {
        steps: [
          { click: "#withdraw-trigger" },
          { click: "#withdraw-confirm" },
          { click: '[data-od-id="back-button"]' },
        ],
        click: '[data-od-id="leave-record-fever"]',
        expectNavigateTo: "10-leave-detail",
        expectVisible: "#leave-status",
        expectVisibleText: "已取消",
        expectHidden: ".withdraw-section",
      },
    },
    // 详情优先读 demo_state；08 卡片上旧的 status=pending 不能把状态拉回去。
    {
      slug: "10-leave-detail",
      query: "record=fever&status=approved&demo_state=leave.fever.status=cancelled",
      must: ["已取消"],
      mustNot: ["已同意"],
    },
    // 反向优先级：显式 state=cancelled 深链最高，demo_state 不能把它拉回已同意。
    {
      slug: "10-leave-detail",
      query: "record=fever&state=cancelled&status=approved&demo_state=leave.fever.status=approved",
      must: ["已取消"],
      mustNot: ["已同意"],
    },

    // ---- 22 提交 → 21 → 再进 22 ----
    {
      slug: "22-tasks-detail",
      query: "fixture=record&task=collect-leaves&state=pending&demo_state=task.collect-leaves.status=waiting",
      must: ["等老师看到", "老师会看到你的提交"],
      mustNot: ["提交记录"],
    },
    // 终态优先于 demo_state：30 消息里的已回应态不能被 waiting 覆盖。
    {
      slug: "22-tasks-detail",
      query: "fixture=record&task=leaf-collage&state=responded&demo_state=task.leaf-collage.status=waiting",
      must: ["老师的回应"],
      mustNot: ["提交记录"],
    },
    {
      slug: "22-tasks-detail",
      query: "fixture=record&task=collect-leaves&state=pending",
      interaction: {
        steps: [
          { click: "#record-add-photo" },
          { click: "#record-submit" },
          { click: "#back-btn" },
        ],
        click: '[data-od-id="task-record-pending"]',
        expectNavigateTo: "22-tasks-detail",
        expectVisible: "#record-waiting-card",
        expectVisibleText: "等老师看到",
        expectHidden: "#record-compose-card",
      },
    },

    // ---- 空态 CTA ----
    {
      slug: "06-notice-index",
      state: "empty",
      interaction: { click: '[data-od-id="empty-home-cta"]', expectNavigateTo: "01-home" },
    },
    {
      slug: "08-leave-index",
      state: "empty",
      interaction: { click: '[data-od-id="leave-empty-cta"]', expectNavigateTo: "09-leave-create" },
    },
    {
      slug: "11-growth",
      state: "empty",
      interaction: { click: '[data-od-id="empty-album-cta"]', expectNavigateTo: "15-album-index" },
    },
    {
      slug: "15-album-index",
      state: "empty",
      interaction: { click: '[data-od-id="empty-cta"]', expectNavigateTo: "01-home" },
    },

    // ---- 13 成长相册的站内入口（11 本学期卡）----
    {
      slug: "11-growth",
      within: '[data-od-id="weekly-summary"]',
      must: ["本学期", "成长相册"],
    },
    {
      slug: "11-growth",
      interaction: { click: '[data-od-id="growth-album-link"]', expectNavigateTo: "13-growth-album" },
    },
  ],
};
