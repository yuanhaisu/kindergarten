(function () {
  "use strict";

  const main = document.getElementById("main");
  const toast = window.TeacherDNA.toast;
  const pageQuery = new URLSearchParams(window.location.search);

  window.TeacherDNA.bindToasts();

  /* ---------- 共享演示时钟与待处理数字（_shared/teacher-fixtures.js） ---------- */

  const fixtures = window.TeacherFixtures;
  if (!fixtures) {
    console.error("02-home-feed: 缺少 _shared/teacher-fixtures.js，日期与待处理数字无法与其它页对齐");
  } else {
    fixtures.applyClock(document.querySelector(".mp-app"));

    const todayLabel = document.getElementById("today-label");
    if (todayLabel) todayLabel.textContent = fixtures.DEMO_CLOCK.todayLabel;

    const todoText = document.getElementById("today-todo-text");
    if (todoText) todoText.textContent = fixtures.todoSummary();

    const pending = fixtures.pendingNoticeEntry();
    const pendingLink = document.getElementById("notice-pending");
    const pendingCount = document.getElementById("notice-pending-count");
    const pendingAccounts = document.getElementById("notice-pending-accounts");
    if (pending.label && pendingLink && pendingCount && pendingAccounts) {
      pendingCount.textContent = String(pending.noticeCount);
      pendingAccounts.textContent = String(pending.accountCount);
      pendingLink.setAttribute(
        "aria-label",
        `待确认通知：${pending.noticeCount} 条通知，${pending.accountCount} 位待确认家长`
      );
    } else if (!pending.label) {
      console.error("02-home-feed: 待确认通知夹具不完整，沿用页面静态数字");
    }
  }

  document.querySelectorAll(".post").forEach((post) => {
    post.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        toast(post.dataset.toast);
      }
    });
  });

  document.getElementById("bell").addEventListener("click", () => {
    toast("消息");
  });

  document.getElementById("class-line").addEventListener("click", () => {
    toast("切换班级");
  });

  document.getElementById("feed-all").addEventListener("click", () => {
    toast("全部作品");
  });

  /* 时间筛选按演示时钟走：今天 = 演示日期当天，本周 = 该日期所在的周一到
     周日。每条作品带 data-date，切换时真的隐藏/显示，结果说明写条数，
     不再用 toast 假装筛选。 */
  const feedSub = document.querySelector(".feed-sub");
  const posts = Array.from(document.querySelectorAll(".feed-list .post"));
  const demoDate = window.TeacherFixtures
    ? window.TeacherFixtures.DEMO_CLOCK.date
    : "2026-11-20";

  function isoOf(date) {
    return date.toISOString().slice(0, 10);
  }

  function weekRange(dateStr) {
    const day = new Date(`${dateStr}T00:00:00Z`);
    const monday = new Date(day);
    monday.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
    const sunday = new Date(monday);
    sunday.setUTCDate(monday.getUTCDate() + 6);
    return [isoOf(monday), isoOf(sunday)];
  }

  const [weekStart, weekEnd] = weekRange(demoDate);
  const monthDay = (iso) => `${Number(iso.slice(5, 7))}月${Number(iso.slice(8, 10))}日`;
  const FEED_RANGES = {
    今天: (date) => date === demoDate,
    本周: (date) => date >= weekStart && date <= weekEnd
  };

  const feedState = document.querySelector(".feed-state");
  function applyFeedFilter(label) {
    feedState.hidden = true;
    document.querySelector(".feed-list").hidden = false;
    delete document.querySelector(".mp-app").dataset.feedState;
    const inRange = FEED_RANGES[label] || FEED_RANGES["今天"];
    let shown = 0;
    posts.forEach((post) => {
      const visible = inRange(post.dataset.date);
      post.hidden = !visible;
      if (visible) shown += 1;
    });
    if (!feedSub) return;
    feedSub.textContent =
      label === "本周"
        ? `本周 ${shown} 条作品 · ${monthDay(weekStart)}–${monthDay(weekEnd)}`
        : `今天 ${shown} 条作品`;
  }

  const filters = Array.from(document.querySelectorAll(".feed-filter .chip"));
  filters.forEach((chip) => {
    chip.addEventListener("click", () => {
      const label = chip.textContent.trim();
      filters.forEach((other) => {
        const on = other === chip;
        other.classList.toggle("is-on", on);
        other.setAttribute("aria-selected", String(on));
      });
      applyFeedFilter(label);
    });
  });

  applyFeedFilter("今天");
  const scene = pageQuery.get("state");
  const scenes = {
    loading: ["作品加载中", "正在加载班级作品…", ""],
    empty: ["今天 0 条作品", "今天还没有作品", "记录孩子的瞬间，家长就能在这里看到。"],
    error: ["作品暂不可用", "作品加载失败", "请检查网络后重试。"]
  };
  if (Object.hasOwn(scenes, scene)) {
    const [subtitle, title, copy] = scenes[scene];
    document.querySelector(".mp-app").dataset.feedState = scene;
    document.querySelector(".feed-list").hidden = true;
    feedSub.textContent = subtitle;
    feedState.hidden = false;
    feedState.querySelector("strong").textContent = title;
    feedState.querySelector("p").textContent = copy;
    const retry = feedState.querySelector("button");
    retry.hidden = scene !== "error";
    retry.addEventListener("click", () => applyFeedFilter("今天"));
  }

  document.querySelectorAll(".mp-nav a").forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      if (link.classList.contains("is-on")) {
        if (main) main.scrollTop = 0;
        return;
      }
      toast(link.dataset.nav);
    });
  });

  document.getElementById("record-fab").addEventListener("click", () => {
    // 从 02 进 01 都带 from=02，发布后返回才能带 growth_done=1 回到待办。
    window.location.href = "../01-growth-create/index.html?from=02";
  });

  /* ---------- roster sheet (v1 绑定只复用学号) ---------- */

  const ROSTER_STUDENTS = [
    { id: 1, name: "乐乐", no: "2025001", bound: 2, parent: "妈妈 李娟", parentSource: "primary" },
    { id: 2, name: "朵朵", no: "2025002", bound: 0, parent: "", parentSource: "none" },
    { id: 3, name: "果果", no: "2025003", bound: 1, parent: "奶奶 陈秀兰", parentSource: "earliest" },
    { id: 4, name: "小满", no: "2025004", bound: 0, parent: "", parentSource: "none" },
  ];

  const openBtn = document.getElementById("invite-open");
  const layer = document.getElementById("roster-layer");
  const scrim = document.getElementById("roster-scrim");
  const closeBtn = document.getElementById("roster-close");
  const rosterList = document.getElementById("roster-list");
  const nav = document.querySelector(".mp-nav");
  const fab = document.getElementById("record-fab");

  if (openBtn && layer && scrim && closeBtn) {
    let lastFocus = null;

    window.TeacherRoster.render(rosterList, ROSTER_STUDENTS);
    window.TeacherRoster.bind(rosterList, (no) => toast(`已复制 ${no}`));

    const openSheet = () => {
      // 深链与点按都可能没有可用的 activeElement；焦点归还必须落在邀请按钮上。
      lastFocus = openBtn;
      layer.hidden = false;
      requestAnimationFrame(() => layer.classList.add("is-open"));
      [main, nav, fab].forEach((el) => {
        if (!el) return;
        el.setAttribute("aria-hidden", "true");
        if ("inert" in el) el.inert = true;
      });
      closeBtn.focus({ preventScroll: true });
    };

    const closeSheet = () => {
      layer.classList.remove("is-open");
      [main, nav, fab].forEach((el) => {
        if (!el) return;
        el.removeAttribute("aria-hidden");
        if ("inert" in el) el.inert = false;
      });
      window.setTimeout(() => {
        layer.hidden = true;
        if (lastFocus && typeof lastFocus.focus === "function") {
          lastFocus.focus({ preventScroll: true });
        }
      }, 220);
    };

    openBtn.addEventListener("click", openSheet);
    closeBtn.addEventListener("click", closeSheet);
    scrim.addEventListener("click", closeSheet);

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !layer.hidden) {
        event.preventDefault();
        closeSheet();
      }
    });

    // 画廊用深链固定「名单已展开」这一态，避免截图与打开后的状态不一致。
    if (new URLSearchParams(window.location.search).get("sheet") === "roster") {
      requestAnimationFrame(openSheet);
    }
  }

  /* ---------- 今日待处理（GET /teacher/home/todos 的 3 条） ----------
     今日条的 3 件按 type 固定为请假审批 / 通知未读提醒 / 成长记录待提交。
     请假在这一页 inline 通过或驳回，不新增教师请假页；通知项只对应
     reference_id=201 的 28 位未读家长，与「待确认通知」入口的 202/203 · 5 位
     是不同通知、不同状态，不能互相借用数字。 */

  const TODOS = fixtures && Array.isArray(fixtures.HOME_TODOS) ? fixtures.HOME_TODOS : null;
  const TODO_LABELS = {
    leave_approval: "请假审批",
    notice_unread_remind: "通知未读提醒",
    growth_pending: "成长记录待提交",
  };

  const todoTrigger = document.getElementById("today-card");
  const todoLayer = document.getElementById("todo-layer");
  const todoScrim = document.getElementById("todo-scrim");
  const todoClose = document.getElementById("todo-close");
  const todoList = document.getElementById("todo-list");
  const todoSub = document.getElementById("todo-sub");
  const todoText = document.getElementById("today-todo-text");

  if (todoTrigger && todoLayer && todoScrim && todoClose && todoList && TODOS) {
    let todoOpen = false;
    let leaveDecision = null;
    let leaveReason = "";
    let rejecting = false;
    // 01 发布后返回时带 growth_done=1：成长记录待办已完成，不再列入今日待处理。
    const growthDone = pageQuery.get("growth_done") === "1";

    const esc = (value) =>
      String(value ?? "").replace(
        /[&<>"']/g,
        (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch])
      );

    const visibleTodos = () =>
      TODOS.filter((item) => !(growthDone && item.type === "growth_pending"));

    const todoAction = (item) => {
      if (item.type === "leave_approval") {
        // 驳回理由按契约必填（backend/api/api-teacher/05-leaves.md reject remark）；
        // 未填时确认按钮保持禁用，通过仍是一步完成。
        if (rejecting) {
          return (
            `<form class="todo-reason" id="leave-reason-form">` +
            `<label class="todo-reason__label" for="leave-reason">驳回理由（必填）</label>` +
            `<textarea class="todo-reason__input" id="leave-reason" rows="2" maxlength="100" ` +
            `placeholder="写清原因，家长会看到"></textarea>` +
            `<span class="todo-reason__hint">家长会在请假记录里看到这条理由</span>` +
            `<span class="todo-reason__actions">` +
            `<button class="todo-btn" type="button" data-reason-cancel>取消</button>` +
            `<button class="todo-btn todo-btn--danger" type="submit" id="leave-reason-submit" disabled>确认驳回</button>` +
            `</span>` +
            `</form>`
          );
        }
        if (leaveDecision) {
          const label = leaveDecision === "approve" ? "已通过" : "已驳回";
          const record =
            leaveDecision === "reject" && leaveReason
              ? `<p class="todo-reason-record" id="leave-reason-record">理由：${esc(leaveReason)}</p>`
              : "";
          return (
            `<span class="todo-result is-${leaveDecision}" id="leave-result" tabindex="-1" role="status">` +
            `${label} · 已从待处理移除</span>` +
            record
          );
        }
        return (
          `<span class="todo-actions">` +
          `<button class="todo-btn todo-btn--primary" type="button" data-leave="approve">通过</button>` +
          `<button class="todo-btn" type="button" data-leave="reject">驳回</button>` +
          `</span>`
        );
      }
      if (item.type === "notice_unread_remind") {
        return (
          `<a class="todo-btn todo-btn--link" id="todo-notice-action" ` +
          `href="../08b-notice-receipts/index.html?id=${esc(item.reference_id)}&tab=unread&from=02">去提醒</a>`
        );
      }
      return (
        `<a class="todo-btn todo-btn--link" id="todo-growth-action" ` +
        `href="../01-growth-create/index.html?from=02">去记录</a>`
      );
    };

    const renderTodos = () => {
      const list = visibleTodos();
      const openCount = list.filter(
        (item) => item.type !== "leave_approval" || !leaveDecision
      ).length;
      todoList.innerHTML = list.map((item) => {
        const time = item.created_at ? String(item.created_at).slice(11, 16) : "";
        return (
          `<li class="todo-item" data-todo-type="${esc(item.type)}">` +
          `<span class="todo-item__top">` +
          `<span class="todo-tag">${esc(TODO_LABELS[item.type] || item.type)}</span>` +
          (time ? `<span class="todo-time">${esc(time)}</span>` : "") +
          `</span>` +
          `<b class="todo-item__title">${esc(item.title)}</b>` +
          `<p class="todo-item__desc">${esc(item.description)}</p>` +
          todoAction(item) +
          `</li>`
        );
      }).join("");
      const labels = list.map((item) => TODO_LABELS[item.type] || item.type).join(" / ");
      if (todoSub) todoSub.textContent = `${openCount} 件 · ${labels}`;
      if (todoText) todoText.textContent = `${openCount} 件待处理`;
      const glossary = document.getElementById("todo-glossary");
      if (glossary) {
        glossary.textContent =
          `待处理 = 今天要处理的 ${list.length} 件；` +
          `未读 = 家长还没打开通知；待确认 = 家长已读但没点确认。`;
      }
    };

    const openTodos = () => {
      if (todoOpen) return;
      todoOpen = true;
      renderTodos();
      todoLayer.hidden = false;
      requestAnimationFrame(() => todoLayer.classList.add("is-open"));
      [main, nav, fab].forEach((el) => {
        if (!el) return;
        el.setAttribute("aria-hidden", "true");
        if ("inert" in el) el.inert = true;
      });
      todoClose.focus({ preventScroll: true });
    };

    const closeTodos = () => {
      if (!todoOpen) return;
      todoOpen = false;
      todoLayer.classList.remove("is-open");
      [main, nav, fab].forEach((el) => {
        if (!el) return;
        el.removeAttribute("aria-hidden");
        if ("inert" in el) el.inert = false;
      });
      window.setTimeout(() => {
        todoLayer.hidden = true;
        todoTrigger.focus({ preventScroll: true });
      }, 220);
    };

    todoTrigger.addEventListener("click", openTodos);
    todoClose.addEventListener("click", closeTodos);
    todoScrim.addEventListener("click", closeTodos);

    todoList.addEventListener("input", (event) => {
      if (event.target.id !== "leave-reason") return;
      const submit = document.getElementById("leave-reason-submit");
      if (submit) submit.disabled = event.target.value.trim() === "";
    });

    todoList.addEventListener("click", (event) => {
      if (event.target.closest("[data-reason-cancel]")) {
        rejecting = false;
        renderTodos();
        return;
      }
      const btn = event.target.closest("[data-leave]");
      if (!btn) return;
      if (btn.dataset.leave === "reject") {
        rejecting = true;
        renderTodos();
        const input = document.getElementById("leave-reason");
        if (input) input.focus({ preventScroll: true });
        return;
      }
      leaveDecision = "approve";
      renderTodos();
      toast("已通过请假申请");
      const result = document.getElementById("leave-result");
      if (result) result.focus({ preventScroll: true });
    });

    todoList.addEventListener("submit", (event) => {
      if (event.target.id !== "leave-reason-form") return;
      event.preventDefault();
      const input = document.getElementById("leave-reason");
      const reason = input ? input.value.trim() : "";
      if (!reason) return;
      leaveDecision = "reject";
      leaveReason = reason;
      rejecting = false;
      renderTodos();
      toast("已驳回请假申请");
      const result = document.getElementById("leave-result");
      if (result) result.focus({ preventScroll: true });
    });

    // 初始渲染一次：growth_done=1 时今日条与待处理数在打开 sheet 前就更新。
    renderTodos();

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && todoOpen) {
        event.preventDefault();
        closeTodos();
      }
    });

    // 与名单 sheet 一样，用深链固定展开态，截图和检查不依赖点按时机。
    if (new URLSearchParams(window.location.search).get("sheet") === "todos") {
      requestAnimationFrame(openTodos);
    }
  } else if (todoTrigger) {
    // 共享夹具缺失时保留旧行为，不出现空 sheet。
    todoTrigger.addEventListener("click", () => toast("今日概况"));
  }
})();
