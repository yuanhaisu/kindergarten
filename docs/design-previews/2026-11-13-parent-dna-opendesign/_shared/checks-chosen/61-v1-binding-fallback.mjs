/**
 * #217 / #222 v1 绑定闭环与兜底（31 / 03 / 32）。
 *
 * 口径（A7 v1 boundary，2026-11-25）：
 * - 31 的「添加孩子」是可用的链接，进入 03；不是 disabled +「即将支持」。
 * - 03 的「联系园所老师」是说明段落，不是只弹 toast 的按钮。
 * - 03 重复绑定有独立错误态，并可去 31 切换孩子；成功态不显示未采集的「关系」。
 * - 32 只保留「该功能暂未开放」与「返回首页」。
 */
export default {
  checks: [
    // ---- 31 孩子面板：添加入口可点 ----
    {
      slug: "31-profile",
      state: "switch",
      within: "#child-sheet",
      must: ["添加孩子", "用学号绑定另一个孩子", "绑错孩子了？请联系老师线下处理。"],
      mustNot: ["即将支持", "解绑", "绑定上限", "最多绑定"],
      props: [{ selector: "#child-add", tagName: "a" }],
    },
    {
      slug: "31-profile",
      state: "switch",
      interaction: {
        click: "#child-add",
        expectNavigateTo: "03-bind",
      },
    },

    // ---- 03 绑定：说明文案、重复绑定、成功态 ----
    {
      slug: "03-bind",
      must: [
        "没有学号？请联系园所老师",
        "老师核对后会把孩子的学号发给你",
        "同一位孩子可以由多位家长分别绑定",
      ],
      mustNot: ["已被其他家长绑定", "其他家长已绑定", "仅限一位家长"],
      props: [{ selector: '[data-od-id="contact-teacher"]', tagName: "p" }],
    },
    // T07：学号不存在用通用口径，不暴露「查不到」这类实现语言。
    {
      slug: "03-bind",
      state: "notfound",
      must: ["没有找到这个学号", "学号无效，请向老师确认", "重新输入"],
      mustNot: ["你还没有绑定", "绑定成功", "网络"],
    },
    // T07：网络失败与学号错误分开，重试入口可用。
    {
      slug: "03-bind",
      state: "network",
      must: ["网络不稳定，请重试", "重试"],
      mustNot: ["学号无效", "绑定成功"],
    },
    {
      slug: "03-bind",
      state: "network",
      interaction: {
        click: "#bind-retry",
        expectStayOn: "03-bind",
        expectHidden: "#bind-alert",
        expectVisible: "#bind-form",
      },
    },
    // 03 的返回按钮接通到 31「我的」，不再是无动作的装饰。
    {
      slug: "03-bind",
      interaction: {
        click: '[data-od-id="back-button"]',
        expectNavigateTo: "31-profile",
      },
    },
    {
      slug: "03-bind",
      state: "bound",
      must: ["你已经绑定过这个孩子", "换个学号"],
      mustNot: ["学号无效", "绑定成功"],
    },
    {
      slug: "03-bind",
      state: "bound",
      interaction: {
        click: "#bind-switch-child",
        expectNavigateTo: "31-profile",
      },
    },
    {
      slug: "03-bind",
      state: "success",
      must: ["绑定成功", "班级", "小一班"],
      mustNot: ["关系", "其他"],
    },

    // ---- 32 兜底：唯一出口回首页 ----
    {
      slug: "32-unavailable",
      must: ["该功能暂未开放", "返回首页"],
      mustNot: ["敬请期待", "即将上线", "扫码"],
    },
    {
      slug: "32-unavailable",
      interaction: {
        click: '[data-od-id="unavailable-home"]',
        expectNavigateTo: "01-home",
      },
    },
  ],
};
