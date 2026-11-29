/**
 * 票 #90 / T2：多孩数据与首页/我的收口（31 我的 / 01 首页）。
 *
 * 口径（#88 Multi-child）：
 * - 31 是唯一的孩子切换器。抽屉里是乐乐、朵朵，另有一行可用的
 *   「添加孩子 · 用学号绑定另一个孩子」，点击进入 03 绑定页。
 * - 切到朵朵：孩子行变朵朵 / 小二班，统计卡变 18 接送 / 12 成长 / 640 积分；
 *   切回乐乐恢复 42 / 32 / 1245。服务行保持通用，不由本文件断言。
 * - 01 移除孩子切换：没有切换按钮、没有孩子抽屉，页面只展示乐乐，
 *   且不出现第二个孩子的名字。
 *
 * 统计用「数字 + 标签」的相邻文本锁定，避免命中别处的同名单字；
 * 孩子行文案仍由 50-round2.mjs 断言，这里只补统计数字。
 */
const stats = (pickup, growth) => `${pickup} 接送记录 ${growth} 成长记录`;

export default {
  checks: [
    // ---- 31 默认态：乐乐 42 / 32（v1 去掉积分） ----
    {
      slug: "31-profile",
      within: ".stats-card",
      must: ["累计数据", stats(42, 32)],
      mustNot: ["累计积分"],
    },

    // ---- 31 抽屉：两个孩子 + 可用的「添加孩子」行 ----
    {
      slug: "31-profile",
      state: "switch",
      within: "#child-sheet",
      must: ["选择孩子", "乐乐", "朵朵", "添加孩子", "用学号绑定另一个孩子"],
      mustNot: ["即将支持"],
      props: [
        { selector: "#child-sheet", bottomSheet: true },
        { selector: "#child-add", tagName: "a" },
      ],
    },
    // 添加孩子进入 03 绑定页（不再是无副作用的禁用行）。
    {
      slug: "31-profile",
      state: "switch",
      interaction: {
        click: "#child-add",
        expectNavigateTo: "03-bind",
      },
    },

    // ---- 31 切到朵朵：统计卡三项一起变 ----
    {
      slug: "31-profile",
      interaction: {
        steps: [{ click: "#child-switch" }, { click: "#child-option-duoduo" }],
        click: "#child-name",
        expectStayOn: "31-profile",
        expectHidden: "#child-sheet-layer",
        expectVisible: ".stats-card",
        expectVisibleText: stats(18, 12),
      },
    },

    // ---- 31 切回乐乐：42 / 32 / 1245 恢复 ----
    {
      slug: "31-profile",
      interaction: {
        steps: [
          { click: "#child-switch" },
          { click: "#child-option-duoduo" },
          { click: "#child-switch" },
          { click: "#child-option-lele" },
        ],
        click: "#child-name",
        expectStayOn: "31-profile",
        expectHidden: "#child-sheet-layer",
        expectVisible: ".stats-card",
        expectVisibleText: stats(42, 32),
      },
    },

    // ---- 01 首页：只展示乐乐，没有切换入口、没有第二个孩子 ----
    {
      slug: "01-home",
      within: ".child-card",
      must: ["乐乐", "小一班 · 5 岁 2 个月"],
      mustNot: ["切换", "朵朵", "添加孩子"],
    },
    {
      slug: "01-home",
      mustNot: ["切换孩子", "选择孩子", "添加孩子", "朵朵"],
    },
  ],
};
