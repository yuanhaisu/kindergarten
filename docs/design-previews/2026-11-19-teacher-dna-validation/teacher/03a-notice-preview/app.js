/* 老师端 · 通知预览 — prototype behavior.
   Reads the query written by 03-notice-create. Deep links:
     ?state=preview | preview-scheduled | confirm | publish-error
            | published | published-scheduled
   The parent card is a static preview. Publishing has a submitting state and a
   retryable inline failure; success never promises a WeChat push, only that the
   notice is visible when the parent opens the mini program. */
(function () {
  "use strict";

  const app = document.querySelector(".mp-app");
  const main = document.getElementById("main");
  const back = document.getElementById("back");
  const pageTitle = document.getElementById("page-title");
  const headNote = document.getElementById("head-note");
  const previewBadge = document.querySelector(".preview-badge");
  const previewBody = document.getElementById("preview-body");
  const dock = document.getElementById("dock");
  const successCard = document.getElementById("success-card");

  const parentCat = document.getElementById("parent-cat");
  const parentScope = document.getElementById("parent-scope");
  const parentTitle = document.getElementById("parent-title");
  const parentByline = document.getElementById("parent-byline");
  const parentBody = document.getElementById("parent-body");
  const parentPhotos = document.getElementById("parent-photos");
  const parentConfirm = document.getElementById("parent-confirm");
  const parentConfirmSub = document.getElementById("parent-confirm-sub");
  const previewStatusNote = document.getElementById("preview-status-note");

  const dockScope = document.getElementById("dock-scope");
  const dockHint = document.getElementById("dock-hint");
  const publishBtn = document.getElementById("publish");
  const backEditBtn = document.getElementById("back-edit");

  const confirmLayer = document.getElementById("confirm-layer");
  const confirmScrim = document.getElementById("confirm-scrim");
  const confirmClose = document.getElementById("confirm-close");
  const confirmSheetTitle = document.getElementById("confirm-sheet-title");
  const confirmSub = document.getElementById("confirm-sub");
  const confirmScope = document.getElementById("confirm-scope");
  const confirmTime = document.getElementById("confirm-time");
  const confirmNeed = document.getElementById("confirm-need");
  const confirmAttach = document.getElementById("confirm-attach");
  const confirmCancel = document.getElementById("confirm-cancel");
  const confirmSubmit = document.getElementById("confirm-submit");
  const publishError = document.getElementById("publish-error");
  const publishRetry = document.getElementById("publish-retry");

  const successTitle = document.getElementById("success-title");
  const successCopy = document.getElementById("success-copy");
  const successMeta = document.getElementById("success-meta");
  const successNote = document.getElementById("success-note");
  const shareSuccess = document.getElementById("share-success");
  const shareHint = document.getElementById("share-hint");
  const viewNotice = document.getElementById("view-notice");
  const writeAnother = document.getElementById("write-another");

  const shareLayer = document.getElementById("share-layer");
  const shareBackdrop = document.getElementById("share-backdrop");
  const shareClose = document.getElementById("share-close");
  const shareCard = document.getElementById("share-card");
  const shareTag = document.getElementById("share-tag");
  const shareClass = document.getElementById("share-class");
  const shareTitle = document.getElementById("share-title");
  const shareExcerpt = document.getElementById("share-excerpt");
  const shareTime = document.getElementById("share-time");
  const shareRequirement = document.getElementById("share-requirement");
  const shareFooter = document.getElementById("share-footer");
  const shareMulti = document.getElementById("share-multi");
  const shareNative = document.getElementById("share-native");
  const shareSave = document.getElementById("share-save");

  const CATEGORY = {
    homework: "作业",
    bring: "带物",
    activity: "活动",
    health: "健康",
    other: "其他",
  };
  const CLASSES = {
    1: { name: "小一班", parents: 28 },
    2: { name: "小二班", parents: 24 },
  };
  const DATES = {
    0: { md: "11 月 21 日", week: "周六" },
    1: { md: "11 月 22 日", week: "周日" },
    2: { md: "11 月 23 日", week: "周一" },
  };

  const params = new URLSearchParams(window.location.search);
  const stateName = params.get("state") || "preview";
  const scheduled =
    stateName === "preview-scheduled" ||
    stateName === "published-scheduled" ||
    params.get("send") === "schedule";

  const data = {
    title: params.get("title") || "明天请带水壶",
    content:
      params.get("content") ||
      "明天户外活动时间较长，请给孩子带一个装满温水的水壶，贴上名字。",
    category: params.get("category") || "bring",
    needConfirm: params.get("need_confirm") === "1",
    classes: (params.get("classes") || "1,2")
      .split(",")
      .map((value) => Number(value))
      .filter((id) => CLASSES[id]),
    attachments: params.has("attachments")
      ? Math.max(0, Math.min(2, Number(params.get("attachments")) || 0))
      : 2,
    dateOffset:
      params.has("date") && [0, 1, 2].includes(Number(params.get("date")))
        ? Number(params.get("date"))
        : 1,
    time: /^\d{2}:\d{2}$/.test(params.get("time") || "") ? params.get("time") : "09:00",
  };
  if (!data.classes.length) data.classes = [1, 2];

  function parents() {
    if (data.classes.length === 2) return 41;
    return CLASSES[data.classes[0]].parents;
  }

  function classNames() {
    return data.classes.map((id) => CLASSES[id].name).join("、");
  }

  function scopeText() {
    return classNames() + " · " + parents() + " 位家长";
  }

  function scopeCountText() {
    return data.classes.length + " 个班 · " + parents() + " 位家长";
  }

  function dateTimeText() {
    const date = DATES[data.dateOffset];
    return date.md + " " + data.time;
  }

  function sendTimeText() {
    return scheduled ? dateTimeText() : "立即发送";
  }

  function attachmentText() {
    if (data.attachments === 0) return "无附件";
    return data.attachments + " 张图片";
  }

  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  function renderPreview() {
    parentCat.textContent = CATEGORY[data.category] || "通知";
    parentScope.textContent = scopeText();
    parentTitle.textContent = data.title;
    parentByline.textContent =
      "王老师 · " + (scheduled ? dateTimeText() : "11 月 21 日 10:20");

    const paragraphs = data.content
      .split(/\n+/)
      .map((text) => text.trim())
      .filter(Boolean);
    parentBody.innerHTML = paragraphs.map((text) => "<p>" + esc(text) + "</p>").join("");

    parentPhotos.hidden = data.attachments === 0;
    parentPhotos.classList.toggle("is-single", data.attachments === 1);
    Array.from(parentPhotos.children).forEach((item, index) => {
      item.hidden = index >= data.attachments;
    });

    parentConfirm.hidden = !data.needConfirm;
    parentConfirmSub.textContent = "家长端会看到「已确认收到」";
    previewStatusNote.textContent = scheduled
      ? "定时到点自动发送，发送后开始统计已读。"
      : "发布后开始统计已读。";

    dockScope.textContent = scheduled
      ? "将于 " + dateTimeText() + " 发送给 " + scopeCountText()
      : "发给 " + scopeCountText();
    dockHint.hidden = scheduled;
    dockHint.textContent = "立即发送";
    publishBtn.textContent = scheduled ? "确认定时" : "确认发布";
    headNote.textContent = scheduled ? "定时前可返回修改" : "核对后再发布";

    confirmSheetTitle.textContent = scheduled ? "确认定时" : "确认发布";
    confirmSub.textContent = scheduled
      ? "到点自动发送，发送前可继续编辑"
      : "发布后家长端立即可见";
    confirmScope.textContent = scopeText();
    confirmTime.textContent = sendTimeText();
    confirmNeed.textContent = data.needConfirm ? "需要确认" : "不需要确认";
    confirmAttach.textContent = attachmentText();
    confirmSubmit.textContent = scheduled ? "确认定时" : "确认发布";
    app.dataset.state = scheduled ? "preview-scheduled" : "preview";
  }

  function openConfirm() {
    confirmLayer.hidden = false;
    publishError.hidden = true;
    app.classList.add("is-sheet-open");
    app.dataset.state = "confirm";
    confirmClose.focus({ preventScroll: true });
  }

  function closeConfirm() {
    if (confirmLayer.hidden) return;
    if (submitting) return;
    confirmLayer.hidden = true;
    publishError.hidden = true;
    app.classList.remove("is-sheet-open");
    app.dataset.state = scheduled ? "preview-scheduled" : "preview";
    publishBtn.focus({ preventScroll: true });
  }

  function showSuccess() {
    app.dataset.state = scheduled ? "published-scheduled" : "published";
    previewBody.hidden = true;
    dock.hidden = true;
    successCard.hidden = false;
    back.hidden = true;
    previewBadge.hidden = true;
    pageTitle.textContent = "发送完成";
    headNote.textContent = scheduled ? "已排入定时" : "家长端已可见";

    successTitle.textContent = scheduled ? "已定时" : "已发布";
    // 不承诺微信推送：只说已发布到家长端 / 家长打开小程序可见。
    successCopy.textContent = scheduled
      ? dateTimeText() + " 发送给 " + scopeCountText()
      : "已发布到家长端";
    successMeta.textContent =
      (scheduled ? "到点自动发送" : "家长打开小程序可见") +
      " · " +
      (data.needConfirm ? "需要家长确认" : "不需要确认");
    successNote.textContent = scheduled
      ? "定时通知在发送前仍可在通知列表里编辑。"
      : "已发布通知只能撤回后重发，不能编辑。";

    // 立即发布才可分享；定时通知要等真正送出后再分享。
    shareSuccess.hidden = scheduled;
    shareHint.hidden = !scheduled;
    viewNotice.className = scheduled ? "btn btn--primary" : "btn btn--ghost";

    if (main) main.scrollTop = 0;
  }

  function openShare() {
    if (scheduled) return;
    const flat = data.content.replace(/\s+/g, " ").trim();
    shareTag.textContent = CATEGORY[data.category] || "通知";
    shareClass.textContent = classNames();
    shareTitle.textContent = data.title;
    shareExcerpt.textContent = flat.length > 42 ? `${flat.slice(0, 42)}…` : flat;
    shareTime.textContent = "11 月 21 日 10:20 发布";
    shareRequirement.hidden = !data.needConfirm;
    shareFooter.textContent = "养成星球 · " + classNames();
    const multi = data.classes.length >= 2;
    shareMulti.hidden = !multi;
    if (multi) {
      shareMulti.textContent =
        "本通知覆盖 " + data.classes.length + " 个班级群，请分别转发到对应班级群。";
    }
    shareCard.setAttribute("aria-label", "分享卡片预览：" + data.title);
    shareLayer.hidden = false;
    app.classList.add("is-sheet-open");
    app.dataset.state = "share";
    shareClose.focus({ preventScroll: true });
  }

  function closeShare() {
    if (shareLayer.hidden) return;
    shareLayer.hidden = true;
    app.classList.remove("is-sheet-open");
    app.dataset.state = scheduled ? "published-scheduled" : "published";
    shareSuccess.focus({ preventScroll: true });
  }

  function editorUrl() {
    const next = new URLSearchParams({
      state: scheduled ? "scheduled" : "ready",
      title: data.title,
      content: data.content,
      category: data.category,
      classes: data.classes.join(","),
      need_confirm: data.needConfirm ? "1" : "0",
      send: scheduled ? "schedule" : "now",
      attachments: String(data.attachments),
    });
    if (scheduled) {
      next.set("date", String(data.dateOffset));
      next.set("time", data.time);
    }
    return "../03-notice-create/index.html?" + next.toString();
  }

  back.addEventListener("click", () => {
    if (new URLSearchParams(window.location.search).get("from") === "gallery") {
      window.location.href = "../../index.html";
      return;
    }
    window.location.href = editorUrl();
  });

  backEditBtn.addEventListener("click", () => {
    window.location.href = editorUrl();
  });

  publishBtn.addEventListener("click", openConfirm);

  confirmClose.addEventListener("click", closeConfirm);
  confirmCancel.addEventListener("click", closeConfirm);
  confirmScrim.addEventListener("click", closeConfirm);

  let submitting = false;
  let failOnce = false;
  const SUBMIT_DELAY = 700;

  function setSubmitting(on) {
    submitting = on;
    confirmSubmit.disabled = on;
    confirmCancel.disabled = on;
    confirmClose.disabled = on;
    if (on) {
      confirmSubmit.setAttribute("aria-busy", "true");
      confirmSubmit.textContent = scheduled ? "定时中…" : "发布中…";
    } else {
      confirmSubmit.removeAttribute("aria-busy");
      confirmSubmit.textContent = scheduled ? "确认定时" : "确认发布";
    }
  }

  function submitNotice() {
    if (submitting || confirmLayer.hidden) return;
    publishError.hidden = true;
    setSubmitting(true);
    window.setTimeout(() => {
      setSubmitting(false);
      if (failOnce) {
        failOnce = false;
        publishError.hidden = false;
        app.dataset.state = "publish-error";
        return;
      }
      closeConfirm();
      showSuccess();
    }, SUBMIT_DELAY);
  }

  confirmSubmit.addEventListener("click", submitNotice);
  publishRetry.addEventListener("click", submitNotice);

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!shareLayer.hidden) {
      event.preventDefault();
      closeShare();
      return;
    }
    if (confirmLayer.hidden) return;
    event.preventDefault();
    closeConfirm();
  });

  shareSuccess.addEventListener("click", openShare);
  shareClose.addEventListener("click", closeShare);
  shareBackdrop.addEventListener("click", closeShare);
  shareNative.addEventListener("click", () => {
    window.TeacherDNA.toast("调起微信原生分享");
  });
  shareSave.addEventListener("click", () => {
    window.TeacherDNA.toast("已保存到相册");
  });

  viewNotice.addEventListener("click", () => {
    const noticeId = scheduled ? 205 : 202;
    window.location.href = `../08a-notice-detail/index.html?id=${noticeId}`;
  });

  writeAnother.addEventListener("click", () => {
    window.location.href = "../03-notice-create/index.html";
  });

  renderPreview();

  if (stateName === "published" || stateName === "published-scheduled" || stateName === "share-card") {
    showSuccess();
    if (stateName === "share-card") openShare();
  } else if (stateName === "confirm") {
    openConfirm();
  } else if (stateName === "publish-error") {
    openConfirm();
    publishError.hidden = false;
    app.dataset.state = "publish-error";
  }
  // 未知 state 不伪造新状态：renderPreview 已把页面留在预览。

  if (main) main.scrollTop = 0;
})();
