#!/usr/bin/env node
/**
 * A5b (#193) · 家长 22 记录型任务终态检查。
 *
 * 走 A0 (#186) 的 record fixture：只有 `?fixture=record` 才渲染记录面，
 * 默认仍是 #41 的 light / 观看页面。检查覆盖 ticket #193 验收：
 *   - 已结束未提交 / 已结束可补交 / 已结束已回应 / 已结束未回应；
 *   - 未绑定 / 任务不存在或已撤回；
 *   - 历史保留：已结束仍能看到当时的提交与老师回应/补充；
 *   - 未回应不伪造回应；allow-late 可补交，不允许则关闭；
 *   - 21 传入的 child=duoduo 被 22 消费，且 22 不提供本地孩子切换；
 *   - 不显示 points / star / public / draft / 老师已阅；
 *   - 390 × 844、无横向溢出、0 console error。
 *
 *   node _shared/a5b-task-terminal-check.mjs
 */
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { launchChrome, sleep } from "./lib/cdp.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const pageFile = path.join(here, "..", "parent-chosen", "22-tasks-detail", "index.html");
const pageUrl = pathToFileURL(pageFile).href;

const SELECTORS = [
  "#record-fixture",
  "#record-req-card",
  "#record-compose-card",
  "#record-waiting-card",
  "#record-response-card",
  "#record-closed-card",
  "#record-unbound-card",
  "#record-missing-card",
  "#record-actions",
  "#record-input",
  "#record-submit",
  "#record-dock",
  "#record-supplement-tag",
  "#record-supplement-dot",
  "#record-bind",
  "#record-closed-back",
  "#record-missing-back",
  "#child-sheet",
  ".task-head",
  ".task-meta",
];

const SNAPSHOT = `(() => {
  const norm = (value) => (value || "").replace(/\\s+/g, " ").trim();
  const visible = (el) => {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return !el.hidden && rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
  };
  const vis = {};
  const hrefs = {};
  for (const selector of ${JSON.stringify(SELECTORS)}) {
    const el = document.querySelector(selector);
    vis[selector] = visible(el);
    if (el && el.getAttribute && el.getAttribute("href")) hrefs[selector] = el.getAttribute("href");
  }
  const fixture = document.querySelector("#record-fixture");
  const input = document.querySelector("#record-input");
  const submit = document.querySelector("#record-submit");
  const response = document.querySelector("#record-response-card");
  const requirements = document.querySelector("#record-req-card");
  const app = document.querySelector(".mp-app");
  const pageChild = document.getElementById("page-child");
  return {
    text: norm((document.title || "") + " " + (document.body ? document.body.innerText : "")),
    counts: {
      record: document.querySelectorAll('[data-task-type="record"]').length,
      recordState: document.querySelectorAll("[data-record-state]").length,
      fixture: document.querySelectorAll("#record-fixture").length,
      light: document.querySelectorAll('[data-task-type="light"]').length,
      previewPhotos: document.querySelectorAll("#record-photo-preview .photo").length,
      submittedPhotos: document.querySelectorAll("#record-submitted-photo .photo").length,
      stickers: Array.prototype.filter.call(
        document.querySelectorAll("#record-response-card .record-sticker svg"),
        visible
      ).length,
      visibleChildOptions: Array.prototype.filter.call(
        document.querySelectorAll(".child-option"),
        visible
      ).length
    },
    state: fixture ? fixture.getAttribute("data-record-state") : null,
    pageChild: pageChild ? norm(pageChild.innerText) : null,
    inputValue: input ? input.value : null,
    submitDisabled: submit ? submit.disabled : null,
    submitText: submit ? norm(submit.textContent) : null,
    submitRect: submit ? {
      top: Math.round(submit.getBoundingClientRect().top),
      bottom: Math.round(submit.getBoundingClientRect().bottom)
    } : null,
    responseBeforeRequirements: response && requirements
      ? !!(response.compareDocumentPosition(requirements) & Node.DOCUMENT_POSITION_FOLLOWING)
      : null,
    vis,
    hrefs,
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    appHeight: app ? Math.round(app.getBoundingClientRect().height) : null,
    errors: (window.__a5bErrors || []).slice()
  };
})()`;

const FORBIDDEN = [
  "老师已阅",
  "已阅",
  "公开",
  "星星",
  "积分",
  "草稿",
  "一键",
  "完成型",
  "今天完成了吗？",
  "打卡",
  "观看型",
];

const LELE_ONLY = ["乐乐", "小一班", "王老师"];

const initScript = `(() => {
  window.__a5bErrors = [];
  window.addEventListener("error", (event) => window.__a5bErrors.push("error: " + (event.message || event.error)));
  window.addEventListener("unhandledrejection", (event) => window.__a5bErrors.push("rejection: " + event.reason));
  const original = console.error;
  console.error = function () {
    window.__a5bErrors.push("console.error: " + Array.prototype.join.call(arguments, " "));
    return original.apply(console, arguments);
  };
})();`;

const ok = [];
const fail = [];
function check(name, condition, detail = "") {
  if (condition) ok.push(name);
  else fail.push(`${name}${detail ? ` — ${detail}` : ""}`);
}
const includes = (label, text, needles) => {
  const missing = needles.filter((needle) => !text.includes(needle));
  check(`${label} 文案`, missing.length === 0, missing.length ? `缺 ${missing.join(" / ")}` : "");
};
const excludes = (label, text, needles) => {
  // “不会公开”是隐私说明，不是公开任务；扫禁用词前先去掉这个唯一允许的否定短语。
  const sanitized = String(text || "").replaceAll("不会公开", "");
  const found = needles.filter((needle) => sanitized.includes(needle));
  check(`${label} 禁用文案`, found.length === 0, found.length ? `出现 ${found.join(" / ")}` : "");
};
const eq = (label, actual, expected) =>
  check(label, actual === expected, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
const visible = (snap, selector) => !!snap.vis[selector];
const hidden = (snap, selector) => !snap.vis[selector];

const session = await launchChrome();

async function go(query) {
  const url = `${pageUrl}${query ? `?${query}` : ""}`;
  await session.navigate(url);
  await sleep(350);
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
  await sleep(120);
}

async function type(value) {
  await session.evaluate(`(() => {
    const el = document.querySelector("#record-input");
    if (!el) return false;
    el.value = ${JSON.stringify(value)};
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  })()`);
  await sleep(50);
}

function assertFrame(label, snap) {
  check(`${label} 390 宽`, snap.innerWidth === 390, `innerWidth=${snap.innerWidth}`);
  check(`${label} 844 高`, snap.innerHeight === 844 && snap.appHeight === 844, `innerHeight=${snap.innerHeight} appHeight=${snap.appHeight}`);
  check(`${label} 无横向溢出`, snap.scrollWidth <= 390, `scrollWidth=${snap.scrollWidth}`);
  check(`${label} 0 console error`, snap.errors.length === 0, snap.errors.join(" | "));
}

function assertRecordMarker(label, snap) {
  check(`${label} marker`, snap.counts.record === 1, `count=${snap.counts.record}`);
  check(`${label} record state`, snap.counts.recordState === 1, `count=${snap.counts.recordState}`);
  check(`${label} #record-fixture`, snap.counts.fixture === 1, `count=${snap.counts.fixture}`);
}

function assertNoChildSwitcher(label, snap) {
  check(
    `${label} 无本地切孩子`,
    hidden(snap, "#child-sheet") && snap.counts.visibleChildOptions === 0,
    `visible=${snap.counts.visibleChildOptions}`
  );
}

try {
  await session.send("Page.enable");
  await session.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript });
  await session.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

  // ---- 默认 light 页面不进入 record 面 ----
  let snap = await go("");
  assertFrame("默认", snap);
  eq("默认 无 record marker", snap.counts.record, 0);
  eq("默认 无 record state", snap.counts.recordState, 0);
  eq("默认 无 #record-fixture", snap.counts.fixture, 0);
  check("默认 保留 light 面", snap.counts.light >= 1, `count=${snap.counts.light}`);
  includes("默认", snap.text, ["完成型", "已记录"]);
  excludes("默认", snap.text, ["记录型", "已结束 · 未提交", "任务不存在或已撤回", "先绑定孩子"]);

  // ---- 记录态下 light 的孩子抽屉不能再被 app.js 打开 ----
  snap = await go("fixture=record&state=child");
  assertFrame("记录态 child 参数", snap);
  eq("记录态 child 参数 state", snap.state, "pending");
  assertNoChildSwitcher("记录态 child 参数", snap);
  excludes("记录态 child 参数", snap.text, ["选择孩子", "这次任务记录给谁", "已绑定手机号"]);

  // ---- 已结束 · 未提交但可补交 ----
  snap = await go("fixture=record&state=late");
  assertFrame("可补交", snap);
  assertRecordMarker("可补交", snap);
  eq("可补交 state", snap.state, "late");
  eq("可补交 页头", snap.pageChild, "乐乐 · 小一班");
  includes("可补交", snap.text, [
    "收集十片叶子",
    "一次性",
    "可补交",
    "任务已结束 · 老师允许补交",
    "截止 11 月 11 日 · 可补交至 11 月 23 日",
    "补交记录",
    "提交补交",
    "仅本班老师可见，不会公开。",
    "补交后老师会看到；任务已结束，提交后不能再修改或撤回。",
  ]);
  excludes("可补交", snap.text, FORBIDDEN.concat(["未提交", "老师的回应"]));
  check("可补交 表单可见", visible(snap, "#record-compose-card") && visible(snap, "#record-input") && visible(snap, "#record-submit"));
  check("可补交 提交条常驻", visible(snap, "#record-dock"), JSON.stringify(snap.vis["#record-dock"]));
  check(
    "可补交 提交在首屏内",
    !!snap.submitRect && snap.submitRect.top >= 0 && snap.submitRect.bottom <= 844,
    JSON.stringify(snap.submitRect)
  );
  check("可补交 空内容禁用提交", snap.submitDisabled === true, `disabled=${snap.submitDisabled}`);
  check("可补交 等待/回应/关闭隐藏", hidden(snap, "#record-waiting-card") && hidden(snap, "#record-response-card") && hidden(snap, "#record-closed-card"));
  assertNoChildSwitcher("可补交", snap);

  // 补交后进入「已补交 · 等老师看到」，历史保留且不再可改/撤回。
  await type("补交：今天补捡了十片叶子。");
  await click("#record-submit");
  await sleep(1000);
  snap = await session.evaluate(SNAPSHOT);
  eq("补交后 state", snap.state, "late-waiting");
  includes("补交后", snap.text, ["已补交 · 等老师看到", "补交：今天补捡了十片叶子。", "任务已结束，补交已保留；老师仍可回应。"]);
  check("补交后 表单隐藏", hidden(snap, "#record-compose-card"));
  check("补交后 修改撤回隐藏", hidden(snap, "#record-actions"));
  includes("补交后", snap.text, ["已补交，等老师看到"]);
  assertFrame("补交后", snap);

  // 深链补交结果也能看到历史。
  snap = await go("fixture=record&state=late-waiting");
  assertFrame("已补交", snap);
  assertRecordMarker("已补交", snap);
  eq("已补交 state", snap.state, "late-waiting");
  includes("已补交", snap.text, ["我的提交", "补交了十片叶子", "已补交 · 等老师看到"]);
  check("已补交 修改撤回隐藏", hidden(snap, "#record-actions"));

  // ---- 已结束 · 未提交（不允许补交 → 截止关闭）----
  snap = await go("fixture=record&state=ended-missing");
  assertFrame("已结束未提交", snap);
  assertRecordMarker("已结束未提交", snap);
  eq("已结束未提交 state", snap.state, "ended-missing");
  includes("已结束未提交", snap.text, [
    "今天最开心的事",
    "已结束 · 未提交",
    "这次任务已结束",
    "截止 11 月 11 日 20:00，未提交。",
    "已结束的任务不能补交",
    "返回任务列表",
  ]);
  excludes("已结束未提交", snap.text, FORBIDDEN.concat(["我的提交", "老师的回应", "未回应", "提交补交"]));
  check("已结束未提交 表单/等待/回应隐藏", hidden(snap, "#record-compose-card") && hidden(snap, "#record-waiting-card") && hidden(snap, "#record-response-card"));
  check("已结束未提交 关闭卡可见", visible(snap, "#record-closed-card"));
  check("已结束未提交 返回列表", /21-tasks\/index\.html\?fixture=record/.test(snap.hrefs["#record-closed-back"] || ""), snap.hrefs["#record-closed-back"]);
  assertNoChildSwitcher("已结束未提交", snap);

  // ---- 已结束 · 未回应：保留提交，不伪造回应 ----
  snap = await go("fixture=record&state=ended-unanswered");
  assertFrame("已结束未回应", snap);
  assertRecordMarker("已结束未回应", snap);
  eq("已结束未回应 state", snap.state, "ended-unanswered");
  includes("已结束未回应", snap.text, [
    "树叶观察记录",
    "已结束 · 未回应",
    "我的提交",
    "11 月 11 日 19:10 · 乐乐",
    "在小区捡了几片叶子，回来画了叶脉。",
    "老师这次没有回应，你的提交已保留。任务已结束，不能再修改或撤回。",
  ]);
  excludes("已结束未回应", snap.text, FORBIDDEN.concat(["老师已回应", "老师的回应", "补充未读", "老师的补充"]));
  check("已结束未回应 等待卡可见", visible(snap, "#record-waiting-card"));
  check("已结束未回应 回应卡隐藏", hidden(snap, "#record-response-card"));
  check("已结束未回应 无贴纸", snap.counts.stickers === 0, `count=${snap.counts.stickers}`);
  check("已结束未回应 修改撤回隐藏", hidden(snap, "#record-actions"));
  assertNoChildSwitcher("已结束未回应", snap);

  // ---- 已结束 · 已回应：提交 + 回应 + 补充历史都保留 ----
  snap = await go("fixture=record&state=ended-answered");
  assertFrame("已结束已回应", snap);
  assertRecordMarker("已结束已回应", snap);
  eq("已结束已回应 state", snap.state, "ended-answered");
  includes("已结束已回应", snap.text, [
    "一起做早餐",
    "每周",
    "已结束 · 已回应",
    "我的提交",
    "11 月 8 日 18:30 · 乐乐",
    "周末和乐乐一起做了早餐，他负责摆盘。",
    "任务已结束，你的提交和老师的回应都已保留。",
    "老师的回应",
    "王老师 · 今天 08:50",
    "早餐做得有模有样",
    "老师的补充",
    "补充未读",
    "下次可以让他试试打鸡蛋",
  ]);
  excludes("已结束已回应", snap.text, FORBIDDEN);
  check("已结束已回应 回应卡可见", visible(snap, "#record-response-card"));
  check("已结束已回应 回应在要求之前", snap.responseBeforeRequirements === true, `before=${snap.responseBeforeRequirements}`);
  check("已结束已回应 贴纸", snap.counts.stickers === 1, `count=${snap.counts.stickers}`);
  check("已结束已回应 补充未读圆点", visible(snap, "#record-supplement-dot"));
  check("已结束已回应 修改撤回隐藏", hidden(snap, "#record-actions"));
  assertNoChildSwitcher("已结束已回应", snap);

  // ---- 未绑定：任务可见，给出绑定入口 ----
  snap = await go("fixture=record&state=unbound");
  assertFrame("未绑定", snap);
  assertRecordMarker("未绑定", snap);
  eq("未绑定 state", snap.state, "unbound");
  eq("未绑定 页头", snap.pageChild, "未绑定孩子");
  includes("未绑定", snap.text, [
    "秋天的叶子拼贴",
    "截止 11 月 23 日",
    "未绑定",
    "先绑定孩子",
    "绑定后才能提交内容，并看到老师的回应",
    "绑定孩子",
  ]);
  excludes("未绑定", snap.text, FORBIDDEN.concat(["提交记录", "我的提交"]));
  check("未绑定 绑定卡可见", visible(snap, "#record-unbound-card"));
  check("未绑定 表单隐藏", hidden(snap, "#record-compose-card"));
  check("未绑定 绑定入口", /03-bind/.test(snap.hrefs["#record-bind"] || ""), snap.hrefs["#record-bind"]);
  check("未绑定 要求仍可见", visible(snap, "#record-req-card") && visible(snap, ".task-head"));
  assertNoChildSwitcher("未绑定", snap);

  // ---- 任务不存在 / 已撤回：明确错误态 ----
  snap = await go("fixture=record&state=missing");
  assertFrame("任务不存在", snap);
  assertRecordMarker("任务不存在", snap);
  eq("任务不存在 state", snap.state, "missing");
  includes("任务不存在", snap.text, [
    "任务不存在",
    "任务不存在或已撤回",
    "这个任务可能已被老师撤回，或链接已失效。",
    "返回任务列表",
  ]);
  excludes("任务不存在", snap.text, FORBIDDEN.concat(["任务要求", "截止", "王老师", "提交记录", "我的提交", "老师的回应"]));
  check("任务不存在 错误卡可见", visible(snap, "#record-missing-card"));
  check("任务不存在 要求/页头/截止隐藏", hidden(snap, ".task-head") && hidden(snap, ".task-meta"));
  check("任务不存在 返回列表", /21-tasks\/index\.html\?fixture=record/.test(snap.hrefs["#record-missing-back"] || ""), snap.hrefs["#record-missing-back"]);
  assertNoChildSwitcher("任务不存在", snap);

  // ---- child=duoduo：22 消费 21 传来的孩子，不落到乐乐 ----
  snap = await go("fixture=record&state=pending&child=duoduo");
  assertFrame("朵朵待提交", snap);
  eq("朵朵待提交 页头", snap.pageChild, "朵朵 · 小二班");
  includes("朵朵待提交", snap.text, ["我会自己穿鞋", "李老师", "待提交"]);
  excludes("朵朵待提交", snap.text, LELE_ONLY.concat(FORBIDDEN));
  assertNoChildSwitcher("朵朵待提交", snap);

  snap = await go("fixture=record&state=ended-answered&child=duoduo");
  assertFrame("朵朵已结束已回应", snap);
  eq("朵朵已结束已回应 页头", snap.pageChild, "朵朵 · 小二班");
  eq("朵朵已结束已回应 state", snap.state, "ended-answered");
  includes("朵朵已结束已回应", snap.text, [
    "周末找一找秋天",
    "李老师",
    "李老师 · 今天 08:55",
    "已结束 · 已回应",
    "11 月 8 日 17:20 · 朵朵",
    "周末带朵朵在小区捡了落叶",
    "朵朵把叶子按颜色分开",
    "补充未读",
    "下次可以把叶子夹在书里做书签",
  ]);
  excludes("朵朵已结束已回应", snap.text, LELE_ONLY.concat(FORBIDDEN, ["一起做早餐", "早餐做得有模有样"]));
  check("朵朵已结束已回应 补充未读圆点", visible(snap, "#record-supplement-dot"));
  assertNoChildSwitcher("朵朵已结束已回应", snap);

  snap = await go("fixture=record&state=ended-unanswered&child=duoduo");
  assertFrame("朵朵已结束未回应", snap);
  eq("朵朵已结束未回应 页头", snap.pageChild, "朵朵 · 小二班");
  includes("朵朵已结束未回应", snap.text, [
    "和爸爸妈妈读绘本",
    "李老师",
    "已结束 · 未回应",
    "《好饿的毛毛虫》",
    "老师这次没有回应",
  ]);
  excludes("朵朵已结束未回应", snap.text, LELE_ONLY.concat(FORBIDDEN, ["老师的回应", "老师已回应", "补充未读"]));
  check("朵朵已结束未回应 回应卡隐藏", hidden(snap, "#record-response-card"));
  assertNoChildSwitcher("朵朵已结束未回应", snap);

  snap = await go("fixture=record&state=late&child=duoduo");
  assertFrame("朵朵可补交", snap);
  eq("朵朵可补交 页头", snap.pageChild, "朵朵 · 小二班");
  includes("朵朵可补交", snap.text, ["收集十片叶子", "李老师", "可补交", "提交补交"]);
  excludes("朵朵可补交", snap.text, LELE_ONLY.concat(FORBIDDEN));
  assertNoChildSwitcher("朵朵可补交", snap);

  snap = await go("fixture=record&state=unbound&child=duoduo");
  assertFrame("朵朵未绑定", snap);
  eq("朵朵未绑定 页头", snap.pageChild, "未绑定孩子");
  includes("朵朵未绑定", snap.text, ["未绑定", "绑定孩子", "李老师"]);
  excludes("朵朵未绑定", snap.text, LELE_ONLY.concat(FORBIDDEN));
  assertNoChildSwitcher("朵朵未绑定", snap);

  // ---- 所有终态：marker gate / 禁用文案 / 390×844 / 0 console error ----
  const TERMINAL_STATES = ["late", "late-waiting", "ended-missing", "ended-unanswered", "ended-answered", "unbound", "missing"];
  for (const state of TERMINAL_STATES) {
    for (const query of [`fixture=record&state=${state}`, `fixture=record&state=${state}&child=duoduo`]) {
      const label = `终态 ${query}`;
      const scan = await go(query);
      assertFrame(label, scan);
      assertRecordMarker(label, scan);
      excludes(label, scan.text, FORBIDDEN);
      assertNoChildSwitcher(label, scan);
    }
  }
} finally {
  await session.close();
}

console.log(`A5b 记录型 22 终态检查：${ok.length} 通过，${fail.length} 失败。`);
for (const item of fail) console.log(`FAIL ${item}`);
process.exitCode = fail.length ? 1 : 0;
