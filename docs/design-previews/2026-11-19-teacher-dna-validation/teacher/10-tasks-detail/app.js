(function () {
  "use strict";

  const app = document.querySelector(".mp-app");
  const main = document.getElementById("main");
  const toast = window.TeacherDNA.toast;
  const $ = (id) => document.getElementById(id);

  // 口径来自 _shared/mock-data.json 的 tasks.details.301 / task_stats.301。
  const TASK = {
    title: "每日阅读10分钟",
    periodStart: "2026-11-17",
    periodEnd: "2026-11-23",
    frequency: "每日",
    allowPublic: true,
    starGoal: 20,
    starCount: 12,
    periodDate: "2026-11-20"
  };

  const STATS = {
    totalStudents: 28,
    submissionCount: 25,
    participantCount: 18,
    respondedCount: 15,
    pendingCount: 10,
    pendingPeriod: 3
  };

  // 与 mock-data.json 的 checkins["301"].list 同构；只在原型内使用。
  const CHECKINS = [
    {
      id: 401,
      name: "乐乐",
      createdAt: "2026-11-20T20:30:00+08:00",
      content: "今天和爸爸一起读了《小王子》。",
      media: "gold",
      response: null,
      requested: false,
      publicStatus: "none",
      supplements: []
    },
    {
      id: 402,
      name: "朵朵",
      createdAt: "2026-11-20T20:35:00+08:00",
      content: "读了《好饿的毛毛虫》，她最喜欢毛毛虫吃水果那一页。",
      media: "gold",
      response: {
        ritual: "sticker",
        stickerKey: "star",
        content: "",
        createdAt: "2026-11-20T20:45:00+08:00"
      },
      requested: true,
      publicStatus: "pending",
      supplements: [
        {
          ritual: "sticker",
          stickerKey: "rainbow",
          content: "补一朵彩虹贴纸",
          createdAt: "2026-11-20T20:50:00+08:00"
        }
      ]
    },
    {
      id: 403,
      name: "果果",
      createdAt: "2026-11-19T20:10:00+08:00",
      content: "和妈妈读了绘本，认识了三只小猪。",
      media: "sage",
      response: null,
      requested: false,
      publicStatus: "none",
      supplements: []
    },
    {
      id: 404,
      name: "淘淘",
      createdAt: "2026-11-19T20:20:00+08:00",
      content: "读了儿歌，自己背了两句。",
      media: "",
      response: {
        ritual: "class_star",
        stickerKey: "",
        content: "今天大家读得都很认真",
        createdAt: "2026-11-19T21:00:00+08:00"
      },
      requested: true,
      publicStatus: "approved",
      supplements: []
    },
    {
      id: 405,
      name: "小满",
      createdAt: "2026-11-18T20:05:00+08:00",
      content: "今天读了《月亮的味道》。",
      media: "clay",
      response: null,
      requested: false,
      publicStatus: "none",
      supplements: []
    }
  ];

  const RITUAL_LABELS = {
    sticker: "贴纸回应",
    voice: "语音回应",
    class_star: "班级星星"
  };

  const STICKER_LABELS = {
    star: "小星星",
    heart: "小红心",
    thumb: "大拇指",
    flower: "小红花",
    smile: "笑脸",
    clap: "鼓掌"
  };

  const GLYPHS = {
    star:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="m12 3.6 2.5 5.1 5.6.8-4 4 1 5.6-5-2.7-5 2.7 1-5.6-4-4 5.6-.8L12 3.6Z"/></svg>',
    heart:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="M12 20s-7-4.4-7-9.2A4.1 4.1 0 0 1 12 8a4.1 4.1 0 0 1 7 2.8C19 15.6 12 20 12 20Z"/></svg>',
    flower:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="12" cy="6.4" r="2.4"/><circle cx="6.6" cy="10.2" r="2.4"/><circle cx="8.6" cy="16.6" r="2.4"/><circle cx="15.4" cy="16.6" r="2.4"/><circle cx="17.4" cy="10.2" r="2.4"/><circle cx="12" cy="12.4" r="2" fill="currentColor" stroke="none"/></svg>',
    thumb:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 10.5V20H4.8A1.8 1.8 0 0 1 3 18.2v-5.9a1.8 1.8 0 0 1 1.8-1.8H7Z"/><path d="m7 10.5 4.4-6.1a1.6 1.6 0 0 1 2.9.9v3.2h4.2a1.9 1.9 0 0 1 1.9 2.2l-1.1 6.4a2.4 2.4 0 0 1-2.4 2H7"/></svg>',
    smile:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M8.6 14.2c.9 1.2 2 1.8 3.4 1.8s2.5-.6 3.4-1.8"/><path d="M9.2 9.8h.01M14.8 9.8h.01"/></svg>',
    clap:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 11 6.8 6.9a1.5 1.5 0 0 1 2.6-1.5L12 10"/><path d="m12 10-1.2-3.6a1.5 1.5 0 0 1 2.8-1L15 9"/><path d="m15 9 .3-2.1a1.5 1.5 0 0 1 3 .4L18 12"/><path d="M18 12c1.1-1.6 3.4-.4 2.5 1.4l-2.8 4.4A5.5 5.5 0 0 1 13 20h-1.2a5 5 0 0 1-4.3-2.5L4.8 13a1.5 1.5 0 0 1 2.5-1.7L9 13.5"/></svg>',
    fallback:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5 13.8 9l5.7 1.8-5.7 1.8L12 18.2l-1.8-5.6L4.5 10.8 10.2 9 12 3.5Z"/></svg>'
  };

  const panelPending = $("panel-pending");
  const panelDetail = $("panel-detail");
  const successStrip = $("success-strip");
  const detailAvatar = $("detail-avatar");
  const detailName = $("detail-name");
  const detailDate = $("detail-date");
  const detailStatus = $("detail-status");
  const detailContent = $("detail-content");
  const detailMedia = $("detail-media");
  const detailPhoto = detailMedia.querySelector(".photo-img");
  const waitNote = $("wait-note");
  const responseBlock = $("response-block");
  const responseTime = $("response-time");
  const responseSticker = $("response-sticker");
  const responseStickerLabel = $("response-sticker-label");
  const responseKind = $("response-kind");
  const responseComment = $("response-comment");
  const supplements = $("supplements");
  const supplementCount = $("supplement-count");
  const supplementList = $("supplement-list");
  const publicFlag = $("public-flag");
  const closedNote = $("closed-note");

  const stats = {
    submitted: $("stat-submitted"),
    participants: $("stat-participants"),
    responded: $("stat-responded"),
    pending: $("stat-pending")
  };
  const pendingCountEl = $("pending-count");
  const periodMeta = $("period-meta");
  const respondedCountEl = $("responded-count");
  const rows = Array.from(document.querySelectorAll(".checkin-row"));
  const pendingList = $("pending-list");
  const sampleEmpty = $("sample-empty");
  const sampleEmptyTitle = $("sample-empty-title");
  const sampleEmptyCopy = $("sample-empty-copy");
  const listNote = $("list-note");

  const dockScope = $("dock-scope");
  const dockHint = $("dock-hint");
  const dockReview = $("dock-review");
  const dockRespond = $("dock-respond");
  const dockBack = $("dock-back");

  const sheetLayer = $("sheet-layer");
  const sheetTitle = $("sheet-title");
  const sheetClose = $("sheet-close");
  const sheetBackdrop = $("sheet-backdrop");
  const sheetConfirm = $("sheet-confirm");
  const responseNote = $("response-note");
  const stickerOpts = Array.from(document.querySelectorAll(".sticker-opt"));

  const state = {
    mode: "pending",
    currentId: 401,
    responded: new Set(),
    opener: null,
    sheetDraft: null
  };
  let selectedSticker = "";

  const find = (id) => CHECKINS.find((item) => item.id === id);
  const fmt = (iso) => `${Number(iso.slice(5, 7))}月${Number(iso.slice(8, 10))}日 ${iso.slice(11, 16)}`;
  const isCurrentPeriod = (checkin) => checkin.createdAt.slice(0, 10) === TASK.periodDate;
  const periodNote = (checkin) => (isCurrentPeriod(checkin) ? "本周期" : "旧周期");
  const firstPending = () => CHECKINS.find((item) => !item.response);
  const firstResponded = () => CHECKINS.find((item) => item.response);

  function respondedTotal() {
    return STATS.respondedCount + state.responded.size;
  }

  function pendingTotal() {
    return STATS.pendingCount - state.responded.size;
  }

  function pendingPeriod() {
    let used = 0;
    state.responded.forEach((id) => {
      const checkin = find(id);
      if (checkin && isCurrentPeriod(checkin)) used += 1;
    });
    return STATS.pendingPeriod - used;
  }

  function responseLabel(response) {
    if (!response) return "";
    if (response.ritual === "sticker") {
      return STICKER_LABELS[response.stickerKey] || "贴纸";
    }
    if (response.ritual === "voice") return "语音鼓励";
    if (response.ritual === "class_star") return "班级星星";
    return "回应";
  }

  function responseGlyph(response) {
    if (!response) return GLYPHS.fallback;
    if (response.ritual === "sticker") {
      return GLYPHS[response.stickerKey] || GLYPHS.fallback;
    }
    if (response.ritual === "class_star") return GLYPHS.star;
    return GLYPHS.fallback;
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    }[ch]));
  }

  function renderPending() {
    stats.submitted.textContent = String(STATS.submissionCount);
    stats.participants.textContent = String(STATS.participantCount);
    stats.responded.textContent = String(respondedTotal());
    stats.pending.textContent = String(pendingTotal());

    pendingCountEl.textContent = String(pendingTotal());
    periodMeta.textContent = `本周期 ${pendingPeriod()} 条 · 11月20日`;
    respondedCountEl.textContent = String(respondedTotal());

    rows.forEach((row) => {
      row.hidden = state.responded.has(Number(row.dataset.checkin));
    });

    // The sample can run out while the task still has real pending check-ins.
    // Never let the sample's emptiness read as "all done".
    const visibleRows = rows.filter((row) => !row.hidden).length;
    const remaining = pendingTotal();
    const exhausted = visibleRows === 0;
    pendingList.hidden = exhausted;
    sampleEmpty.hidden = !exhausted;
    if (exhausted) {
      sampleEmptyTitle.textContent = remaining === 0 ? "已全部回应" : "示例已回应完";
      sampleEmptyCopy.textContent =
        remaining === 0
          ? "本任务没有待回应提交了。"
          : `原型只含 ${rows.length} 条样本，其余 ${remaining} 条待回应未展示。`;
    }
    listNote.textContent =
      exhausted && remaining > 0
        ? `示例 ${rows.length} 条已回应 · 余 ${remaining} 条未展示`
        : exhausted
          ? `示例 ${rows.length} 条已回应`
          : "原型示例 3 条 · 含旧周期 2 条";
  }

  function renderDock() {
    const current = find(state.currentId);
    dockReview.hidden = state.mode !== "pending";
    dockRespond.hidden = state.mode !== "submitted";
    dockBack.hidden = state.mode !== "closed";

    if (state.mode === "pending") {
      const visible = rows.filter((row) => !row.hidden).length;
      const remaining = pendingTotal();
      dockScope.textContent = `本周期待回应 ${pendingPeriod()} 条 · 共 ${remaining} 条`;
      dockHint.textContent =
        visible === 0 && remaining > 0 ? `其余 ${remaining} 条未在原型中展示` : "回应后提交会关闭";
      dockReview.disabled = visible === 0;
      dockReview.textContent =
        visible === 0 ? (remaining === 0 ? "已全部回应" : "示例已回应完") : "回应最新一条";
      return;
    }

    if (state.mode === "submitted") {
      dockScope.textContent = `${current.name} · 已提交`;
      dockHint.textContent = "回应后本条提交会关闭";
      dockRespond.textContent = `回应${current.name}`;
      return;
    }

    dockScope.textContent = `${current.name} · 回应已完成`;
    dockHint.textContent = "本条提交已关闭";
    dockBack.textContent = "返回待回应";
  }

  function renderDetail() {
    const current = find(state.currentId);
    const closed = state.mode === "closed";

    detailAvatar.textContent = current.name.slice(0, 1);
    detailName.textContent = current.name;
    detailDate.textContent = `${fmt(current.createdAt)} · ${periodNote(current)}`;
    detailContent.textContent = current.content;
    detailStatus.textContent = closed ? "已关闭" : "已提交";
    detailStatus.className = `status-pill ${closed ? "is-closed" : "is-submitted"}`;

    detailMedia.hidden = !current.media;
    if (current.media) {
      detailPhoto.className = `photo-img photo-img--${current.media}`;
    }

    waitNote.hidden = closed;
    responseBlock.hidden = !closed;
    closedNote.hidden = !closed;

    if (closed && current.response) {
      responseTime.textContent = fmt(current.response.createdAt);
      responseSticker.innerHTML = responseGlyph(current.response);
      responseStickerLabel.textContent = responseLabel(current.response);
      responseKind.textContent = RITUAL_LABELS[current.response.ritual] || "回应";
      responseComment.textContent = current.response.content || "";
      responseComment.hidden = !current.response.content;
    }

    const supplementsList = closed ? current.supplements : [];
    supplements.hidden = supplementsList.length === 0;
    supplementCount.textContent = `补充回应 ${supplementsList.length} 条`;
    supplementList.innerHTML = supplementsList
      .map(
        (item) => `<li class="supplement-item">
          <span class="sticker-badge sticker-badge--sm" aria-hidden="true">${responseGlyph(item)}</span>
          <span class="supplement-copy">
            <span class="supplement-text">${escapeHtml(item.content || responseLabel(item))}</span>
            <span class="supplement-time">${fmt(item.createdAt)}</span>
          </span>
        </li>`
      )
      .join("");

    publicFlag.hidden = !current.requested;
    publicFlag.textContent =
      current.publicStatus === "approved"
        ? "已公开"
        : current.publicStatus === "revoked"
          ? "未公开"
          : "申请公开";
  }

  function setMode(mode, options = {}) {
    state.mode = mode;
    app.dataset.state = mode;
    panelPending.hidden = mode !== "pending";
    panelDetail.hidden = mode === "pending";
    successStrip.hidden = !options.justResponded;

    // 列表数据在详情态也同步更新，回应后返回列表不会看到旧计数。
    renderPending();
    if (mode !== "pending") renderDetail();
    renderDock();

    if (main) main.scrollTop = 0;
  }

  function openDetail(id) {
    if (!find(id)) return;
    state.currentId = id;
    setMode("submitted");
  }

  function resetSheet() {
    selectedSticker = "";
    stickerOpts.forEach((option) => {
      option.setAttribute("aria-pressed", "false");
    });
    responseNote.value = "";
    sheetConfirm.disabled = true;
  }

  function restoreDraft(draft) {
    selectedSticker = draft.sticker;
    stickerOpts.forEach((option) => {
      option.setAttribute("aria-pressed", String(option.dataset.sticker === selectedSticker));
    });
    responseNote.value = draft.note;
    sheetConfirm.disabled = !selectedSticker;
  }

  function captureDraft() {
    state.sheetDraft = {
      checkinId: state.currentId,
      sticker: selectedSticker,
      note: responseNote.value
    };
  }

  function openSheet(opener) {
    if (state.mode !== "submitted") return;
    const current = find(state.currentId);
    state.opener = opener || dockRespond;
    sheetTitle.textContent = `回应${current.name}`;
    if (state.sheetDraft && state.sheetDraft.checkinId !== current.id) {
      state.sheetDraft = null;
    }
    const draft = state.sheetDraft;
    resetSheet();
    if (draft) restoreDraft(draft);
    sheetLayer.hidden = false;
    sheetClose.focus({ preventScroll: true });
  }

  function closeSheet(returnFocus, { discardDraft = false } = {}) {
    if (discardDraft) state.sheetDraft = null;
    else if (!sheetLayer.hidden) captureDraft();
    sheetLayer.hidden = true;
    if (returnFocus && state.opener) {
      state.opener.focus({ preventScroll: true });
    }
  }

  function submitResponse() {
    if (sheetConfirm.disabled || state.mode !== "submitted") return;
    const current = find(state.currentId);
    current.response = {
      ritual: "sticker",
      stickerKey: selectedSticker,
      content: responseNote.value.trim(),
      createdAt: "2026-11-20T21:02:00+08:00"
    };
    state.responded.add(current.id);
    closeSheet(false, { discardDraft: true });
    setMode("closed", { justResponded: true });
    dockBack.focus({ preventScroll: true });
  }

  rows.forEach((row) => {
    row.addEventListener("click", () => openDetail(Number(row.dataset.checkin)));
  });

  $("back-to-list").addEventListener("click", () => {
    setMode("pending");
    dockReview.focus({ preventScroll: true });
  });

  dockReview.addEventListener("click", () => {
    const next = firstPending();
    if (next) openDetail(next.id);
  });

  dockRespond.addEventListener("click", () => openSheet(dockRespond));

  dockBack.addEventListener("click", () => {
    setMode("pending");
    dockReview.focus({ preventScroll: true });
  });

  stickerOpts.forEach((option) => {
    option.addEventListener("click", () => {
      selectedSticker = option.dataset.sticker;
      stickerOpts.forEach((item) => {
        item.setAttribute("aria-pressed", String(item === option));
      });
      sheetConfirm.disabled = !selectedSticker;
    });
  });

  sheetConfirm.addEventListener("click", submitResponse);
  sheetClose.addEventListener("click", () => closeSheet(true));
  sheetBackdrop.addEventListener("click", () => closeSheet(true));
  function sheetFocusables() {
    return Array.from(
      document.querySelectorAll(".respond-sheet button, .respond-sheet textarea")
    ).filter((el) => !el.disabled && el.offsetParent !== null);
  }

  document.addEventListener("keydown", (event) => {
    if (sheetLayer.hidden) return;
    if (event.key === "Escape") {
      closeSheet(true);
      return;
    }
    if (event.key !== "Tab") return;

    const items = sheetFocusables();
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;

    if (!sheetLayer.contains(active)) {
      event.preventDefault();
      first.focus({ preventScroll: true });
      return;
    }
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus({ preventScroll: true });
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
  });

  $("view-responded").addEventListener("click", () => {
    toast("查看已回应（原型不跳转）");
  });

  $("back").addEventListener("click", () => {
    toast("返回上一页（原型不跳转）");
  });

  $("more").addEventListener("click", () => {
    toast("更多操作（原型未展开）");
  });

  publicFlag.addEventListener("click", () => {
    toast("公开审核（原型未展开）");
  });

  const params = new URLSearchParams(window.location.search);
  const requestedState = params.get("state");
  const requestedId = Number(params.get("checkin"));

  if (requestedState === "closed") {
    const requested = requestedId ? find(requestedId) : null;
    state.currentId = requested && requested.response ? requested.id : firstResponded().id;
    setMode("closed");
  } else if (requestedState === "submitted") {
    const requested = requestedId ? find(requestedId) : null;
    state.currentId = requested && !requested.response ? requested.id : firstPending().id;
    setMode("submitted");
  } else {
    setMode("pending");
  }
})();
