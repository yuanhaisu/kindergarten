/* 08a 通知详情 — 单条通知的全量信息 + 按状态的动作。
   数据来自 _shared/notice-mock.js，与 03 / 08 / 08b 共用同一组 id。
   v1：已发布只看分享阻塞说明与回执；草稿/定时仅编辑；存量已撤回只读看回执。 */
(function () {
  "use strict";

  const app = document.querySelector(".mp-app");
  const mock = window.NoticeMock;
  /* 演示时钟与 02/08/09/10/10a 共用 _shared/teacher-fixtures.js。 */
  const fixtures = window.TeacherFixtures;
  if (fixtures) fixtures.applyClock(app);
  else console.error("08a-notice-detail: 缺少 _shared/teacher-fixtures.js");
  const params = new URLSearchParams(window.location.search);
  const initialState = params.get("state") || "default";
  const requestedId = Number(params.get("id"));
  const id = mock.DETAILS[requestedId] ? requestedId : 202;

  const detail = mock.DETAILS[id];
  const summary = mock.NOTICES.find((item) => item.id === id);
  const needConfirm = Boolean(summary && summary.need_confirm) || Boolean(detail.need_confirm);

  const STATUS_LABEL = { 0: "草稿", 1: "定时待发", 2: "已发布", 3: "已撤回" };
  const STATUS_CLASS = { 0: "draft", 1: "scheduled", 2: "published", 3: "revoked" };

  // 207（发送失败）只有详情没有列表行，状态从详情里取。
  let status = summary ? summary.status : detail.status != null ? detail.status : 2;
  let scheduledAt = detail.scheduled_at;
  let pageState = initialState;
  let errored = initialState === "error";

  const els = {
    headSub: document.getElementById("head-sub"),
    error: document.getElementById("error-block"),
    retry: document.getElementById("retry"),
    body: document.getElementById("detail-body"),
    cat: document.getElementById("cat-tag"),
    pill: document.getElementById("status-pill"),
    title: document.getElementById("detail-title"),
    meta: document.getElementById("detail-meta"),
    content: document.getElementById("detail-content"),
    attachBlock: document.getElementById("attach-block"),
    attachTitle: document.getElementById("attach-title"),
    attachList: document.getElementById("attach-list"),
    stats: document.getElementById("stats-card"),
    statsFlag: document.getElementById("stats-flag"),
    statRead: document.getElementById("stat-read"),
    statUnread: document.getElementById("stat-unread"),
    statConfirmedWrap: document.getElementById("stat-confirmed-wrap"),
    statConfirmed: document.getElementById("stat-confirmed"),
    progress: document.getElementById("progress"),
    progressFill: document.getElementById("progress-fill"),
    rate: document.getElementById("rate-text"),
    note: document.getElementById("detail-note"),
    dock: document.getElementById("dock"),
    dockScope: document.getElementById("dock-scope"),
    secondary: document.getElementById("secondary"),
    primary: document.getElementById("primary"),
    statsTruth: document.getElementById("stats-truth"),
    attachLayer: document.getElementById("attach-layer"),
    attachScrim: document.getElementById("attach-scrim"),
    attachClose: document.getElementById("attach-close"),
    attachPreview: document.getElementById("attach-preview"),
    attachName: document.getElementById("attach-name"),
    attachSize: document.getElementById("attach-size"),
    shareLayer: document.getElementById("share-layer"),
    shareBackdrop: document.getElementById("share-backdrop"),
    shareClose: document.getElementById("share-close"),
    shareCard: document.getElementById("share-card"),
    shareTag: document.getElementById("share-tag"),
    shareClass: document.getElementById("share-class"),
    shareTitle: document.getElementById("share-title"),
    shareExcerpt: document.getElementById("share-excerpt"),
    shareTime: document.getElementById("share-time"),
    shareRequirement: document.getElementById("share-requirement"),
    shareFooter: document.getElementById("share-footer"),
    shareBlocked: document.getElementById("share-blocked"),
    shareDismiss: document.getElementById("share-dismiss"),
  };

  function formatDateTime(value) {
    if (!value) return "";
    const date = new Date(value);
    return `${date.getMonth() + 1}月${date.getDate()}日 ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  }

  function formatSize(bytes) {
    if (!bytes) return "";
    return bytes >= 1024 * 1024
      ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
      : `${Math.round(bytes / 1024)} KB`;
  }

  function metaLine() {
    const who = detail.creator ? detail.creator.nickname : "王老师";
    const classes = summary ? summary.class_names.join("、") : "小一班";
    if (status === 1) {
      return `${classes} · ${who} · ${formatDateTime(scheduledAt)} 定时发送`;
    }
    if (status === 0) {
      return `${classes} · ${who} · ${formatDateTime(detail.created_at)} 创建`;
    }
    if (status === 3) {
      return `${classes} · ${who} · ${formatDateTime(detail.published_at)} 发布 · ${formatDateTime(detail.revoked_at)} 撤回`;
    }
    return `${classes} · ${who} · ${formatDateTime(detail.published_at)} 发布`;
  }

  function noteText() {
    if (status === 0) return "草稿仅自己可见。发布后开始统计已读，家长打开小程序可见。";
    if (status === 1) {
      return `定时通知：${formatDateTime(scheduledAt)} 自动发送。发送前仍可编辑，发送后开始统计已读。`;
    }
    if (status === 3) return "已撤回：家长端已不可见，以上为撤回前数据。";
    return "";
  }

  function renderAttachments() {
    const attachments = detail.attachments || [];
    els.attachBlock.hidden = attachments.length === 0;
    if (!attachments.length) return;
    els.attachTitle.textContent = `附件（${attachments.length}）`;
    els.attachList.innerHTML = "";
    attachments.forEach((file) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "attach-row";
      row.dataset.attachId = String(file.id);
      row.innerHTML = `
        <span class="attach-thumb photo-img photo-img--sage"><span class="attach-sample">图</span></span>
        <span class="attach-copy">
          <span class="attach-name">${file.file_name}</span>
          <span class="attach-size">${formatSize(file.file_size)}</span>
        </span>
        <span class="open-link" aria-hidden="true">查看</span>`;
      row.addEventListener("click", () => openAttachment(file));
      els.attachList.appendChild(row);
    });
  }

  function renderStats() {
    const showStats = (status === 2 || status === 3) && detail.read_stats;
    els.stats.hidden = !showStats;
    els.statsTruth.hidden = !showStats;
    if (!showStats) return;
    const stats = detail.read_stats;
    els.statRead.textContent = String(stats.read_count);
    els.statUnread.textContent = String(stats.unread_count);
    els.statConfirmed.textContent = String(stats.confirmed_count);
    els.statConfirmedWrap.hidden = !needConfirm;
    els.statsFlag.hidden = status !== 3;
    const percent = Number(stats.read_rate.replace("%", "")) || 0;
    els.progress.setAttribute("aria-valuenow", String(percent));
    els.progressFill.style.width = `${percent}%`;
    els.rate.textContent = `已读 ${stats.read_count}/${stats.total_count} · ${stats.read_rate}`;
  }

  function renderDock() {
    els.dock.hidden = errored;
    if (els.dock.hidden) return;
    els.secondary.hidden = status !== 2 && status !== 3;
    if (status === 0) {
      els.dockScope.textContent = "草稿 · 仅自己可见";
      els.primary.textContent = "编辑";
    } else if (status === 1) {
      els.dockScope.textContent = `定时待发 · ${formatDateTime(scheduledAt)}`;
      els.primary.textContent = "编辑定时";
    } else if (status === 2) {
      els.dockScope.textContent = "已发布 · 家长端可见";
      els.primary.textContent = "分享到班级群";
      els.secondary.textContent = "查看回执";
    } else {
      els.dockScope.textContent = "已撤回 · 家长端不可见";
      els.primary.textContent = "查看回执";
    }
  }

  function render() {
    const label = STATUS_LABEL[status];
    app.dataset.state = pageState;
    els.headSub.textContent = `${label} · 小一班`;
    els.pill.textContent = label;
    els.pill.className = `status-pill status-pill--${STATUS_CLASS[status]}`;
    els.cat.textContent = summary ? summary.category_label : "活动";
    els.title.textContent = detail.title;
    els.meta.textContent = metaLine();
    els.content.textContent = detail.content;
    const note = noteText();
    els.note.hidden = !note;
    els.note.textContent = note;
    renderAttachments();
    renderStats();
    renderDock();
    document.title = `养成星球 · 老师端 · ${detail.title}`;
  }

  function showError() {
    errored = true;
    pageState = "error";
    app.dataset.state = "error";
    els.error.hidden = false;
    els.body.hidden = true;
    els.dock.hidden = true;
  }

  /* ---------- attachment sheet ---------- */

  function openAttachment(file) {
    els.attachName.textContent = file.file_name;
    els.attachSize.textContent = formatSize(file.file_size);
    els.attachPreview.className = `attach-preview photo-img photo-img--${file.id % 2 ? "sage" : "gold"}`;
    els.attachLayer.hidden = false;
    requestAnimationFrame(() => els.attachLayer.classList.add("is-open"));
    els.attachClose.focus();
  }

  function closeAttachment() {
    els.attachLayer.classList.remove("is-open");
    els.attachLayer.hidden = true;
  }

  /* ---------- share card ---------- */

  function openShare() {
    if (status !== 2) return;
    const classes = summary ? summary.class_names.join("、") : "小一班";
    const flat = String(detail.content || "").replace(/\s+/g, " ").trim();
    els.shareTag.textContent = summary ? summary.category_label : "通知";
    els.shareClass.textContent = classes;
    els.shareTitle.textContent = detail.title;
    els.shareExcerpt.textContent = flat.length > 42 ? `${flat.slice(0, 42)}…` : flat;
    els.shareTime.textContent = `${formatDateTime(detail.published_at)} 发布`;
    els.shareRequirement.hidden = !needConfirm;
    els.shareFooter.textContent = `养成星球 · ${needConfirm ? "需确认收到" : "无需确认"}`;
    const classCount = summary ? summary.class_names.length : 1;
    els.shareBlocked.textContent = classCount > 1
      ? `本通知覆盖 ${classCount} 个班级。跨小程序分享尚未接入，暂不能分享到家长端。`
      : "跨小程序分享尚未接入，暂不能分享到家长端。";
    els.shareCard.setAttribute("aria-label", `分享卡片预览：${detail.title}`);
    pageState = "share";
    app.dataset.state = "share";
    els.shareLayer.hidden = false;
    requestAnimationFrame(() => els.shareLayer.classList.add("is-open"));
    els.shareClose.focus({ preventScroll: true });
  }

  function closeShare() {
    if (els.shareLayer.hidden) return;
    els.shareLayer.classList.remove("is-open");
    els.shareLayer.hidden = true;
    pageState = "default";
    app.dataset.state = "default";
    els.primary.focus({ preventScroll: true });
  }

  /* ---------- events ---------- */

  // 撤回 / 删除的结果跟着地址回列表，08 才能把这一条改成已撤回或移除。
  function backToList() {
    window.location.href = window.TeacherState
      ? window.TeacherState.href("../08-notice-index/index.html")
      : "../08-notice-index/index.html";
  }

  document.getElementById("back").addEventListener("click", () => {
    if (new URLSearchParams(window.location.search).get("from") === "gallery") {
      window.location.href = "../../index.html";
      return;
    }
    backToList();
  });

  els.retry.addEventListener("click", () => {
    errored = false;
    pageState = "default";
    els.error.hidden = true;
    els.body.hidden = false;
    render();
    window.TeacherDNA.toast("已重新加载");
  });

  els.primary.addEventListener("click", () => {
    if (status === 2) {
      openShare();
      return;
    }
    if (status === 3) {
      window.location.href = `../08b-notice-receipts/index.html?id=${id}&tab=unread`;
      return;
    }
    window.location.href = `../03-notice-create/index.html?id=${id}&state=edit`;
  });

  els.secondary.addEventListener("click", () => {
    if (status === 2 || status === 3) {
      window.location.href = `../08b-notice-receipts/index.html?id=${id}&tab=unread`;
    }
  });

  els.attachClose.addEventListener("click", closeAttachment);
  els.attachScrim.addEventListener("click", closeAttachment);

  els.shareClose.addEventListener("click", closeShare);
  els.shareBackdrop.addEventListener("click", closeShare);
  els.shareDismiss.addEventListener("click", closeShare);

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!els.shareLayer.hidden) {
      closeShare();
      return;
    }
    if (!els.attachLayer.hidden) {
      closeAttachment();
      return;
    }
  });

  /* ---------- boot ---------- */

  if (initialState === "error") {
    showError();
    return;
  }

  /* 从 08 列表重新点进来时，mock 仍是「已发布」；撤回 / 删除写在
     teacher_state 里，加载时先还原，避免详情页把撤回状态又显示成可编辑。 */
  const carriedStatus = window.TeacherState
    ? window.TeacherState.get(`notice.${id}.status`)
    : null;
  if (carriedStatus === "revoked" && status !== 3) {
    status = 3;
    detail.revoked_at = detail.revoked_at || "2026-11-21T10:20:00+08:00";
  }

  render();

  if (initialState === "share") openShare();
  else if (initialState === "attachment" && detail.attachments && detail.attachments.length) {
    openAttachment(detail.attachments[0]);
  }
})();
