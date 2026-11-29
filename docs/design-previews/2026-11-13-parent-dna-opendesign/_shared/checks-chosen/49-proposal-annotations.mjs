/**
 * #88 终检：提案注解不再进入家长可见界面。
 *
 * 07 / 21 / 24 / 29 的依赖说明保留在 CHOSEN/契约文档，不在页面正文出现。
 * 这里只锁用户可见文案；隐藏的评审标注不计入 innerText。
 */
export default {
  checks: [
    {
      slug: "07-notice-detail",
      must: ["秋季亲子运动会安排"],
      mustNot: ["报名提案", "报名和取消需接入新的报名接口", "我要报名", "报名截止"],
    },
    {
      slug: "21-tasks",
      must: ["亲子任务", "已记录", "待完成"],
      mustNot: ["积分提案", "+10 积分", "本周 3 / 3 天", "班级墙"],
    },
    {
      slug: "24-points",
      must: ["积分与成就"],
      mustNot: ["积分提案", "提案", "接口", "原型", "Phase 2", "API"],
    },
    {
      slug: "29-settings",
      must: ["接收园所通知", "接收老师消息", "免打扰时段", "暂未开放"],
      mustNot: [
        "V4 · 简化提案",
        "简化提案",
        "需后端补字段",
        "Phase 2",
        "API",
        "接口",
        "提案",
        "原型",
        "通知推送",
        "请假通知",
        "接送通知",
      ],
    },
    // T09：未接入能力用客户语言的「暂未开放」，不是内部阶段说明。
    {
      slug: "29-settings",
      within: '[data-od-id="quiet-hours-row"]',
      must: ["免打扰时段", "暂未开放"],
    },
    {
      slug: "29-settings",
      within: '[data-od-id="delete-account-row"]',
      must: ["注销账号", "暂未开放"],
    }
  ]
};
