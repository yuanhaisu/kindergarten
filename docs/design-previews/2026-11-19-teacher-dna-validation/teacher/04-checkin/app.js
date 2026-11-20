(function () {
  "use strict";

  const app = document.querySelector(".mp-app");
  const main = document.getElementById("main");
  const rosterEl = document.getElementById("roster");
  const emptyEl = document.getElementById("roster-empty");
  const emptyText = document.getElementById("empty-text");
  const checkedEl = document.getElementById("checked-count");
  const totalEl = document.getElementById("total-count");
  const abnormalEl = document.getElementById("abnormal-count");
  const progressTrack = document.getElementById("progress-track");
  const progressFill = document.getElementById("progress-fill");
  const markAllBtn = document.getElementById("mark-all");
  const resetBtn = document.getElementById("reset");
  const bulkRow = document.getElementById("bulk-row");
  const submitBtn = document.getElementById("submit");
  const dockSummary = document.getElementById("dock-summary");
  const dockHint = document.getElementById("dock-hint");
  const dockActions = document.getElementById("dock-actions");
  const viewAbnormalBtn = document.getElementById("view-abnormal");
  const againBtn = document.getElementById("again");
  const successStrip = document.getElementById("success-strip");
  const successText = document.getElementById("success-text");
  const filterChips = Array.from(document.querySelectorAll(".roster-filter .chip"));
  const sheetLayer = document.getElementById("sheet-layer");
  const sheetBackdrop = document.getElementById("sheet-backdrop");
  const sheetTitle = document.getElementById("sheet-title");
  const sheetClose = document.getElementById("sheet-close");
  const sheetNormal = document.getElementById("sheet-normal");
  const sheetGroups = document.getElementById("reason-groups");
  const sheetNote = document.getElementById("sheet-note");
  const sheetConfirm = document.getElementById("sheet-confirm");

  // 与 server/internal/domain/health_check.go 的取值对齐：0 正常，1/2 为该部位的异常表现。
  // 手部/口腔/皮肤的 3=其他异常 暂不出 chip，和生产页 checkin.vue 当前三态一致。
  const REASON_PARTS = [
    { part: "throat", label: "喉咙", items: [{ value: 1, label: "发红" }, { value: 2, label: "红肿" }] },
    { part: "hand", label: "手部", items: [{ value: 1, label: "红疹" }, { value: 2, label: "疱疹" }] },
    { part: "mouth", label: "口腔", items: [{ value: 1, label: "溃疡" }, { value: 2, label: "疱疹" }] },
    { part: "eye", label: "眼睛", items: [{ value: 1, label: "发红" }, { value: 2, label: "分泌物" }] },
    { part: "skin", label: "皮肤", items: [{ value: 1, label: "红疹" }, { value: 2, label: "水疱" }] }
  ];
  const PART_ORDER = REASON_PARTS.map((group) => group.part);

  const NAMES = [
    "乐乐", "朵朵", "果果", "糖糖", "淘淘", "安安", "小宇",
    "辰辰", "悦悦", "米粒", "小满", "多多", "悠悠", "暖暖",
    "小北", "皮皮", "笑笑", "一诺", "子墨", "依米", "可乐",
    "小禾", "阿宝", "圆圆", "可心", "小鹿", "凡凡", "小雅"
  ];
  const DEFAULT_ABNORMAL = {
    "果果": [["throat", 1]],
    "淘淘": [["hand", 1], ["skin", 1]]
  };
  const DEFAULT_PENDING = new Set(["糖糖", "小宇", "米粒", "小满", "小北", "可乐", "可心", "小鹿"]);

  const roster = NAMES.map((name) => ({ name, status: "unchecked", reasons: [], note: "" }));
  const indexByName = new Map(roster.map((child, index) => [child.name, index]));

  let filter = "all";
  let submitted = false;
  let activeIndex = -1;
  let selectedKeys = new Set();
  let messageTimer = null;
  let closeTimer = null;
  let lastTrigger = null;

  const CHECK_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.2 4.2L19 7"/></svg>';

  function toast(message) {
    let el = document.getElementById("demo-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "demo-toast";
      el.className = "demo-toast";
      el.setAttribute("role", "status");
      app.appendChild(el);
    }
    el.textContent = message;
    el.classList.add("is-on");
    clearTimeout(messageTimer);
    messageTimer = setTimeout(() => el.classList.remove("is-on"), 1800);
  }

  function counts() {
    const normal = roster.filter((child) => child.status === "normal").length;
    const abnormal = roster.filter((child) => child.status === "abnormal").length;
    return { total: roster.length, normal, abnormal, pending: roster.length - normal - abnormal };
  }

  function reasonLabel(part, value) {
    const group = REASON_PARTS.find((item) => item.part === part);
    const item = group && group.items.find((entry) => entry.value === value);
    return group && item ? group.label + item.label : "";
  }

  function childReasonLabels(child) {
    return child.reasons.map(([part, value]) => reasonLabel(part, value)).filter(Boolean);
  }

  function statusText(child) {
    if (child.status === "normal") return "正常";
    if (child.status === "abnormal") return "异常";
    return "未检";
  }

  function pillInner(child) {
    if (child.status === "normal") return CHECK_SVG + "正常";
    if (child.status === "abnormal") return '<i class="status-dot" aria-hidden="true"></i>异常';
    return "未检";
  }

  function cardHtml(child, index) {
    const labels = childReasonLabels(child);
    const reason = labels.length > 1 ? labels[0] + " +" + (labels.length - 1) : labels[0] || "";
    const pillClass = child.status === "normal" ? "normal" : child.status === "abnormal" ? "abnormal" : "idle";
    const aria = child.status === "abnormal" && labels.length
      ? child.name + "，异常：" + labels.join("、")
      : child.name + "，" + statusText(child);
    return (
      '<div class="child-cell is-' + child.status + '" data-index="' + index + '">' +
        '<button class="child-card" type="button" data-index="' + index + '" aria-label="' + aria + '">' +
          '<span class="child-top">' +
            '<span class="child-avatar" aria-hidden="true">' + child.name.slice(0, 1) + "</span>" +
            '<span class="child-name">' + child.name + "</span>" +
          "</span>" +
          '<span class="status-pill status-pill--' + pillClass + '">' + pillInner(child) + "</span>" +
          (child.status === "abnormal" && reason ? '<span class="child-reason">' + reason + "</span>" : "") +
        "</button>" +
        '<button class="exception-btn" type="button" data-exception="' + index + '" ' +
          'aria-label="' + (child.status === "abnormal" ? "修改" : "标记") + child.name + '的异常">异常</button>' +
      "</div>"
    );
  }

  function visibleChildren() {
    if (filter === "pending") return roster.filter((child) => child.status === "unchecked");
    if (filter === "abnormal") return roster.filter((child) => child.status === "abnormal");
    return roster;
  }

  function renderRoster() {
    const visible = visibleChildren();
    rosterEl.innerHTML = visible
      .map((child) => cardHtml(child, indexByName.get(child.name)))
      .join("");
    rosterEl.hidden = visible.length === 0;
    emptyEl.hidden = visible.length > 0;
    emptyText.textContent = filter === "pending" ? "没有未检的孩子" : "没有异常的孩子";
  }

  function syncFilterChips() {
    filterChips.forEach((chip) => {
      const on = chip.dataset.filter === filter;
      chip.classList.toggle("is-on", on);
      chip.setAttribute("aria-selected", String(on));
    });
  }

  function updateUI() {
    const now = counts();
    const checked = now.total - now.pending;

    checkedEl.textContent = String(checked);
    totalEl.textContent = String(now.total);
    abnormalEl.textContent = "异常 " + now.abnormal;
    abnormalEl.classList.toggle("is-hot", now.abnormal > 0);
    progressFill.style.width = (checked / now.total) * 100 + "%";
    progressTrack.setAttribute("aria-valuenow", String(checked));

    dockSummary.textContent = now.normal + " 正常 · " + now.abnormal + " 异常 · " + now.pending + " 未检";
    dockHint.textContent = submitted
      ? "已提交 · 刚刚"
      : now.pending > 0
        ? "还有 " + now.pending + " 人未检"
        : "全部已检完";

    submitBtn.disabled = now.pending > 0;
    submitBtn.hidden = submitted;
    dockActions.hidden = !submitted;
    markAllBtn.disabled = submitted || now.pending === 0;
    bulkRow.hidden = submitted;
    successStrip.hidden = !submitted;
  }

  function renderAll() {
    renderRoster();
    updateUI();
  }

  function clearRoster() {
    roster.forEach((child) => {
      child.status = "unchecked";
      child.reasons = [];
      child.note = "";
    });
  }

  function markDefaults(partial) {
    roster.forEach((child) => {
      const abnormal = DEFAULT_ABNORMAL[child.name];
      if (abnormal) {
        child.status = "abnormal";
        child.reasons = abnormal.map((entry) => entry.slice());
      } else if (partial && DEFAULT_PENDING.has(child.name)) {
        child.status = "unchecked";
      } else {
        child.status = "normal";
      }
    });
  }

  function setSubmittedCopy() {
    const abnormal = roster.filter((child) => child.status === "abnormal").length;
    successText.textContent =
      "已提交 · " + roster.length + " 人 · " + (abnormal > 0 ? abnormal + " 人异常" : "无异常");
  }

  function resetAll(message) {
    clearRoster();
    submitted = false;
    filter = "all";
    syncFilterChips();
    renderAll();
    if (main) main.scrollTop = 0;
    toast(message);
  }

  /* ---------- card interactions ---------- */

  function onCard(index) {
    if (submitted) {
      toast("已提交 · 点「再点一次」重新点名");
      return;
    }
    const child = roster[index];
    if (child.status === "abnormal") {
      openSheet(index, null);
      return;
    }
    child.status = child.status === "normal" ? "unchecked" : "normal";
    child.reasons = [];
    child.note = "";
    renderAll();
  }

  rosterEl.addEventListener("click", (event) => {
    const exceptionBtn = event.target.closest(".exception-btn");
    if (exceptionBtn) {
      openSheet(Number(exceptionBtn.dataset.exception), exceptionBtn);
      return;
    }
    const card = event.target.closest(".child-card");
    if (card) onCard(Number(card.dataset.index));
  });

  markAllBtn.addEventListener("click", () => {
    if (markAllBtn.disabled) return;
    const pending = roster.filter((child) => child.status === "unchecked");
    pending.forEach((child) => {
      child.status = "normal";
      child.reasons = [];
      child.note = "";
    });
    renderAll();
    toast("已标记 " + pending.length + " 人正常");
  });

  resetBtn.addEventListener("click", () => resetAll("已重置，可重新点名"));

  /* ---------- filter ---------- */

  filterChips.forEach((chip) => {
    chip.addEventListener("click", () => {
      filter = chip.dataset.filter;
      syncFilterChips();
      renderRoster();
    });
  });

  /* ---------- submit ---------- */

  submitBtn.addEventListener("click", () => {
    if (submitBtn.disabled || submitted) return;
    submitted = true;
    setSubmittedCopy();
    updateUI();
    if (main) main.scrollTop = 0;
  });

  viewAbnormalBtn.addEventListener("click", () => {
    const abnormal = roster.filter((child) => child.status === "abnormal").length;
    filter = "abnormal";
    syncFilterChips();
    renderRoster();
    if (main) main.scrollTop = 0;
    toast(abnormal > 0 ? "只看 " + abnormal + " 位异常" : "没有异常的孩子");
  });

  againBtn.addEventListener("click", () => resetAll("已重置，可重新点名"));

  /* ---------- reason sheet ---------- */

  function reasonOrder(entry) {
    return PART_ORDER.indexOf(entry[0]) * 10 + entry[1];
  }

  function updateSheetConfirm() {
    sheetConfirm.disabled = selectedKeys.size === 0;
  }

  function renderReasons() {
    sheetGroups.innerHTML = REASON_PARTS.map((group) => {
      const chips = group.items.map((item) => {
        const key = group.part + ":" + item.value;
        const on = selectedKeys.has(key);
        return (
          '<button class="chip' + (on ? " is-on" : "") + '" type="button" data-reason="' + key +
          '" aria-pressed="' + on + '">' + item.label + "</button>"
        );
      }).join("");
      return (
        '<div class="reason-row">' +
          '<span class="reason-part">' + group.label + "</span>" +
          '<div class="reason-chips" role="group" aria-label="' + group.label + '异常">' + chips + "</div>" +
        "</div>"
      );
    }).join("");
  }

  function openSheet(index, trigger) {
    if (submitted) {
      toast("已提交 · 点「再点一次」重新点名");
      return;
    }
    const child = roster[index];
    activeIndex = index;
    selectedKeys = new Set(child.reasons.map(([part, value]) => part + ":" + value));
    lastTrigger = trigger || null;
    sheetTitle.textContent = "标记异常 · " + child.name;
    sheetNormal.hidden = child.status !== "abnormal";
    sheetNote.value = child.note || "";
    renderReasons();
    updateSheetConfirm();
    clearTimeout(closeTimer);
    sheetLayer.hidden = false;
    requestAnimationFrame(() => {
      sheetLayer.classList.add("is-open");
      sheetClose.focus({ preventScroll: true });
    });
  }

  function closeSheet(restoreFocus) {
    if (sheetLayer.hidden) return;
    sheetLayer.classList.remove("is-open");
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => {
      sheetLayer.hidden = true;
      activeIndex = -1;
    }, 240);
    if (restoreFocus && lastTrigger && document.contains(lastTrigger)) {
      lastTrigger.focus({ preventScroll: true });
    }
    lastTrigger = null;
  }

  sheetGroups.addEventListener("click", (event) => {
    const chip = event.target.closest(".chip[data-reason]");
    if (!chip) return;
    const key = chip.dataset.reason;
    if (selectedKeys.has(key)) selectedKeys.delete(key);
    else selectedKeys.add(key);
    chip.classList.toggle("is-on", selectedKeys.has(key));
    chip.setAttribute("aria-pressed", String(selectedKeys.has(key)));
    updateSheetConfirm();
  });

  sheetConfirm.addEventListener("click", () => {
    if (sheetConfirm.disabled || activeIndex < 0) return;
    const child = roster[activeIndex];
    child.status = "abnormal";
    child.reasons = Array.from(selectedKeys)
      .map((key) => {
        const parts = key.split(":");
        return [parts[0], Number(parts[1])];
      })
      .sort((a, b) => reasonOrder(a) - reasonOrder(b));
    child.note = sheetNote.value.trim();
    const name = child.name;
    closeSheet(false);
    renderAll();
    toast(name + " 已标为异常");
  });

  sheetNormal.addEventListener("click", () => {
    if (activeIndex < 0) return;
    const child = roster[activeIndex];
    child.status = "normal";
    child.reasons = [];
    child.note = "";
    const name = child.name;
    closeSheet(false);
    renderAll();
    toast(name + " 已改为正常");
  });

  sheetClose.addEventListener("click", () => closeSheet(true));
  sheetBackdrop.addEventListener("click", () => closeSheet(true));

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !sheetLayer.hidden) {
      event.preventDefault();
      closeSheet(true);
    }
  });

  /* ---------- header ---------- */

  document.getElementById("back").addEventListener("click", () => {
    toast("返回上一页（原型不跳转）");
  });

  document.getElementById("more").addEventListener("click", () => {
    toast("更多操作（原型未展开）");
  });

  /* ---------- states ---------- */

  function applyState(name) {
    clearRoster();
    submitted = false;
    filter = "all";

    if (name === "normal") {
      roster.forEach((child) => {
        child.status = "normal";
      });
    } else if (name === "exceptions" || name === "submitted") {
      markDefaults(false);
      submitted = name === "submitted";
    } else {
      markDefaults(true);
    }

    if (submitted) setSubmittedCopy();
    app.dataset.state = name;
    syncFilterChips();
    renderAll();
    if (main) main.scrollTop = 0;
  }

  const params = new URLSearchParams(window.location.search);
  const initial = params.get("state");
  applyState(
    initial === "normal" || initial === "exceptions" || initial === "submitted" ? initial : "default"
  );
})();
