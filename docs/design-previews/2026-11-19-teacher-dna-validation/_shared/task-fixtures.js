/* A0 (#186): design-only record / light task fixtures.
 *
 * `task_type` here is a prototype fixture, not a production payload field.
 * The real record-task discriminator is confirmed later by the product
 * decision document and the backend field review (spec #185).
 *
 * Record surfaces carry data-task-type="record" plus a data-record-state
 * placeholder. Light surfaces carry data-task-type="light" and never a
 * record state. A1-A6 replace the placeholder state values; they must keep
 * the marker gate so light fixtures never render record states.
 */
(function () {
  "use strict";

  const RECORD = "record";
  const LIGHT = "light";

  const FIXTURES = {
    record: { id: "fixture-record", task_type: RECORD, title: "记录型任务夹具" },
    light: { id: "fixture-light", task_type: LIGHT, title: "轻任务夹具" }
  };

  /* A7c: task 301 is rendered by both 09 (card) and 10 (detail). Its counts
   * and unsubmitted roster live here so the two pages cannot disagree.
   * 未提交 = current-enrolled children without a submission; the transferred
   * child stays in the roster for the three-way list but is not counted.
   * T04: participant=18 includes 1 transferred historical submitter, so the
   * current-enrolled participant count is 17. Pages read `currentParticipant`
   * instead of subtracting the roster themselves. */
  const TASK_301_ROSTER = [
    { id: 501, name: "安安", status: "unsubmitted" },
    { id: 502, name: "贝贝", status: "unsubmitted" },
    { id: 503, name: "辰辰", status: "unsubmitted" },
    { id: 504, name: "丁丁", status: "unsubmitted" },
    { id: 505, name: "二宝", status: "unsubmitted" },
    { id: 506, name: "芳芳", status: "unsubmitted" },
    { id: 507, name: "航航", status: "unsubmitted" },
    { id: 508, name: "嘉嘉", status: "unsubmitted" },
    { id: 509, name: "可心", status: "unbound" },
    { id: 510, name: "亮亮", status: "unbound" },
    { id: 511, name: "米粒", status: "unbound" },
    { id: 512, name: "牛牛", status: "transferred" }
  ];

  function missingBreakdown(roster) {
    const current = roster.filter((item) => item.status !== "transferred");
    return {
      currentEnrolled: current.length,
      unsubmitted: current.filter((item) => item.status === "unsubmitted").length,
      unbound: current.filter((item) => item.status === "unbound").length,
      transferred: roster.filter((item) => item.status === "transferred").length,
      rows: roster.length
    };
  }

  const TASK_301_BREAKDOWN = missingBreakdown(TASK_301_ROSTER);

  const TASK_301 = {
    id: 301,
    task_type: RECORD,
    title: "每日阅读10分钟",
    description: "每天陪孩子阅读10分钟绘本",
    frequencyLabel: "每日",
    startDate: "2026-11-17",
    endDate: "2026-11-23",
    periodDate: "2026-11-20",
    targetStudentId: 0,
    status: 1,
    allowLate: false,
    studentCount: 28,
    participant: 18,
    currentParticipant: 18 - TASK_301_BREAKDOWN.transferred,
    transferredCount: TASK_301_BREAKDOWN.transferred,
    unsubmittedCount: TASK_301_BREAKDOWN.currentEnrolled,
    unsubmittedOnly: TASK_301_BREAKDOWN.unsubmitted,
    unboundCount: TASK_301_BREAKDOWN.unbound,
    pendingResponses: 10,
    pendingPeriod: 3,
    internallyRead: 4,
    respondedCount: 15,
    roster: TASK_301_ROSTER,
    detailState: "pending"
  };

  /* T14: 10 的提交总数 = 待回应 10 + 已回应 15 = 25。10a 的编辑锁要说出
   * 这个数，不能写死 1，否则与 10 的列表和统计打架。 */
  TASK_301.submissionCount = TASK_301.pendingResponses + TASK_301.respondedCount;

  /* P0 任务身份：09 → 10 → 10a 必须按同一个 task id 取数。302/303/304 的
   * 卡片字段与详情口径都从这里派生，页面不再各写一份。 */
  const TASK_302_ROSTER = [{ id: 7, name: "小宇", status: "unsubmitted" }];
  const TASK_302 = {
    id: 302,
    task_type: RECORD,
    title: "周末亲子手工：秋天的叶子",
    description: "和孩子一起用落叶做一幅拼贴画",
    frequencyLabel: "一次性",
    startDate: "2026-11-14",
    endDate: "2026-11-18",
    periodDate: "2026-11-18",
    targetStudentId: 7,
    status: 1,
    allowLate: true,
    studentCount: 1,
    participant: 0,
    currentParticipant: 0,
    transferredCount: 0,
    unsubmittedCount: 1,
    unsubmittedOnly: 1,
    unboundCount: 0,
    pendingResponses: 0,
    pendingPeriod: 0,
    internallyRead: 0,
    respondedCount: 0,
    roster: TASK_302_ROSTER,
    detailState: "no-submissions"
  };
  TASK_302.submissionCount = 0;

  const TASK_303_ROSTER = [
    { id: 501, name: "安安", status: "unsubmitted" },
    { id: 508, name: "嘉嘉", status: "unsubmitted" }
  ];
  const TASK_303 = {
    id: 303,
    task_type: RECORD,
    title: "自己穿衣服",
    description: "每天自己穿外套和鞋子",
    frequencyLabel: "每日",
    startDate: "2026-11-03",
    endDate: "2026-11-10",
    periodDate: "2026-11-10",
    targetStudentId: 0,
    status: 0,
    allowLate: false,
    studentCount: 28,
    participant: 26,
    currentParticipant: 26,
    transferredCount: 0,
    unsubmittedCount: 2,
    unsubmittedOnly: 2,
    unboundCount: 0,
    pendingResponses: 0,
    pendingPeriod: 0,
    internallyRead: 0,
    respondedCount: 26,
    roster: TASK_303_ROSTER,
    detailState: "completed"
  };
  TASK_303.submissionCount = 26;

  const TASK_304_NAMES = [
    "乐乐", "朵朵", "果果", "糖糖", "淘淘", "安安", "小宇", "辰辰",
    "悦悦", "米粒", "小满", "多多", "悠悠", "暖暖", "小北", "皮皮",
    "笑笑", "一诺", "子墨", "依米", "可乐", "小禾", "阿宝"
  ];
  const TASK_304_ROSTER = TASK_304_NAMES.map((name, index) => ({
    id: 701 + index,
    name,
    status: "unsubmitted"
  }));
  const TASK_304 = {
    id: 304,
    task_type: RECORD,
    title: "自己收玩具",
    description: "玩完把玩具放回自己的小筐",
    frequencyLabel: "每日",
    startDate: "2026-11-03",
    endDate: "2026-11-09",
    periodDate: "2026-11-09",
    targetStudentId: 0,
    status: 0,
    allowLate: false,
    studentCount: 28,
    participant: 5,
    currentParticipant: 5,
    transferredCount: 0,
    unsubmittedCount: 23,
    unsubmittedOnly: 23,
    unboundCount: 0,
    pendingResponses: 5,
    pendingPeriod: 5,
    internallyRead: 0,
    respondedCount: 0,
    roster: TASK_304_ROSTER,
    detailState: "ended-pending"
  };
  TASK_304.submissionCount = 5;

  const TASKS_BY_ID = {
    301: TASK_301,
    302: TASK_302,
    303: TASK_303,
    304: TASK_304
  };

  /* 304 的 5 条待回应：只补最小可渲染夹具，不伪造已回应提交。 */
  const TASK_304_CHECKINS = [
    { id: 411, name: "乐乐", createdAt: "2026-11-09T20:30:00+08:00", content: "玩完把积木放回了小筐。", media: "gold", wasPending: true, response: null, supplements: [] },
    { id: 412, name: "朵朵", createdAt: "2026-11-09T20:18:00+08:00", content: "自己把娃娃收进柜子，还数了一遍。", media: "sage", wasPending: true, response: null, supplements: [] },
    { id: 413, name: "果果", createdAt: "2026-11-09T19:55:00+08:00", content: "把小汽车停回了玩具架。", media: "clay", wasPending: true, response: null, supplements: [] },
    { id: 414, name: "糖糖", createdAt: "2026-11-09T19:40:00+08:00", content: "收玩具时把画笔也放回了盒子。", media: "gold", wasPending: true, response: null, supplements: [] },
    { id: 415, name: "淘淘", createdAt: "2026-11-09T19:20:00+08:00", content: "和妹妹一起把拼图收好了。", media: "sage", wasPending: true, response: null, supplements: [] }
  ];

  function checkinsForTask(task) {
    return task && task.id === 304 ? TASK_304_CHECKINS.map((item) => ({ ...item })) : [];
  }

  /** 10 详情的统计口径；301 仍由 TeacherFixtures.task301() 单独派生。 */
  function detailStats(task) {
    return {
      studentCount: task.studentCount,
      currentParticipant: task.currentParticipant,
      transferredParticipants: task.transferredCount || 0,
      respondedCount: task.respondedCount || 0,
      pendingResponses: task.pendingResponses,
      pendingPeriod: task.pendingPeriod,
      internallyRead: task.internallyRead || 0
    };
  }

  const SHARE_PROMISE = "老师会看到";

  function shareDeadlineText(endLabel) {
    return "截止 " + endLabel + " · " + SHARE_PROMISE;
  }

  function typeOf(task) {
    return task && task.task_type === RECORD ? RECORD : LIGHT;
  }

  function isRecordTask(task) {
    return typeOf(task) === RECORD;
  }

  /** Mark a rendered task surface. `state` is optional; A1-A6 pass real states. */
  function markTask(el, task, state) {
    if (!el) return null;
    const type = typeOf(task);
    el.setAttribute("data-task-type", type);
    if (type === RECORD && state) el.setAttribute("data-record-state", state);
    else if (type !== RECORD) el.removeAttribute("data-record-state");
    return type;
  }

  /** Record states are reachable only from a record fixture. */
  function recordState(task, state) {
    return isRecordTask(task) ? state : null;
  }

  window.TaskFixtures = {
    RECORD,
    LIGHT,
    FIXTURES,
    TASK_301,
    TASK_301_ROSTER,
    TASK_301_BREAKDOWN,
    TASK_302,
    TASK_303,
    TASK_304,
    TASKS_BY_ID,
    TASK_304_CHECKINS,
    missingBreakdown,
    checkinsForTask,
    detailStats,
    SHARE_PROMISE,
    shareDeadlineText,
    typeOf,
    isRecordTask,
    markTask,
    recordState
  };
})();
