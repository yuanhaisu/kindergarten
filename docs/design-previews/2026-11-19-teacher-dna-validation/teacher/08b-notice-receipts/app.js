/* 08b 查看回执 — 未读 / 待确认家长 / 已确认 / 已读家长。
   「待确认家长」= 已读但未确认；「已读家长」是待确认 + 已确认的超集。
   数据来自 _shared/notice-mock.js；名单只展示家长名、关系、幼儿与时间，
   契约没有手机号，因此本页不显示电话。
   站内提醒按契约只提醒「未读家长」；已读未确认的家长没有提醒端点，
   该 tab 只保留分享到班级群。 */
(function () {
  "use strict";

  const mock = window.NoticeMock;
  /* 演示时钟与 02/08/08a/09/10/10a 共用 _shared/teacher-fixtures.js；
     回执口径（28 位家长账号、每家庭主家长）来自 notices 夹具。 */
  const fixtures = window.TeacherFixtures;
  if (fixtures) fixtures.applyClock(document.querySelector(".mp-app"));
  else console.error("08b-notice-receipts: 缺少 _shared/teacher-fixtures.js");
  const params = new URLSearchParams(window.location.search);
  const initialState = params.get("state") || "default";
  const requestedId = Number(params.get("id"));
  const id = mock.DETAILS[requestedId] ? requestedId : 202;
  const detail = mock.DETAILS[id];
  const summary = mock.NOTICES.find((item) => item.id === id);

  /* 两个演示终态，只用于画廊直链，不作为真实回执数据：
     - all-confirmed：28 位全部已读且已确认；
     - no-pending：21 位已读并确认，7 位未读，没有「已读未确认」。 */
  function demoReceipt(base, kind) {
    if (!base || (kind !== "all-confirmed" && kind !== "no-pending")) return base;
    const rows = base.rows.map((row, index) => {
      const confirmed = kind === "all-confirmed" || index < base.read_count;
      const read = confirmed || (kind === "all-confirmed" ? true : index < base.read_count);
      return {
        ...row,
        is_read: read,
        is_confirmed: confirmed,
        read_at: read ? row.read_at || "2026-11-18 10:00" : null,
        confirmed_at: confirmed ? row.confirmed_at || "2026-11-18 10:12" : null,
      };
    });
    if (kind === "all-confirmed") {
      return { ...base, read_count: 28, unread_count: 0, confirmed_count: 28, rows };
    }
    return { ...base, read_count: 21, unread_count: 7, confirmed_count: 21, rows };
  }

  const receipt = demoReceipt(mock.READ_STATUS[id], initialState);
  const needConfirm = Boolean(summary && summary.need_confirm);

  const RELATION = { mother: "妈妈", father: "爸爸", grandfather: "爷爷", grandmother: "奶奶", other: "家长" };
  const TAB_LABEL = { unread: "未读家长", unconfirmed: "待确认家长", confirmed: "已确认家长", read: "已读家长" };

  const validTabs = needConfirm
    ? ["unread", "unconfirmed", "confirmed", "read"]
    : ["unread", "read"];
  const requestedTab = params.get("tab");
  let activeTab = validTabs.includes(requestedTab) ? requestedTab : "unread";
  const reminded = {};
  let remindFailed = initialState === "remind-failed";
  const initialQuery = params.get("q") || "";

  const els = {
    headSub: document.getElementById("head-sub"),
    error: document.getElementById("error-block"),
    retry: document.getElementById("retry"),
    noStats: document.getElementById("no-stats-block"),
    noStatsTitle: document.getElementById("no-stats-title"),
    noStatsCopy: document.getElementById("no-stats-copy"),
    noStatsBack: document.getElementById("no-stats-back"),
    body: document.getElementById("receipt-body"),
    revokedBanner: document.getElementById("revoked-banner"),
    statRead: document.getElementById("stat-read"),
    statUnread: document.getElementById("stat-unread"),
    statConfirmedWrap: document.getElementById("stat-confirmed-wrap"),
    statConfirmed: document.getElementById("stat-confirmed"),
    tabs: document.getElementById("tabs"),
    tabUnconfirmed: document.getElementById("tab-unconfirmed"),
    tabConfirmed: document.getElementById("tab-confirmed"),
    countUnread: document.getElementById("count-unread"),
    countUnconfirmed: document.getElementById("count-unconfirmed"),
    countConfirmed: document.getElementById("count-confirmed"),
    countRead: document.getElementById("count-read"),
    tabHint: document.getElementById("tab-hint"),
    search: document.getElementById("search"),
    searchClear: document.getElementById("search-clear"),
    remindBar: document.getElementById("remind-bar"),
    remindTitle: document.getElementById("remind-title"),
    remind: document.getElementById("remind"),
    remindWhy: document.getElementById("remind-why"),
    remindNote: document.getElementById("remind-note"),
    remindError: document.getElementById("remind-error"),
    remindRetry: document.getElementById("remind-retry"),
    shareOpen: document.getElementById("share-open"),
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
    shareMulti: document.getElementById("share-multi"),
    shareNative: document.getElementById("share-native"),
    shareSave: document.getElementById("share-save"),
    listTitle: document.getElementById("list-title"),
    listMeta: document.getElementById("list-meta"),
    list: document.getElementById("receipt-list"),
    empty: document.getElementById("empty-block"),
    clearSearch: document.getElementById("clear-search"),
  };

  const app = document.querySelector(".mp-app");

  if (initialQuery) els.search.value = initialQuery;

  function formatDateTime(value) {
    if (!value) return "";
    const date = new Date(value);
    return `${date.getMonth() + 1}月${date.getDate()}日 ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  }

  function tabRows(tab) {
    const rows = receipt ? receipt.rows : [];
    if (tab === "unread") return rows.filter((row) => !row.is_read);
    if (tab === "unconfirmed") return rows.filter((row) => row.is_read && !row.is_confirmed);
    if (tab === "confirmed") return rows.filter((row) => row.is_confirmed);
    return rows.filter((row) => row.is_read);
  }

  function countOf(tab) {
    return tabRows(tab).length;
  }

  function currentQuery() {
    return els.search.value.trim();
  }

  function visibleRows() {
    const query = currentQuery();
    const rows = tabRows(activeTab);
    if (!query) return rows;
    return rows.filter(
      (row) => row.parent_name.includes(query) || row.student_name.includes(query)
    );
  }

  function renderSummary() {
    els.statRead.textContent = String(receipt.read_count);
    els.statUnread.textContent = String(receipt.unread_count);
    els.statConfirmed.textContent = String(receipt.confirmed_count);
    els.statConfirmedWrap.hidden = !needConfirm;
  }

  function renderTabs() {
    els.countUnread.textContent = String(countOf("unread"));
    els.countRead.textContent = String(countOf("read"));
    els.tabUnconfirmed.hidden = !needConfirm;
    els.tabConfirmed.hidden = !needConfirm;
    if (needConfirm) {
      els.countUnconfirmed.textContent = String(countOf("unconfirmed"));
      els.countConfirmed.textContent = String(countOf("confirmed"));
    }
    els.tabs.querySelectorAll(".receipt-tab").forEach((button) => {
      const on = button.dataset.tab === activeTab;
      button.classList.toggle("is-on", on);
      button.setAttribute("aria-selected", String(on));
    });

    if (activeTab === "read") {
      const read = countOf("read");
      els.tabHint.textContent = needConfirm
        ? `已读家长 ${read} = 待确认家长 ${countOf("unconfirmed")} + 已确认 ${countOf("confirmed")}；这里看全部读过的人。`
        : `已读家长 ${read}；这里看全部读过的人。`;
      els.tabHint.hidden = false;
    } else if (activeTab === "unconfirmed") {
      els.tabHint.textContent = "已读但还没有点确认的家长，暂时不能站内提醒；先分享到班级群。";
      els.tabHint.hidden = false;
    } else {
      els.tabHint.hidden = true;
    }
  }

  function rowNode(row) {
    const node = document.createElement("div");
    node.className = "receipt-row";
    node.setAttribute("role", "listitem");

    const avatar = document.createElement("span");
    avatar.className = "parent-avatar";
    avatar.setAttribute("aria-hidden", "true");
    avatar.textContent = row.parent_name.slice(0, 1);

    const copy = document.createElement("span");
    copy.className = "row-copy";
    const name = document.createElement("span");
    name.className = "row-name";
    name.textContent = row.parent_name;
    const relation = document.createElement("em");
    relation.className = "relation";
    relation.textContent = RELATION[row.relation] || "家长";
    name.appendChild(relation);
    const child = document.createElement("span");
    child.className = "row-child";
    child.textContent = `幼儿 ${row.student_name} · 小一班`;
    copy.append(name, child);

    const time = document.createElement("span");
    time.className = "row-time";
    const state = document.createElement("b");
    state.className = "row-state";
    const date = document.createElement("span");
    date.className = "row-date";
    if (!row.is_read) {
      state.classList.add("row-state--unread");
      state.textContent = "未读";
      date.textContent = "尚未打开";
    } else if (row.is_confirmed) {
      state.classList.add("row-state--done");
      state.textContent = "已确认";
      date.textContent = formatDateTime(row.confirmed_at);
    } else {
      state.classList.add("row-state--pending");
      state.textContent = needConfirm ? "待确认" : "已读";
      date.textContent = formatDateTime(row.read_at);
    }
    time.append(state, date);

    node.append(avatar, copy, time);
    return node;
  }

  function renderList() {
    const rows = visibleRows();
    const total = countOf(activeTab);
    const query = currentQuery();
    els.listTitle.textContent = TAB_LABEL[activeTab];
    els.listMeta.textContent = query ? `${rows.length} / 共 ${total} 位` : `共 ${total} 位`;
    els.list.innerHTML = "";
    rows.forEach((row) => els.list.appendChild(rowNode(row)));
    const isEmpty = rows.length === 0;
    els.list.hidden = isEmpty;
    els.empty.hidden = !isEmpty;
    els.searchClear.hidden = !query;
    if (isEmpty) {
      const noneAtAll = total === 0;
      const unreadCount = countOf("unread");
      let title = "没有找到匹配的家长";
      let copy = "换个名字试试，或者清除搜索看全部。";
      if (noneAtAll) {
        if (activeTab === "read") {
          title = "还没有家长已读";
          copy = "家长打开小程序后会出现在这里，不需要手动刷新。";
        } else if (activeTab === "unconfirmed") {
          /* 全部已确认和「还有未读、只是没人待确认」是两种不同的空态。 */
          title = unreadCount === 0 ? "全部已确认" : "没有待确认家长";
          copy =
            unreadCount === 0
              ? "家长都点了确认，不需要再提醒。"
              : "已读的家长都点了确认，未读家长还在前面的名单里。";
        } else {
          title = activeTab === "unread" ? "全部已读" : "还没有家长已读";
          copy = "家长打开小程序后会出现在这里，不需要手动刷新。";
        }
      }
      els.empty.querySelector(".state-title").textContent = title;
      els.empty.querySelector(".state-copy").textContent = copy;
      els.clearSearch.hidden = noneAtAll;
    }
  }

  function renderRemind() {
    /* Revoked notices keep their receipt but can no longer be forwarded. */
    const canShare = Boolean(summary && summary.status === 2);
    const unreadCount = countOf("unread");
    const pendingCount = countOf("unconfirmed");

    /* 契约的 POST /:id/remind 只提醒未读家长；已读未确认没有提醒端点。
       所以站内提醒只出现在未读 tab，且未读为 0 时隐藏。 */
    const canRemind = canShare && activeTab === "unread" && unreadCount > 0;
    const showRemind = canRemind && !remindFailed;
    const showBar = canShare && (activeTab === "unread" || activeTab === "unconfirmed");
    els.remindBar.hidden = !showBar;
    els.shareOpen.hidden = !canShare;
    els.remind.hidden = !showRemind;
    els.remindNote.hidden = true;
    els.remindError.hidden = true;
    if (!showBar) return;

    // 单一动作时让按钮占满整行，避免留下一个空列。
    els.remindBar.classList.toggle("is-single", !(canShare && showRemind));

    if (activeTab === "unread") {
      els.remindTitle.textContent = `${unreadCount} 位家长未读`;
      if (unreadCount === 0) {
        els.remindWhy.textContent = "没有未读家长，不需要再提醒；仍可分享到班级群。";
        return;
      }
      els.remindWhy.textContent =
        "站内提醒会通知还没打开通知的家长；转发班级群可以再提醒一次。";
      if (remindFailed) {
        els.remindError.hidden = false;
        return;
      }
      if (reminded.unread) {
        els.remind.disabled = true;
        els.remind.textContent = "已提醒";
        els.remindNote.textContent = `已提醒 ${unreadCount} 位未读家长`;
        els.remindNote.hidden = false;
      } else {
        els.remind.disabled = false;
        els.remind.textContent = "站内提醒未读";
      }
      return;
    }

    els.remindTitle.textContent = `${pendingCount} 位家长已读待确认`;
    els.remindWhy.textContent =
      pendingCount === 0
        ? "没有待确认的家长，不需要再提醒；仍可分享到班级群。"
        : "已读未确认的家长没有站内提醒；分享到班级群，请家长打开通知确认。";
  }

  /* ---------- share card ---------- */

  function openShare() {
    if (!summary || summary.status !== 2) return;
    const classes = summary.class_names.join("、");
    const flat = String(detail.content || "").replace(/\s+/g, " ").trim();
    els.shareTag.textContent = summary.category_label;
    els.shareClass.textContent = classes;
    els.shareTitle.textContent = detail.title;
    els.shareExcerpt.textContent = flat.length > 42 ? `${flat.slice(0, 42)}…` : flat;
    els.shareTime.textContent = detail.published_at
      ? `${formatDateTime(detail.published_at)} 发布`
      : "发布后家长可见";
    els.shareRequirement.hidden = !needConfirm;
    els.shareFooter.textContent = `养成星球 · ${classes}`;
    const multi = summary.class_names.length >= 2;
    els.shareMulti.hidden = !multi;
    if (multi) {
      els.shareMulti.textContent = `本通知覆盖 ${summary.class_names.length} 个班级群，请分别转发到对应班级群。`;
    }
    els.shareCard.setAttribute("aria-label", `分享卡片预览：${detail.title}`);
    els.shareLayer.hidden = false;
    requestAnimationFrame(() => els.shareLayer.classList.add("is-open"));
    app.dataset.state = "share";
    els.shareClose.focus({ preventScroll: true });
  }

  function closeShare() {
    if (els.shareLayer.hidden) return;
    els.shareLayer.classList.remove("is-open");
    els.shareLayer.hidden = true;
    // state=share 是画廊深链，关闭后回到普通回执页而不是再标成 share。
    app.dataset.state = initialState === "share" ? "default" : initialState;
    els.shareOpen.focus({ preventScroll: true });
  }

  function render() {
    app.dataset.state = initialState;
    const classes = summary ? summary.class_names.join("、") : "小一班";
    els.headSub.textContent = `${detail.title} · ${classes}`;
    els.revokedBanner.hidden = !(summary && summary.status === 3);
    renderSummary();
    renderTabs();
    renderList();
    renderRemind();
    document.title = `养成星球 · 老师端 · ${detail.title} 回执`;
  }

  function showError() {
    els.error.hidden = false;
    els.body.hidden = true;
  }

  /* ---------- events ---------- */

  // 02 的待办直接进回执时，返回键回到 02，不要把老师丢到 08a。
  if (params.get("from") === "02") {
    document.getElementById("back").setAttribute("aria-label", "返回工作台");
  }

  document.getElementById("back").addEventListener("click", () => {
    const from = params.get("from");
    if (from === "gallery") {
      window.location.href = "../../index.html";
      return;
    }
    if (from === "02") {
      window.location.href = "../02-home-feed/index.html";
      return;
    }
    window.location.href = `../08a-notice-detail/index.html?id=${id}`;
  });

  els.retry.addEventListener("click", () => {
    els.error.hidden = true;
    els.body.hidden = false;
    render();
    window.TeacherDNA.toast("已重新加载");
  });

  els.noStatsBack.addEventListener("click", () => {
    window.location.href = `../08a-notice-detail/index.html?id=${id}`;
  });

  els.tabs.addEventListener("click", (event) => {
    const button = event.target.closest(".receipt-tab");
    if (!button || button.hidden) return;
    if (!validTabs.includes(button.dataset.tab)) return;
    activeTab = button.dataset.tab;
    renderTabs();
    renderList();
    renderRemind();
  });

  els.search.addEventListener("input", renderList);

  els.searchClear.addEventListener("click", () => {
    els.search.value = "";
    els.search.focus();
    renderList();
  });

  els.clearSearch.addEventListener("click", () => {
    els.search.value = "";
    els.search.focus();
    renderList();
  });

  els.remind.addEventListener("click", () => {
    if (activeTab !== "unread") return;
    reminded.unread = true;
    renderRemind();
  });

  els.remindRetry.addEventListener("click", () => {
    remindFailed = false;
    reminded.unread = true;
    renderRemind();
  });

  els.shareOpen.addEventListener("click", openShare);

  els.shareClose.addEventListener("click", closeShare);
  els.shareBackdrop.addEventListener("click", closeShare);
  els.shareNative.addEventListener("click", () => {
    window.TeacherDNA.toast("调起微信原生分享");
  });
  els.shareSave.addEventListener("click", () => {
    window.TeacherDNA.toast("已保存到相册");
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !els.shareLayer.hidden) closeShare();
  });

  /* ---------- boot ---------- */

  if (initialState === "error") {
    showError();
    return;
  }

  if (!receipt) {
    // 207 只有 DETAILS、没有 NOTICES 行；失败态必须同时看 detail.status，
    // 否则会落到通用的「还没有回执」文案。
    const failed = Boolean(
      (summary && summary.status === 4) || (detail && detail.status === 4)
    );
    els.headSub.textContent = `${detail.title} · ${summary ? summary.class_names.join("、") : "小一班"}`;
    document.title = `养成星球 · 老师端 · ${detail.title} 回执`;
    els.noStatsTitle.textContent = failed ? "通知尚未发出，暂无回执" : "还没有回执";
    els.noStatsCopy.textContent = failed
      ? "定时发送失败，重试发送后才会开始统计已读。"
      : "通知发布后才开始统计已读，草稿和定时通知没有回执。";
    els.noStats.hidden = false;
    els.body.hidden = true;
    return;
  }

  // 画廊深链：站内提醒只作用于未读家长，成功 / 失败都固定到未读 tab 复现。
  if (initialState === "remind-success") {
    activeTab = "unread";
    reminded.unread = true;
    remindFailed = false;
  }
  if (initialState === "remind-failed") {
    activeTab = "unread";
    remindFailed = true;
  }
  // 两个空态演示都落在「待确认名单」上，直接看空态文案。
  if ((initialState === "all-confirmed" || initialState === "no-pending") && needConfirm) {
    activeTab = "unconfirmed";
  }
  render();
  if (initialState === "share") openShare();
})();
