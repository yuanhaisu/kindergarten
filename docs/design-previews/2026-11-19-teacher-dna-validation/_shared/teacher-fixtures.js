/* 老师端共享演示夹具（2026-11-20）。
 *
 * 01 / 02 / 08 / 08a / 08b / 09 / 10 / 10a 与 `mock-data.json` 用同一份时钟和数字：
 *   - 演示时钟固定 2026-11-20（周五）；页面不再各自写「今天」；
 *   - home todos 固定 3 条（请假审批 101 / 通知未读提醒 201 / 成长记录待提交），
 *     通知 todo 按 reference_id 只对应 1 条通知；
 *   - 202 / 203 的未读与待确认、08b 的 28 位家长账号都从 notice-mock.js 派生；
 *   - TASK_301 的统计从 task-fixtures.js 派生，页面不再自己减转班人数。
 *
 * 派生函数是惰性的：页面在所有 <script> 执行完之后调用，不依赖脚本顺序。
 * 这些是设计夹具，不是生产 payload；生产字段以 backend/api 为准。
 */
(function () {
  "use strict";

  /* ---------- 演示时钟 ---------- */

  const DEMO_DATE = "2026-11-20";
  const WEEKDAY_NAMES = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];

  function weekdayOf(isoDate) {
    const [year, month, day] = isoDate.split("-").map(Number);
    // UTC 日期只用来取星期几，不受运行环境时区影响。
    return WEEKDAY_NAMES[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  }

  const [, DEMO_MONTH, DEMO_DAY] = DEMO_DATE.split("-");
  const DEMO_WEEKDAY = weekdayOf(DEMO_DATE);
  const DEMO_MONTH_DAY = `${Number(DEMO_MONTH)} 月 ${DEMO_DAY} 日`;

  const DEMO_CLOCK = Object.freeze({
    date: DEMO_DATE,
    weekday: DEMO_WEEKDAY,
    weekdayShort: DEMO_WEEKDAY.replace("星期", "周"),
    monthDay: DEMO_MONTH_DAY,
    todayLabel: `今天 · ${DEMO_MONTH_DAY} ${DEMO_WEEKDAY.replace("星期", "周")}`,
    dateShort: `${DEMO_MONTH}-${DEMO_DAY}`,
  });

  /* 把演示时钟写到页面根节点：检查脚本据此确认每个共用页读的是同一时钟，
     而不是各页自己写死的日期。 */
  function applyClock(el) {
    if (!el) return DEMO_CLOCK;
    el.setAttribute("data-demo-date", DEMO_CLOCK.date);
    el.setAttribute("data-demo-weekday", DEMO_CLOCK.weekday);
    return DEMO_CLOCK;
  }

  /* ---------- 班级与家长账号 ---------- */

  const CLASS = Object.freeze({
    name: "小一班",
    studentCount: 28,
    parentAccountCount: 28,
  });

  /* v1 回执按「家长账号」计，每个家庭只取主家长；多家长家庭的第二位暂不计入 28。
     02 的名单里乐乐绑定了 2 位家长，用来演示这条边界。
     数字与文案优先取 notice-mock.js，页面没引 NoticeMock 时回落到同值常量。 */
  const FALLBACK_ACCOUNT_NOTE = "28 位家长账号（每家庭主家长；多家长家庭的第二位暂不计入 v1）";

  const PARENT_ACCOUNTS = Object.freeze({
    get total() {
      const mock = window.NoticeMock;
      return (mock && mock.ACCOUNT_TOTAL) || CLASS.parentAccountCount;
    },
    unit: "家长账号",
    primaryPerFamily: true,
    get note() {
      const mock = window.NoticeMock;
      return (mock && mock.ACCOUNT_NOTE) || FALLBACK_ACCOUNT_NOTE;
    },
  });

  /* ---------- 工作台概览与 home todos ---------- */

  const HOME_OVERVIEW = Object.freeze({
    date: DEMO_CLOCK.date,
    weekday: DEMO_CLOCK.weekday,
    present: 26,
    leave: 2,
    /* 今日条只显示「在园 / 请假 / 待处理」；待处理 = todos 条数，不是请假审批数。
       leaves 夹具里另有 3 条待审批请假（101 / 102 / 107）。 */
    pendingApprovals: 3,
    /* 首页未读通知条数，不是家长数（见 02 的「待确认通知」入口）。 */
    unreadNotices: 5,
  });

  /* GET /teacher/home/todos 的 3 条夹具，字段形状对齐 backend/api/api-teacher/03-home.md。 */
  const HOME_TODOS = Object.freeze([
    Object.freeze({
      id: 1,
      type: "leave_approval",
      title: "乐乐奶奶提交的请假申请",
      description: "感冒发烧，身体不适（11月20日）",
      reference_id: 101,
      actions: Object.freeze(["approve", "reject"]),
      priority: "high",
      created_at: "2026-11-20T07:30:00+08:00",
    }),
    Object.freeze({
      id: 2,
      type: "notice_unread_remind",
      title: "「明天请带水壶」通知未读提醒",
      description: "还有 28 位家长未读，可一键提醒",
      reference_id: 201,
      actions: Object.freeze(["remind"]),
      priority: "normal",
      created_at: "2026-11-20T08:00:00+08:00",
    }),
    Object.freeze({
      id: 3,
      type: "growth_pending",
      title: "今日成长记录待提交",
      description: "还未上传今日班级活动照片和记录",
      reference_id: null,
      actions: Object.freeze(["go_record"]),
      priority: "normal",
      created_at: "2026-11-20T09:10:00+08:00",
    }),
  ]);

  function todoCount() {
    return HOME_TODOS.length;
  }

  function todoSummary() {
    return `${HOME_TODOS.length} 件待处理`;
  }

  /* ---------- 通知回执（派生自 notice-mock.js） ---------- */

  /* 02 的「待确认通知」入口固定指这两条通知。 */
  const PENDING_NOTICE_IDS = Object.freeze([202, 203]);

  function noticeReceipt(id) {
    const mock = window.NoticeMock;
    const status = mock && mock.READ_STATUS && mock.READ_STATUS[id];
    if (!status) return null;
    return {
      id: Number(id),
      total: status.total,
      read: status.read_count,
      unread: status.unread_count,
      confirmed: status.confirmed_count,
      /* 待确认 = 已读但没点确认。need_confirm=false 的通知两个数都是 0。 */
      pending: status.read_count - status.confirmed_count,
      rows: status.rows || [],
    };
  }

  function receiptTable(ids) {
    const table = {};
    (ids || Object.keys((window.NoticeMock && window.NoticeMock.READ_STATUS) || {})).forEach((id) => {
      const receipt = noticeReceipt(id);
      if (receipt) table[id] = receipt;
    });
    return table;
  }

  /* 02 的「待确认通知」入口：通知条数按通知算，家长数按账号去重。
     202 的 3 位 + 203 的 2 位没有重叠，所以是 2 条 / 5 位。 */
  function pendingNoticeEntry() {
    const perNotice = {};
    const accounts = new Set();
    let complete = true;
    PENDING_NOTICE_IDS.forEach((id) => {
      const receipt = noticeReceipt(id);
      if (!receipt) {
        complete = false;
        return;
      }
      perNotice[id] = receipt.pending;
      receipt.rows.forEach((row) => {
        if (row.is_read && !row.is_confirmed) accounts.add(row.user_id);
      });
    });
    return {
      noticeIds: PENDING_NOTICE_IDS.slice(),
      noticeCount: PENDING_NOTICE_IDS.length,
      accountCount: complete ? accounts.size : null,
      perNotice: complete ? perNotice : null,
      label: complete
        ? `${PENDING_NOTICE_IDS.length} 条通知 · ${accounts.size} 位待确认家长`
        : null,
    };
  }

  /* 202 / 203 的未读有重叠（1027 / 1028）：跨通知相加是 9 人次，去重是 7 位。
     页面若要显示跨通知未读，用这两个数，不要写成一个。 */
  function unreadAcrossNotices(ids) {
    const noticeIds = (ids || PENDING_NOTICE_IDS).slice();
    const perNotice = {};
    const accounts = new Set();
    let occurrences = 0;
    let complete = true;
    noticeIds.forEach((id) => {
      const receipt = noticeReceipt(id);
      if (!receipt) {
        complete = false;
        return;
      }
      perNotice[id] = receipt.unread;
      receipt.rows.forEach((row) => {
        if (row.is_read) return;
        occurrences += 1;
        accounts.add(row.user_id);
      });
    });
    return {
      noticeIds,
      complete,
      perNotice: complete ? perNotice : null,
      accounts: complete ? accounts.size : null,
      occurrences: complete ? occurrences : null,
      label: complete ? `${accounts.size} 位 / ${occurrences} 人次` : null,
    };
  }

  /* ---------- TASK_301（派生自 task-fixtures.js） ---------- */

  /* 口径：studentCount / participant 是孩子数，pendingResponses / respondedCount 是提交条数。
     participant=18 含 1 位已转班的历史提交者，当前在读参与者是 17。
     未提交 11 = 未提交 8 + 未绑定 3；已转班 1 不进未提交，只做脚注。 */
  function task301() {
    const fixtures = window.TaskFixtures;
    const task = fixtures && fixtures.TASK_301;
    if (!task) return null;
    const breakdown = fixtures.missingBreakdown(task.roster);
    const transferred = breakdown.transferred;
    return {
      id: task.id,
      title: task.title,
      taskType: task.task_type,
      startDate: task.startDate,
      endDate: task.endDate,
      frequencyLabel: task.frequencyLabel,
      studentCount: task.studentCount,
      participant: task.participant,
      currentParticipant:
        typeof task.currentParticipant === "number" ? task.currentParticipant : task.participant - transferred,
      transferredParticipants: transferred,
      unsubmitted: breakdown.unsubmitted,
      unbound: breakdown.unbound,
      unsubmittedTotal: breakdown.currentEnrolled,
      pendingResponses: task.pendingResponses,
      pendingPeriod: task.pendingPeriod,
      respondedCount: task.respondedCount,
      internallyRead: task.internallyRead,
      roster: task.roster,
    };
  }

  window.TeacherFixtures = {
    DEMO_CLOCK,
    applyClock,
    CLASS,
    PARENT_ACCOUNTS,
    HOME_OVERVIEW,
    HOME_TODOS,
    PENDING_NOTICE_IDS,
    todoCount,
    todoSummary,
    noticeReceipt,
    receiptTable,
    pendingNoticeEntry,
    unreadAcrossNotices,
    task301,
  };
})();
