#!/usr/bin/env node
/**
 * A5a (#192) · 家长 22 记录型任务核心检查。
 *
 * 走 A0 (#186) 的 record fixture：只有 `?fixture=record` 才渲染记录面，
 * 默认仍是 #41 的 light / 观看页面。检查覆盖 ticket #192 验收：
 *   - 要求 + 截止；提交文字/照片；照片可预览/删除；提交中/失败可重试；
 *   - 截止前可修改/撤回；提交后是「等老师看到」，不出现「老师已阅」；
 *   - 老师回应 = 贴纸 + 文字 + 补充；补充未读在 22 显示；
 *   - record fixture 以外不渲染；无 public/star/draft/one-click；
 *   - 390 × 844 无横向溢出、0 console error。
 *
 *   node _shared/a5a-task-record-check.mjs
 */
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { launchChrome, sleep } from "./lib/cdp.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const pageFile = path.join(here, "..", "parent-chosen", "22-tasks-detail", "index.html");
const pageUrl = pathToFileURL(pageFile).href;

const SELECTORS = [
  "#record-fixture",
  "#record-compose-card",
  "#record-waiting-card",
  "#record-waiting-tag",
  "#record-waiting-helper",
  "#record-response-card",
  "#record-history-card",
  "#record-history-time",
  "#record-history-text",
  "#record-withdrawn-note",
  "#record-input",
  "#record-add-photo",
  "#record-photo-thumb",
  "#record-photo-viewer",
  "#record-withdraw-sheet",
  "#record-submit",
  "#record-dock",
  "#record-error",
  "#record-supplement-tag",
  "#record-supplement-dot",
  "#record-status",
  "#record-waiting-tag",
  "#record-edit",
  "#record-withdraw",
  "#record-cancel-edit",
];

const SNAPSHOT = `(() => {
  const norm = (value) => (value || "").replace(/\\s+/g, " ").trim();
  const visible = (el) => {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return !el.hidden && rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
  };
  const exists = {};
  const vis = {};
  for (const selector of ${JSON.stringify(SELECTORS)}) {
    const el = document.querySelector(selector);
    exists[selector] = !!el;
    vis[selector] = visible(el);
  }
  const fixture = document.querySelector("#record-fixture");
  const input = document.querySelector("#record-input");
  const submit = document.querySelector("#record-submit");
  const cancel = document.querySelector("#record-cancel-edit");
  const response = document.querySelector("#record-response-card");
  const requirements = document.querySelector("#record-req-card");
  const app = document.querySelector(".mp-app");
  const textOf = (selector) => {
    const el = document.querySelector(selector);
    return el ? norm(el.innerText) : null;
  };
  return {
    text: norm((document.title || "") + " " + (document.body ? document.body.innerText : "")),
    texts: {
      waitingTag: textOf("#record-waiting-tag"),
      waitingHelper: textOf("#record-waiting-helper"),
      historyTime: textOf("#record-history-time"),
      historyText: textOf("#record-history-text"),
      withdrawnNote: textOf("#record-withdrawn-note")
    },
    counts: {
      record: document.querySelectorAll('[data-task-type="record"]').length,
      recordState: document.querySelectorAll("[data-record-state]").length,
      fixture: document.querySelectorAll("#record-fixture").length,
      light: document.querySelectorAll('[data-task-type="light"]').length,
      previewPhotos: document.querySelectorAll("#record-photo-preview .photo").length,
      submittedPhotos: document.querySelectorAll("#record-submitted-photo .photo").length,
      visibleChildOptions: Array.prototype.filter.call(
        document.querySelectorAll(".child-option"),
        visible
      ).length,
      stickers: Array.prototype.filter.call(
        document.querySelectorAll("#record-response-card .record-sticker svg"),
        visible
      ).length
    },
    state: fixture ? fixture.getAttribute("data-record-state") : null,
    inputValue: input ? input.value : null,
    submitDisabled: submit ? submit.disabled : null,
    submitRect: submit ? {
      top: Math.round(submit.getBoundingClientRect().top),
      bottom: Math.round(submit.getBoundingClientRect().bottom),
      left: Math.round(submit.getBoundingClientRect().left),
      right: Math.round(submit.getBoundingClientRect().right)
    } : null,
    cancelRect: cancel ? {
      left: Math.round(cancel.getBoundingClientRect().left),
      right: Math.round(cancel.getBoundingClientRect().right)
    } : null,
    responseBeforeRequirements: response && requirements
      ? !!(response.compareDocumentPosition(requirements) & Node.DOCUMENT_POSITION_FOLLOWING)
      : null,
    responseRect: response ? {
      top: Math.round(response.getBoundingClientRect().top),
      bottom: Math.round(response.getBoundingClientRect().bottom)
    } : null,
    exists,
    vis,
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    appHeight: app ? Math.round(app.getBoundingClientRect().height) : null,
    errors: (window.__protoErrors || []).slice()
  };
})()`;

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
const visible = (snap, selector) => !!snap.vis[selector];
const hidden = (snap, selector) => !snap.vis[selector];

const FORBIDDEN = ["老师已阅", "已阅", "公开", "星星", "积分", "草稿", "一键", "完成型", "今天完成了吗？", "打卡", "观看型"];
const RECORD_QUERY = (state) => `fixture=record${state ? `&state=${state}` : ""}`;
const duoduoQuery = (state) => `fixture=record&state=${state}&child=duoduo`;
const LELE_ONLY = ["乐乐", "小一班", "王老师", "今天最开心的事", "银杏叶", "小刺猬"];
const RECORD_STATES = ["", "ready", "submitting", "error", "waiting", "edit", "waiting-edited", "withdrawn", "responded", "supplement-unread"];

const initScript = `(() => {
  window.__protoErrors = [];
  window.addEventListener("error", (event) => window.__protoErrors.push("error: " + (event.message || event.error)));
  window.addEventListener("unhandledrejection", (event) => window.__protoErrors.push("rejection: " + event.reason));
  const original = console.error;
  console.error = function () {
    window.__protoErrors.push("console.error: " + Array.prototype.join.call(arguments, " "));
    return original.apply(console, arguments);
  };
})();`;

const session = await launchChrome();
let snapshots = new Map();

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

try {
  await session.send("Page.enable");
  await session.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript });
  await session.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

  // ---- 默认 light 页面仍然可用；record 面完全不进入 DOM ----
  let snap = await go("");
  assertFrame("默认", snap);
  check("默认 无 record marker", snap.counts.record === 0, `count=${snap.counts.record}`);
  check("默认 无 record state", snap.counts.recordState === 0, `count=${snap.counts.recordState}`);
  check("默认 无 #record-fixture", snap.counts.fixture === 0, `count=${snap.counts.fixture}`);
  check("默认 保留 light 面", snap.counts.light >= 1, `count=${snap.counts.light}`);
  includes("默认", snap.text, ["完成型", "已记录"]);
  excludes("默认", snap.text, ["记录型", "任务要求", "待提交", "等老师看到", "老师已回应", "补充未读", "老师已阅"]);
  check("默认 记录列表隐藏", hidden(snap, "#record-compose-card") && hidden(snap, "#record-response-card"));

  // ---- 记录默认态：要求 + 截止 + 待提交表单 ----
  snap = await go(RECORD_QUERY(""));
  assertFrame("记录默认", snap);
  check("记录默认 marker", snap.counts.record === 1, `count=${snap.counts.record}`);
  check("记录默认 record state", snap.counts.recordState === 1, `count=${snap.counts.recordState}`);
  check("记录默认 #record-fixture", snap.counts.fixture === 1, `count=${snap.counts.fixture}`);
  check("记录默认 state=pending", snap.state === "pending", `state=${snap.state}`);
  includes("记录默认", snap.text, [
    "记录型",
    "今天最开心的事",
    "任务要求",
    "每天",
    "问问孩子今天在幼儿园最开心的一件事",
    "截止今天 20:00",
    "提交记录",
    "待提交",
    "添加照片",
    "仅本班老师可见，不会公开。",
  ]);
  excludes("记录默认", snap.text, FORBIDDEN);
  check("记录默认 表单可见", visible(snap, "#record-compose-card") && visible(snap, "#record-input") && visible(snap, "#record-submit"));
  check("记录默认 提交条常驻", visible(snap, "#record-dock"), JSON.stringify(snap.vis["#record-dock"]));
  check(
    "记录默认 提交在首屏内",
    !!snap.submitRect && snap.submitRect.top >= 0 && snap.submitRect.bottom <= 844,
    JSON.stringify(snap.submitRect)
  );
  check("记录默认 空内容禁用提交", snap.submitDisabled === true, `disabled=${snap.submitDisabled}`);
  check("记录默认 等待/回应隐藏", hidden(snap, "#record-waiting-card") && hidden(snap, "#record-response-card"));

  // ---- 文字 + 照片：照片可预览、删除 ----
  snap = await go(RECORD_QUERY("ready"));
  assertFrame("记录已填", snap);
  check("记录已填 照片预览", snap.counts.previewPhotos === 1, `count=${snap.counts.previewPhotos}`);
  check("记录已填 有文字", !!snap.inputValue && snap.inputValue.length > 0, String(snap.inputValue));
  check(
    "记录已填 字数",
    !!snap.inputValue && snap.text.includes(`${snap.inputValue.length} / 200`),
    `${snap.inputValue ? snap.inputValue.length : 0} / 200`
  );
  check("记录已填 添加按钮收起", hidden(snap, "#record-add-photo"));
  includes("记录已填", snap.text, ["已添加 1 张 · 点击照片可查看或删除"]);

  await click("#record-photo-thumb");
  snap = await session.evaluate(SNAPSHOT);
  check("照片预览 打开", visible(snap, "#record-photo-viewer"), JSON.stringify(snap.vis["#record-photo-viewer"]));
  includes("照片预览", snap.text, ["查看照片", "删除照片"]);

  await click("#record-photo-delete");
  snap = await session.evaluate(SNAPSHOT);
  check("照片删除 关闭预览", hidden(snap, "#record-photo-viewer"));
  check("照片删除 移除缩略图", snap.counts.previewPhotos === 0, `count=${snap.counts.previewPhotos}`);
  check("照片删除 恢复添加入口", visible(snap, "#record-add-photo"));
  includes("照片删除", snap.text, ["照片已删除", "照片选填，最多 1 张"]);
  assertFrame("照片删除", snap);

  // ---- 提交中 / 失败重试 ----
  snap = await go(RECORD_QUERY("submitting"));
  assertFrame("记录提交中", snap);
  check("记录提交中 state", snap.state === "submitting", `state=${snap.state}`);
  includes("记录提交中", snap.text, ["正在提交…"]);
  check("记录提交中 按钮禁用", snap.submitDisabled === true, `disabled=${snap.submitDisabled}`);

  snap = await go(RECORD_QUERY("error"));
  assertFrame("记录失败", snap);
  check("记录失败 state", snap.state === "error", `state=${snap.state}`);
  includes("记录失败", snap.text, ["提交失败，请检查网络后重试。", "重试"]);
  check("记录失败 错误条可见", visible(snap, "#record-error"));
  check("记录失败 按钮可用", snap.submitDisabled === false, `disabled=${snap.submitDisabled}`);

  await click("#record-submit");
  await sleep(1000);
  snap = await session.evaluate(SNAPSHOT);
  check("重试后进入等待", snap.state === "waiting", `state=${snap.state}`);
  includes("重试后", snap.text, ["等老师看到"]);
  excludes("重试后", snap.text, FORBIDDEN);
  assertFrame("重试后", snap);

  // ---- 空提交拦截 + 文字提交 ----
  snap = await go(RECORD_QUERY(""));
  await click("#record-submit");
  snap = await session.evaluate(SNAPSHOT);
  check("空提交被拦截", snap.state === "pending", `state=${snap.state}`);
  check("空提交 仍禁用", snap.submitDisabled === true, `disabled=${snap.submitDisabled}`);

  await type("今天是周末，和乐乐一起拼了落叶画。");
  await click("#record-submit");
  await sleep(1000);
  snap = await session.evaluate(SNAPSHOT);
  check("文字提交 进入等待", snap.state === "waiting", `state=${snap.state}`);
  includes("文字提交", snap.text, ["等老师看到", "今天是周末，和乐乐一起拼了落叶画。", "修改", "撤回"]);
  excludes("文字提交", snap.text, FORBIDDEN);
  check("文字提交 表单隐藏", hidden(snap, "#record-compose-card"));
  check("文字提交 等待卡可见", visible(snap, "#record-waiting-card"));
  assertFrame("文字提交", snap);

  // ---- 只交照片也可以 ----
  snap = await go(RECORD_QUERY(""));
  await click("#record-add-photo");
  await click("#record-submit");
  await sleep(1000);
  snap = await session.evaluate(SNAPSHOT);
  check("照片提交 进入等待", snap.state === "waiting", `state=${snap.state}`);
  check("照片提交 保留照片", snap.counts.submittedPhotos === 1, `count=${snap.counts.submittedPhotos}`);
  includes("照片提交", snap.text, ["等老师看到", "这次只交了照片。"]);

  // ---- 等待态：等老师看到，不是老师已阅；截止前可修改/撤回 ----
  snap = await go(RECORD_QUERY("waiting"));
  assertFrame("等待", snap);
  check("等待 state", snap.state === "waiting", `state=${snap.state}`);
  includes("等待", snap.text, [
    "帮忙做一件家务",
    "每天",
    "我的提交",
    "等老师看到",
    "老师会看到你的提交",
    "仅本班老师可见，不会公开。",
    "截止前可以修改或撤回",
    "修改",
    "撤回",
  ]);
  excludes("等待", snap.text, ["老师已阅", "已阅", "老师已回应", "补充未读"]);
  check("等待 表单隐藏", hidden(snap, "#record-compose-card"));
  check("等待 回应未出现", hidden(snap, "#record-response-card"));
  check("等待 无贴纸", snap.counts.stickers === 0, `count=${snap.counts.stickers}`);

  // ---- 已修改 · 等老师看到：旧回应只作为历史，不再冒充当前回应 ----
  snap = await go(RECORD_QUERY("waiting-edited"));
  assertFrame("已修改等待", snap);
  check("已修改等待 state", snap.state === "waiting-edited", `state=${snap.state}`);
  includes("已修改等待", snap.text, [
    "秋天的叶子拼贴",
    "已修改 · 等老师看到",
    "修改已保存，老师会看到你的新内容；旧回应保留为历史。",
    "之前的回应",
    "历史",
    "拼贴画里的银杏叶很抢眼",
    "王老师 · 今天 08:50",
    "修改",
    "撤回",
  ]);
  check("已修改等待 等待卡可见", visible(snap, "#record-waiting-card"));
  check("已修改等待 表单隐藏", hidden(snap, "#record-compose-card"));
  check("已修改等待 当前回应隐藏", hidden(snap, "#record-response-card"));
  check("已修改等待 历史卡可见", visible(snap, "#record-history-card"));
  check("已修改等待 撤回说明隐藏", hidden(snap, "#record-withdrawn-note"));
  check("已修改等待 标签", snap.texts.waitingTag === "已修改 · 等老师看到", String(snap.texts.waitingTag));
  check("已修改等待 历史时间", snap.texts.historyTime === "王老师 · 今天 08:50", String(snap.texts.historyTime));
  check("已修改等待 历史正文", (snap.texts.historyText || "").includes("银杏叶很抢眼"), String(snap.texts.historyText));
  excludes("已修改等待", snap.text, ["老师已回应", "补充未读", "老师已阅"]);

  snap = await go(duoduoQuery("waiting-edited"));
  assertFrame("朵朵已修改等待", snap);
  includes("朵朵已修改等待", snap.text, ["和爸爸妈妈读绘本", "已修改 · 等老师看到", "李老师 · 今天 08:55", "朵朵读得很认真"]);
  excludes("朵朵已修改等待", snap.text, LELE_ONLY.concat(FORBIDDEN, ["老师已回应", "补充未读"]));
  check("朵朵已修改等待 历史卡可见", visible(snap, "#record-history-card"));

  // ---- 已撤回：待提交表单 + 常驻撤回说明 + 旧回应历史 ----
  snap = await go(RECORD_QUERY("withdrawn"));
  assertFrame("已撤回", snap);
  check("已撤回 state", snap.state === "withdrawn", `state=${snap.state}`);
  includes("已撤回", snap.text, [
    "秋天的叶子拼贴",
    "待提交",
    "已撤回，可在截止前重新提交。",
    "之前的回应",
    "拼贴画里的银杏叶很抢眼",
    "王老师 · 今天 08:50",
  ]);
  check("已撤回 表单可见", visible(snap, "#record-compose-card") && visible(snap, "#record-dock"));
  check("已撤回 表单为空", (snap.inputValue || "") === "" && snap.counts.previewPhotos === 0, JSON.stringify({ value: snap.inputValue, photos: snap.counts.previewPhotos }));
  check("已撤回 撤回说明常驻", visible(snap, "#record-withdrawn-note"), JSON.stringify(snap.vis["#record-withdrawn-note"]));
  check("已撤回 等待卡隐藏", hidden(snap, "#record-waiting-card"));
  check("已撤回 当前回应隐藏", hidden(snap, "#record-response-card"));
  check("已撤回 历史卡可见", visible(snap, "#record-history-card"));
  check("已撤回 修改撤回入口隐藏", hidden(snap, "#record-actions"));
  check("已撤回 说明文案", snap.texts.withdrawnNote === "已撤回，可在截止前重新提交。", String(snap.texts.withdrawnNote));
  excludes("已撤回", snap.text, ["老师已回应", "补充未读", "老师已阅"]);

  snap = await go(duoduoQuery("withdrawn"));
  assertFrame("朵朵已撤回", snap);
  includes("朵朵已撤回", snap.text, ["和爸爸妈妈读绘本", "已撤回，可在截止前重新提交。", "李老师 · 今天 08:55", "朵朵读得很认真"]);
  excludes("朵朵已撤回", snap.text, LELE_ONLY.concat(FORBIDDEN, ["老师已回应", "补充未读"]));
  check("朵朵已撤回 历史卡可见", visible(snap, "#record-history-card"));

  // ---- 截止前修改：预填、取消、保存 ----
  snap = await go(RECORD_QUERY("waiting"));
  await click("#record-edit");
  snap = await session.evaluate(SNAPSHOT);
  check("修改 进入编辑", snap.state === "edit", `state=${snap.state}`);
  includes("修改", snap.text, ["修改提交", "保存修改", "取消修改", "保存后仍显示等老师看到"]);
  check("修改 预填原文", (snap.inputValue || "").includes("碗筷"), String(snap.inputValue));
  check("修改 预填照片", snap.counts.previewPhotos === 1, `count=${snap.counts.previewPhotos}`);
  check(
    "修改 dock 不溢出",
    !!snap.submitRect && snap.submitRect.left >= 0 && snap.submitRect.right <= 390 &&
      !!snap.cancelRect && snap.cancelRect.left >= 0 && snap.cancelRect.right <= 390,
    JSON.stringify({ submit: snap.submitRect, cancel: snap.cancelRect })
  );
  assertFrame("修改", snap);

  await click("#record-cancel-edit");
  snap = await session.evaluate(SNAPSHOT);
  check("取消修改 回到等待", snap.state === "waiting", `state=${snap.state}`);

  await click("#record-edit");
  await type("更新后的记录：这次加了枫叶。");
  await click("#record-submit");
  await sleep(1000);
  snap = await session.evaluate(SNAPSHOT);
  check("保存修改 回到等待", snap.state === "waiting", `state=${snap.state}`);
  includes("保存修改", snap.text, ["更新后的记录：这次加了枫叶。", "等老师看到", "已修改，等老师看到"]);
  excludes("保存修改", snap.text, FORBIDDEN);

  // ---- 撤回：二次确认后进入 withdrawn（待提交表单 + 常驻说明） ----
  await click("#record-withdraw");
  snap = await session.evaluate(SNAPSHOT);
  check("撤回确认 打开", visible(snap, "#record-withdraw-sheet"));
  includes("撤回确认", snap.text, ["撤回这次提交？", "撤回后老师将看不到这条提交", "确认撤回", "再想想"]);
  await click("#record-withdraw-confirm");
  await sleep(200);
  snap = await session.evaluate(SNAPSHOT);
  check("撤回后进入 withdrawn", snap.state === "withdrawn", `state=${snap.state}`);
  check("撤回后表单可见", visible(snap, "#record-compose-card"));
  check("撤回后清空文字", (snap.inputValue || "") === "", JSON.stringify(snap.inputValue));
  check("撤回后清空照片", snap.counts.previewPhotos === 0, `count=${snap.counts.previewPhotos}`);
  check("撤回后说明常驻", visible(snap, "#record-withdrawn-note"), JSON.stringify(snap.vis["#record-withdrawn-note"]));
  check("撤回后等待卡隐藏", hidden(snap, "#record-waiting-card"));
  check("撤回后历史卡隐藏（无旧回应）", hidden(snap, "#record-history-card"));
  includes("撤回后", snap.text, ["待提交", "已撤回，可在截止前重新提交。"]);
  excludes("撤回后", snap.text, FORBIDDEN);

  // 撤回说明不是一次性 toast：重新提交后进入等待，说明随表单一起收起。
  await type("撤回后重新提交：这次是摆碗筷。");
  await click("#record-submit");
  await sleep(1000);
  snap = await session.evaluate(SNAPSHOT);
  check("撤回重提 进入等待", snap.state === "waiting", `state=${snap.state}`);
  check("撤回重提 说明收起", hidden(snap, "#record-withdrawn-note"));
  includes("撤回重提", snap.text, ["等老师看到", "撤回后重新提交：这次是摆碗筷。"]);

  // ---- 老师回应：贴纸 + 文字 + 补充；补充未读 ----
  snap = await go(RECORD_QUERY("responded"));
  assertFrame("已回应", snap);
  check("已回应 state", snap.state === "responded", `state=${snap.state}`);
  check("已回应 贴纸", snap.counts.stickers === 1, `count=${snap.counts.stickers}`);
  check("已回应 回应卡可见", visible(snap, "#record-response-card"));
  check("已回应 回应在要求之前", snap.responseBeforeRequirements === true, `before=${snap.responseBeforeRequirements}`);
  check(
    "已回应 回应在首屏内",
    !!snap.responseRect && snap.responseRect.top >= 0 && snap.responseRect.top < 844,
    JSON.stringify(snap.responseRect)
  );
  includes("已回应", snap.text, [
    "秋天的叶子拼贴",
    "每周",
    "截止 11 月 23 日",
    "老师已回应",
    "老师的回应",
    "老师的回应在上面",
    "王老师",
    "拼贴画里的银杏叶很抢眼",
    "老师的补充",
    "如果家里还有枫叶",
  ]);
  excludes("已回应", snap.text, ["老师已阅", "已阅", "补充未读"]);

  snap = await go(RECORD_QUERY("supplement-unread"));
  assertFrame("补充未读", snap);
  check("补充未读 state", snap.state === "supplement-unread", `state=${snap.state}`);
  check("补充未读 标签", visible(snap, "#record-supplement-tag"));
  check("补充未读 圆点", visible(snap, "#record-supplement-dot"));
  includes("补充未读", snap.text, ["补充未读", "老师的补充", "如果家里还有枫叶"]);
  excludes("补充未读", snap.text, ["老师已阅", "已阅"]);

  // ---- 多孩隔离：child=duoduo 只显示朵朵的任务/提交/回应，不落到乐乐 ----
  snap = await go(duoduoQuery("pending"));
  assertFrame("朵朵待提交", snap);
  includes("朵朵待提交", snap.text, ["朵朵 · 小二班", "我会自己穿鞋", "李老师", "截止今天 20:00", "待提交"]);
  excludes("朵朵待提交", snap.text, LELE_ONLY.concat(FORBIDDEN, ["老师已回应", "补充未读"]));
  check("朵朵待提交 无本地切孩子", hidden(snap, "#child-sheet") && snap.counts.visibleChildOptions === 0, `visible=${snap.counts.visibleChildOptions}`);
  check("朵朵待提交 marker", snap.counts.record === 1 && snap.counts.fixture === 1);

  snap = await go(duoduoQuery("ready"));
  assertFrame("朵朵已填", snap);
  check("朵朵已填 预填朵朵内容", (snap.inputValue || "").includes("朵朵今天自己穿好了鞋"), String(snap.inputValue));
  excludes("朵朵已填", snap.text, LELE_ONLY.concat(FORBIDDEN, ["老师已回应", "补充未读"]));
  check("朵朵已填 照片预览", snap.counts.previewPhotos === 1, `count=${snap.counts.previewPhotos}`);

  snap = await go(duoduoQuery("waiting"));
  assertFrame("朵朵等待", snap);
  includes("朵朵等待", snap.text, ["和爸爸妈妈读绘本", "李老师", "今天 08:40 · 朵朵", "《好饿的毛毛虫》", "等老师看到"]);
  excludes("朵朵等待", snap.text, LELE_ONLY.concat(FORBIDDEN, ["老师已回应", "补充未读"]));
  check("朵朵等待 无本地切孩子", hidden(snap, "#child-sheet") && snap.counts.visibleChildOptions === 0, `visible=${snap.counts.visibleChildOptions}`);

  snap = await go(duoduoQuery("edit"));
  assertFrame("朵朵修改", snap);
  check("朵朵修改 预填朵朵内容", (snap.inputValue || "").includes("毛毛虫"), String(snap.inputValue));
  excludes("朵朵修改", snap.text, LELE_ONLY.concat(FORBIDDEN, ["老师已回应", "补充未读"]));
  check("朵朵修改 照片预览", snap.counts.previewPhotos === 1, `count=${snap.counts.previewPhotos}`);

  snap = await go(duoduoQuery("responded"));
  assertFrame("朵朵已回应", snap);
  includes("朵朵已回应", snap.text, [
    "和爸爸妈妈读绘本",
    "李老师",
    "朵朵读得很认真",
    "明天可以换一本有重复句子的绘本",
    "老师已回应",
  ]);
  excludes("朵朵已回应", snap.text, LELE_ONLY.concat(FORBIDDEN, ["补充未读"]));
  check("朵朵已回应 贴纸", snap.counts.stickers === 1, `count=${snap.counts.stickers}`);

  snap = await go(duoduoQuery("supplement-unread"));
  assertFrame("朵朵补充未读", snap);
  check("朵朵补充未读 标签", visible(snap, "#record-supplement-tag"));
  check("朵朵补充未读 圆点", visible(snap, "#record-supplement-dot"));
  includes("朵朵补充未读", snap.text, ["补充未读", "朵朵读得很认真"]);
  excludes("朵朵补充未读", snap.text, LELE_ONLY.concat(FORBIDDEN));

  // ---- 所有 record 态都没有 public / star / draft / one-click / 老师已阅 ----
  for (const state of RECORD_STATES) {
    const query = RECORD_QUERY(state);
    const label = `record${state ? ` state=${state}` : ""}`;
    const scan = snapshots.get(query) || (await go(query));
    snapshots.set(query, scan);
    excludes(label, scan.text, FORBIDDEN);
    check(`${label} 0 console error`, scan.errors.length === 0, scan.errors.join(" | "));
    check(`${label} 390 宽`, scan.innerWidth === 390, `innerWidth=${scan.innerWidth}`);
    check(`${label} 844 高`, scan.innerHeight === 844 && scan.appHeight === 844, `innerHeight=${scan.innerHeight} appHeight=${scan.appHeight}`);
    check(`${label} 无横向溢出`, scan.scrollWidth <= 390, `scrollWidth=${scan.scrollWidth}`);
  }
} finally {
  await session.close();
}

console.log(`A5a 记录型 22 检查：${ok.length} 通过，${fail.length} 失败。`);
for (const item of fail) console.log(`FAIL ${item}`);
process.exitCode = fail.length ? 1 : 0;
