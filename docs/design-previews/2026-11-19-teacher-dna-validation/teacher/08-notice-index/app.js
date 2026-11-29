/* 老师端 · 通知列表 — prototype behavior.
   Data mirrors _shared/mock-data.json "notices"; the page keeps its own copy so
   the prototype opens with file:// and never invents fields beyond the contract. */
(function () {
  "use strict";

  /* 通知 / 详情 / 回执名单来自 _shared/notice-mock.js，与 03 / 08a / 08b 共用。 */
  const { NOTICES, DETAILS, READ_STATUS } = window.NoticeMock;

  /* 演示时钟与 02/09/10/10a 共用 _shared/teacher-fixtures.js。 */
  const fixtures = window.TeacherFixtures;
  if (fixtures) fixtures.applyClock(document.querySelector(".mp-app"));
  else console.error("08-notice-index: 缺少 _shared/teacher-fixtures.js");

  const TONE = { 0: "draft", 1: "scheduled", 2: "published", 3: "revoked", 4: "failed" };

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

  const params = new URLSearchParams(location.search);
  const rawState = params.get("state") || "default";
  let mode = MODES.has(rawState) ? rawState : "default";

  /* 207 发送失败只作为 variants 深链存在，不进 v1 默认态；v1 固定 6 条通知。 */
  const FAILED_NOTICE = {
    id: 207,
    category: "activity",
    category_label: "活动",
    title: "秋游集合时间调整",
    content: "原定 11 月 22 日 09:00 发送，因天气原因调整集合时间。",
    class_names: ["小一班"],
    need_confirm: false,
    status: 4,
    status_label: "发送失败",
    read_count: 0,
    total_count: 28,
    read_rate: "0%",
    attachments_count: 0,
    published_at: null,
    created_at: "2026-11-21T18:00:00+08:00",
    scheduled_at: "2026-11-22T09:00:00+08:00",
    send_error: "发送服务暂时不可用，通知未送出。",
  };
  const failedVariant = params.get("variant") === "failed";

  // 08a 的撤回 / 删除经 teacher_state 回写：只改被操作的那一条，
  // 其余卡片保持原样。NOTICES 是共享 mock，必须先浅拷贝再改，避免污染 08b。
  function applyTeacherState(list) {
    const teacherState = window.TeacherState;
    if (!teacherState) return list;
    return list.flatMap((item) => {
      const next = teacherState.get(`notice.${item.id}.status`);
      if (next === "deleted") return [];
      if (next === "revoked") return [{ ...item, status: 3, status_label: "已撤回" }];
      return [item];
    });
  }

  const baseItems = mode === "empty" ? [] : NOTICES.map((item) => ({ ...item }));
  if (mode !== "empty" && failedVariant) baseItems.push({ ...FAILED_NOTICE });
  let items = applyTeacherState(baseItems);

  const STATUS_FILTERS = new Set(["all", "pending", "0", "1", "2", "3"]);
  const requestedFilter = params.get("filter");
  let filterStatus =
    requestedFilter && STATUS_FILTERS.has(requestedFilter)
      ? requestedFilter
      : mode === "filter-empty"
      ? "2"
      : "all";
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
  const failedAlert = $("failed-alert");
  const failedAlertCopy = $("failed-alert-copy");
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
  const fullDetail = $("full-detail");
  const viewReceipts = $("view-receipts");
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

  /* 待确认 = 已读但未点确认。只在已发布且开了家长确认的通知上有意义；
     201 / 206 的 need_confirm=false；撤回后也不再催确认。 */
  function pendingOf(item) {
    const status = READ_STATUS[item.id];
    if (item.status !== 2 || !item.need_confirm || !status) return 0;
    return Math.max(0, status.read_count - status.confirmed_count);
  }

  function matches(item) {
    const statusOk =
      filterStatus === "pending"
        ? item.need_confirm && pendingOf(item) > 0
        : filterStatus === "all" || String(item.status) === filterStatus;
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
    if (item.status === 4) {
      readBlock = `<span class="card-note card-note--failed">原定 ${esc(
        formatTime(item.scheduled_at)
      )} · 未送出</span>`;
    } else if (item.status === 0 || item.status === 1) {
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
      (pendingOf(item) > 0
        ? `<span class="pending-chip tabular">${pendingOf(item)} 位待确认</span>`
        : "") +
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
    const failed = items.filter((item) => item.status === 4);

    // 概览下方的失败提示跟全量走，不跟筛选走：筛到别的状态时它仍然要提醒。
    failedAlert.hidden = isError || failed.length === 0;
    if (failed.length) {
      failedAlertCopy.textContent = `${failed.length} 条通知发送失败 · 未送达家长 · 去处理`;
      failedAlert.dataset.id = String(failed[0].id);
    } else {
      delete failedAlert.dataset.id;
    }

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
    const item = items.find((notice) => notice.id === openId);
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

    const note =
      item.status === 4
        ? `定时发送失败：原定 ${formatTime(item.scheduled_at)} 未送出。${
            item.send_error || "发送服务暂时不可用。"
          }重试发送后才会产生回执。`
        : SHEET_NOTE[item.status];
    sheetNote.hidden = !note;
    sheetNote.textContent = note || "";

    // 完整详情对所有状态开放；回执只在已发布 / 已撤回时出现。
    // 撤回后仍可看撤回前数据，但不再有编辑或提醒。
    sheetActions.hidden = false;
    viewReceipts.hidden = item.status !== 2 && item.status !== 3;
    toggleUnread.hidden = !canRemind;
    editDraft.hidden = item.status !== 0 && item.status !== 1 && item.status !== 4;
    editDraft.textContent =
      item.status === 1 ? "编辑定时" : item.status === 4 ? "编辑" : "继续编辑";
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
        ? `仅展示最近 ${rows.length} 位未读家长，共 ${unread} 位未读。`
        : `未读家长名单暂未加载，共 ${unread} 位未读。`;
    }
  }

  function openSheet(id, trigger, options) {
    const opts = options || {};
    const item = items.find((notice) => notice.id === id);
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
    /* 待确认筛选是「去处理家长」的入口：点卡直达 08b 的待确认名单。 */
    if (filterStatus === "pending") {
      window.location.href = `../08b-notice-receipts/index.html?id=${card.dataset.id}&tab=unconfirmed`;
      return;
    }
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
    items = applyTeacherState(NOTICES.map((item) => ({ ...item })));
    render();
    TeacherDNA.toast("已重新加载");
  });

  // 发通知入口落在 03 新建页（基线页只链接、不编辑）；03 的返回键按
  // document.referrer 识别来源，history.back() 回到本列表。
  function openCreate() {
    window.location.href = "../03-notice-create/index.html";
  }

  $("empty-create").addEventListener("click", openCreate);

  $("create").addEventListener("click", openCreate);

  failedAlert.addEventListener("click", () => {
    if (!failedAlert.dataset.id) return;
    window.location.href = `../08a-notice-detail/index.html?id=${failedAlert.dataset.id}`;
  });

  $("back").addEventListener("click", () => {
    if (params.get("from") === "02") {
      window.location.href = "../02-home-feed/index.html";
      return;
    }
    TeacherDNA.backOrToast("返回工作台");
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

  // 撤回 / 删除写在地址栏的 teacher_state 要跟着进详情，否则 08a 会按
  // mock 的「已发布」重新渲染，老师以为撤回没生效。
  fullDetail.addEventListener("click", () => {
    if (!openId) return;
    const url = `../08a-notice-detail/index.html?id=${openId}`;
    window.location.href = window.TeacherState
      ? window.TeacherState.href(url)
      : url;
  });

  viewReceipts.addEventListener("click", () => {
    if (!openId) return;
    window.location.href = `../08b-notice-receipts/index.html?id=${openId}&tab=unread`;
  });

  editDraft.addEventListener("click", () => {
    if (!openId) return;
    const item = items.find((notice) => notice.id === openId);
    if (!item || (item.status !== 0 && item.status !== 1 && item.status !== 4)) return;
    // 已发布 / 已撤回没有编辑入口；草稿、定时待发和发送失败能回到 03。
    window.location.href = `../03-notice-create/index.html?id=${openId}&state=edit`;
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
