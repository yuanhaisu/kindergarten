/**
 * P0/P1 identity and return-path checks (2026-11-27).
 *
 * Each card must carry its own identity into the detail page; back buttons must
 * land on the list the page came from even when opened directly.
 */
export default {
  checks: [
    // ---- 06 -> 07 notice identity ----
    {
      slug: "06-notice-index",
      interaction: {
        click: '[data-od-id="notice-card-parent-meeting"]',
        expectNavigateTo: "07-notice-detail",
        expectVisible: "#notice-title",
        expectVisibleText: "本月家长会安排",
      },
    },
    {
      slug: "06-notice-index",
      interaction: {
        click: '[data-od-id="notice-card-parent-meeting"]',
        expectNavigateTo: "07-notice-detail",
        expectVisible: "#notice-status",
        expectVisibleText: "已确认",
      },
    },
    {
      slug: "06-notice-index",
      interaction: {
        click: '[data-od-id="notice-card-parent-meeting"]',
        expectNavigateTo: "07-notice-detail",
        expectVisible: "#normal-body",
        expectVisibleText: "11 月 21 日（周六）上午 10:00",
      },
    },
    {
      slug: "06-notice-index",
      interaction: {
        click: '[data-od-id="notice-card-weekly-menu"]',
        expectNavigateTo: "07-notice-detail",
        expectVisible: "#notice-title",
        expectVisibleText: "本周食谱已更新",
      },
    },
    {
      slug: "06-notice-index",
      interaction: {
        click: '[data-od-id="notice-card-weekly-menu"]',
        expectNavigateTo: "07-notice-detail",
        expectVisible: "#notice-status",
        expectVisibleText: "无需确认",
      },
    },
    {
      slug: "06-notice-index",
      interaction: {
        click: '[data-od-id="notice-card-weekly-menu"]',
        expectNavigateTo: "07-notice-detail",
        expectVisible: "#normal-body",
        expectVisibleText: "南瓜小米粥",
      },
    },

    // ---- 08 -> 10 leave identity; 10 remains reachable ----
    {
      slug: "08-leave-index",
      interaction: {
        click: '[data-od-id="leave-record-cough"]',
        expectNavigateTo: "10-leave-detail",
        expectVisible: "#leave-status",
        expectVisibleText: "已同意",
      },
    },
    {
      slug: "08-leave-index",
      interaction: {
        click: '[data-od-id="leave-record-cough"]',
        expectNavigateTo: "10-leave-detail",
        expectVisible: "#leave-record-title",
        expectVisibleText: "咳嗽加重，在家休养两天",
      },
    },
    {
      slug: "08-leave-index",
      interaction: {
        click: '[data-od-id="leave-record-birthday"]',
        expectNavigateTo: "10-leave-detail",
        expectVisible: "#leave-status",
        expectVisibleText: "已同意",
      },
    },
    {
      slug: "08-leave-index",
      interaction: {
        click: '[data-od-id="leave-record-fever"]',
        expectNavigateTo: "10-leave-detail",
        expectVisible: "#leave-status",
        expectVisibleText: "待审批",
      },
    },
    {
      slug: "08-leave-index",
      interaction: {
        click: '[data-od-id="leave-record-fever"]',
        expectNavigateTo: "10-leave-detail",
        expectVisible: "#leave-record-title",
        expectVisibleText: "因发烧请假一天",
      },
    },
    {
      slug: "08-leave-index",
      interaction: {
        click: '[data-od-id="leave-record-cough"]',
        expectNavigateTo: "10-leave-detail",
        expectVisible: ".reason-copy",
        expectVisibleText: "夜里咳得厉害",
      },
    },
    {
      slug: "08-leave-index",
      interaction: {
        click: '[data-od-id="leave-record-birthday"]',
        expectNavigateTo: "10-leave-detail",
        expectVisible: ".reason-copy",
        expectVisibleText: "一早出发",
      },
    },

    // ---- 10 withdrawal becomes 已取消 immediately ----
    {
      slug: "10-leave-detail",
      interaction: {
        steps: [{ click: "#withdraw-trigger" }],
        click: "#withdraw-confirm",
        expectStayOn: "10-leave-detail",
        expectVisible: "#leave-status",
        expectVisibleText: "已取消",
      },
    },
    {
      slug: "10-leave-detail",
      interaction: {
        steps: [{ click: "#withdraw-trigger" }],
        click: "#withdraw-confirm",
        expectStayOn: "10-leave-detail",
        expectVisible: "#resubmit-section",
        expectVisibleText: "重新提交",
      },
    },
    {
      slug: "10-leave-detail",
      interaction: {
        steps: [{ click: "#withdraw-trigger" }],
        click: "#withdraw-confirm",
        expectStayOn: "10-leave-detail",
        expectHidden: ".withdraw-section",
      },
    },

    // ---- 15 -> 16 album identity ----
    {
      slug: "15-album-index",
      interaction: {
        click: '[data-od-id="featured-album"]',
        expectNavigateTo: "16-album-detail",
        expectVisible: ".album-title",
        expectVisibleText: "秋日远足",
      },
    },
    {
      slug: "15-album-index",
      interaction: {
        click: '[data-od-id="album-card-craft"]',
        expectNavigateTo: "16-album-detail",
        expectVisible: ".album-title",
        expectVisibleText: "手工课",
      },
    },
    {
      slug: "15-album-index",
      interaction: {
        click: '[data-od-id="album-card-craft"]',
        expectNavigateTo: "16-album-detail",
        expectVisible: ".album-meta",
        expectVisibleText: "18 张照片 · 11 月 6 日",
      },
    },
    {
      slug: "15-album-index",
      interaction: {
        click: '[data-od-id="album-card-music"]',
        expectNavigateTo: "16-album-detail",
        expectVisible: ".album-title",
        expectVisibleText: "音乐课",
      },
    },
    {
      slug: "15-album-index",
      interaction: {
        click: '[data-od-id="album-card-birthday"]',
        expectNavigateTo: "16-album-detail",
        expectVisible: ".album-title",
        expectVisibleText: "生日会",
      },
    },
    {
      slug: "15-album-index",
      interaction: {
        click: '[data-od-id="album-card-sports"]',
        expectNavigateTo: "16-album-detail",
        expectVisible: ".album-title",
        expectVisibleText: "运动会",
      },
    },
    {
      slug: "15-album-index",
      interaction: {
        click: '[data-od-id="album-card-garden"]',
        expectNavigateTo: "16-album-detail",
        expectVisible: ".album-title",
        expectVisibleText: "种植角",
      },
    },
    {
      slug: "15-album-index",
      interaction: {
        click: '[data-od-id="album-card-lunch"]',
        expectNavigateTo: "16-album-detail",
        expectVisible: ".album-title",
        expectVisibleText: "午餐时光",
      },
    },

    // ---- 16 photo viewer is a real interaction ----
    {
      slug: "16-album-detail",
      interaction: {
        click: '[data-od-id="photo-01"]',
        expectStayOn: "16-album-detail",
        expectVisible: "#photo-viewer",
        expectVisibleText: "照片 1 / 32",
      },
    },
    {
      slug: "16-album-detail",
      interaction: {
        steps: [{ click: '[data-od-id="photo-01"]' }],
        click: "#photo-viewer-close",
        expectStayOn: "16-album-detail",
        expectHidden: "#photo-viewer",
      },
    },
    {
      slug: "16-album-detail",
      interaction: {
        steps: [{ click: '[data-od-id="photo-01"]' }],
        click: ".photo-viewer__scrim",
        expectStayOn: "16-album-detail",
        expectHidden: "#photo-viewer",
      },
    },

    // ---- back buttons return to the owning list ----
    {
      slug: "07-notice-detail",
      interaction: {
        click: '[data-od-id="back-button"]',
        expectNavigateTo: "06-notice-index",
      },
    },
    {
      slug: "10-leave-detail",
      interaction: {
        click: '[data-od-id="back-button"]',
        expectNavigateTo: "08-leave-index",
      },
    },
    {
      slug: "12-growth-detail",
      interaction: {
        click: '[data-od-id="growth-detail-back"]',
        expectNavigateTo: "11-growth",
      },
    },
    {
      slug: "13-growth-album",
      interaction: {
        click: '[data-od-id="album-back"]',
        expectNavigateTo: "11-growth",
      },
    },
    {
      slug: "16-album-detail",
      interaction: {
        click: '[data-od-id="btn-back"]',
        expectNavigateTo: "15-album-index",
      },
    },
    {
      slug: "20-pickup-authorized-create",
      interaction: {
        click: '[data-od-id="btn-back"]',
        expectNavigateTo: "19-pickup-authorized",
      },
    },
    {
      slug: "26-calendar",
      interaction: {
        click: '[data-od-id="back-button"]',
        expectNavigateTo: "01-home",
      },
    },

    // ---- 01 growth update opens its own record ----
    {
      slug: "01-home",
      interaction: {
        click: '[data-od-id="update-growth-record"]',
        expectNavigateTo: "12-growth-detail",
        expectVisible: ".record__title",
        expectVisibleText: "乐乐主动帮小朋友分餐具",
      },
    },
    {
      slug: "01-home",
      interaction: {
        click: '[data-od-id="update-growth-record"]',
        expectNavigateTo: "12-growth-detail",
        expectHidden: ".gallery",
      },
    },
    {
      slug: "01-home",
      interaction: {
        click: '[data-od-id="update-growth-record"]',
        expectNavigateTo: "12-growth-detail",
        expectVisible: '[data-od-id="growth-detail-comment-mom"]',
        expectVisibleText: "帮小朋友发了勺子",
      },
    },
  ],
};
