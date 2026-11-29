#!/usr/bin/env node
/**
 * A8 (#232 / T03) · 家长 demo_state 跨页检查。
 *
 * 一条真实链路、同一个 page context 走完：
 *   06 通知列表 → 07a 确认 → 06 已确认 → 01 首页角标清零
 *   → 31 我的 → 30 消息（确认消息已读）→ 22 发布任务 pending
 *   → 30（未读减一）→ 22 老师回应 responded。
 *
 * 状态只走 query string，不依赖 file:// localStorage；因此断言 URL 里
 * 确实带着 demo_state，并且目标页按它回写 DOM，而不只是文案碰巧相同。
 *
 *   node _shared/a8-demo-state-check.mjs
 */
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { launchChrome, sleep } from "./lib/cdp.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const urlOf = (slug) => pathToFileURL(path.join(root, "parent-chosen", slug, "index.html")).href;

const DEMO_STATE_SRC = fs.readFileSync(path.join(here, "demo-state.js"), "utf8");

const PAGE = `(() => {
  const norm = (value) => (value || "").replace(/\\s+/g, " ").trim();
  const visible = (el) => {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return !el.hidden && rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
  };
  return {
    href: location.href,
    path: location.pathname,
    search: location.search,
    title: document.title,
    text: norm(document.title + " " + (document.body ? document.body.innerText : "")),
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    scrollWidth: document.documentElement.scrollWidth,
    errors: (window.__a8Errors || []).slice(),
    stateParam: new URLSearchParams(location.search).get("demo_state")
  };
})()`;

const NOTICE_06 = `(() => {
  const norm = (value) => (value || "").replace(/\\s+/g, " ").trim();
  const card = document.querySelector('[data-od-id="notice-card-flu-vaccine"]');
  const badge = card ? card.querySelector("[data-confirm-badge]") : null;
  const empty = document.querySelector("[data-filter-empty]");
  return {
    href: location.href,
    needConfirm: card ? card.dataset.needConfirm : null,
    unread: card ? card.dataset.unread : null,
    badge: badge ? norm(badge.innerText) : null,
    cardText: card ? norm(card.innerText) : null,
    cardHidden: card ? card.hidden : null,
    filterEmptyVisible: (() => {
      if (!empty || empty.hidden) return false;
      const rect = empty.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    })(),
    filterEmptyText: empty ? norm(empty.innerText) : null,
    text: norm(document.title + " " + (document.body ? document.body.innerText : "")),
    errors: (window.__a8Errors || []).slice()
  };
})()`;

const HOME_01 = `(() => {
  const norm = (value) => (value || "").replace(/\\s+/g, " ").trim();
  const badge = document.querySelector(".pending-badge");
  const link = document.querySelector('[data-od-id="quick-notifications"]');
  const sr = link ? link.querySelector(".sr-only") : null;
  return {
    href: location.href,
    badgeHidden: badge ? badge.hidden : null,
    badgeText: badge ? norm(badge.innerText) : null,
    hasPending: link ? link.classList.contains("has-pending") : null,
    srText: sr ? norm(sr.textContent) : null,
    overline: norm((document.querySelector(".page-overline") || {}).innerText),
    text: norm(document.title + " " + (document.body ? document.body.innerText : "")),
    errors: (window.__a8Errors || []).slice()
  };
})()`;

const PROFILE_31 = `(() => {
  const norm = (value) => (value || "").replace(/\\s+/g, " ").trim();
  const option = document.getElementById("child-option-duoduo");
  return {
    href: location.href,
    childName: norm((document.getElementById("child-name") || {}).innerText),
    duoduoOption: option ? norm(option.textContent) : null,
    duoduoMeta: option ? option.getAttribute("data-child-row-meta") : null,
    text: norm(document.title + " " + (document.body ? document.body.innerText : "")),
    errors: (window.__a8Errors || []).slice()
  };
})()`;

const MESSAGES_30 = `(() => {
  const norm = (value) => (value || "").replace(/\\s+/g, " ").trim();
  const row = (id) => document.querySelector('[data-message-id="' + id + '"]');
  const info = (el) => {
    if (!el) return null;
    const dot = el.querySelector(".unread-dot");
    const badge = el.querySelector(".msg-badge");
    return {
      unread: el.dataset.unread,
      href: el.getAttribute("data-href"),
      taskId: el.getAttribute("data-task-id"),
      taskState: el.getAttribute("data-task-state"),
      badge: badge ? norm(badge.innerText) : null,
      dotVisible: dot ? !dot.hidden : false,
      text: norm(el.innerText)
    };
  };
  return {
    href: location.href,
    totalUnread: norm((document.querySelector("[data-unread-count]") || {}).innerText),
    confirm: info(row("wanglaoshi-confirm-flu")),
    publish: info(row("task-publish-lele")),
    response: info(row("task-response-lele")),
    text: norm(document.title + " " + (document.body ? document.body.innerText : "")),
    errors: (window.__a8Errors || []).slice()
  };
})()`;

const TASK_22 = `(() => {
  const norm = (value) => (value || "").replace(/\\s+/g, " ").trim();
  const fixture = document.querySelector("#record-fixture");
  const title = document.getElementById("task-title");
  return {
    href: location.href,
    state: fixture ? fixture.getAttribute("data-record-state") : null,
    title: title ? norm(title.innerText) : null,
    text: norm(document.title + " " + (document.body ? document.body.innerText : "")),
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    scrollWidth: document.documentElement.scrollWidth,
    errors: (window.__a8Errors || []).slice()
  };
})()`;

const ok = [];
const fail = [];
function check(name, condition, detail = "") {
  if (condition) ok.push(name);
  else fail.push(`${name}${detail ? ` — ${detail}` : ""}`);
}
const eq = (name, actual, expected) =>
  check(name, actual === expected, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
const includes = (label, text, needles) => {
  const missing = needles.filter((needle) => !String(text || "").includes(needle));
  check(`${label} 文案`, missing.length === 0, missing.length ? `缺 ${missing.join(" / ")}` : "");
};
const excludes = (label, text, needles) => {
  const found = needles.filter((needle) => String(text || "").includes(needle));
  check(`${label} 禁用文案`, found.length === 0, found.length ? `出现 ${found.join(" / ")}` : "");
};

const initScript = `(() => {
  window.__a8Errors = [];
  window.addEventListener("error", (event) => window.__a8Errors.push("error: " + (event.message || event.error)));
  window.addEventListener("unhandledrejection", (event) => window.__a8Errors.push("rejection: " + event.reason));
  const original = console.error;
  console.error = function () {
    window.__a8Errors.push("console.error: " + Array.prototype.join.call(arguments, " "));
    return original.apply(console, arguments);
  };
})();`;

const session = await launchChrome();

async function evaluate(expression) {
  return session.evaluate(expression);
}

async function waitFor(expression, what, timeout = 8000) {
  const deadline = Date.now() + timeout;
  let last = null;
  while (Date.now() < deadline) {
    await sleep(120);
    try {
      last = await evaluate(expression);
      if (last) return last;
    } catch (error) {
      // 导航中旧执行上下文被销毁属预期。
    }
  }
  throw new Error(`等待超时：${what}`);
}

async function click(selector) {
  const clicked = await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    el.click();
    return true;
  })()`);
  if (!clicked) throw new Error(`找不到可点击元素 ${selector}`);
}

async function clickAndWait(selector, expression, what) {
  await click(selector);
  return waitFor(expression, what);
}

function assertFrame(label, page) {
  check(`${label} 390 宽`, page.innerWidth === 390, `innerWidth=${page.innerWidth}`);
  check(`${label} 无横向溢出`, page.scrollWidth <= 390, `scrollWidth=${page.scrollWidth}`);
  check(`${label} 0 console error`, page.errors.length === 0, page.errors.join(" | "));
}

function stateHas(page, pairs) {
  const raw = page.stateParam || "";
  return pairs.every((pair) => raw.includes(pair));
}

try {
  await session.send("Page.enable");
  await session.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript });
  await session.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

  // ---- 静态门禁：demo_state 只能走 query string ----
  check("demo-state 不写 localStorage", !/\blocalStorage\s*[.\[]|\bsessionStorage\s*[.\[]/.test(DEMO_STATE_SRC), "源码出现 localStorage/sessionStorage 调用");
  check("demo-state 用 replaceState 写当前 URL", DEMO_STATE_SRC.includes("history.replaceState"), "缺少 replaceState");
  check("demo-state 读取 demo_state 参数", DEMO_STATE_SRC.includes("'demo_state'"), "缺少参数名");

  // ---- 06：流感通知待确认 ----
  await session.navigate(urlOf("06-notice-index"));
  let snap = await waitFor(`(() => {
    const card = document.querySelector('[data-od-id="notice-card-flu-vaccine"]');
    return card && card.dataset.needConfirm === "true" ? ${NOTICE_06} : null;
  })()`, "06 待确认卡");
  let page = await evaluate(PAGE);
  assertFrame("06 初始", { ...page, ...snap });
  eq("06 初始 待我确认", snap.badge, "待我确认");
  eq("06 初始 需要确认", snap.needConfirm, "true");
  check("06 初始 无 demo_state", !page.stateParam, page.stateParam);

  // ---- 07a：真实点击确认，状态写进 URL ----
  await clickAndWait(
    '[data-od-id="notice-card-flu-vaccine"]',
    `location.pathname.includes("07a-notice-confirm") ? ${PAGE} : null`,
    "进入 07a"
  );
  let page07a = await evaluate(`(() => {
    const app = document.getElementById("app");
    const banner = document.getElementById("confirm-banner");
    const bar = document.getElementById("action-bar");
    return {
      href: location.href,
      state: app ? app.dataset.state : null,
      bannerHidden: banner ? banner.hidden : null,
      barHidden: bar ? bar.hidden : null,
      text: (document.body ? document.body.innerText : "").replace(/\\s+/g, " ").trim(),
      errors: (window.__a8Errors || []).slice()
    };
  })()`);
  eq("07a 初始 state", page07a.state, "default");
  eq("07a 初始 无确认横幅", page07a.bannerHidden, true);
  eq("07a 初始 有确认按钮", page07a.barHidden, false);
  includes("07a 固定演示时钟", page07a.text, ["昨天 16:20", "今天 10:20"]);

  await click("#confirm-cta");
  const confirmed = await waitFor(`(() => {
    const app = document.getElementById("app");
    if (!app || app.dataset.state !== "confirmed") return null;
    const banner = document.getElementById("confirm-banner");
    const bar = document.getElementById("action-bar");
    return {
      href: location.href,
      search: location.search,
      stateParam: new URLSearchParams(location.search).get("demo_state"),
      bannerHidden: banner ? banner.hidden : null,
      barHidden: bar ? bar.hidden : null,
      text: (document.body ? document.body.innerText : "").replace(/\\s+/g, " ").trim(),
      errors: (window.__a8Errors || []).slice()
    };
  })()`, "07a 确认完成");
  includes("07a 确认回执", confirmed.text, ["已确认收到", "11月12日 10:20", "已读"]);
  eq("07a 确认后 隐藏按钮条", confirmed.barHidden, true);
  eq("07a 确认后 显示横幅", confirmed.bannerHidden, false);
  check(
    "07a URL 写入 notice 确认",
    stateHas(confirmed, ["notice.flu-vaccine=confirmed"]),
    confirmed.stateParam
  );
  check(
    "07a URL 写入消息已读",
    stateHas(confirmed, ["message.wanglaoshi-confirm-flu=read"]),
    confirmed.stateParam
  );

  // ---- 07a → 06：已确认回写，待我确认筛选为空 ----
  snap = await clickAndWait(
    "#back-button",
    `(() => {
      const card = document.querySelector('[data-od-id="notice-card-flu-vaccine"]');
      if (!location.pathname.includes("06-notice-index") || !card || card.dataset.needConfirm !== "false") return null;
      return ${NOTICE_06};
    })()`,
    "06 已确认回写"
  );
  page = await evaluate(PAGE);
  assertFrame("06 已确认", { ...page, ...snap });
  check("06 已确认 保留 demo_state", stateHas(page, ["notice.flu-vaccine=confirmed"]), page.stateParam);
  eq("06 已确认 徽标", snap.badge, "已确认");
  eq("06 已确认 unread=false", snap.unread, "false");
  excludes("06 已确认 卡片", snap.cardText, ["待我确认"]);

  await click('[data-filter="pending"]');
  await sleep(200);
  snap = await evaluate(NOTICE_06);
  check("06 待我确认筛选为空", snap.filterEmptyVisible, "空态未显示");
  includes("06 待我确认空态", snap.filterEmptyText, ["没有待我确认的通知", "都确认过了"]);
  eq("06 待我确认筛选 卡隐藏", snap.cardHidden, true);

  // ---- 06 → 01：首页角标清零 ----
  snap = await clickAndWait(
    '[data-od-id="notice-back"]',
    `location.pathname.includes("01-home") ? ${HOME_01} : null`,
    "06 返回 01"
  );
  page = await evaluate(PAGE);
  assertFrame("01 已确认", page);
  await sleep(400);
  snap = await evaluate(HOME_01);
  includes("01 已确认", snap.text, ["07:52 到园", "乐乐"]);
  eq("01 演示时钟", snap.overline, "11 月 12 日 · 周四 · 晴");
  eq("01 角标隐藏", snap.badgeHidden, true);
  eq("01 无 has-pending", snap.hasPending, false);
  eq("01 读屏文案", snap.srText, "没有待我确认的通知");
  check("01 保留 demo_state", stateHas(page, ["notice.flu-vaccine=confirmed"]), page.stateParam);

  // ---- 01 → 31：孩子夹具（朵朵 = 小二班） ----
  snap = await clickAndWait(
    '[data-od-id="tab-profile"]',
    `location.pathname.includes("31-profile") ? ${PROFILE_31} : null`,
    "tab 进入 31"
  );
  page = await evaluate(PAGE);
  assertFrame("31", page);
  check("31 保留 demo_state", stateHas(page, ["notice.flu-vaccine=confirmed"]), page.stateParam);
  eq("31 默认孩子", snap.childName, "乐乐");
  includes("31 朵朵夹具", snap.duoduoOption, ["朵朵", "小二班 · 4 岁 6 个月"]);
  eq("31 朵朵行 meta", snap.duoduoMeta, "小二班 · 阳光幼儿园");
  const children = await evaluate(`(() => {
    if (!window.DemoFixtures) return null;
    const lele = window.DemoFixtures.CHILDREN.lele;
    const duoduo = window.DemoFixtures.CHILDREN.duoduo;
    return {
      leleParentAccounts: lele.parentAccounts,
      leleLabel: lele.label,
      duoduoClass: duoduo.className,
      duoduoLabel: duoduo.label
    };
  })()`);
  check("孩子夹具存在", !!children, "DemoFixtures 未加载");
  eq("乐乐可绑定 2 位家长", children && children.leleParentAccounts, 2);
  eq("乐乐班级", children && children.leleLabel, "乐乐 · 小一班");
  eq("朵朵班级", children && children.duoduoClass, "小二班");
  eq("朵朵标签", children && children.duoduoLabel, "朵朵 · 小二班");

  // ---- 31 → 30：确认消息已读，未读 5 → 4 ----
  snap = await clickAndWait(
    '[data-od-id="setting-messages"]',
    `(() => {
      const row = document.querySelector('[data-message-id="wanglaoshi-confirm-flu"]');
      const count = document.querySelector("[data-unread-count]");
      if (!location.pathname.includes("30-messages") || !row || !count) return null;
      return ${MESSAGES_30};
    })()`,
    "31 进入 30"
  );
  page = await evaluate(PAGE);
  assertFrame("30 确认后", page);
  check("30 保留 demo_state", stateHas(page, ["message.wanglaoshi-confirm-flu=read"]), page.stateParam);
  eq("30 确认消息已读", snap.confirm.unread, "false");
  eq("30 确认消息无红点", snap.confirm.dotVisible, false);
  eq("30 确认消息徽标回写", snap.confirm.badge, "已确认");
  eq("30 未读数 4", snap.totalUnread, "4");
  includes("30 任务消息共用夹具", snap.publish.text, ["收集十片叶子", "11/23 截止"]);
  includes("30 回应消息共用夹具", snap.response.text, ["秋天的叶子拼贴", "老师已回应"]);
  excludes("30 不再出现 11/27", snap.text, ["11/27", "11 月 27 日"]);

  // ---- 30 → 22：发布消息按 taskId 深链 pending 任务 ----
  snap = await clickAndWait(
    '[data-message-id="task-publish-lele"]',
    `(() => {
      if (!location.pathname.includes("22-tasks-detail")) return null;
      const fixture = document.querySelector("#record-fixture");
      if (!fixture || fixture.getAttribute("data-record-state") !== "pending") return null;
      return ${TASK_22};
    })()`,
    "30 发布消息进入 22"
  );
  page = await evaluate(PAGE);
  assertFrame("22 pending", { ...page, ...snap });
  check("22 发布 URL 带 taskId", page.href.includes("task=collect-leaves"), page.href);
  check("22 发布 URL 带 state=pending", page.href.includes("state=pending"), page.href);
  eq("22 发布任务标题", snap.title, "收集十片叶子");
  eq("22 发布任务 state", snap.state, "pending");
  includes("22 发布任务文案", snap.text, ["待提交", "截止 11 月 23 日", "王老师"]);
  excludes("22 发布任务无 11/27", snap.text, ["11/27", "11 月 27 日"]);

  // ---- 22 → 30：history.back 保留 demo_state，发布消息也已读 ----
  await evaluate("history.back()");
  snap = await waitFor(`(() => {
    const count = document.querySelector("[data-unread-count]");
    if (!location.pathname.includes("30-messages") || !count) return null;
    const row = document.querySelector('[data-message-id="task-publish-lele"]');
    if (!row || row.dataset.unread !== "false") return null;
    return ${MESSAGES_30};
  })()`, "返回 30 并读到发布消息已读");
  page = await evaluate(PAGE);
  eq("30 返回后未读数 3", snap.totalUnread, "3");
  eq("30 发布消息已读", snap.publish.unread, "false");
  eq("30 发布消息无红点", snap.publish.dotVisible, false);
  check("30 URL 保留发布已读", stateHas(page, ["message.task-publish-lele=read"]), page.stateParam);
  check("30 URL 保留确认已读", stateHas(page, ["message.wanglaoshi-confirm-flu=read"]), page.stateParam);

  // ---- 30 → 22：回应消息按 taskId 深链 responded 任务 ----
  snap = await clickAndWait(
    '[data-message-id="task-response-lele"]',
    `(() => {
      if (!location.pathname.includes("22-tasks-detail")) return null;
      const fixture = document.querySelector("#record-fixture");
      if (!fixture || fixture.getAttribute("data-record-state") !== "responded") return null;
      return ${TASK_22};
    })()`,
    "30 回应消息进入 22"
  );
  page = await evaluate(PAGE);
  assertFrame("22 responded", { ...page, ...snap });
  check("22 回应 URL 带 taskId", page.href.includes("task=leaf-collage"), page.href);
  check("22 回应 URL 带 state=responded", page.href.includes("state=responded"), page.href);
  eq("22 回应任务标题", snap.title, "秋天的叶子拼贴");
  eq("22 回应任务 state", snap.state, "responded");
  includes("22 回应任务文案", snap.text, ["老师已回应", "拼贴画里的银杏叶很抢眼", "截止 11 月 23 日"]);
  excludes("22 回应任务无 11/27", snap.text, ["11/27", "11 月 27 日"]);
} finally {
  await session.close();
}

console.log(`A8 demo_state 跨页检查：${ok.length} 通过，${fail.length} 失败。`);
for (const item of fail) console.log(`FAIL ${item}`);
process.exitCode = fail.length ? 1 : 0;
