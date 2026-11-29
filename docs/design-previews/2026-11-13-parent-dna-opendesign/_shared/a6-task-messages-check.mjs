#!/usr/bin/env node
/**
 * A6 (#194) · 家长 30 任务消息检查（v1 收口）。
 *
 * v1 只保留两张任务卡片：
 *   - 任务发布：badge「任务」，深链 22 的 pending；
 *   - 老师回应：badge「老师回应」，深链 22 的 responded；
 * 两张都归 teacher 分类，不新增「任务」筛选，也不再出现手动提醒。
 *
 * 覆盖：行结构 / 未读数 / 全部·系统·老师筛选 / 分隔线 / 全部已读 /
 * 非任务行详情抽屉 / 真实点击进 22 / 多孩上下文 / 390×844 / 0 console error。
 *
 *   node _shared/a6-task-messages-check.mjs
 */
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { launchChrome, sleep } from "./lib/cdp.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const pageFile = path.join(here, "..", "parent-chosen", "30-messages", "index.html");
const pageUrl = pathToFileURL(pageFile).href;

const SNAPSHOT = `(() => {
  const norm = (value) => (value || "").replace(/\\s+/g, " ").trim();
  const visible = (el) => {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return !el.hidden && rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
  };
  const cards = {};
  document.querySelectorAll("[data-message-kind]").forEach((el) => {
    const badge = el.querySelector(".msg-badge");
    cards[el.getAttribute("data-message-kind")] = {
      text: norm(el.innerText),
      sender: norm((el.querySelector(".msg-sender") || {}).innerText),
      href: el.getAttribute("data-href"),
      state: el.getAttribute("data-task-state"),
      taskId: el.getAttribute("data-task-id"),
      child: el.getAttribute("data-child-context"),
      unread: el.getAttribute("data-unread"),
      badge: badge ? norm(badge.innerText) : null,
      classes: el.className,
      visible: visible(el)
    };
  });
  const rows = Array.prototype.slice.call(document.querySelectorAll(".msg-row"));
  const visibleRows = rows.filter(visible);
  return {
    text: norm((document.title || "") + " " + (document.body ? document.body.innerText : "")),
    cards,
    order: Array.prototype.map.call(document.querySelectorAll("[data-message-kind]"), (el) => el.getAttribute("data-message-kind")),
    counts: {
      taskCards: document.querySelectorAll("[data-message-kind]").length,
      publish: document.querySelectorAll('[data-message-kind="task-publish"]').length,
      response: document.querySelectorAll('[data-message-kind="task-response"]').length,
      reminder: document.querySelectorAll('[data-message-kind="task-reminder"]').length,
      forbiddenCards: document.querySelectorAll(
        '[data-message-kind="task-new"],[data-message-kind="star"],[data-message-kind="public"],[data-message-kind="supplement"]'
      ).length,
      unreadRows: document.querySelectorAll('.msg-row[data-unread="true"]').length
    },
    separators: {
      visible: visibleRows.length,
      firstHasSeparator: visibleRows.length ? visibleRows[0].classList.contains("has-separator") : null,
      restHaveSeparator: visibleRows.slice(1).every((row) => row.classList.contains("has-separator"))
    },
    unreadText: norm((document.querySelector("[data-unread-count]") || {}).innerText),
    groupUnreadText: norm((document.querySelector("[data-group-unread]") || {}).innerText),
    childChip: norm((document.querySelector("#messages-child") || {}).innerText),
    badgeFontSize: (() => {
      const badge = document.querySelector(".msg-badge");
      return badge ? getComputedStyle(badge).fontSize : null;
    })(),
    sheetOpen: !!document.querySelector("#message-sheet.is-open"),
    inboxVisible: visible(document.querySelector(".inbox")),
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    appHeight: Math.round((document.querySelector(".mp-app") || { getBoundingClientRect: () => ({ height: 0 }) }).getBoundingClientRect().height),
    scrollWidth: document.documentElement.scrollWidth,
    scrollHeight: document.documentElement.scrollHeight,
    errors: (window.__a6Errors || []).slice()
  };
})()`;

const LANDING = `(() => {
  const norm = (value) => (value || "").replace(/\\s+/g, " ").trim();
  const fixture = document.querySelector("#record-fixture");
  const title = document.getElementById("task-title");
  return {
    href: location.href,
    state: fixture ? fixture.getAttribute("data-record-state") : null,
    title: title ? norm(title.innerText) : null,
    text: norm((document.title || "") + " " + (document.body ? document.body.innerText : "")),
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    appHeight: Math.round((document.querySelector(".mp-app") || { getBoundingClientRect: () => ({ height: 0 }) }).getBoundingClientRect().height),
    scrollWidth: document.documentElement.scrollWidth,
    errors: (window.__a6Errors || []).slice()
  };
})()`;

const FORBIDDEN = [
  "星星",
  "公开",
  "积分",
  "连续",
  "草稿",
  "已送达",
  "老师已阅",
  "已阅",
  "单独补充",
  "一键",
  "打卡",
  "任务提醒",
  "手动提醒",
];

const PUBLISH_SUMMARY = "亲子任务：收集十片叶子，11/23 截止";
const RESPONSE_SUMMARY = "你提交的「秋天的叶子拼贴」老师已回应，点开看看";

const ok = [];
const fail = [];
function check(name, condition, detail = "") {
  if (condition) ok.push(name);
  else fail.push(`${name}${detail ? ` — ${detail}` : ""}`);
}
const eq = (name, actual, expected) =>
  check(name, actual === expected, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
const includes = (label, text, needles) => {
  const missing = needles.filter((needle) => !text.includes(needle));
  check(`${label} 文案`, missing.length === 0, missing.length ? `缺 ${missing.join(" / ")}` : "");
};
const excludes = (label, text, needles) => {
  // 22 的“不会公开”是记录态隐私说明；只允许这一处否定短语，公开任务仍禁用。
  const sanitized = String(text || "").replaceAll("不会公开", "");
  const found = needles.filter((needle) => sanitized.includes(needle));
  check(`${label} 禁用文案`, found.length === 0, found.length ? `出现 ${found.join(" / ")}` : "");
};

const initScript = `(() => {
  window.__a6Errors = [];
  window.addEventListener("error", (event) => window.__a6Errors.push("error: " + (event.message || event.error)));
  window.addEventListener("unhandledrejection", (event) => window.__a6Errors.push("rejection: " + event.reason));
  const original = console.error;
  console.error = function () {
    window.__a6Errors.push("console.error: " + Array.prototype.join.call(arguments, " "));
    return original.apply(console, arguments);
  };
})();`;

const session = await launchChrome();

async function go(query) {
  const url = `${pageUrl}${query ? `?${query}` : ""}`;
  await session.navigate(url);
  await sleep(400);
  return session.evaluate(SNAPSHOT);
}

async function click(selector) {
  const clicked = await session.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    el.click();
    return true;
  })()`);
  if (!clicked) throw new Error(`找不到可点击元素 ${selector}`);
  await sleep(150);
}

async function hrefAfterClick(selector) {
  await click(selector);
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    await sleep(100);
    try {
      return await session.evaluate("location.href");
    } catch (error) {
      // 导航中旧执行上下文被销毁属预期。
    }
  }
  throw new Error(`${selector} 点击后 5s 内无法读取 location.href`);
}

// 点击任务消息后等 22 的记录态挂好，再断言落点。
async function landAfterClick(selector, label) {
  const href = await hrefAfterClick(selector);
  const deadline = Date.now() + 5000;
  let landing = null;
  while (Date.now() < deadline) {
    await sleep(150);
    try {
      landing = await session.evaluate(LANDING);
      if (landing && landing.state) break;
    } catch (error) {
      // 导航中。
    }
  }
  if (!landing || !landing.state) throw new Error(`${label} 点击后 22 记录态未挂载（href=${href}）`);
  check(`${label} 进入 22`, landing.href.includes("22-tasks-detail"), landing.href);
  check(`${label} 390 宽`, landing.innerWidth === 390, `innerWidth=${landing.innerWidth}`);
  check(`${label} 844 高`, landing.innerHeight === 844 && landing.appHeight === 844, `innerHeight=${landing.innerHeight} appHeight=${landing.appHeight}`);
  check(`${label} 无横向溢出`, landing.scrollWidth <= 390, `scrollWidth=${landing.scrollWidth}`);
  check(`${label} 0 console error`, landing.errors.length === 0, landing.errors.join(" | "));
  excludes(`${label} 22`, landing.text, FORBIDDEN);
  return landing;
}

function assertFrame(label, snap) {
  check(`${label} 390 宽`, snap.innerWidth === 390, `innerWidth=${snap.innerWidth}`);
  check(`${label} 844 高`, snap.innerHeight === 844 && snap.appHeight === 844, `innerHeight=${snap.innerHeight} appHeight=${snap.appHeight}`);
  check(`${label} 无横向溢出`, snap.scrollWidth <= 390, `scrollWidth=${snap.scrollWidth}`);
  check(`${label} 0 console error`, snap.errors.length === 0, snap.errors.join(" | "));
}

function assertLink(label, card, state, child, taskId) {
  check(`${label} 存在`, !!card, "卡片缺失");
  if (!card) return;
  check(`${label} 链接到 22`, (card.href || "").includes("22-tasks-detail/index.html"), String(card.href));
  check(`${label} 带 record fixture`, (card.href || "").includes("fixture=record"), String(card.href));
  check(`${label} state=${state}`, card.state === state && (card.href || "").includes(`state=${state}`), `state=${card.state} href=${card.href}`);
  check(`${label} task=${taskId}`, card.taskId === taskId && (card.href || "").includes(`task=${taskId}`), `taskId=${card.taskId} href=${card.href}`);
  if (child !== "lele") {
    check(`${label} 带当前孩子 ${child}`, card.child === child && (card.href || "").includes(`child=${child}`), `child=${card.child} href=${card.href}`);
  } else {
    check(`${label} 默认孩子 ${child}`, card.child === child, `child=${card.child}`);
  }
}

function assertSeparators(label, snap) {
  check(`${label} 分隔线只在可见行之间`, snap.separators.firstHasSeparator === false && snap.separators.restHaveSeparator === true, JSON.stringify(snap.separators));
}

function assertTaskCard(label, card) {
  check(`${label} 行结构`, !!card && card.classes.includes("msg-row"), card && card.classes);
  check(`${label} 无隐藏`, !!card && card.visible, card && `visible=${card.visible}`);
}

try {
  await session.send("Page.enable");
  await session.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript });
  await session.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

  // ---- 默认（乐乐）：两张任务卡片 ----
  let snap = await go("");
  assertFrame("默认", snap);
  check("默认 两张任务卡片", snap.counts.taskCards === 2, `count=${snap.counts.taskCards}`);
  eq("默认 发布卡片数量", snap.counts.publish, 1);
  eq("默认 主回应卡片数量", snap.counts.response, 1);
  eq("默认 无提醒卡片", snap.counts.reminder, 0);
  eq("默认 无新任务/星星/公开/补充卡片", snap.counts.forbiddenCards, 0);
  eq("默认 卡片顺序", JSON.stringify(snap.order), JSON.stringify(["task-response", "task-publish"]));
  eq("默认 未读数", snap.unreadText, "5");
  eq("默认 本组未读数", snap.groupUnreadText, "5");
  includes("默认", snap.text, [
    "消息",
    "你提交的「秋天的叶子拼贴」老师已回应，点开看看",
    "亲子任务：收集十片叶子，11/23 截止",
    "老师回应",
    "任务",
  ]);
  excludes("默认", snap.text, ["一起做早餐", "新亲子任务：帮忙做一件家务", "任务提醒", "手动提醒"]);
  eq("默认 页头孩子", snap.childChip, "乐乐 · 小一班");
  eq("默认 徽标字号", snap.badgeFontSize, "11.5px");
  assertSeparators("默认", snap);

  assertTaskCard("默认 主回应", snap.cards["task-response"]);
  assertTaskCard("默认 发布", snap.cards["task-publish"]);
  eq("默认 主回应 sender", snap.cards["task-response"] && snap.cards["task-response"].sender, "王老师");
  eq("默认 发布 sender", snap.cards["task-publish"] && snap.cards["task-publish"].sender, "王老师");
  eq("默认 主回应徽标", snap.cards["task-response"] && snap.cards["task-response"].badge, "老师回应");
  eq("默认 发布徽标", snap.cards["task-publish"] && snap.cards["task-publish"].badge, "任务");
  check("默认 主回应未读", snap.cards["task-response"] && snap.cards["task-response"].unread === "true");
  check("默认 发布未读", snap.cards["task-publish"] && snap.cards["task-publish"].unread === "true");
  assertLink("默认 主回应卡片", snap.cards["task-response"], "responded", "lele", "leaf-collage");
  assertLink("默认 发布卡片", snap.cards["task-publish"], "pending", "lele", "collect-leaves");
  excludes("默认", snap.text, FORBIDDEN);

  // ---- 筛选：两张卡片都归 teacher，系统筛选不出现 ----
  await click('[data-filter="teacher"]');
  snap = await session.evaluate(SNAPSHOT);
  check("老师筛选 任务卡片可见", ["task-response", "task-publish"].every((kind) => snap.cards[kind] && snap.cards[kind].visible));
  assertSeparators("老师筛选", snap);

  await click('[data-filter="system"]');
  snap = await session.evaluate(SNAPSHOT);
  check("系统筛选 任务卡片隐藏", ["task-response", "task-publish"].every((kind) => snap.cards[kind] && !snap.cards[kind].visible));
  assertSeparators("系统筛选", snap);

  await click('[data-filter="all"]');
  snap = await session.evaluate(SNAPSHOT);
  check("全部筛选 任务卡片可见", ["task-response", "task-publish"].every((kind) => snap.cards[kind] && snap.cards[kind].visible));
  assertSeparators("全部筛选", snap);

  // ---- 全部已读 ----
  await click("[data-mark-all]");
  snap = await session.evaluate(SNAPSHOT);
  eq("全部已读 未读数", snap.unreadText, "0");
  check("全部已读 任务卡片仍在", snap.counts.taskCards === 2);
  check("全部已读 任务卡片已读", ["task-response", "task-publish"].every((kind) => snap.cards[kind] && snap.cards[kind].unread === "false"));

  // ---- 非任务行仍打开详情抽屉 ----
  snap = await go("");
  await click('[data-od-id="message-row-lilaoshi-sleep"]');
  snap = await session.evaluate(SNAPSHOT);
  check("非任务行 打开详情抽屉", snap.sheetOpen);
  check("非任务行 留在 30", snap.inboxVisible);

  // ---- 真实点击：两张卡片进入 22 对应记录态（乐乐） ----
  snap = await go("");
  let landing = await landAfterClick('[data-message-kind="task-response"]', "主回应");
  check("主回应 落点 state=responded", landing.state === "responded", `state=${landing.state}`);
  includes("主回应 落点", landing.text, ["秋天的叶子拼贴", "老师已回应", "拼贴画里的银杏叶很抢眼", "王老师 · 今天 08:50", "乐乐"]);

  snap = await go("");
  landing = await landAfterClick('[data-message-kind="task-publish"]', "发布");
  check("发布 落点 state=pending", landing.state === "pending", `state=${landing.state}`);
  includes("发布 落点", landing.text, ["收集十片叶子", "任务要求", "提交记录", "待提交", "王老师", "截止 11 月 23 日"]);
  excludes("发布 落点", landing.text, ["老师已回应"]);

  // ---- 当前孩子上下文：?child=duoduo ----
  snap = await go("child=duoduo");
  assertFrame("朵朵", snap);
  const duoduoTaskText = ["task-response", "task-publish"]
    .map((kind) => (snap.cards[kind] || {}).text || "")
    .join(" ");
  includes("朵朵 任务", duoduoTaskText, [
    "你提交的「和爸爸妈妈读绘本」老师已回应，点开看看",
    "亲子任务：我会自己穿鞋，今天 20:00 截止",
    "老师回应",
    "任务",
  ]);
  eq("朵朵 页头孩子", snap.childChip, "朵朵 · 小二班");
  eq("朵朵 主回应 sender", snap.cards["task-response"] && snap.cards["task-response"].sender, "李老师");
  eq("朵朵 发布 sender", snap.cards["task-publish"] && snap.cards["task-publish"].sender, "李老师");
  excludes("朵朵 任务", duoduoTaskText, ["乐乐", "王老师"]);
  excludes("朵朵 禁用文案", snap.text, FORBIDDEN);
  assertLink("朵朵 主回应卡片", snap.cards["task-response"], "responded", "duoduo", "reading");
  assertLink("朵朵 发布卡片", snap.cards["task-publish"], "pending", "duoduo", "shoes");
  assertSeparators("朵朵", snap);

  landing = await landAfterClick('[data-message-kind="task-response"]', "朵朵主回应");
  check("朵朵主回应 落点 state=responded", landing.state === "responded", `state=${landing.state}`);
  includes("朵朵主回应 落点", landing.text, ["和爸爸妈妈读绘本", "老师已回应", "朵朵读得很认真", "李老师 · 今天 08:55", "朵朵"]);
  excludes("朵朵主回应 落点", landing.text, ["乐乐", "王老师"]);

  snap = await go("child=duoduo");
  landing = await landAfterClick('[data-message-kind="task-publish"]', "朵朵发布");
  check("朵朵发布 落点 state=pending", landing.state === "pending", `state=${landing.state}`);
  includes("朵朵发布 落点", landing.text, ["我会自己穿鞋", "李老师", "待提交"]);
  excludes("朵朵发布 落点", landing.text, ["乐乐", "今天最开心的事"]);

  // ---- 空态仍可用；任务卡片只在列表态出现 ----
  snap = await go("state=empty");
  assertFrame("空态", snap);
  check("空态 列表隐藏", !snap.inboxVisible);
  includes("空态", snap.text, ["暂时没有新消息"]);

  // ---- 所有状态再扫一遍禁用文案与 console ----
  for (const query of ["", "child=duoduo", "state=detail", "state=empty"]) {
    const label = query ? `state ${query}` : "默认";
    const scan = await go(query);
    excludes(label, scan.text, FORBIDDEN);
    check(`${label} 0 console error`, scan.errors.length === 0, scan.errors.join(" | "));
    check(`${label} 390 宽`, scan.innerWidth === 390, `innerWidth=${scan.innerWidth}`);
    check(`${label} 无横向溢出`, scan.scrollWidth <= 390, `scrollWidth=${scan.scrollWidth}`);
  }
} finally {
  await session.close();
}

console.log(`A6 家长 30 任务消息检查：${ok.length} 通过，${fail.length} 失败。`);
for (const item of fail) console.log(`FAIL ${item}`);
process.exitCode = fail.length ? 1 : 0;
