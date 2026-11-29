/** #96 T8a：11 语音取消、26 只读事件、29 分组标题文案。 */
export default {
  checks: [
    { slug: "11-growth", state: "voice", within: "#comment-sheet", must: ["取消"], props: [{ selector: "#comment-input", tagName: "textarea" }] },
    // v1 没有报名：26 只做只读事件，原「报名截止」卡已移除。
    { slug: "26-calendar", within: ".agenda-list", must: ["班级生日会", "15:30"], mustNot: ["报名", "截止"] },
    { slug: "26-calendar", within: "#agenda-meta", must: ["11 月 12 日", "1 个安排"] },
    { slug: "26-calendar", mustNot: ["报名", "截止", "待办 / 截止"] },
    { slug: "26-calendar", interaction: { click: "#month-prev", expectStayOn: "26-calendar", expectVisible: "#month-empty", expectVisibleText: "本月暂无安排" } },
    { slug: "29-settings", must: ["消息设置", "隐私与账号", "关于"] }
  ],
};
