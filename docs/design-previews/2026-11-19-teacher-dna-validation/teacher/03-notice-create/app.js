/* 老师端 · 发通知 — prototype behavior.
   Deep links:
     ?state=ready | scope-sheet | scheduled | load-error
     ?id=204&state=edit (draft) / ?id=205&state=edit (scheduled)
     ?state=edit-draft / ?state=edit-scheduled | edit-blocked
     ?id=206&state=resend
   Published notices never reach this page: 08 hides the edit entry. The guard
   here only protects a stale link. Resend prefills the revoked notice as a new
   notice; the original notice and its receipts stay untouched. */
(function () {
  "use strict";

  const app = document.querySelector(".mp-app");
  const main = document.getElementById("main");
  const pageTitle = document.getElementById("page-title");
  const headSub = document.getElementById("head-sub");
  const loadErrorCard = document.getElementById("load-error-card");
  const editBlockedCard = document.getElementById("edit-blocked-card");
  const tplBlock = document.getElementById("tpl-block");
  const formCard = document.getElementById("form-card");
  const settingsCard = document.getElementById("settings-card");
  const dock = document.getElementById("dock");
  const reloadBtn = document.getElementById("reload");
  const backNoticesBtn = document.getElementById("back-notices");

  const titleInput = document.getElementById("title");
  const contentInput = document.getElementById("content");
  const charCount = document.getElementById("char-count");
  const templateCards = Array.from(document.querySelectorAll(".tpl-card"));
  const categoryChips = Array.from(document.querySelectorAll("#category-chips .chip"));
  const confirmSegments = Array.from(
    document.querySelectorAll("#confirm-segments .segment")
  );
  const sendSegments = Array.from(document.querySelectorAll("#send-segments .segment"));
  const scheduleRows = document.getElementById("schedule-rows");
  const dateValue = document.getElementById("date-value");
  const timeValue = document.getElementById("time-value");
  const scheduleError = document.getElementById("schedule-error");
  const scopeValue = document.getElementById("scope-value");
  const dockScope = document.getElementById("dock-scope");
  const dockHint = document.getElementById("dock-hint");
  const previewBtn = document.getElementById("preview");
  const saveDraftBtn = document.getElementById("save-draft");

  const attachGrid = document.getElementById("attach-grid");
  const attachSelected = document.getElementById("attach-selected");
  const attachUploading = document.getElementById("attach-uploading");
  const attachFailed = document.getElementById("attach-failed");
  const attachStatus = document.getElementById("attach-status");
  const attachRemove = document.getElementById("attach-remove");
  const attachAdd = document.getElementById("attach-add");

  const scopeLayer = document.getElementById("scope-layer");
  const scopeClose = document.getElementById("scope-close");
  const scopeScrim = document.getElementById("scope-scrim");
  const scopeCancel = document.getElementById("scope-cancel");
  const scopeConfirm = document.getElementById("scope-confirm");
  const scopeSummary = document.getElementById("scope-summary");
  const classChecks = Array.from(document.querySelectorAll(".class-check"));

  const dateLayer = document.getElementById("date-layer");
  const dateClose = document.getElementById("date-close");
  const dateScrim = document.getElementById("date-scrim");
  const dateOptions = Array.from(document.querySelectorAll("#date-options .option-row"));

  const timeLayer = document.getElementById("time-layer");
  const timeClose = document.getElementById("time-close");
  const timeScrim = document.getElementById("time-scrim");
  const timeOptions = Array.from(document.querySelectorAll("#time-options .option-row"));

  const toast = window.TeacherDNA.toast;

  const CLASSES = [
    { id: 1, name: "小一班", parents: 28 },
    { id: 2, name: "小二班", parents: 24 },
  ];
  // The two rosters overlap: 28 + 24 = 52 rows, 41 distinct parents.
  const BOTH_PARENTS = 41;

  const DATES = [
    { offset: 0, label: "今天", md: "11 月 21 日", week: "周六" },
    { offset: 1, label: "明天", md: "11 月 22 日", week: "周日" },
    { offset: 2, label: "后天", md: "11 月 23 日", week: "周一" },
    { offset: 3, label: "大后天", md: "11 月 24 日", week: "周二" },
  ];
  const TIMES = ["09:00", "14:00", "16:30"];
  const NOW_MINUTES = 10 * 60 + 20;

  // The real page reads `status` + `scheduled_at`; these two are the 08 mock rows.
  const EDITS = {
    204: {
      title: "下周食谱",
      content: "下周食谱草稿，待保健医确认后发布。",
      category: "health",
      needConfirm: false,
      send: "now",
      dateOffset: 1,
      time: "09:00",
      headSub: "草稿 · 11 月 20 日 09:00",
      scheduled: false,
    },
    205: {
      title: "亲子运动会招募",
      content: "亲子运动会招募 8 组家庭，请愿意参加的家长在群里接龙。",
      category: "activity",
      needConfirm: false,
      send: "schedule",
      dateOffset: 1,
      time: "09:00",
      headSub: "定时待发 · 11 月 22 日 09:00",
      scheduled: true,
    },
    // 207 是定时发送失败的通知：原内容可编辑，改完仍按定时发送重新排期。
    207: {
      title: "亲子秋游报名",
      content: "下周三上午亲子秋游，请家长在 11 月 22 日前确认是否参加，并在班级群接龙。",
      category: "activity",
      needConfirm: true,
      send: "schedule",
      dateOffset: 1,
      time: "09:00",
      headSub: "发送失败 · 原定 11 月 22 日 09:00",
      scheduled: true,
    },
  };
  const PUBLISHED_IDS = new Set([201, 202, 203, 206]);

  // 撤回后的「重发」走一条新通知，需要把原内容带回表单。
  function resendData(noticeId) {
    const mock = window.NoticeMock;
    if (!mock) return null;
    const detail = mock.DETAILS[noticeId];
    const summary = mock.NOTICES.find((item) => item.id === noticeId);
    if (!detail || !summary || summary.status !== 3) return null;
    const scope = summary.class_names
      .map((name) => (CLASSES.find((item) => item.name === name) || {}).id)
      .filter(Boolean);
    return {
      title: detail.title,
      content: detail.content,
      category: summary.category,
      needConfirm: summary.need_confirm,
      send: "now",
      dateOffset: 1,
      time: "09:00",
      scope: scope.length ? scope : [1],
      headSub: "原通知已撤回 · 重发会创建一条新通知",
    };
  }

  const state = {
    editMode: null, // null | "draft" | "scheduled"
    category: "homework",
    template: null,
    custom: false,
    scope: new Set([1]),
    needConfirm: false,
    send: "now",
    dateOffset: 1,
    time: "09:00",
    attach: { selected: true, uploading: true, failed: true },
    lastTrigger: null,
  };

  function parentsFor(ids) {
    if (ids.length === 0) return 0;
    if (ids.length === 2) return BOTH_PARENTS;
    return CLASSES.find((item) => item.id === ids[0]).parents;
  }

  function sortedIds(ids) {
    return Array.from(ids).sort((a, b) => a - b);
  }

  function scopeText(ids) {
    const list = sortedIds(ids);
    if (!list.length) return "未选择班级";
    return (
      list.map((id) => CLASSES.find((item) => item.id === id).name).join("、") +
      " · " +
      parentsFor(list) +
      " 位家长"
    );
  }

  function renderScope() {
    const text = scopeText(state.scope);
    scopeValue.textContent = text;
    dockScope.textContent = text;
  }

  function setCategory(key) {
    state.category = key;
    categoryChips.forEach((chip) => {
      const on = chip.dataset.category === key;
      chip.classList.toggle("is-on", on);
      chip.setAttribute("aria-pressed", String(on));
    });
  }

  function selectTemplate(card) {
    templateCards.forEach((item) => {
      const on = item === card;
      item.classList.toggle("is-on", on);
      item.setAttribute("aria-pressed", String(on));
    });
    state.template = card ? card.dataset.tpl : null;
    state.custom = card ? card.dataset.custom === "true" : false;
  }

  function updateCount() {
    charCount.textContent = String(contentInput.value.length);
  }

  function dateLabel() {
    const item = DATES.find((entry) => entry.offset === state.dateOffset);
    return item.md + " " + item.week;
  }

  function timeIsPast() {
    if (state.dateOffset !== 0) return false;
    const match = state.time.match(/^(\d{2}):(\d{2})$/);
    if (!match) return true;
    return Number(match[1]) * 60 + Number(match[2]) <= NOW_MINUTES;
  }

  function scheduleInvalid() {
    return state.send === "schedule" && timeIsPast();
  }

  function renderSchedule() {
    scheduleRows.hidden = state.send !== "schedule";
    dateValue.textContent = dateLabel();
    timeValue.textContent = state.time;
    dateOptions.forEach((row) => {
      const on = Number(row.dataset.offset) === state.dateOffset;
      row.classList.toggle("is-on", on);
      row.setAttribute("aria-pressed", String(on));
    });
    timeOptions.forEach((row) => {
      const on = row.dataset.time === state.time;
      row.classList.toggle("is-on", on);
      row.setAttribute("aria-pressed", String(on));
    });
    scheduleError.hidden = !scheduleInvalid();
  }

  function setSend(mode) {
    state.send = mode;
    sendSegments.forEach((segment) => {
      const on = segment.dataset.send === mode;
      segment.classList.toggle("is-on", on);
      segment.setAttribute("aria-pressed", String(on));
    });
    renderSchedule();
    renderPreview();
  }

  function setConfirm(on) {
    state.needConfirm = on;
    confirmSegments.forEach((segment) => {
      const active = (segment.dataset.confirm === "on") === on;
      segment.classList.toggle("is-on", active);
      segment.setAttribute("aria-pressed", String(active));
    });
    renderPreview();
  }

  function isReady() {
    return titleInput.value.trim().length > 0 && contentInput.value.trim().length > 0;
  }

  function renderPreview() {
    const ready = isReady() && !scheduleInvalid();
    const isEdit = state.editMode === "draft" || state.editMode === "scheduled";
    previewBtn.disabled = !ready;
    // 重发不是编辑原通知：仍然先预览，再作为新通知发布。
    previewBtn.textContent = isEdit ? "保存并预览" : "预览";

    if (state.editMode === "resend") {
      app.dataset.state = "resend";
    } else if (state.editMode) {
      app.dataset.state = state.send === "schedule" ? "edit-scheduled" : "edit";
    } else if (state.send === "schedule") {
      app.dataset.state = "scheduled";
    } else {
      app.dataset.state = ready ? "ready" : "empty";
    }

    if (state.editMode === "resend") dockHint.textContent = "重发会创建新通知，原回执保留";
    else if (state.editMode) dockHint.textContent = "保存后可再次预览";
    else if (state.send === "schedule") dockHint.textContent = "定时到点自动发送";
    else if (ready) dockHint.textContent = "预览后确认发布";
    else dockHint.textContent = "写标题和内容即可预览";
  }

  function renderAttachment() {
    const { selected, uploading, failed } = state.attach;
    attachSelected.hidden = !selected;
    attachUploading.hidden = !uploading;
    attachFailed.hidden = !failed;
    const parts = [];
    if (selected) parts.push("1 张已选");
    if (uploading) parts.push("1 张上传中");
    if (failed) parts.push("1 张失败");
    attachGrid.hidden = parts.length === 0;
    attachStatus.hidden = parts.length === 0;
    attachStatus.textContent = parts.join(" · ");
  }

  function applyTemplate(card) {
    if (!card) return;
    if (card.dataset.custom === "true") {
      titleInput.value = "";
      contentInput.value = "";
      setCategory("homework");
      titleInput.focus();
    } else {
      titleInput.value = card.dataset.title || "";
      contentInput.value = card.dataset.content || "";
      setCategory(card.dataset.category || "homework");
    }
    selectTemplate(card);
    updateCount();
    renderPreview();
  }

  function onEdit() {
    updateCount();
    // 手改后就不再是「这条模板」；自定义卡本来就是空白起点，保持选中。
    if (state.template && !state.custom) selectTemplate(null);
    renderPreview();
  }

  /* ---------- sheets ---------- */

  function openSheet(layer, trigger) {
    closeSheets();
    state.lastTrigger = trigger || null;
    layer.hidden = false;
    app.classList.add("is-sheet-open");
    const focusTarget = layer.querySelector(".sheet-close") || layer.querySelector("button");
    if (focusTarget) focusTarget.focus({ preventScroll: true });
  }

  function closeSheet(layer) {
    if (layer.hidden) return;
    layer.hidden = true;
    app.classList.remove("is-sheet-open");
    const trigger = state.lastTrigger;
    state.lastTrigger = null;
    if (trigger && document.contains(trigger)) trigger.focus({ preventScroll: true });
  }

  function closeSheets() {
    [scopeLayer, dateLayer, timeLayer].forEach((layer) => {
      if (!layer.hidden) layer.hidden = true;
    });
    app.classList.remove("is-sheet-open");
  }

  function renderScopeDraft() {
    const ids = classChecks.filter((box) => box.checked).map((box) => Number(box.value));
    const count = parentsFor(ids);
    let text = "已选 " + ids.length + " 个班 · " + count + " 位家长";
    if (ids.length === 2) text += "（已去重）";
    scopeSummary.textContent = text;
    scopeConfirm.disabled = ids.length === 0;
  }

  function openScopeSheet() {
    classChecks.forEach((box) => {
      box.checked = state.scope.has(Number(box.value));
    });
    renderScopeDraft();
    openSheet(scopeLayer, document.getElementById("scope-btn"));
  }

  classChecks.forEach((box) => {
    box.addEventListener("change", renderScopeDraft);
  });

  scopeConfirm.addEventListener("click", () => {
    const ids = classChecks
      .filter((box) => box.checked)
      .map((box) => Number(box.value));
    if (!ids.length) return;
    state.scope = new Set(ids);
    renderScope();
    closeSheet(scopeLayer);
  });

  scopeCancel.addEventListener("click", () => closeSheet(scopeLayer));
  scopeClose.addEventListener("click", () => closeSheet(scopeLayer));
  scopeScrim.addEventListener("click", () => closeSheet(scopeLayer));

  dateOptions.forEach((row) => {
    row.addEventListener("click", () => {
      state.dateOffset = Number(row.dataset.offset);
      renderSchedule();
      renderPreview();
      closeSheet(dateLayer);
    });
  });

  timeOptions.forEach((row) => {
    row.addEventListener("click", () => {
      state.time = row.dataset.time;
      renderSchedule();
      renderPreview();
      closeSheet(timeLayer);
    });
  });

  dateClose.addEventListener("click", () => closeSheet(dateLayer));
  dateScrim.addEventListener("click", () => closeSheet(dateLayer));
  timeClose.addEventListener("click", () => closeSheet(timeLayer));
  timeScrim.addEventListener("click", () => closeSheet(timeLayer));

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    const open = [scopeLayer, dateLayer, timeLayer].find((layer) => !layer.hidden);
    if (!open) return;
    event.preventDefault();
    closeSheet(open);
  });

  /* ---------- dock ---------- */

  function previewUrl() {
    const params = new URLSearchParams({
      title: titleInput.value.trim(),
      content: contentInput.value.trim(),
      category: state.category,
      classes: sortedIds(state.scope).join(","),
      need_confirm: state.needConfirm ? "1" : "0",
      send: state.send,
      attachments: String(state.attach.selected ? 1 : 0),
    });
    if (state.send === "schedule") {
      params.set("date", String(state.dateOffset));
      params.set("time", state.time);
    }
    return "../03a-notice-preview/index.html?" + params.toString();
  }

  /* ---------- modes ---------- */

  function resetForm() {
    state.editMode = null;
    state.template = null;
    state.custom = false;
    state.scope = new Set([1]);
    state.attach = { selected: true, uploading: true, failed: true };
    titleInput.value = "";
    contentInput.value = "";
    setCategory("homework");
    selectTemplate(null);
    setConfirm(false);
    state.send = "now";
    state.dateOffset = 1;
    state.time = "09:00";
    sendSegments.forEach((segment) => {
      const on = segment.dataset.send === "now";
      segment.classList.toggle("is-on", on);
      segment.setAttribute("aria-pressed", String(on));
    });
    renderSchedule();
    renderScope();
    renderAttachment();
    updateCount();
    renderPreview();
    if (main) main.scrollTop = 0;
  }

  function showEdit(data, kind) {
    state.editMode = kind;
    titleInput.value = data.title;
    contentInput.value = data.content;
    setCategory(data.category);
    setConfirm(data.needConfirm);
    state.send = data.send;
    state.dateOffset = data.dateOffset;
    state.time = data.time;
    state.scope = new Set([1]);
    state.attach = { selected: false, uploading: false, failed: false };
    sendSegments.forEach((segment) => {
      const on = segment.dataset.send === data.send;
      segment.classList.toggle("is-on", on);
      segment.setAttribute("aria-pressed", String(on));
    });
    pageTitle.textContent = kind === "scheduled" ? "编辑定时通知" : "编辑通知";
    headSub.textContent = data.headSub;
    selectTemplate(null);
    renderSchedule();
    renderScope();
    renderAttachment();
    updateCount();
    renderPreview();
    if (main) main.scrollTop = 0;
  }

  function showResend(data) {
    state.editMode = "resend";
    titleInput.value = data.title;
    contentInput.value = data.content;
    setCategory(data.category);
    setConfirm(data.needConfirm);
    state.send = data.send;
    state.dateOffset = data.dateOffset;
    state.time = data.time;
    state.scope = new Set(data.scope);
    state.attach = { selected: false, uploading: false, failed: false };
    sendSegments.forEach((segment) => {
      const on = segment.dataset.send === data.send;
      segment.classList.toggle("is-on", on);
      segment.setAttribute("aria-pressed", String(on));
    });
    pageTitle.textContent = "重发已撤回通知";
    headSub.textContent = data.headSub;
    selectTemplate(null);
    renderSchedule();
    renderScope();
    renderAttachment();
    updateCount();
    renderPreview();
    if (main) main.scrollTop = 0;
  }

  function hideEditor() {
    tplBlock.hidden = true;
    formCard.hidden = true;
    settingsCard.hidden = true;
    dock.hidden = true;
  }

  function showEditBlocked() {
    app.dataset.state = "edit-blocked";
    pageTitle.textContent = "编辑通知";
    headSub.textContent = "已发布通知只能撤回后重发";
    editBlockedCard.hidden = false;
    loadErrorCard.hidden = true;
    hideEditor();
    if (main) main.scrollTop = 0;
  }

  function showLoadError() {
    app.dataset.state = "load-error";
    loadErrorCard.hidden = false;
    editBlockedCard.hidden = true;
    hideEditor();
    if (main) main.scrollTop = 0;
  }

  // 03a 的「返回修改」带回整份表单，避免预览一圈后回到空白页。
  function restoreFromParams() {
    titleInput.value = params.get("title") || "";
    contentInput.value = params.get("content") || "";
    setCategory(params.get("category") || "homework");

    const ids = (params.get("classes") || "1")
      .split(",")
      .map((value) => Number(value))
      .filter((id) => CLASSES.some((item) => item.id === id));
    state.scope = new Set(ids.length ? ids : [1]);

    setConfirm(params.get("need_confirm") === "1");

    const attachCount = Math.max(0, Math.min(1, Number(params.get("attachments")) || 0));
    state.attach = {
      selected: attachCount > 0,
      uploading: false,
      failed: false,
    };

    state.dateOffset = [0, 1, 2].includes(Number(params.get("date")))
      ? Number(params.get("date"))
      : 1;
    state.time = /^\d{2}:\d{2}$/.test(params.get("time") || "")
      ? params.get("time")
      : "09:00";
    const send = params.get("send") === "schedule" ? "schedule" : "now";
    state.send = send;
    sendSegments.forEach((segment) => {
      const on = segment.dataset.send === send;
      segment.classList.toggle("is-on", on);
      segment.setAttribute("aria-pressed", String(on));
    });

    selectTemplate(null);
    renderSchedule();
    renderScope();
    renderAttachment();
    updateCount();
    renderPreview();
  }

  /* ---------- events ---------- */

  templateCards.forEach((card) => {
    card.addEventListener("click", () => applyTemplate(card));
  });

  categoryChips.forEach((chip) => {
    chip.addEventListener("click", () => {
      if (state.template && !state.custom) selectTemplate(null);
      setCategory(chip.dataset.category);
      renderPreview();
    });
  });

  titleInput.addEventListener("input", onEdit);
  contentInput.addEventListener("input", onEdit);

  confirmSegments.forEach((segment) => {
    segment.addEventListener("click", () => {
      setConfirm(segment.dataset.confirm === "on");
    });
  });

  sendSegments.forEach((segment) => {
    segment.addEventListener("click", () => setSend(segment.dataset.send));
  });

  document.getElementById("scope-btn").addEventListener("click", openScopeSheet);
  document.getElementById("date-row").addEventListener("click", () => {
    openSheet(dateLayer, document.getElementById("date-row"));
  });
  document.getElementById("time-row").addEventListener("click", () => {
    openSheet(timeLayer, document.getElementById("time-row"));
  });

  document.getElementById("all-templates").addEventListener("click", () => {
    window.location.href = "../03b-notice-templates/index.html";
  });

  document.getElementById("save-as-template").addEventListener("click", () => {
    if (!titleInput.value.trim() || !contentInput.value.trim()) {
      toast("先写标题和内容，再存为模板");
      return;
    }
    // 契约缺口：模板接口未返回 scope/owner_type，本页只演示「存进我的模板」。
    toast("已存为我的模板");
  });

  attachAdd.addEventListener("click", () => {
    toast("添加图片");
  });

  attachRemove.addEventListener("click", () => {
    state.attach.selected = false;
    renderAttachment();
  });

  attachFailed.addEventListener("click", () => {
    state.attach.failed = false;
    state.attach.uploading = true;
    renderAttachment();
    toast("正在重新上传");
  });

  saveDraftBtn.addEventListener("click", () => {
    toast("已存草稿");
  });

  previewBtn.addEventListener("click", () => {
    if (previewBtn.disabled) return;
    window.location.href = previewUrl();
  });

  reloadBtn.addEventListener("click", () => {
    loadErrorCard.hidden = true;
    tplBlock.hidden = false;
    formCard.hidden = false;
    settingsCard.hidden = false;
    dock.hidden = false;
    resetForm();
    toast("已重新加载");
  });

  backNoticesBtn.addEventListener("click", () => {
    window.location.href = "../08-notice-index/index.html";
  });

  document.getElementById("back").addEventListener("click", () => {
    const from = new URLSearchParams(window.location.search).get("from");
    if (from === "gallery") {
      window.location.href = "../../index.html";
      return;
    }
    const ref = document.referrer || "";
    if (ref.includes("08-notice-index")) history.back();
    else toast("返回上一页");
  });

  document.getElementById("more").addEventListener("click", () => {
    toast("更多操作");
  });

  /* ---------- boot ---------- */

  const params = new URLSearchParams(window.location.search);
  const rawState = params.get("state") || "empty";
  const rawId = Number(params.get("id") || 0);

  if (rawState === "load-error") {
    showLoadError();
  } else if (rawState === "resend") {
    const resend = resendData(rawId || 206);
    if (resend) showResend(resend);
    else showEditBlocked();
  } else if (
    rawState === "edit" ||
    rawState === "edit-blocked" ||
    rawState === "edit-draft" ||
    rawState === "edit-scheduled"
  ) {
    const editId = rawId || (rawState === "edit-scheduled" ? 205 : 204);
    if (PUBLISHED_IDS.has(editId) || rawState === "edit-blocked") {
      showEditBlocked();
    } else {
      const kind =
        editId === 205 || editId === 207 || rawState === "edit-scheduled"
          ? "scheduled"
          : "draft";
      showEdit(EDITS[editId] || EDITS[kind === "scheduled" ? 205 : 204], kind);
    }
  } else {
    resetForm();
    if (
      rawState === "ready" ||
      rawState === "scope-sheet" ||
      rawState === "scheduled" ||
      rawState === "need-confirm"
    ) {
      if (params.has("title")) {
        restoreFromParams();
      } else {
        applyTemplate(templateCards[0]);
        if (rawState === "scheduled") setSend("schedule");
      }
      if (rawState === "need-confirm") setConfirm(true);
      if (rawState === "scope-sheet") {
        openScopeSheet();
        // 演示跨班去重：默认勾一个班，再补勾第二个班（28 + 24 → 41）。
        classChecks.forEach((box) => {
          box.checked = true;
        });
        renderScopeDraft();
      }
    }
  }
})();
