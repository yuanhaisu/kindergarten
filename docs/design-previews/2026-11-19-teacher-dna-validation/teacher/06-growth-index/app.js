(function () {
  "use strict";

  const app = document.querySelector(".mp-app");
  const main = document.getElementById("main");
  const list = document.getElementById("list");
  const summary = document.getElementById("list-summary");
  const headSub = document.getElementById("head-sub");
  const filterBar = document.getElementById("filter-bar");
  const dateChip = document.getElementById("filter-date");
  const dateChipLabel = document.getElementById("filter-date-label");
  const childChip = document.getElementById("filter-child");
  const childChipLabel = document.getElementById("filter-child-label");
  const clearFilters = document.getElementById("clear-filters");
  const expiredNote = document.getElementById("expired-note");
  const writeFab = document.getElementById("write-fab");
  const emptyState = document.getElementById("empty-state");
  const noresultState = document.getElementById("noresult-state");
  const noresultClear = document.getElementById("noresult-clear");
  const contactDirector = document.getElementById("contact-director");
  const back = document.getElementById("back");
  const scrim = document.getElementById("sheet-scrim");
  const dateSheet = document.getElementById("date-sheet");
  const childSheet = document.getElementById("child-sheet");
  const dateOptions = document.getElementById("date-options");
  const childOptions = document.getElementById("child-options");
  const toast = window.TeacherDNA.toast;

  const TODAY = "2026-11-20";

  // Full labels for group headers and sheet rows; short labels for filter chips.
  const DATE_META = {
    "2026-11-20": { full: "今天 · 11月20日 周五", short: "今天" },
    "2026-11-19": { full: "昨天 · 11月19日 周四", short: "昨天" },
    "2026-11-18": { full: "11月18日 周三", short: "11月18日" },
    "2026-11-17": { full: "11月17日 周二", short: "11月17日" },
    "2026-11-14": { full: "11月14日 周六", short: "11月14日" },
    "2026-11-13": { full: "11月13日 周五", short: "11月13日" }
  };

  // _shared/mock-data.json → class.students, ids 1–28.
  const STUDENTS = [
    "乐乐", "朵朵", "果果", "糖糖", "淘淘", "安安", "小宇", "辰辰",
    "悦悦", "米粒", "小满", "多多", "悠悠", "暖暖", "小北", "皮皮",
    "笑笑", "一诺", "子墨", "依米", "可乐", "小禾", "阿宝", "圆圆",
    "可心", "小鹿", "凡凡", "小雅"
  ];
  const STUDENT_NAME = new Map(STUDENTS.map((name, index) => [String(index + 1), name]));

  // Projection of _shared/mock-data.json → growth.logs. The list contract
  // (backend/api/api-teacher/06-growth.md) supplies date/content/
  // performance_tags/media_preview/likes_count/comments_count/
  // related_students_count/pending_suggestions_count/sync_to_feed/target_type/
  // creator/created_at. `photo` is only a placeholder variant; `child` is
  // prototype-only because the list payload carries no related-student names.
  const RECORDS = [
    { id: 101, date: "2026-11-20", time: "10:20", content: "今天第一次自己系好了鞋带。", tags: ["自理", "专注"], media: 1, photo: "photo-img--sage", likes: 9, comments: 2, related: 1, pending: 0, sync: true, target: 2, child: "乐乐" },
    { id: 102, date: "2026-11-20", time: "10:05", content: "户外活动时，她主动拉着新同学一起玩。", tags: ["交往", "户外"], media: 1, photo: "photo-img--gold", likes: 12, comments: 1, related: 1, pending: 0, sync: true, target: 2, child: "朵朵" },
    { id: 103, date: "2026-11-20", time: "09:30", content: "晨间活动，孩子们在自然角发现了第一片变红的叶子。", tags: ["观察", "自然"], media: 3, photo: "photo-img--clay", likes: 15, comments: 5, related: 0, pending: 0, sync: true, target: 1, child: null },
    { id: 104, date: "2026-11-19", time: "15:40", content: "午睡起来自己叠好了小被子。", tags: ["自理"], media: 1, photo: "photo-img--sage", likes: 7, comments: 0, related: 1, pending: 3, sync: true, target: 2, child: "果果" },
    { id: 105, date: "2026-11-18", time: "11:00", content: "今天的音乐课，孩子们跟着节奏拍手。", tags: ["音乐", "节奏"], media: 0, photo: "", likes: 5, comments: 3, related: 0, pending: 0, sync: true, target: 1, child: null },
    { id: 106, date: "2026-11-17", time: "12:10", content: "安安今天主动帮老师分发餐具。", tags: ["助人"], media: 2, photo: "photo-img--gold", likes: 6, comments: 1, related: 1, pending: 0, sync: true, target: 2, child: "安安" },
    { id: 107, date: "2026-11-14", time: "10:30", content: "第一次尝试用树叶做拼贴画。", tags: ["艺术", "动手"], media: 4, photo: "photo-img--clay", likes: 18, comments: 4, related: 0, pending: 0, sync: true, target: 1, child: null },
    { id: 108, date: "2026-11-13", time: "16:20", content: "悦悦在阅读角给小朋友讲了一页绘本。", tags: ["语言", "表达"], media: 1, photo: "photo-img--sage", likes: 4, comments: 0, related: 1, pending: 0, sync: true, target: 2, child: "悦悦" }
  ];

  const filters = { date: "all", student: "all" };
  let records = RECORDS.slice().sort((a, b) =>
    a.date === b.date ? b.time.localeCompare(a.time) : b.date.localeCompare(a.date)
  );
  let openSheetEl = null;
  let sheetTrigger = null;

  const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[ch]));

  function filteredRecords() {
    return records.filter((record) => {
      if (filters.date !== "all" && record.date !== filters.date) return false;
      if (filters.student !== "all" && record.child !== STUDENT_NAME.get(filters.student)) return false;
      return true;
    });
  }

  // 有待确认建议的整卡直接落到照片面板；其余仍进详情首屏。
  function detailHref(record) {
    const state = record.pending > 0 ? "&state=photo-suggestions" : "";
    return `../07-growth-detail/index.html?id=${record.id}&from=06${state}`;
  }

  function cardHtml(record) {
    const scope = record.target === 1 ? "全班" : record.child ? `给${record.child}` : `相关 ${record.related} 位`;
    const media = record.media > 0 ? `${record.media} 张照片` : "纯文字";
    const engagement = [];
    if (record.likes > 0) engagement.push(`${record.likes} 赞`);
    if (record.comments > 0) engagement.push(`${record.comments} 评论`);
    const meta = [`<b>${escapeHtml(scope)}</b>`, media, ...engagement].join(" · ");
    const tags = record.tags.length
      ? `<p class="record-tags">${record.tags.map(escapeHtml).join(" · ")}</p>`
      : "";
    const pending = record.pending > 0
      ? `<p class="pill-sm pending-pill"><i aria-hidden="true"></i>${record.pending} 条待确认建议</p>`
      : "";
    const thumb = record.media > 0
      ? `<div class="record-thumb" aria-hidden="true">
           <div class="photo-img ${record.photo || ""}"><span class="photo-sample">示例照片</span></div>
           ${record.media > 1 ? `<span class="thumb-more">+${record.media - 1}</span>` : ""}
         </div>`
      : "";
    const href = detailHref(record);
    const ariaLabel = record.pending > 0
      ? `查看成长记录并处理 ${record.pending} 条待确认建议：${record.content}`
      : `查看成长记录：${record.content}`;
    return `<article class="record card" role="button" tabindex="0"
      data-id="${record.id}" data-href="${href}"
      aria-label="${escapeHtml(ariaLabel)}">
      <div class="record-top">
        <span class="record-avatar" aria-hidden="true">王</span>
        <span class="record-who">
          <span class="record-author">王老师</span>
          <span class="record-time">${record.time}</span>
        </span>
        <span class="sync-pill${record.sync ? "" : " sync-pill--off"}"><i aria-hidden="true"></i>${record.sync ? "已发布" : "未发布"}</span>
      </div>
      <div class="record-body">
        <div class="record-copy">
          ${tags}
          <p class="record-text">${escapeHtml(record.content)}</p>
          ${pending}
        </div>
        ${thumb}
      </div>
      <div class="record-foot">
        <span class="record-meta">${meta}</span>
        <a class="detail-link" href="${href}">详情
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
        </a>
      </div>
    </article>`;
  }

  function groupsHtml(items) {
    const groups = [];
    items.forEach((record) => {
      const last = groups[groups.length - 1];
      if (!last || last.date !== record.date) groups.push({ date: record.date, items: [record] });
      else last.items.push(record);
    });
    return groups.map((group) => {
      const meta = DATE_META[group.date] || { full: group.date };
      return `<section class="day-group" aria-label="${escapeHtml(meta.full)}">
        <div class="day-head">
          <h2 class="day-title">${escapeHtml(meta.full)}</h2>
          <span class="day-count">${group.items.length} 条</span>
        </div>
        ${group.items.map(cardHtml).join("")}
      </section>`;
    }).join("");
  }

  function renderDateOptions() {
    if (!dateOptions) return;
    // Counts obey the child filter so a row never promises records that the
    // current child selection would remove. The date filter itself is omitted:
    // this sheet is where the date is being chosen.
    const pool = records.filter((record) =>
      filters.student === "all" || record.child === STUDENT_NAME.get(filters.student)
    );
    const counts = new Map();
    pool.forEach((record) => counts.set(record.date, (counts.get(record.date) || 0) + 1));
    const baseDates = Object.keys(DATE_META).filter((date) =>
      records.some((record) => record.date === date)
    );
    const options = [
      { value: "all", label: "全部日期", count: pool.length },
      ...baseDates.map((date) => ({
        value: date,
        label: DATE_META[date].full,
        count: counts.get(date) || 0
      }))
    ];
    dateOptions.innerHTML = options.map((option) => {
      const selected = filters.date === option.value;
      return `<button class="date-option${selected ? " is-on" : ""}" type="button"
        data-date="${option.value}" aria-pressed="${selected}">
        <span class="date-label">${escapeHtml(option.label)}</span>
        <span class="date-count">${option.count} 条</span>
        <svg class="check" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 4 4 9-9"/></svg>
      </button>`;
    }).join("");
  }

  function renderChildOptions() {
    if (!childOptions) return;
    const options = [{ value: "all", label: "全部幼儿" }].concat(
      STUDENTS.map((name, index) => ({ value: String(index + 1), label: name }))
    );
    childOptions.innerHTML = options.map((option) => {
      const selected = filters.student === option.value;
      return `<button class="chip child-option${selected ? " is-on" : ""}" type="button"
        data-student="${option.value}" aria-pressed="${selected}">${escapeHtml(option.label)}</button>`;
    }).join("");
  }

  function render() {
    const items = filteredRecords();
    const hasFilter = filters.date !== "all" || filters.student !== "all";
    const isEmpty = records.length === 0;

    headSub.textContent = isEmpty ? "小一班 · 暂无记录" : `小一班 · 共 ${records.length} 条`;
    filterBar.hidden = isEmpty;
    emptyState.hidden = !isEmpty;
    summary.hidden = isEmpty;

    if (isEmpty) {
      list.hidden = true;
      noresultState.hidden = true;
      list.innerHTML = "";
    } else {
      list.hidden = items.length === 0;
      noresultState.hidden = items.length !== 0;
      summary.textContent = hasFilter
        ? `筛选出 ${items.length} 条 · 共 ${records.length} 条`
        : `共 ${records.length} 条`;
      list.innerHTML = items.length ? groupsHtml(items) : "";
    }

    dateChipLabel.textContent = filters.date === "all" ? "全部日期" : (DATE_META[filters.date] || {}).short || filters.date;
    childChipLabel.textContent = filters.student === "all" ? "全部幼儿" : STUDENT_NAME.get(filters.student) || "全部幼儿";
    dateChip.classList.toggle("is-on", filters.date !== "all");
    childChip.classList.toggle("is-on", filters.student !== "all");
    clearFilters.hidden = !hasFilter || isEmpty;

    renderDateOptions();
    renderChildOptions();
  }

  function resetFilters(nextFocus) {
    filters.date = "all";
    filters.student = "all";
    render();
    if (nextFocus) nextFocus.focus({ preventScroll: true });
  }

  function onSheetKeydown(event) {
    if (!openSheetEl) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closeSheet(true);
      return;
    }
    if (event.key !== "Tab") return;
    const focusables = Array.from(openSheetEl.querySelectorAll("button:not([disabled])"))
      .filter((element) => element.offsetParent !== null);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function openSheet(name) {
    if (openSheetEl) return;
    openSheetEl = name === "date" ? dateSheet : childSheet;
    sheetTrigger = name === "date" ? dateChip : childChip;
    scrim.hidden = false;
    openSheetEl.hidden = false;
    sheetTrigger.setAttribute("aria-expanded", "true");
    app.classList.add("is-sheet-open");
    document.addEventListener("keydown", onSheetKeydown);
    const initial = openSheetEl.querySelector(".is-on") || openSheetEl.querySelector("button");
    requestAnimationFrame(() => {
      if (!initial) return;
      initial.focus({ preventScroll: true });
      initial.scrollIntoView({ block: "nearest" });
    });
  }

  function closeSheet(returnFocus) {
    if (!openSheetEl) return;
    const trigger = sheetTrigger;
    openSheetEl.hidden = true;
    scrim.hidden = true;
    if (trigger) trigger.setAttribute("aria-expanded", "false");
    openSheetEl = null;
    sheetTrigger = null;
    app.classList.remove("is-sheet-open");
    document.removeEventListener("keydown", onSheetKeydown);
    if (returnFocus && trigger) trigger.focus({ preventScroll: true });
  }

  dateChip.addEventListener("click", () => openSheet("date"));
  childChip.addEventListener("click", () => openSheet("child"));
  scrim.addEventListener("click", () => closeSheet(true));
  document.querySelectorAll("[data-close]").forEach((button) => {
    button.addEventListener("click", () => closeSheet(true));
  });

  dateOptions.addEventListener("click", (event) => {
    const option = event.target.closest(".date-option");
    if (!option) return;
    filters.date = option.dataset.date;
    render();
    closeSheet(true);
    main.scrollTop = 0;
  });

  childOptions.addEventListener("click", (event) => {
    const option = event.target.closest(".child-option");
    if (!option) return;
    filters.student = option.dataset.student;
    render();
    closeSheet(true);
    main.scrollTop = 0;
  });

  clearFilters.addEventListener("click", () => resetFilters(dateChip));
  noresultClear.addEventListener("click", () => resetFilters(dateChip));

  list.addEventListener("click", (event) => {
    if (event.target.closest(".detail-link")) return;
    const card = event.target.closest(".record");
    if (card) window.location.href = card.dataset.href;
  });

  list.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    if (event.target.closest(".detail-link")) return;
    const card = event.target.closest(".record");
    if (!card) return;
    event.preventDefault();
    window.location.href = card.dataset.href;
  });

  writeFab.addEventListener("click", () => {
    if (app.dataset.state === "expired") {
      toast("成长记录已到期，联系园长后可继续记录");
      return;
    }
    window.location.href = writeFab.dataset.goto;
  });

  contactDirector.addEventListener("click", () => {
    toast("联系园长");
  });

  back.addEventListener("click", () => {
    TeacherDNA.backOrToast("返回工作台");
  });

  function init() {
    const params = new URLSearchParams(window.location.search);
    const requested = params.get("state") || "default";
    const known = ["default", "empty", "filter-date", "filter-child", "noresult", "expired", "date-sheet", "child-sheet"];
    const state = known.includes(requested) ? requested : "default";
    app.dataset.state = state;

    if (state === "empty") records = [];
    if (state === "filter-date") filters.date = TODAY;
    if (state === "filter-child") filters.student = "1";
    if (state === "noresult") {
      filters.date = "2026-11-18";
      filters.student = "1";
    }
    if (state === "expired") {
      expiredNote.hidden = false;
      writeFab.setAttribute("aria-disabled", "true");
      writeFab.classList.add("is-disabled");
    }

    render();
    if (state === "date-sheet") openSheet("date");
    if (state === "child-sheet") openSheet("child");
  }

  init();
})();
