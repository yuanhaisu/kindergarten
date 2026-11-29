(() => {
  "use strict";

  const params = new URLSearchParams(window.location.search);
  const records = window.LEAVE_RECORDS || {};
  // demo_state 的键必须和 08 卡片的 record id 一致；直接打开时默认 fever。
  const recordKey = params.get("record") || "fever";
  const record = records[recordKey] || records.fever || null;
  const STATUSES = ["pending", "approved", "rejected", "cancelled"];
  const requestedStatus = params.get("status");
  const cancelledByState = params.get("state") === "cancelled";
  // 显式 state=cancelled 的评审深链优先级最高；其余情况 demo_state 覆盖
  // 卡片 URL 上的旧 status（08 撤回后卡片仍可能带 status=approved）。
  const storedStatus = window.DemoState
    ? window.DemoState.get("leave." + recordKey + ".status")
    : null;
  let currentStatus = cancelledByState
    ? "cancelled"
    : STATUSES.includes(storedStatus)
      ? storedStatus
      : STATUSES.includes(requestedStatus)
        ? requestedStatus
        : record
          ? record.status
          : "pending";

  const STATUS_COPY = {
    pending: {
      label: "待审批",
      desc: "已提交 2 小时，等待老师审批。",
      reviewTitle: "等待李老师审批",
      reviewMeta: "已等待 2 小时，通常 4 小时内回复",
    },
    approved: {
      label: "已同意",
      desc: "老师已同意这次请假。",
      reviewTitle: "李老师已同意",
      reviewMeta: "审批完成",
    },
    rejected: {
      label: "已拒绝",
      desc: "老师未通过这次请假。",
      reviewTitle: "李老师未通过",
      reviewMeta: "审批完成",
    },
    cancelled: {
      label: "已取消",
      desc: "你已撤回这次请假，如需请假请重新提交。",
      reviewTitle: "申请已取消",
      reviewMeta: "你已撤回这次请假，可重新提交",
    },
  };

  const STATUS_ICONS = {
    pending:
      '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.25" /><path d="M12 7.6v4.9l3.1 1.8" /></svg>',
    approved:
      '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.25" /><path d="m8.3 12.1 2.5 2.5 5-5.2" /></svg>',
    rejected:
      '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.25" /><path d="m9.3 9.3 5.4 5.4M14.7 9.3l-5.4 5.4" /></svg>',
    cancelled:
      '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.25" /><path d="M8.2 12h7.6" /></svg>',
  };

  const main = document.querySelector(".mp-main");
  const trigger = document.getElementById("withdraw-trigger");
  const layer = document.getElementById("withdraw-sheet");
  const sheet = layer ? layer.querySelector(".sheet") : null;
  const safeButton = layer ? layer.querySelector(".sheet-safe") : null;
  const confirmButton = document.getElementById("withdraw-confirm");
  const resubmitSection = document.getElementById("resubmit-section");
  const resubmitButton = document.getElementById("resubmit-leave");
  const toast = document.getElementById("toast");
  const backButton = document.querySelector('[data-od-id="back-button"]');
  const recordTitle = document.getElementById("leave-record-title");
  const statusCard = document.querySelector(".status-card");
  const statusOverline = document.querySelector(".status-card__overline");
  const statusTitle = document.getElementById("leave-status");
  const statusDesc = document.querySelector(".status-card__desc");
  const statusIcon = document.querySelector(".status-icon");
  const submittedMeta = document.querySelector('[data-od-id="timeline-submitted"] .timeline-meta');
  const reviewItem = document.querySelector('[data-od-id="timeline-teacher-review"]');
  const reviewTitle = reviewItem ? reviewItem.querySelector(".timeline-title") : null;
  const reviewMeta = reviewItem ? reviewItem.querySelector(".timeline-meta") : null;
  const infoType = document.querySelector('[data-od-id="leave-info-type"] .info-value');
  const infoStart = document.querySelector('[data-od-id="leave-info-start"] .info-value');
  const infoEnd = document.querySelector('[data-od-id="leave-info-end"] .info-value');
  const infoDays = document.querySelector('[data-od-id="leave-info-days"] .info-value');
  const reasonCopy = document.querySelector(".reason-copy");
  const receiptCard = document.querySelector(".receipt-card");
  const receiptCount = document.querySelector(".receipt-count");
  const withdrawSection = document.querySelector(".withdraw-section");

  if (!main || !trigger || !layer || !sheet || !safeButton || !confirmButton || !toast) {
    return;
  }

  let lastFocused = null;
  let focusTimer = 0;
  let toastTimer = 0;

  const isOpen = () => layer.classList.contains("is-open");

  function focusWithoutScroll(element) {
    if (element instanceof HTMLElement) {
      element.focus({ preventScroll: true });
    }
  }

  function getFocusableElements() {
    return Array.from(
      sheet.querySelectorAll(
        "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])"
      )
    ).filter((element) => element.getClientRects().length > 0);
  }

  function openSheet() {
    if (isOpen()) {
      return;
    }

    lastFocused = document.activeElement instanceof HTMLElement ? document.activeElement : trigger;
    window.clearTimeout(focusTimer);

    layer.classList.add("is-open");
    layer.setAttribute("aria-hidden", "false");
    trigger.setAttribute("aria-expanded", "true");
    main.classList.add("is-sheet-open");

    focusTimer = window.setTimeout(() => {
      if (isOpen()) {
        focusWithoutScroll(safeButton);
      }
    }, 30);
  }

  function closeSheet({ restoreFocus = true } = {}) {
    if (!isOpen()) {
      return;
    }

    window.clearTimeout(focusTimer);
    layer.classList.remove("is-open");
    layer.setAttribute("aria-hidden", "true");
    trigger.setAttribute("aria-expanded", "false");
    main.classList.remove("is-sheet-open");

    if (restoreFocus) {
      focusWithoutScroll(lastFocused || trigger);
    }
  }

  function showToast(message) {
    window.clearTimeout(toastTimer);
    toast.textContent = message;
    toast.classList.add("is-visible");

    toastTimer = window.setTimeout(() => {
      toast.classList.remove("is-visible");
    }, 2000);
  }

  function renderDate(element, date) {
    if (!element || !date) {
      return;
    }
    element.innerHTML =
      '<time datetime="' + date.iso + '">' + date.label + '</time> ' +
      '<span class="info-weekday">' + date.weekday + "</span>";
  }

  function renderRecord() {
    if (!record) {
      return;
    }

    if (params.get("record")) {
      document.title = record.title + " · 请假详情";
    }
    if (recordTitle) recordTitle.textContent = record.title;
    if (statusOverline) statusOverline.textContent = record.overline;
    if (infoType) infoType.textContent = record.type;
    renderDate(infoStart, record.start);
    renderDate(infoEnd, record.end);
    if (infoDays) infoDays.textContent = record.daysLabel;
    if (reasonCopy) reasonCopy.innerHTML = record.reasonHtml;
    if (submittedMeta) submittedMeta.textContent = record.submitted + " · " + record.submitter;
    if (receiptCard) receiptCard.hidden = record.receipts < 1;
    if (receiptCount) receiptCount.textContent = record.receipts + " 张";
  }

  function applyStatus(status) {
    const copy = STATUS_COPY[status] || STATUS_COPY.pending;
    const isCancelled = status === "cancelled";
    currentStatus = status;

    if (statusTitle) statusTitle.textContent = copy.label;
    if (statusDesc) statusDesc.textContent = copy.desc;
    if (statusCard) statusCard.dataset.status = status;
    if (statusIcon) statusIcon.innerHTML = STATUS_ICONS[status] || STATUS_ICONS.pending;

    if (withdrawSection) withdrawSection.hidden = isCancelled || status !== "pending";
    if (resubmitSection) resubmitSection.hidden = !isCancelled;

    // 撤回后审批进度保留为历史，但不能再出现「等待审批」或橙色等待态。
    if (reviewItem) {
      reviewItem.classList.toggle("is-done", status !== "pending");
      reviewItem.classList.toggle("is-waiting", status === "pending");
      if (reviewTitle && copy.reviewTitle) reviewTitle.textContent = copy.reviewTitle;
      if (reviewMeta && copy.reviewMeta) reviewMeta.textContent = copy.reviewMeta;
    }
  }

  trigger.addEventListener("click", openSheet);

  layer.querySelectorAll("[data-sheet-close]").forEach((element) => {
    element.addEventListener("click", () => closeSheet());
  });

  confirmButton.addEventListener("click", () => {
    // Contract 03-leave: withdrawal immediately becomes status=3 (已取消).
    closeSheet({ restoreFocus: false });
    applyStatus("cancelled");
    if (window.DemoState) {
      const nextState = {};
      nextState["leave." + recordKey + ".status"] = "cancelled";
      window.DemoState.commit(nextState);
    }
    showToast("请假已取消");
    focusWithoutScroll(resubmitButton);
  });

  document.addEventListener("keydown", (event) => {
    if (!isOpen()) {
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      closeSheet();
      return;
    }

    if (event.key !== "Tab") {
      return;
    }

    const focusable = getFocusableElements();
    if (!focusable.length) {
      event.preventDefault();
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    if (!sheet.contains(document.activeElement)) {
      event.preventDefault();
      focusWithoutScroll(first);
      return;
    }

    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      focusWithoutScroll(last);
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      focusWithoutScroll(first);
    }
  });

  if (resubmitButton) {
    resubmitButton.addEventListener("click", () => {
      const reasonText = reasonCopy
        ? reasonCopy.innerText.replace(/\s+/g, " ").trim()
        : record
          ? record.reasonText
          : "";
      const query = new URLSearchParams({
        from: "10",
        type: record ? record.typeCode : "sick",
        start: record ? record.start.iso : "2026-11-13",
        end: record ? record.end.iso : "2026-11-13",
        reason: reasonText,
      });
      window.location.href = "../09-leave-create/index.html?" + query.toString();
    });
  }

  if (backButton) {
    backButton.addEventListener("click", () => {
      const target = "../08-leave-index/index.html";
      window.location.href = window.DemoState ? window.DemoState.href(target) : target;
    });
  }

  renderRecord();
  applyStatus(currentStatus);

  window.addEventListener(
    "pagehide",
    () => {
      window.clearTimeout(focusTimer);
      window.clearTimeout(toastTimer);
    },
    { once: true }
  );
})();
