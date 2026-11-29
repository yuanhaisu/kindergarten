(function () {
  "use strict";

  var TODAY = "2026-11-12";
  var WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

  var backButton = document.querySelector('[data-od-id="back-button"]');
  if (backButton) {
    backButton.addEventListener("click", function () {
      window.location.href = "../01-home/index.html";
    });
  }

  var dayInfo = {
    "2026-11-06": { kind: "holiday", count: 1 },
    "2026-11-12": { kind: "activity", count: 1, detailed: true },
    "2026-11-13": { kind: "activity", count: 1 },
    "2026-11-14": { kind: "activity", count: 1 },
    "2026-11-18": { kind: "meeting", count: 1 },
    "2026-11-24": { kind: "activity", count: 1 }
  };

  var DAY_AGENDAS = {
    // T08：11/14 的运动会与 07 通知同一事实，议程卡直接链到只读通知详情。
    "2026-11-14":
      '<ul class="agenda-list">' +
      '<li class="agenda-row" data-od-id="event-sports-day">' +
      '<time class="agenda-time" datetime="2026-11-14T09:00">09:00</time>' +
      '<div class="agenda-body">' +
      '<p class="agenda-event">秋季亲子运动会</p>' +
      '<p class="agenda-detail">幼儿园操场 · <span class="hl hl--marigold">亲子活动</span></p>' +
      "</div>" +
      "</li>" +
      "</ul>" +
      '<a class="agenda-link" href="../07-notice-detail/index.html?from=26" data-od-id="agenda-notice-link">查看通知</a>'
  };

  var dayButtons = Array.prototype.slice.call(document.querySelectorAll(".day[data-date]"));
  var agendaTitle = document.getElementById("agenda-title");
  var agendaMeta = document.getElementById("agenda-meta");
  var agendaCard = document.getElementById("agenda-card");
  var announcement = document.getElementById("selection-announcement");
  var todayButton = document.getElementById("today-button");
  var defaultAgendaMarkup = agendaCard.innerHTML;

  function parseDate(dateKey) {
    var parts = dateKey.split("-").map(Number);
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }

  function weekdayOf(dateKey) {
    return WEEKDAYS[parseDate(dateKey).getDay()];
  }

  function readableDate(dateKey) {
    var parts = dateKey.split("-").map(Number);
    return parts[1] + " 月 " + parts[2] + " 日";
  }

  function summaryFor(info) {
    if (!info) {
      return '<p class="day-summary__text">这一天没有安排。</p>';
    }

    if (info.kind === "holiday") {
      return '<p class="day-summary__text">这一天是<span class="hl hl--terracotta">假期</span>。</p>';
    }

    if (info.kind === "meeting") {
      return '<p class="day-summary__text">这一天有<span class="hl hl--sage">家长会</span>。</p>';
    }

    return '<p class="day-summary__text">这一天有 1 个<span class="hl hl--marigold">活动</span>。</p>';
  }

  function metaFor(dateKey, info) {
    var date = readableDate(dateKey);

    if (!info) {
      return date + " · 无安排";
    }

    if (info.kind === "holiday") {
      return date + " · 假期";
    }

    return date + " · " + info.count + " 个安排";
  }

  function renderDay(dateKey) {
    var info = dayInfo[dateKey];

    agendaTitle.textContent = dateKey === TODAY ? "今天" : weekdayOf(dateKey);
    agendaMeta.textContent = metaFor(dateKey, info);

    if (info && DAY_AGENDAS[dateKey]) {
      agendaCard.className = "card agenda-card";
      agendaCard.innerHTML = DAY_AGENDAS[dateKey];
    } else if (info && info.detailed) {
      agendaCard.className = "card agenda-card";
      agendaCard.innerHTML = defaultAgendaMarkup;
    } else {
      agendaCard.className = "card agenda-card agenda-card--summary";
      agendaCard.innerHTML =
        '<div class="day-summary">' +
        '<p class="day-summary__eyebrow">当日安排</p>' +
        summaryFor(info) +
        "</div>";
    }
  }

  function selectDay(dateKey, shouldAnnounce) {
    dayButtons.forEach(function (button) {
      var isSelected = button.getAttribute("data-date") === dateKey;
      button.classList.toggle("is-selected", isSelected);
      button.setAttribute("aria-pressed", String(isSelected));
    });

    renderDay(dateKey);

    if (shouldAnnounce && announcement) {
      var info = dayInfo[dateKey];
      var countText = !info
        ? "无安排"
        : info.kind === "holiday"
          ? "假期"
          : info.count + " 个安排";
      announcement.textContent =
        "已选择 " + readableDate(dateKey) + "，" + weekdayOf(dateKey) + "，" + countText;
    }
  }

  dayButtons.forEach(function (button) {
    button.addEventListener("click", function () {
      selectDay(button.getAttribute("data-date"), true);
    });
  });

  if (todayButton) {
    todayButton.addEventListener("click", function () {
      selectDay(TODAY, true);
    });
  }

  var monthKeys = ["2026-10", "2026-11", "2026-12"];
  var monthIndex = 1;
  var monthTitle = document.getElementById("calendar-month-title");
  var monthPrev = document.getElementById("month-prev");
  var monthNext = document.getElementById("month-next");
  var monthCard = document.querySelector(".month-card");
  var agendaSection = document.querySelector(".agenda");
  var monthEmpty = document.getElementById("month-empty");
  function setMonth(index) {
    monthIndex = Math.max(0, Math.min(monthKeys.length - 1, index));
    var key = monthKeys[monthIndex];
    var parts = key.split("-");
    if (monthTitle) monthTitle.innerHTML = '<time datetime="' + key + '">' + parts[0] + " 年 " + Number(parts[1]) + " 月</time>";
    var current = key === "2026-11";
    if (monthCard) monthCard.hidden = !current;
    if (agendaSection) agendaSection.hidden = !current;
    if (monthEmpty) monthEmpty.hidden = current;
    if (todayButton) { todayButton.disabled = !current; todayButton.setAttribute("aria-disabled", String(!current)); }
    if (monthPrev) monthPrev.disabled = monthIndex === 0;
    if (monthNext) monthNext.disabled = monthIndex === monthKeys.length - 1;
    if (current) selectDay(TODAY, false);
  }
  if (monthPrev) monthPrev.addEventListener("click", function () { setMonth(monthIndex - 1); });
  if (monthNext) monthNext.addEventListener("click", function () { setMonth(monthIndex + 1); });
  setMonth(1);
})();
