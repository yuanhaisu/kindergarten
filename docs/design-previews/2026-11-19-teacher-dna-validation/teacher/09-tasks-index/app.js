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

  // mock-data.json → tasks.list（契约 GET /teacher/tasks）。total 取
  // GET /teacher/class/info 的 student_count=28；列表本身没有总人数/幼儿姓名。
  const TASKS = [
    {
      id: 301,
      title: "每日阅读10分钟",
      description: "每天陪孩子阅读10分钟绘本",
      frequencyLabel: "每日",
      ritualLabel: "贴纸",
      startDate: "2026-11-17",
      endDate: "2026-11-23",
      rangeLabel: "11-17 至 11-23",
      targetStudentId: 0,
      status: 1,
      participant: 18,
      total: 28,
      pending: 10,
      pendingPeriod: 3,
      starScope: "task",
      starGoal: 20,
      starCount: 12
    },
    {
      id: 302,
      title: "周末亲子手工：秋天的叶子",
      description: "和孩子一起用落叶做一幅拼贴画",
      frequencyLabel: "一次性",
      ritualLabel: "语音",
      startDate: "2026-11-18",
      endDate: "2026-11-22",
      rangeLabel: "11-18 至 11-22",
      targetStudentId: 0,
      status: 1,
      participant: 11,
      total: 28,
      pending: 11,
      pendingPeriod: 11,
      starScope: "class",
      starGoal: 0,
      starCount: 6
    },
    {
      id: 303,
      title: "自己穿衣服",
      description: "每天自己穿外套和鞋子",
      frequencyLabel: "每日",
      ritualLabel: "贴纸",
      startDate: "2026-11-03",
      endDate: "2026-11-10",
      rangeLabel: "11-03 至 11-10",
      targetStudentId: 0,
      status: 0,
      participant: 26,
      total: 28,
      pending: 0,
      pendingPeriod: 0,
      starScope: "task",
      starGoal: 28,
      starCount: 26
    }
  ];

  const TODAY = "2026-11-20";

  // 待回应 = 还有家庭没交；已完成 = 回应已收齐。两个筛选用的是同一条
  // pending_responses 字段，不新增接口参数。
  const FILTERS = {
    all: () => true,
    pending: (task) => task.pending > 0,
    done: (task) => task.pending === 0
  };

  const CHECK_SVG =
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
    'stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="m5 12.5 4.2 4.2L19 7"/></svg>';

  const STAR_SVG =
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
    '<path d="m12 3.2 2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9Z"/></svg>';

  const CHEVRON_SVG =
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
    'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="m9 6 6 6-6 6"/></svg>';

  const toast = window.TeacherDNA.toast;

  let filter = "all";
  let emptyMode = false;

  function isActive(task) {
    return task.status === 1 && task.endDate >= TODAY;
  }

  function starText(task) {
    if (task.starCount == null) return "";
    if (task.starScope === "class") return "班级星星罐 · 本任务已集 " + task.starCount + " 星";
    if (task.starGoal <= 0) return "";
    return task.starCount + "/" + task.starGoal;
  }

  function pendingHtml(task) {
    if (task.pending === 0) {
      return '<span class="progress-pending">' + CHECK_SVG + "已收齐</span>";
    }
    const period =
      task.pendingPeriod !== task.pending ? " · 本周期 " + task.pendingPeriod : "";
    return '<span class="progress-pending">待回应 ' + task.pending + period + "</span>";
  }

  function cardHtml(task) {
    const active = isActive(task);
    const scope = task.targetStudentId > 0 ? "个别幼儿" : "全班";
    const percent = Math.min(100, Math.round((task.participant / task.total) * 100));
    const star = starText(task);
    const aria =
      task.title +
      "，" +
      (active ? "进行中" : "已结束") +
      "，已参与 " +
      task.participant +
      "/" +
      task.total +
      (task.pending > 0 ? "，待回应 " + task.pending : "，已收齐");

    return (
      '<button class="task-card card' + (active ? "" : " is-ended") + '" type="button" ' +
        'data-task-id="' + task.id + '" aria-label="' + aria + '">' +
        '<span class="task-top">' +
          '<span class="task-title">' + task.title + "</span>" +
          '<span class="status-pill ' + (active ? "is-live" : "is-ended") + '">' +
            (active ? '<i class="status-dot" aria-hidden="true"></i>' : "") +
            (active ? "进行中" : "已结束") +
          "</span>" +
        "</span>" +
        '<span class="task-meta">' +
          task.frequencyLabel + " · " + task.ritualLabel + " · " + task.rangeLabel + " · " + scope +
        "</span>" +
        '<span class="task-desc">' + task.description + "</span>" +
        '<span class="task-progress">' +
          '<span class="progress-head">' +
            '<span class="progress-label">已参与 <b>' + task.participant + "</b>/" + task.total + "</span>" +
            pendingHtml(task) +
          "</span>" +
          '<span class="progress-track"><i class="progress-fill" style="width:' + percent + '%"></i></span>' +
        "</span>" +
        '<span class="task-foot">' +
          '<span class="task-star">' + (star ? STAR_SVG + star : "") + "</span>" +
          '<span class="task-link">查看回应' + CHEVRON_SVG + "</span>" +
        "</span>" +
      "</button>"
    );
  }

  function render() {
    app.dataset.state = emptyMode ? "empty" : filter === "all" ? "default" : filter;
    summaryEl.hidden = emptyMode;
    filtersEl.hidden = emptyMode;
    emptyState.hidden = !emptyMode;
    taskList.hidden = emptyMode;

    chips.forEach((chip) => {
      const on = !emptyMode && chip.dataset.filter === filter;
      chip.classList.toggle("is-on", on);
      chip.setAttribute("aria-selected", on ? "true" : "false");
    });

    if (emptyMode) {
      taskList.innerHTML = "";
      return;
    }

    const visible = TASKS.filter(FILTERS[filter]);
    taskList.innerHTML = visible.map(cardHtml).join("");
  }

  function fillSummary() {
    const pendingTotal = TASKS.reduce((sum, task) => sum + task.pending, 0);
    summaryCount.innerHTML = "共 <b>" + TASKS.length + "</b> 个任务";
    summaryPending.innerHTML = '<i aria-hidden="true"></i><b>' + pendingTotal + "</b> 条待回应";
    chips.forEach((chip) => {
      const count = TASKS.filter(FILTERS[chip.dataset.filter]).length;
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

  taskList.addEventListener("click", (event) => {
    const card = event.target.closest(".task-card");
    if (!card) return;
    const task = TASKS.find((item) => String(item.id) === card.dataset.taskId);
    if (task) toast("打开「" + task.title + "」任务详情（原型不跳转）");
  });

  document.getElementById("back").addEventListener("click", () => {
    toast("返回上一页（原型不跳转）");
  });

  document.getElementById("new-task").addEventListener("click", () => {
    toast("新建任务（原型未展开）");
  });

  emptyCreate.addEventListener("click", () => {
    toast("新建任务（原型未展开）");
  });

  function initFromQuery() {
    const state = new URLSearchParams(window.location.search).get("state");
    if (state === "empty") {
      emptyMode = true;
      filter = "all";
      return;
    }
    if (state === "pending" || state === "done") filter = state;
  }

  initFromQuery();
  fillSummary();
  render();
})();
