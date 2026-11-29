(() => {
  "use strict";

  const app = document.querySelector(".mp-app");
  const listView = document.querySelector("[data-list-view]");
  const emptyView = document.querySelector("[data-empty-view]");
  const filterButtons = Array.from(document.querySelectorAll(".filter-chip[data-filter]"));
  const noticeCards = Array.from(document.querySelectorAll(".notice-card[data-notice]"));
  const filterEmpty = document.querySelector("[data-filter-empty]");
  const filterEmptyTitle = document.querySelector("[data-filter-empty-title]");
  const filterEmptyDesc = document.querySelector("[data-filter-empty-desc]");

  if (!app || !listView || !emptyView) return;

  const params = new URLSearchParams(window.location.search);
  const requestedState = params.get("state");
  const requestedFilter = params.get("filter");
  const isEmpty = requestedState === "empty";
  const Demo = window.DemoState;
  // T03：确认回写优先读 demo_state；?state=confirmed 保留给旧深链。
  const isConfirmed =
    requestedState === "confirmed" ||
    (Demo && Demo.get("notice.flu-vaccine") === "confirmed");
  const FILTERS = new Set(filterButtons.map((button) => button.dataset.filter));

  app.dataset.state = isEmpty ? "empty" : "list";
  listView.hidden = isEmpty;
  emptyView.hidden = !isEmpty;

  // 票 #46 / #41：筛选口径必须覆盖 API 通知分类的全部六类。
  // task / activity 各自成一个 tab；homework / bring / health / other 四类合并进「通知」。
  // 契约里没有 category=notice，这个筛选只在本地合并子分类，不会被当成请求参数。
  // 新增分类若忘记登记，落到「通知」并告警，而不是从所有筛选里静默消失。
  const FILTER_BY_CATEGORY = {
    task: "task",
    activity: "activity",
    homework: "notice",
    bring: "notice",
    health: "notice",
    other: "notice",
  };

  const filterFor = (category) => {
    const filter = FILTER_BY_CATEGORY[category];
    if (filter) return filter;
    console.warn(`[06] 未知通知分类「${category}」，已归入「通知」筛选`);
    return "notice";
  };

  // 确认回执是从通知详情回到列表后的列表态，不是通知分类。
  if (isConfirmed) {
    const fluCard = document.querySelector('[data-od-id="notice-card-flu-vaccine"]');
    if (fluCard) {
      const badge = fluCard.querySelector("[data-confirm-badge]");
      const unreadDot = fluCard.querySelector("[data-unread-dot]");

      fluCard.dataset.needConfirm = "false";
      fluCard.dataset.unread = "false";
      fluCard.dataset.href = "../07a-notice-confirm/index.html?state=confirmed";
      fluCard.setAttribute(
        "aria-label",
        "园所通知：流感疫苗接种安排，已确认，王老师，昨天 16:20",
      );

      if (badge) {
        badge.textContent = "已确认";
        badge.classList.remove("notice-badge--pending");
        badge.classList.add("notice-badge--confirmed");
      }
      if (unreadDot) unreadDot.hidden = true;
    }
  }

  const matchesFilter = (card, filter) => {
    const isUnread = card.dataset.unread === "true";

    if (filter === "all") return true;
    if (filter === "unread") return isUnread;
    // 「待我确认」= 需要确认且尚未确认，未读也算（未读不等于已确认）。
    // 确认后 isConfirmed 分支会把 needConfirm 置为 false。
    if (filter === "pending") {
      return card.dataset.needConfirm === "true";
    }
    return filterFor(card.dataset.category) === filter;
  };

  const updateFilterEmpty = (filter) => {
    if (!filterEmpty) return;

    const visibleCount = noticeCards.filter((card) => !card.hidden).length;
    const showEmpty = visibleCount === 0 && !listView.hidden;

    filterEmpty.hidden = !showEmpty;
    if (!showEmpty) return;

    if (filter === "pending") {
      filterEmptyTitle.textContent = "没有待我确认的通知";
      filterEmptyDesc.textContent = "都确认过了，老师有新要求时会出现在这里";
    } else {
      filterEmptyTitle.textContent = "没有符合条件的通知";
      filterEmptyDesc.textContent = "换个筛选看看其他通知";
    }
  };

  const applyFilter = (filter) => {
    noticeCards.forEach((card) => {
      card.hidden = !matchesFilter(card, filter);
    });
    updateFilterEmpty(filter);
  };

  const setActiveFilter = (filter) => {
    filterButtons.forEach((button) => {
      const isActive = button.dataset.filter === filter;
      button.classList.toggle("is-active", isActive);
      button.setAttribute("aria-pressed", String(isActive));
    });

    applyFilter(filter);
  };

  filterButtons.forEach((button) => {
    button.addEventListener("click", () => {
      if (button.getAttribute("aria-pressed") === "true") return;
      setActiveFilter(button.dataset.filter);
    });
  });

  // 待我确认的通知有独立详情（07a）；其余卡片沿用 nav.js 的通用详情路由。
  const hrefFor = (card) => {
    const href = card.dataset.href || "../07-notice-detail/index.html?state=normal";
    return Demo ? Demo.href(href) : href;
  };

  document.addEventListener(
    "click",
    (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;

      const card = target.closest(".notice-card[data-href]");
      if (!card) return;

      event.preventDefault();
      event.stopImmediatePropagation();
      window.location.href = hrefFor(card);
    },
    true,
  );

  noticeCards.forEach((card) => {
    card.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      window.location.href = hrefFor(card);
    });
  });

  setActiveFilter(FILTERS.has(requestedFilter) ? requestedFilter : "all");
})();
