/* 老师端 · 通知列表 — prototype behavior.
   Data mirrors _shared/mock-data.json "notices"; the page keeps its own copy so
   the prototype opens with file:// and never invents fields beyond the contract. */
(function () {
  "use strict";

  const NOTICES = [
    {
      id: 201,
      category: "bring",
      category_label: "带物",
      title: "明天请带水壶",
      content: "明天户外活动时间较长，请给孩子带一个装满水的水壶，并写上名字。",
      class_names: ["小一班"],
      need_confirm: false,
      status: 2,
      status_label: "已发布",
      read_count: 0,
      total_count: 28,
      read_rate: "0%",
      attachments_count: 0,
      published_at: "2026-11-20T08:00:00+08:00",
      created_at: "2026-11-20T07:55:00+08:00",
    },
    {
      id: 202,
      category: "activity",
      category_label: "活动",
      title: "秋季运动会通知",
      content: "本周五上午举行秋季运动会，请给孩子穿运动鞋和班级统一服装。",
      class_names: ["小一班"],
      need_confirm: true,
      status: 2,
      status_label: "已发布",
      read_count: 21,
      total_count: 28,
      read_rate: "75%",
      attachments_count: 1,
      published_at: "2026-11-18T09:00:00+08:00",
      created_at: "2026-11-18T08:50:00+08:00",
    },
    {
      id: 203,
      category: "other",
      category_label: "其他",
      title: "家长会通知",
      content: "本周四下午 15:00 在小一班教室召开家长会，请家长安排好时间。",
      class_names: ["小一班"],
      need_confirm: true,
      status: 2,
      status_label: "已发布",
      read_count: 26,
      total_count: 28,
      read_rate: "93%",
      attachments_count: 0,
      published_at: "2026-11-16T16:00:00+08:00",
      created_at: "2026-11-16T15:50:00+08:00",
    },
    {
      id: 204,
      category: "health",
      category_label: "健康",
      title: "下周食谱",
      content: "下周食谱草稿，待保健医确认后发布。",
      class_names: ["小一班"],
      need_confirm: false,
      status: 0,
      status_label: "草稿",
      read_count: 0,
      total_count: 0,
      read_rate: "0%",
      attachments_count: 0,
      published_at: null,
      created_at: "2026-11-20T09:00:00+08:00",
    },
    {
      id: 205,
      category: "activity",
      category_label: "活动",
      title: "亲子运动会招募",
      content: "亲子运动会招募 8 组家庭，请愿意参加的家长在群里接龙。",
      class_names: ["小一班"],
      need_confirm: false,
      status: 1,
      status_label: "定时待发",
      read_count: 0,
      total_count: 28,
      read_rate: "0%",
      attachments_count: 0,
      published_at: null,
      created_at: "2026-11-20T09:30:00+08:00",
    },
    {
      id: 206,
      category: "activity",
      category_label: "活动",
      title: "秋游通知（旧版）",
      content: "原定 11 月 15 日的秋游因天气取消。",
      class_names: ["小一班"],
      need_confirm: false,
      status: 3,
      status_label: "已撤回",
      read_count: 12,
      total_count: 28,
      read_rate: "43%",
      attachments_count: 0,
      published_at: "2026-11-12T10:00:00+08:00",
      created_at: "2026-11-12T09:50:00+08:00",
    },
  ];

  /* Detail responses (GET /teacher/notices/:id). Only published notices have
     read_stats in the mock; drafts and scheduled notices have no stats. */
  const DETAILS = {
    201: {
      id: 201,
      title: "明天请带水壶",
      content: "明天户外活动时间较长，请给孩子带一个装满水的水壶，并写上名字。",
      published_at: "2026-11-20T08:00:00+08:00",
      created_at: "2026-11-20T07:55:00+08:00",
      attachments: [],
      read_stats: {
        read_count: 0,
        unread_count: 28,
        confirmed_count: 0,
        total_count: 28,
        read_rate: "0%",
      },
      creator: { id: 61, nickname: "王老师", avatar: "" },
    },
    202: {
      id: 202,
      title: "秋季运动会通知",
      content: "本周五上午举行秋季运动会，请给孩子穿运动鞋和班级统一服装。",
      published_at: "2026-11-18T09:00:00+08:00",
      created_at: "2026-11-18T08:50:00+08:00",
      attachments: [
        {
          id: 3001,
          file_url: "https://cdn.example.com/uploads/notice/sports-day.jpg",
          file_type: "image",
          file_name: "运动会流程.jpg",
          file_size: 512000,
        },
      ],
      read_stats: {
        read_count: 21,
        unread_count: 7,
        confirmed_count: 18,
        total_count: 28,
        read_rate: "75%",
      },
      creator: { id: 61, nickname: "王老师", avatar: "" },
    },
    203: {
      id: 203,
      title: "家长会通知",
      content: "本周四下午 15:00 在小一班教室召开家长会，请家长安排好时间。",
      published_at: "2026-11-16T16:00:00+08:00",
      created_at: "2026-11-16T15:50:00+08:00",
      attachments: [],
      read_stats: {
        read_count: 26,
        unread_count: 2,
        confirmed_count: 24,
        total_count: 28,
        read_rate: "93%",
      },
      creator: { id: 61, nickname: "王老师", avatar: "" },
    },
  };

  /* GET /teacher/notices/:id/read-status — sample list, not the whole roster. */
  const READ_STATUS = {
    201: { total: 28, read_count: 0, unread_count: 28, confirmed_count: 0, sample: [] },
    202: {
      total: 28,
      read_count: 21,
      unread_count: 7,
      confirmed_count: 18,
      sample: [
        {
          user_id: 1001,
          parent_name: "乐乐妈妈",
          student_name: "乐乐",
          relation: "mother",
          is_read: true,
          is_confirmed: true,
        },
        {
          user_id: 1002,
          parent_name: "朵朵妈妈",
          student_name: "朵朵",
          relation: "mother",
          is_read: true,
          is_confirmed: false,
        },
        {
          user_id: 1004,
          parent_name: "糖糖爸爸",
          student_name: "糖糖",
          relation: "father",
          is_read: false,
          is_confirmed: false,
        },
      ],
    },
  };

  const TONE = { 0: "draft", 1: "scheduled", 2: "published", 3: "revoked" };

  const CARD_NOTE = {
    0: "仅自己可见 · 发布后开始统计已读",
    1: "定时发送 · 到点后开始统计已读",
    3: "已撤回 · 家长已不可见",
  };

  const SHEET_NOTE = {
    0: "草稿仅自己可见，发布后开始统计已读。",
    1: "定时发送：到点自动发送，发送后开始统计已读。",
    3: "已撤回：家长端不再展示，以上为撤回前数据。",
  };

  const RELATION = {
    mother: "妈妈",
    father: "爸爸",
    grandfather: "爷爷",
    grandmother: "奶奶",
    other: "家长",
  };

  const MODES = new Set([
    "default",
    "empty",
    "filter-empty",
    "detail-sheet",
    "read-status-sheet",
    "remind-success",
    "error",
  ]);

  const rawState = new URLSearchParams(location.search).get("state") || "default";
  let mode = MODES.has(rawState) ? rawState : "default";
  let items = mode === "empty" ? [] : NOTICES.slice();
  let filterStatus = mode === "filter-empty" ? "2" : "all";
  let filterCategory = mode === "filter-empty" ? "homework" : "all";

  let openId = null;
  let unreadOpen = false;
  let reminded = false;
  let lastTrigger = null;
  let closeTimer = null;

  const $ = (id) => document.getElementById(id);
  const app = document.querySelector(".mp-app");
  const listEl = $("notice-list");
  const listMeta = $("list-meta");
  const listHead = $("list-head");
  const summary = $("summary");
  const filters = $("filters");
  const statusChips = $("status-chips");
  const categoryChips = $("category-chips");
  const emptyAll = $("empty-all");
  const emptyFilter = $("empty-filter");
  const errorBlock = $("error-block");

  const sheetLayer = $("sheet-layer");
  const sheetBackdrop = $("sheet-backdrop");
  const sheetScroll = $("sheet-scroll");
  const sheetClose = $("sheet-close");
  const sheetCat = $("sheet-cat");
  const sheetStatus = $("sheet-status");
  const sheetTitle = $("sheet-title");
  const sheetMeta = $("sheet-meta");
  const sheetContent = $("sheet-content");
  const sheetAttachments = $("sheet-attachments");
  const attachTitle = $("attach-title");
  const attachList = $("attach-list");
  const sheetStats = $("sheet-stats");
  const sheetRead = $("sheet-read");
  const sheetUnread = $("sheet-unread");
  const confirmedStat = $("confirmed-stat");
  const sheetConfirmed = $("sheet-confirmed");
  const sheetProgress = $("sheet-progress");
  const sheetProgressFill = $("sheet-progress-fill");
  const sheetRate = $("sheet-rate");
  const sheetNote = $("sheet-note");
  const sheetActions = $("sheet-actions");
  const toggleUnread = $("toggle-unread");
  const editDraft = $("edit-draft");
  const remind = $("remind");
  const remindNote = $("remind-note");
  const unreadPanel = $("unread-panel");
  const unreadTitle = $("unread-title");
  const unreadList = $("unread-list");
  const unreadNote = $("unread-note");

  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  /* Contract timestamps carry +08:00. Parse the digits directly so the file
     preview does not shift the hour with the reviewer's local timezone. */
  function formatTime(value) {
    if (!value) return "";
    const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
    if (!match) return "";
    return `${Number(match[2])}月${Number(match[3])}日 ${match[4]}:${match[5]}`;
  }

  function formatSize(bytes) {
    if (!bytes) return "";
    if (bytes >= 1024 * 1024) {
      const mb = bytes / (1024 * 1024);
      return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
    }
    if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${bytes} B`;
  }

  function parseRate(value) {
    const n = parseFloat(String(value ?? ""));
    return Number.isFinite(n) ? n : 0;
  }

  function matches(item) {
    const statusOk = filterStatus === "all" || String(item.status) === filterStatus;
    const categoryOk = filterCategory === "all" || item.category === filterCategory;
    return statusOk && categoryOk;
  }

  function cardHTML(item) {
    const tone = TONE[item.status] || "draft";
    const time = formatTime(item.published_at || item.created_at);
    const rate = item.read_rate || "0%";

    const chips = [`<span class="meta-chip">${esc(item.class_names.join("、"))}</span>`];
    if (item.attachments_count > 0) {
      chips.push(`<span class="meta-chip">${item.attachments_count} 个附件</span>`);
    }

    let readBlock;
    if (item.status === 0 || item.status === 1) {
      readBlock = `<span class="card-note">${esc(CARD_NOTE[item.status])}</span>`;
    } else {
      readBlock =
        `<span class="read-row">` +
        `<span class="read-bar"><span class="read-fill" style="width: ${esc(rate)}"></span></span>` +
        `<span class="read-text">已读 ${item.read_count}/${item.total_count} · ${esc(rate)}</span>` +
        `</span>` +
        (item.status === 3 ? `<span class="card-note">${esc(CARD_NOTE[3])}</span>` : "");
    }

    return (
      `<button class="notice-card card" type="button" data-id="${item.id}" aria-label="查看通知：${esc(item.title)}">` +
      `<span class="card-top">` +
      `<span class="cat-tag">${esc(item.category_label)}</span>` +
      `<span class="status-pill status-pill--${tone}">${esc(item.status_label)}</span>` +
      `<span class="card-time">${esc(time)}</span>` +
      `</span>` +
      `<span class="card-title">${esc(item.title)}</span>` +
      `<span class="card-preview">${esc(item.content)}</span>` +
      `<span class="card-meta">${chips.join("")}</span>` +
      readBlock +
      `<span class="card-foot">` +
      `<span class="confirm-chip${item.need_confirm ? " is-needed" : ""}">${item.need_confirm ? "需家长确认" : "无需确认"}</span>` +
      `<span class="open-link">查看详情</span>` +
      `</span>` +
      `</button>`
    );
  }

  function renderChips() {
    statusChips.querySelectorAll(".chip").forEach((chip) => {
      const on = chip.dataset.status === filterStatus;
      chip.classList.toggle("is-on", on);
      chip.setAttribute("aria-pressed", String(on));
    });
    categoryChips.querySelectorAll(".chip").forEach((chip) => {
      const on = chip.dataset.category === filterCategory;
      chip.classList.toggle("is-on", on);
      chip.setAttribute("aria-pressed", String(on));
    });
  }

  function render() {
    const isError = mode === "error";
    const total = items.length;
    const shown = items.filter(matches);
    const published = items.filter((item) => item.status === 2);

    $("stat-total").textContent = String(total);
    $("stat-published").textContent = String(published.length);
    $("stat-rate").textContent = published.length
      ? `${Math.round(
          published.reduce((sum, item) => sum + parseRate(item.read_rate), 0) / published.length
        )}%`
      : "—";

    renderChips();

    listEl.innerHTML = isError ? "" : shown.map(cardHTML).join("");

    const filtered = filterStatus !== "all" || filterCategory !== "all";
    listMeta.textContent =
      total === 0
        ? "共 0 条"
        : filtered
        ? `${shown.length} 条 / 共 ${total} 条`
        : `共 ${total} 条`;

    summary.hidden = isError;
    filters.hidden = isError || total === 0;
    listHead.hidden = isError;
    errorBlock.hidden = !isError;
    emptyAll.hidden = isError || total !== 0;
    emptyFilter.hidden = isError || total === 0 || shown.length > 0;

    app.dataset.state = mode;
  }

  function sheetData() {
    const item = NOTICES.find((notice) => notice.id === openId);
    if (!item) return null;
    const detail = DETAILS[item.id] || null;
    const stats = detail ? detail.read_stats : null;
    const read = stats ? stats.read_count : item.read_count;
    const total = stats ? stats.total_count : item.total_count;
    const unread = stats ? stats.unread_count : Math.max(0, total - read);
    return {
      item,
      detail,
      read,
      total,
      unread,
      confirmed: stats ? stats.confirmed_count : undefined,
      rate: (stats && stats.read_rate) || item.read_rate || "0%",
    };
  }

  function renderSheet() {
    const data = sheetData();
    if (!data) return;
    const { item, detail, read, total, unread, confirmed, rate } = data;
    const canRemind = item.status === 2;

    sheetCat.textContent = item.category_label;
    sheetStatus.textContent = item.status_label;
    sheetStatus.className = `status-pill status-pill--${TONE[item.status] || "draft"}`;

    sheetTitle.textContent = detail ? detail.title : item.title;
    sheetMeta.textContent = [
      item.class_names.join("、"),
      formatTime(
        (detail && (detail.published_at || detail.created_at)) ||
          item.published_at ||
          item.created_at
      ),
      detail && detail.creator ? detail.creator.nickname : "",
    ]
      .filter(Boolean)
      .join(" · ");
    sheetContent.textContent = detail ? detail.content : item.content;

    const attachments = (detail && detail.attachments) || [];
    sheetAttachments.hidden = attachments.length === 0;
    attachTitle.textContent = `附件（${attachments.length}）`;
    attachList.innerHTML = attachments
      .map(
        (file) =>
          `<div class="attach-row">` +
          `<span class="attach-thumb"><span class="photo-img photo-img--gold"></span>` +
          `<span class="photo-sample attach-sample">示例</span></span>` +
          `<span class="attach-copy">` +
          `<span class="attach-name" id="attach-name">${esc(file.file_name)}</span>` +
          `<span class="attach-size" id="attach-size">${esc(formatSize(file.file_size))}</span>` +
          `</span>` +
          `</div>`
      )
      .join("");

    const showStats = item.status === 2 || item.status === 3;
    sheetStats.hidden = !showStats;
    if (showStats) {
      sheetRead.textContent = String(read);
      sheetUnread.textContent = String(unread);
      const hasConfirmed = item.need_confirm && typeof confirmed === "number";
      confirmedStat.hidden = !hasConfirmed;
      sheetConfirmed.textContent = hasConfirmed ? String(confirmed) : "";
      sheetProgressFill.style.width = rate;
      sheetProgress.setAttribute("aria-valuenow", String(parseRate(rate)));
      sheetRate.textContent = `已读率 ${rate} · ${total} 位家长`;
    }

    const note = SHEET_NOTE[item.status];
    sheetNote.hidden = !note;
    sheetNote.textContent = note || "";

    sheetActions.hidden = item.status === 3;
    toggleUnread.hidden = !canRemind;
    editDraft.hidden = item.status !== 0 && item.status !== 1;
    editDraft.textContent = item.status === 1 ? "编辑定时" : "继续编辑";
    remind.hidden = !canRemind || unread === 0;
    toggleUnread.textContent = unreadOpen ? "收起未读家长" : "查看未读家长";
    toggleUnread.setAttribute("aria-expanded", String(unreadOpen));
    remind.textContent = reminded ? "已提醒 · 刚刚" : "再次提醒";
    remindNote.hidden = !(reminded && canRemind && unread > 0);

    const panelVisible = canRemind && unreadOpen;
    unreadPanel.hidden = !panelVisible;
    if (panelVisible) {
      unreadTitle.textContent = `未读家长（${unread}）`;
      const sample = (READ_STATUS[item.id] && READ_STATUS[item.id].sample) || [];
      const rows = sample.filter((person) => !person.is_read);
      unreadList.innerHTML = rows
        .map(
          (person) =>
            `<div class="unread-row">` +
            `<span class="unread-avatar">${esc(person.parent_name.slice(0, 1))}</span>` +
            `<span class="unread-body">` +
            `<span class="unread-name">${esc(person.parent_name)}</span>` +
            `<span class="unread-sub">${esc(person.student_name)} · ${esc(
              RELATION[person.relation] || "家长"
            )}</span>` +
            `</span>` +
            `</div>`
        )
        .join("");
      unreadNote.hidden = false;
      unreadNote.textContent = rows.length
        ? `原型示例：名单只展示 ${rows.length} 位，接口未读 ${unread} 位。`
        : `原型示例未提供家长名单，接口未读 ${unread} 位。`;
    }
  }

  function openSheet(id, trigger, options) {
    const opts = options || {};
    const item = NOTICES.find((notice) => notice.id === id);
    if (!item) return;
    lastTrigger = trigger || null;
    openId = id;
    unreadOpen = !!opts.unread;
    reminded = !!opts.reminded;
    renderSheet();
    clearTimeout(closeTimer);
    sheetLayer.hidden = false;
    void sheetLayer.offsetWidth;
    sheetLayer.classList.add("is-open");
    sheetScroll.scrollTop = 0;
    sheetClose.focus({ preventScroll: true });
  }

  function closeSheet() {
    if (sheetLayer.hidden || !openId) return;
    const trigger = lastTrigger;
    openId = null;
    sheetLayer.classList.remove("is-open");
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => {
      if (openId) return;
      sheetLayer.hidden = true;
      unreadOpen = false;
      reminded = false;
    }, 240);
    if (trigger && document.contains(trigger)) trigger.focus({ preventScroll: true });
  }

  function bindChipGroup(group, key) {
    group.addEventListener("click", (event) => {
      const chip = event.target.closest(".chip");
      if (!chip) return;
      if (key === "status") filterStatus = chip.dataset.status;
      else filterCategory = chip.dataset.category;
      renderChips();
      render();
    });
  }

  listEl.addEventListener("click", (event) => {
    const card = event.target.closest(".notice-card");
    if (!card) return;
    openSheet(Number(card.dataset.id), card);
  });

  bindChipGroup(statusChips, "status");
  bindChipGroup(categoryChips, "category");

  $("clear-filter").addEventListener("click", () => {
    filterStatus = "all";
    filterCategory = "all";
    renderChips();
    render();
  });

  $("retry").addEventListener("click", () => {
    mode = "default";
    items = NOTICES.slice();
    render();
    TeacherDNA.toast("已重新加载（原型）");
  });

  $("empty-create").addEventListener("click", () => {
    TeacherDNA.toast("去发通知（原型不跳转）");
  });

  $("create").addEventListener("click", () => {
    TeacherDNA.toast("去发通知（原型不跳转）");
  });

  $("back").addEventListener("click", () => {
    TeacherDNA.toast("返回工作台（原型不跳转）");
  });

  sheetClose.addEventListener("click", closeSheet);
  sheetBackdrop.addEventListener("click", closeSheet);

  toggleUnread.addEventListener("click", () => {
    if (!openId) return;
    unreadOpen = !unreadOpen;
    renderSheet();
  });

  remind.addEventListener("click", () => {
    if (!openId) return;
    reminded = true;
    renderSheet();
  });

  editDraft.addEventListener("click", () => {
    TeacherDNA.toast("编辑通知（原型不跳转）");
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !sheetLayer.hidden && openId) {
      event.preventDefault();
      closeSheet();
      return;
    }
    if (event.key !== "Tab" || sheetLayer.hidden || !openId) return;
    const focusable = [...sheetLayer.querySelectorAll("button")].filter(
      (el) => !el.hidden && el.offsetParent !== null
    );
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  render();

  if (mode === "detail-sheet") openSheet(202, null);
  else if (mode === "read-status-sheet") openSheet(202, null, { unread: true });
  else if (mode === "remind-success") {
    openSheet(202, null, { unread: true, reminded: true });
  }
})();
