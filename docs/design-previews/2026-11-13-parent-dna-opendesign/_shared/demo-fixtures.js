/* T03 (#232) · 家长画廊共用演示夹具。
 *
 * 只提供数据，不碰 DOM。21 / 22 / 30 的任务标题、截止、老师与消息摘要
 * 都从这里取；06 / 07a / 01 的通知待确认状态也从这里取。
 * 演示时钟固定 2026-11-12（周四），所有「今天 / 昨天」都相对它。
 */
(function () {
  'use strict';

  var CLOCK = {
    iso: '2026-11-12',
    label: '11 月 12 日',
    weekday: '周四',
    yesterdayIso: '2026-11-11',
    yesterdayLabel: '11 月 11 日'
  };

  var CHILDREN = {
    lele: {
      id: 'lele',
      name: '乐乐',
      className: '小一班',
      kindergarten: '阳光幼儿园',
      ageLabel: '5 岁 2 个月',
      label: '乐乐 · 小一班',
      teacher: '王老师',
      // 乐乐家庭有两位家长账号，02 名单演示用；v1 首页只展示主家长。
      parentAccounts: 2
    },
    duoduo: {
      id: 'duoduo',
      name: '朵朵',
      className: '小二班',
      kindergarten: '阳光幼儿园',
      ageLabel: '4 岁 6 个月',
      label: '朵朵 · 小二班',
      teacher: '李老师',
      parentAccounts: 1
    }
  };

  var TASKS = {
    collectLeaves: {
      id: 'collect-leaves',
      title: '收集十片叶子',
      child: 'lele',
      teacher: '王老师',
      state: 'pending',
      status: '待提交',
      period: '一次性',
      deadline: '截止 11 月 23 日',
      deadlineLine: '截止 11 月 23 日',
      listMeta: '一次性 · 截止 11 月 23 日',
      lead: '和{child}一起收集十片不同的叶子，摆一摆、数一数，再写一句或拍一张。',
      requirements: [
        '在小区或公园收集十片不同的叶子',
        '和孩子一起数一数，按颜色排一排',
        '写一句他最喜欢的叶子，或拍一张照片'
      ],
      submittedText: '我们收集了十片叶子，有银杏叶、枫叶和梧桐叶，他自己按颜色排成了一排。',
      submittedAt: '今天 08:20 · {child}',
      messageSummary: '亲子任务：收集十片叶子，11/23 截止'
    },
    leafCollage: {
      id: 'leaf-collage',
      title: '秋天的叶子拼贴',
      child: 'lele',
      teacher: '王老师',
      state: 'responded',
      status: '老师已回应',
      period: '每周',
      deadline: '截止 11 月 23 日',
      deadlineLine: '截止 11 月 23 日',
      listMeta: '每周 · 截止 11 月 23 日',
      lead: '和孩子一起用落叶做一幅拼贴画，提交一张照片，或写一句这次的过程。',
      requirements: [
        '和孩子一起捡 3–5 片落叶',
        '一起拼一幅小动物或风景',
        '提交一张照片，或写一句过程'
      ],
      submittedText: '周末和乐乐在小区捡了银杏叶和枫叶，拼了一只小刺猬。',
      submittedAt: '今天 08:10 · {child}',
      responseText: '拼贴画里的银杏叶很抢眼，看得出是乐乐自己挑的。下次可以让他讲讲为什么选这几片叶子。',
      responseTime: '今天 08:50',
      supplementText: '如果家里还有枫叶，可以再加一片红色的。',
      unreadResponse: '1 条新回应',
      messageSummary: '你提交的「秋天的叶子拼贴」老师已回应，点开看看'
    },
    shoes: {
      id: 'shoes',
      title: '我会自己穿鞋',
      child: 'duoduo',
      teacher: '李老师',
      state: 'pending',
      status: '待提交',
      period: '每天',
      deadline: '截止今天 20:00',
      deadlineLine: '截止今天 20:00',
      listMeta: '今天 · 每天 · 截止今天 20:00',
      lead: '出门前请朵朵自己穿鞋，不急着帮忙，给他留一点时间。',
      requirements: [
        '出门前让朵朵自己穿鞋',
        '不急着帮忙，给他留一点时间',
        '写一句他做到了什么，或拍一张照片'
      ],
      submittedText: '朵朵今天自己穿好了鞋，左右脚穿反了一次，自己发现后换回来了。',
      submittedAt: '今天 08:05 · {child}',
      messageSummary: '亲子任务：我会自己穿鞋，今天 20:00 截止'
    },
    reading: {
      id: 'reading',
      title: '和爸爸妈妈读绘本',
      child: 'duoduo',
      teacher: '李老师',
      state: 'responded',
      status: '老师已回应',
      period: '每天',
      deadline: '截止今天 20:00',
      deadlineLine: '截止今天 20:00',
      listMeta: '今天 · 每天 · 08:40 已提交',
      lead: '睡前和朵朵一起读一本绘本，听他讲讲最喜欢的一页。',
      requirements: [
        '和朵朵一起选一本绘本',
        '读完后听他讲讲最喜欢的一页',
        '写一句他说的内容，或拍一张读书的照片'
      ],
      submittedText: '和朵朵读了《好饿的毛毛虫》，他最喜欢毛毛虫吃苹果那一页。',
      submittedAt: '今天 08:40 · {child}',
      responseText: '朵朵读得很认真，还能说出自己最喜欢的那一页。下次可以让他讲讲为什么喜欢。',
      responseTime: '今天 08:55',
      supplementText: '明天可以换一本有重复句子的绘本，让他跟着读。',
      messageSummary: '你提交的「和爸爸妈妈读绘本」老师已回应，点开看看'
    }
  };

  // 06 / 07a：待确认、已确认、无附件三种可见状态各一条。
  var NOTICES = [
    {
      id: 'flu-vaccine',
      title: '流感疫苗接种安排',
      teacher: '王老师',
      time: '昨天 16:20',
      needConfirm: true,
      state: 'pending',
      unread: true,
      attachment: { name: '知情同意书.jpg', detail: '图片 · 340 KB' }
    },
    {
      id: 'parent-meeting',
      title: '本月家长会安排',
      teacher: '李老师',
      time: '11 月 10 日',
      needConfirm: true,
      state: 'confirmed',
      confirmedAt: '11 月 12 日 10:20',
      unread: false,
      attachment: null
    },
    {
      id: 'weekly-menu',
      title: '本周食谱已更新',
      teacher: '园务办公室',
      time: '11 月 9 日',
      needConfirm: false,
      state: 'read',
      unread: false,
      attachment: null
    }
  ];

  var MESSAGES = {
    confirmFlu: {
      id: 'wanglaoshi-confirm-flu',
      kind: 'notice-confirm',
      demoKey: 'message.wanglaoshi-confirm-flu',
      summary: '提醒你确认：流感疫苗接种安排',
      badge: '待我确认',
      href: '../07a-notice-confirm/index.html'
    },
    taskResponseLele: {
      id: 'task-response-lele',
      kind: 'task-response',
      demoKey: 'message.task-response-lele',
      taskId: 'leaf-collage',
      state: 'responded'
    },
    taskPublishLele: {
      id: 'task-publish-lele',
      kind: 'task-publish',
      demoKey: 'message.task-publish-lele',
      taskId: 'collect-leaves',
      state: 'pending'
    },
    taskResponseDuoduo: {
      id: 'task-response-duoduo',
      kind: 'task-response',
      demoKey: 'message.task-response-duoduo',
      taskId: 'reading',
      state: 'responded'
    },
    taskPublishDuoduo: {
      id: 'task-publish-duoduo',
      kind: 'task-publish',
      demoKey: 'message.task-publish-duoduo',
      taskId: 'shoes',
      state: 'pending'
    }
  };

  function task(id) {
    var found = null;
    Object.keys(TASKS).some(function (key) {
      if (TASKS[key].id === id) {
        found = TASKS[key];
        return true;
      }
      return false;
    });
    if (!found) console.error('[demo-fixtures] 未知任务 id：' + id);
    return found;
  }

  function child(id) {
    return CHILDREN[id] || CHILDREN.lele;
  }

  // demo_state 覆盖夹具默认状态：notice.<id> = confirmed。
  function noticeState(notice, state) {
    var override = state && state['notice.' + notice.id];
    return override || notice.state;
  }

  function pendingNoticeCount(state) {
    return NOTICES.filter(function (notice) {
      return notice.needConfirm && noticeState(notice, state) !== 'confirmed';
    }).length;
  }

  window.DemoFixtures = {
    CLOCK: CLOCK,
    CHILDREN: CHILDREN,
    TASKS: TASKS,
    NOTICES: NOTICES,
    MESSAGES: MESSAGES,
    task: task,
    child: child,
    noticeState: noticeState,
    pendingNoticeCount: pendingNoticeCount
  };
})();
