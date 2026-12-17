(function () {
  "use strict";

  const app = document.querySelector(".mp-app");
  const taskList = document.getElementById("task-list");
  const summaryEl = document.getElementById("list-summary");
  const summaryCount = summaryEl.querySelector(".summary-count");
  const summaryPending = summaryEl.querySelector(".summary-pending");
  const filtersEl = document.querySelector(".task-filters");
  const chips = Array.from(filtersEl.querySelectorAll(".chip"));
  const emptyState = document.getElementById("empty-state");
  const emptyCreate = document.getElementById("empty-create");

  const TaskFixtures = window.TaskFixtures;

  // A1 (#187) 记录型任务夹具。口径按 #185：
  // - participant 是去重后的孩子数；pendingResponses 是未真实回应的提交数。
  //   internallyRead 只表示老师私下看过，仍计入待回应，绝不推进「已完成」。
  // - 301 的统计与名单来自 TaskFixtures.TASK_301（A7c），其中
  //   unsubmittedCount 是当前在册未提交人数，不能由 studentCount - participant
  //   反推（participant 含已转班/离班的历史提交者）。
  // - allowLate 为 true 时，过了 endDate 仍是进行中，直到老师手动结束。
  // - task_type 是 A0 的设计夹具（#186），不是生产字段。
  const TASKS = [
    {
      ...TaskFixtures.TASK_301,
      rangeLabel: "11-17 至 11-23"
    },
    {
      ...TaskFixtures.TASK_302,
      rangeLabel: "11-14 至 11-18"
    },
    {
      ...TaskFixtures.TASK_303,
      rangeLabel: "11-03 至 11-10"
    },
    {
      ...TaskFixtures.TASK_304,
      rangeLabel: "11-03 至 11-09"
    }
  ];

  /* 演示时钟与 02/08/10/10a 共用 _shared/teacher-fixtures.js。 */
  const TeacherFixtures = window.TeacherFixtures;
  if (!TeacherFixtures) {
    console.error("09-tasks-index: 缺少 _shared/teacher-fixtures.js，TODAY 回落到 2026-11-20");
  } else {
    TeacherFixtures.applyClock(document.querySelector(".mp-app"));
  }
  const TODAY = TeacherFixtures ? TeacherFixtures.DEMO_CLOCK.date : "2026-11-20";

  // A0 夹具：?fixture=light 只渲染轻任务，用来证明轻任务不进入记录态。
  // 默认列表仍是记录任务；轻任务不在 A 的页面集，也不改默认验收。
  const LIGHT_TASKS = [
    {
      id: 901,
      task_type: "light",
      title: "一起看秋天落叶",
      description: "和乐乐一起看 2 分钟短片，看看秋天树叶为什么会落下来。",
      frequencyLabel: "一次性",
      startDate: "2026-11-20",
      endDate: "2026-11-24",
      rangeLabel: "11-20 至 11-24",
      targetStudentId: 0,
      status: 1,
      allowLate: false,
      studentCount: 1,
      participant: 0,
      unsubmittedCount: 0,
      pendingResponses: 0,
      pendingPeriod: 0
    }
  ];
  let tasks = TASKS;

  // 筛选口径（#185）：待回应按提交级、不限是否已结束；待提交按当前在册
  // 未提交人数；进行中只看有效结束（allow_late_submission）。
  const FILTERS = {
    all: () => true,
    active: (task) => isActive(task),
    pending: (task) => task.pendingResponses > 0,
    todo: (task) => isActive(task) && task.unsubmittedCount > 0,
    ended: (task) => !isActive(task)
  };

  const CHECK_SVG =
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
    'stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="m5 12.5 4.2 4.2L19 7"/></svg>';

  const CHEVRON_SVG =
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
    'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="m9 6 6 6-6 6"/></svg>';

  let filter = "all";
  let emptyMode = false;
  let failed = false;
  let lightMode = false;

  // 有效结束不等于 status=0：allow_late_submission=true 时，过了 endDate
  // 仍是进行中，直到老师手动结束（#185）。
  function isActive(task) {
    return task.status === 1 && (task.allowLate === true || task.endDate >= TODAY);
  }

  // 已完成 = 已结束 + 至少 1 个孩子参与 + 没有未回应的提交。
  // 内部已阅（internallyRead）不算回应，因此 pendingResponses 仍会计入；
  // 只看待回应数，不把「已阅」当完成条件。
  function isCompleted(task) {
    return !isActive(task) && task.participant > 0 && task.pendingResponses === 0;
  }

  function statusLabel(task) {
    if (isActive(task)) return "进行中";
    return isCompleted(task) ? "已完成" : "已结束";
  }

  // 记录态文案：有未提交时绝不说「已收齐」。已完成的卡必须同时暴露
  // 未提交人数（#187 的 26/28 → 已完成 · 未提交 2）。
  function responseStateText(task) {
    if (!isActive(task) && task.participant === 0) return "无人参与";
    if (task.pendingResponses > 0) {
      const period =
        task.pendingPeriod !== task.pendingResponses
          ? " · 本周期 " + task.pendingPeriod
          : "";
      return "待回应 " + task.pendingResponses + period;
    }
    if (isCompleted(task)) {
      return task.unsubmittedCount > 0
        ? "已完成 · 未提交 " + task.unsubmittedCount
        : "已完成";
    }
    if (task.unsubmittedCount > 0) return "未提交 " + task.unsubmittedCount;
    return "已收齐";
  }

  function responseStateClass(task) {
    return !isActive(task) && task.participant === 0 ? " is-none" : "";
  }

  // 进度行已经写出未提交人数时，卡脚不再重复。
  // T13：301 的未提交来自共享名单（8 未提交 + 3 未绑定），卡脚按口径拆开，
  // 不再把「未绑定」混进「未提交」里让老师以为 11 户都还没交。
  function missingText(task) {
    if (responseStateText(task).includes("未提交")) return "";
    if (task.unsubmittedCount <= 0) return "";
    const split =
      task.unsubmittedOnly + task.unboundCount === task.unsubmittedCount &&
      task.unboundCount > 0;
    return split
      ? "未提交 " + task.unsubmittedOnly + " · 未绑定 " + task.unboundCount
      : "未提交 " + task.unsubmittedCount;
  }

  function recordStateOf(task) {
    if (isActive(task)) return task.pendingResponses > 0 ? "pending" : "todo";
    if (isCompleted(task)) return "completed";
    return task.pendingResponses > 0 ? "ended-pending" : "ended";
  }

  function cardHtml(task) {
    const active = isActive(task);
    const completed = isCompleted(task);
    const record = TaskFixtures.isRecordTask(task);
    const scope = task.targetStudentId > 0 ? "个别幼儿" : "全班";
    // T04/T13：参与分子只数当前在读（301 = 17），已转班 1 位只做脚注；
    // 分母仍是当前在读 28。
    const participant = task.currentParticipant ?? task.participant;
    const transferred = task.transferredCount || 0;
    const percent = record
      ? Math.min(100, Math.round((participant / task.studentCount) * 100))
      : 0;
    const label = statusLabel(task);
    const pillClass = active ? "is-live" : completed ? "is-complete" : "is-ended";
    const stateText = record ? responseStateText(task) : "";
    const stateClass = record ? responseStateClass(task) : "";
    const missing = record ? missingText(task) : "";
    const checkIcon = stateText === "已收齐" || stateText === "已完成" ? CHECK_SVG : "";
    const aria =
      task.title +
      "，" +
      label +
      (record
        ? "，已参与 " + participant + "/" + task.studentCount + "，" + stateText
        : "");
    const markerData = record
      ? ' data-pending="' + task.pendingResponses + '"' +
        ' data-unsubmitted="' + task.unsubmittedCount + '"' +
        ' data-internal-read="' + (task.internallyRead || 0) + '"' +
        ' data-allow-late="' + (task.allowLate === true) + '"'
      : "";
    const meta = task.frequencyLabel + " · " + task.rangeLabel + " · " + scope;

    return (
      '<button class="task-card card' + (active ? "" : " is-ended") + '" type="button" ' +
        'data-task-id="' + task.id + '"' + markerData + ' aria-label="' + aria + '">' +
        '<span class="task-top">' +
          '<span class="task-title">' + task.title + "</span>" +
          '<span class="status-pill ' + pillClass + '">' +
            (active ? '<i class="status-dot" aria-hidden="true"></i>' : "") +
            label +
          "</span>" +
        "</span>" +
        '<span class="task-meta">' + meta + "</span>" +
        '<span class="task-desc">' + task.description + "</span>" +
        (record
          ? '<span class="task-progress">' +
              '<span class="progress-head">' +
                '<span class="progress-label">已参与 <b>' + participant + "</b>/" + task.studentCount +
                  (transferred > 0
                    ? '<small class="progress-aside">另 ' + transferred + " 位已转班</small>"
                    : "") +
                "</span>" +
                '<span class="progress-pending' + stateClass + '">' + checkIcon + stateText + "</span>" +
              "</span>" +
              '<span class="progress-track"><i class="progress-fill" style="width:' + percent + '%"></i></span>' +
            "</span>"
          : "") +
        (record
          ? '<span class="task-foot">' +
              '<span class="task-missing">' + missing + "</span>" +
              '<span class="task-link">查看回应' + CHEVRON_SVG + "</span>" +
            "</span>"
          : "") +
      "</button>"
    );
  }

  function render() {
    if (failed) {
      app.dataset.state = "error";
      summaryEl.hidden = filtersEl.hidden = taskList.hidden = emptyState.hidden = true;
      document.getElementById("task-list-error").hidden = false;
      return;
    }
    document.getElementById("task-list-error").hidden = true;
    app.dataset.state = emptyMode ? "empty" : filter === "all" ? "default" : filter;
    summaryEl.hidden = emptyMode;
    filtersEl.hidden = emptyMode;
    emptyState.hidden = !emptyMode;
    taskList.hidden = emptyMode;

    // Record-only summary and filters never render for a light fixture.
    summaryPending.hidden = lightMode;
    chips.forEach((chip) => {
      const recordOnly = chip.dataset.filter === "pending" || chip.dataset.filter === "todo";
      chip.hidden = lightMode && recordOnly;
      const on = !emptyMode && chip.dataset.filter === filter;
      chip.classList.toggle("is-on", on);
      chip.setAttribute("aria-selected", on ? "true" : "false");
    });

    if (emptyMode) {
      taskList.innerHTML = "";
      return;
    }

    const visible = tasks.filter(FILTERS[filter]);
    taskList.innerHTML = visible.map(cardHtml).join("");
    // A0 标记走 TaskFixtures：record 带真实记录态，light 永远拿不到记录态。
    visible.forEach((task) => {
      TaskFixtures.markTask(
        taskList.querySelector('.task-card[data-task-id="' + task.id + '"]'),
        task,
        recordStateOf(task)
      );
    });
  }

  function fillSummary() {
    const pendingTotal = tasks.reduce((sum, task) => sum + task.pendingResponses, 0);
    summaryCount.innerHTML = "共 <b>" + tasks.length + "</b> 个任务";
    summaryPending.innerHTML = '<i aria-hidden="true"></i><b>' + pendingTotal + "</b> 条待回应";
    chips.forEach((chip) => {
      const count = tasks.filter(FILTERS[chip.dataset.filter]).length;
      chip.querySelector(".chip-count").textContent = String(count);
    });
  }

  filtersEl.addEventListener("click", (event) => {
    const chip = event.target.closest(".chip");
    if (!chip || emptyMode) return;
    const next = chip.dataset.filter;
    if (!FILTERS[next] || next === filter) return;
    filter = next;
    render();
  });

  // T13：整张卡（包括「查看回应」）都进入 10 详情，带 from=09 让 10 的
  // 返回键回到本列表；id 用卡片自己的 task_id，10 以它为准。
  // 回应数写在地址栏的 teacher_state 里，重进 10 时也要带上，
  // 否则详情会按原夹具重新显示「待回应 10」，与本页刚扣过的数字不一致。
  taskList.addEventListener("click", (event) => {
    const card = event.target.closest(".task-card");
    if (!card) return;
    const url = "../10-tasks-detail/index.html?from=09&id=" + card.dataset.taskId;
    window.location.href = window.TeacherState
      ? window.TeacherState.href(url)
      : url;
  });

  document.getElementById("back").addEventListener("click", () => {
    TeacherDNA.backOrToast("返回上一页");
  });

  // The create form lives on 10a; from=09 makes its back arrow return here.
  function openCreate() {
    window.location.href = "../10a-tasks-create/index.html?from=09";
  }

  document.getElementById("new-task").addEventListener("click", openCreate);
  emptyCreate.addEventListener("click", openCreate);
  document.getElementById("retry-list").addEventListener("click", () => {
    failed = false;
    render();
  });

  function initFromQuery() {
    const params = new URLSearchParams(window.location.search);
    // A0 fixture gate: the light task list can never reach record states.
    if (params.get("fixture") === "light") {
      tasks = LIGHT_TASKS;
      lightMode = true;
    }
    const state = params.get("state");
    failed = !lightMode && state === "error";
    if (state === "empty") {
      emptyMode = true;
      filter = "all";
      return;
    }
    // 旧 `?state=done` 不再表示已完成；未知值一律回落全部。
    if (state === "active" || state === "pending" || state === "todo" || state === "ended") {
      filter = state;
    }
    if (lightMode && (filter === "pending" || filter === "todo")) filter = "all";
  }

  // 10 回应成功后把「本页已回应总数」写回这里：只扣这条任务的待回应数，
  // 不碰其他任务；扣到 0 为止。本周期只是待回应的子集，若被扣得比总数
  // 还大就收到总数，避免出现「待回应 4 · 本周期 5」的矛盾文案。
  function applyResponseState() {
    const teacherState = window.TeacherState;
    if (!teacherState) return;
    tasks.forEach((task) => {
      const responded = Number(teacherState.get(`task.${task.id}.responded`));
      if (!Number.isFinite(responded) || responded <= 0) return;
      task.pendingResponses = Math.max(0, task.pendingResponses - responded);
      if (task.pendingPeriod > task.pendingResponses) {
        task.pendingPeriod = task.pendingResponses;
      }
    });
  }

  initFromQuery();
  applyResponseState();
  fillSummary();
  render();
})();
