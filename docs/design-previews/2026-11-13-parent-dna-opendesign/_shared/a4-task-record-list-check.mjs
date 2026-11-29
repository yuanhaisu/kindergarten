#!/usr/bin/env node
/**
 * A4 (#191) · 家长 21 记录型任务列表检查。
 *
 * 走 A0 (#186) 的 record fixture：只有 `?fixture=record` 才渲染记录面，
 * 默认仍是 #41 的 light / 观看页面。检查覆盖 ticket #191 验收：
 *   - 21 状态：待提交 / 等老师看到 / 老师已回应 / 已结束·未提交 /
 *     已结束·未回应 / 已结束·已回应 / 未绑定；v1 不做补交；
 *   - 周期与历史（今天 / 昨天 / 周区间 / 一次性），未读回应与补充有标识；
 *   - 多孩隔离（?state=duoduo）与未绑定（?state=unbound）；
 *   - 不显示 light / points / streak / star / public / draft / 老师已阅 / 一键完成；
 *   - 390 × 844、无横向溢出、0 console error；真实点击能进入 22 / 03 / 01。
 *
 *   node _shared/a4-task-record-list-check.mjs
 */
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { launchChrome, sleep } from "./lib/cdp.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const pageFile = path.join(here, "..", "parent-chosen", "21-tasks", "index.html");
const pageUrl = pathToFileURL(pageFile).href;

const SNAPSHOT = `(() => {
  const norm = (value) => (value || "").replace(/\\s+/g, " ").trim();
  const text = norm((document.title || "") + " " + (document.body ? document.body.innerText : ""));
  const rows = {};
  const rowHrefs = {};
  document.querySelectorAll("[data-od-id^='task-record-']").forEach((el) => {
    rows[el.getAttribute("data-od-id")] = norm(el.innerText);
    if (el.getAttribute("href")) rowHrefs[el.getAttribute("data-od-id")] = el.getAttribute("href");
  });
  const fixture = document.querySelector("#record-fixture");
  const pageChild = document.getElementById("page-child");
  return {
    text,
    rows,
    rowHrefs,
    rowCount: Object.keys(rows).length,
    editedTags: document.querySelectorAll("[data-edited-marker]").length,
    pageChild: pageChild ? norm(pageChild.innerText) : null,
    counts: {
      record: document.querySelectorAll('[data-task-type="record"]').length,
      recordState: document.querySelectorAll("[data-record-state]").length,
      fixture: document.querySelectorAll("#record-fixture").length,
      light: document.querySelectorAll('[data-task-type="light"]').length
    },
    state: fixture ? fixture.getAttribute("data-record-state") : null,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    scrollWidth: document.documentElement.scrollWidth,
    scrollHeight: document.documentElement.scrollHeight,
    errors: (window.__a4Errors || []).slice()
  };
})()`;

const FORBIDDEN = [
  "老师已阅",
  "已阅",
  "公开",
  "星星",
  "积分",
  "连续",
  "草稿",
  "一键",
  "完成型",
  "今天完成了吗？",
  "打卡",
  "观看型",
  "待完成",
  "已完成",
];

const initScript = `(() => {
  window.__a4Errors = [];
  window.addEventListener("error", (event) => window.__a4Errors.push("error: " + (event.message || event.error)));
  window.addEventListener("unhandledrejection", (event) => window.__a4Errors.push("rejection: " + event.reason));
  const original = console.error;
  console.error = function () {
    window.__a4Errors.push("console.error: " + Array.prototype.join.call(arguments, " "));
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
  const found = needles.filter((needle) => text.includes(needle));
  check(`${label} 禁用文案`, found.length === 0, found.length ? `出现 ${found.join(" / ")}` : "");
};
const eq = (label, actual, expected) =>
  check(label, actual === expected, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);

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
      // 正在导航，旧执行上下文被销毁属预期。
    }
  }
  throw new Error(`${selector} 点击后 5s 内无法读取 location.href`);
}

function assertFrame(label, snap) {
  check(`${label} 390 宽`, snap.innerWidth === 390, `innerWidth=${snap.innerWidth}`);
  check(`${label} 无横向溢出`, snap.scrollWidth <= 390, `scrollWidth=${snap.scrollWidth}`);
  check(`${label} 0 console error`, snap.errors.length === 0, snap.errors.join(" | "));
}

try {
  await session.send("Page.enable");
  await session.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript });
  await session.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

  // ---- 默认 light 页面：record 面完全不进入 DOM ----
  let snap = await go("");
  assertFrame("默认", snap);
  eq("默认 无 record marker", snap.counts.record, 0);
  eq("默认 无 record state", snap.counts.recordState, 0);
  eq("默认 无 #record-fixture", snap.counts.fixture, 0);
  check("默认 保留 light 面", snap.counts.light >= 1, `count=${snap.counts.light}`);
  includes("默认", snap.text, ["观看型", "完成型", "乐乐 · 小一班"]);
  excludes("默认", snap.text, ["记录型任务", "待提交", "等老师看到", "老师已回应", "可补交", "未绑定", "老师已阅"]);
  check("默认 无记录行", snap.rowCount === 0, `rowCount=${snap.rowCount}`);

  // ---- 记录型默认：7 个状态在同一列表里，周期与历史分组 ----
  snap = await go("fixture=record");
  assertFrame("记录默认", snap);
  eq("记录默认 marker", snap.counts.record, 1);
  eq("记录默认 record state", snap.counts.recordState, 1);
  eq("记录默认 #record-fixture", snap.counts.fixture, 1);
  eq("记录默认 state=list", snap.state, "list");
  eq("记录默认 当前孩子", snap.pageChild, "乐乐 · 小一班");
  includes("记录默认", snap.text, [
    "记录型任务",
    "进行中",
    "已结束",
    "待提交",
    "等老师看到",
    "老师已回应",
    "已结束·未提交",
    "已结束·未回应",
    "已结束·已回应",
    "1 条新回应",
    "补充 1 条未读",
  ]);
  excludes("记录默认", snap.text, FORBIDDEN.concat(["老师会看到"]));
  check("记录默认 6 行", snap.rowCount === 6, `rowCount=${snap.rowCount}`);
  check("记录默认 一屏可览", snap.scrollHeight <= 844, `scrollHeight=${snap.scrollHeight}`);

  includes("待提交行", snap.rows["task-record-pending"] || "", [
    "收集十片叶子",
    "待提交",
    "一次性 · 截止 11 月 23 日",
    "王老师",
  ]);
  includes("等老师看到行", snap.rows["task-record-waiting"] || "", [
    "帮忙做一件家务",
    "等老师看到",
    "08:40 已提交",
    "王老师",
  ]);
  excludes("等老师看到行", snap.rows["task-record-waiting"] || "", ["老师会看到"]);
  includes("已回应行", snap.rows["task-record-responded"] || "", [
    "秋天的叶子拼贴",
    "老师已回应",
    "每周 · 截止 11 月 23 日",
    "每周",
    "1 条新回应",
  ]);
  includes("已结束未提交行", snap.rows["task-record-ended-missing"] || "", [
    "今天最开心的事",
    "已结束·未提交",
    "昨天 · 11 月 11 日",
    "未提交",
  ]);
  includes("已结束未回应行", snap.rows["task-record-ended-unanswered"] || "", [
    "树叶观察记录",
    "已结束·未回应",
    "11 月 11 日",
    "未回应",
  ]);
  includes("已结束已回应行", snap.rows["task-record-ended-answered"] || "", [
    "一起做早餐",
    "已结束·已回应",
    "11 月 2–8 日",
    "补充 1 条未读",
  ]);
  // #224：默认列表带一条「已修改」轻量标记，指向 22 的修改后等待态。
  eq("记录默认 一个已修改标记", snap.editedTags, 1);
  includes("记录默认 等待行已修改", snap.rows["task-record-waiting"] || "", ["帮忙做一件家务", "等老师看到", "已修改"]);
  check(
    "记录默认 等待行链接 waiting-edited",
    (snap.rowHrefs["task-record-waiting"] || "").includes("state=waiting-edited"),
    snap.rowHrefs["task-record-waiting"]
  );
  excludes("记录默认 其他行无已修改", (snap.rows["task-record-pending"] || "") + (snap.rows["task-record-responded"] || ""), ["已修改"]);

  // ---- ?state=edited：只给等老师看到行加「已修改」，不新增第 7 行 ----
  snap = await go("fixture=record&state=edited");
  assertFrame("已修改列表", snap);
  eq("已修改列表 仍 6 行", snap.rowCount, 6);
  eq("已修改列表 只有一个已修改标记", snap.editedTags, 1);
  includes("已修改列表 等老师看到行", snap.rows["task-record-waiting"] || "", ["帮忙做一件家务", "等老师看到", "已修改"]);
  check(
    "已修改列表 等待行链接 waiting-edited",
    (snap.rowHrefs["task-record-waiting"] || "").includes("state=waiting-edited"),
    snap.rowHrefs["task-record-waiting"]
  );
  excludes("已修改列表 其他行", (snap.rows["task-record-pending"] || "") + (snap.rows["task-record-responded"] || ""), ["已修改"]);

  // ---- 真实点击：待提交行进 22；返回键回 01 ----
  let href = await hrefAfterClick('[data-od-id="task-record-pending"]');
  check("待提交行进入 22", href.includes("22-tasks-detail"), href);
  check("待提交行带 pending 状态", href.includes("state=pending"), href);

  await go("fixture=record&state=edited");
  href = await hrefAfterClick('[data-od-id="task-record-waiting"]');
  check("已修改行进入 22", href.includes("22-tasks-detail"), href);
  check("已修改行带 waiting-edited 状态", href.includes("state=waiting-edited"), href);

  await go("fixture=record");
  href = await hrefAfterClick("#back-btn");
  check("返回键回 01 首页", href.includes("01-home"), href);

  // ---- 未绑定：任务可见但不可提交，绑定入口去 03 ----
  snap = await go("fixture=record&state=unbound");
  assertFrame("未绑定", snap);
  eq("未绑定 marker", snap.counts.record, 1);
  eq("未绑定 state", snap.state, "unbound");
  eq("未绑定 页头", snap.pageChild, "未绑定孩子");
  includes("未绑定", snap.text, [
    "记录型任务",
    "未绑定",
    "绑定孩子",
    "绑定后才能提交内容，并看到老师的回应",
    "秋天的叶子拼贴",
  ]);
  excludes("未绑定", snap.text, ["已提交", "老师已回应", "1 条新回应"].concat(FORBIDDEN));
  check("未绑定 单行", snap.rowCount === 1, `rowCount=${snap.rowCount}`);

  href = await hrefAfterClick("#record-bind");
  check("绑定孩子进入 03", href.includes("03-bind"), href);

  // ---- 多孩隔离：朵朵只看到小二班自己的任务 ----
  snap = await go("fixture=record&state=duoduo");
  assertFrame("朵朵", snap);
  eq("朵朵 marker", snap.counts.record, 1);
  eq("朵朵 state", snap.state, "list");
  eq("朵朵 页头", snap.pageChild, "朵朵 · 小二班");
  includes("朵朵", snap.text, [
    "我会自己穿鞋",
    "和爸爸妈妈读绘本",
    "周末找一找秋天",
    "待提交",
    "等老师看到",
    "已结束·已回应",
    "补充 1 条未读",
    "李老师",
  ]);
  excludes("朵朵", snap.text, [
    "乐乐",
    "小一班",
    "王老师",
    "收集十片叶子",
    "秋天的叶子拼贴",
    "帮忙做一件家务",
  ]);
  check("朵朵 3 行", snap.rowCount === 3, `rowCount=${snap.rowCount}`);
  includes("朵朵待提交行", snap.rows["task-record-pending"] || "", ["我会自己穿鞋", "待提交", "李老师"]);
  includes("朵朵已回应行", snap.rows["task-record-ended-answered"] || "", [
    "周末找一找秋天",
    "已结束·已回应",
    "补充 1 条未读",
  ]);

  // 朵朵的任务进 22 时必须带当前孩子上下文，不能落到乐乐。
  href = await hrefAfterClick('[data-od-id="task-record-pending"]');
  check("朵朵任务进入 22", href.includes("22-tasks-detail"), href);
  check("朵朵任务带 child=duoduo", href.includes("child=duoduo"), href);
} finally {
  await session.close();
}

console.log(`A4 record list check：${ok.length} 通过，${fail.length} 失败。`);
for (const item of fail) console.log(`FAIL ${item}`);
process.exitCode = fail.length ? 1 : 0;
