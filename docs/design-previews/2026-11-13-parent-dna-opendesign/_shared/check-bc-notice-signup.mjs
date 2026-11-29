#!/usr/bin/env node
/**
 * T02 · 07 通知报名 B/C 独立检查。
 *
 * 口径（spec #229 / ticket #231）：
 * - 07 默认只读，是唯一的 v1 通知详情；不得出现报名横幅 / 按钮 / 报名截止。
 * - 报名 B/C 只保留 chosen 07 的 `?variant=signup` 深链，不进 v1 画廊 / v1 pass。
 * - B/C 深链必须带页级横幅、「我要报名」与「确认报名」抽屉；确认后停留本页并显示
 *   「已报名 / 取消报名」。
 * - 旧的 `parent-variants/v3-notice-signup` 副本已退役，不再生成、不再有断言入口。
 *
 *   node _shared/check-bc-notice-signup.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderPages } from "./lib/chosen-render.mjs";
import inventory from "./checks-chosen/inventory.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pageFile = path.join(root, "parent-chosen", "07-notice-detail", "index.html");
const pageHtml = fs.readFileSync(pageFile, "utf8");

const failures = [];
const fail = (label, reason) => failures.push(`${label}：${reason}`);

const assertText = (label, text, must, mustNot) => {
  const missing = must.filter((needle) => !text.includes(needle));
  const forbidden = mustNot.filter((needle) => text.includes(needle));
  if (missing.length) fail(label, `缺「${missing.join(" / ")}」`);
  if (forbidden.length) fail(label, `不应出现「${forbidden.join(" / ")}」`);
};

// ---- 静态：默认只读、旧变体副本退役、v1 不引用 B/C ----
if (!/data-variant="readonly"/.test(pageHtml)) {
  fail("07 默认态", "html 缺少 data-variant=\"readonly\"");
}
for (const retired of ["parent-variants/v3-notice-signup", "briefs-variants/v3-notice-signup"]) {
  if (fs.existsSync(path.join(root, retired))) {
    fail("V3 退役", `旧副本仍存在：${retired}`);
  }
}
const variantsSource = fs.readFileSync(path.join(root, "_shared", "build-variants-gallery.mjs"), "utf8");
if (variantsSource.includes("v3-notice-signup")) {
  fail("V3 退役", "build-variants-gallery.mjs 仍登记 v3-notice-signup");
}
const chosenHtml = fs.readFileSync(path.join(root, "chosen.html"), "utf8");
if (chosenHtml.includes("variant=signup") || chosenHtml.includes("v3-notice-signup")) {
  fail("v1 画廊", "chosen.html 仍引用报名 B/C 深链");
}
for (const file of fs.readdirSync(path.join(root, "_shared", "checks-chosen"))) {
  if (!file.endsWith(".mjs") || file === "inventory.mjs") continue;
  const source = fs.readFileSync(path.join(root, "_shared", "checks-chosen", file), "utf8");
  if (/query:\s*["']variant=signup["']/.test(source)) {
    fail("v1 pass", `checks-chosen/${file} 仍把 variant=signup 当 v1 断言`);
  }
}
const bcShots = inventory.bcShots ?? [];
if (bcShots.length !== 1 || bcShots[0].slug !== "07-notice-detail" || bcShots[0].query !== "variant=signup") {
  fail("B/C 截图清单", `bcShots 应只有 07-notice-detail?${"variant=signup"} 一项，实际 ${JSON.stringify(bcShots)}`);
}

// ---- 运行期：默认只读 / B/C 横幅与报名 / 确认后停留 ----
const results = await renderPages([
  { file: pageFile, label: "07 默认只读" },
  { file: pageFile, query: "variant=signup", label: "07 B/C 深链" },
  {
    file: pageFile,
    query: "variant=signup",
    interaction: {
      click: "#signup-cta",
      expectStayOn: "07-notice-detail",
      expectVisible: "#signup-sheet",
      expectVisibleText: "确认报名",
    },
    label: "07 B/C 打开报名",
  },
  {
    file: pageFile,
    query: "variant=signup",
    interaction: {
      steps: [{ click: "#signup-cta" }],
      click: "#confirm-signup",
      expectStayOn: "07-notice-detail",
      expectVisible: "#signed-note",
      expectVisibleText: "已报名",
      expectHidden: "#signup-sheet",
    },
    label: "07 B/C 确认报名",
  },
]);

const [readonly, signup, openSheet, confirmed] = [0, 1, 2, 3].map((index) => results.get(index));
for (const [index, label] of ["07 默认只读", "07 B/C 深链", "07 B/C 打开报名", "07 B/C 确认报名"].entries()) {
  const result = results.get(index);
  if (!result || result.error) fail(label, result?.error || "没有渲染结果");
}
if (readonly && !readonly.error) {
  assertText(
    "07 默认只读",
    readonly.text,
    ["秋季亲子运动会安排", "11 月 14 日（周六）上午 9:00", "活动海报.jpg", "已读 · 今天 10:20"],
    ["B/C 参考", "我要报名", "报名流程参考", "确认报名", "报名截止", "确认截止"],
  );
}
if (signup && !signup.error) {
  assertText(
    "07 B/C 深链",
    signup.text,
    ["B/C 参考", "报名流程仅作后续能力参考，不在 v1 内。", "我要报名", "秋季亲子运动会安排"],
    ["报名截止", "确认截止"],
  );
}
if (openSheet && !openSheet.error) {
  const result = openSheet.interaction;
  if (!result?.visible["#signup-sheet"]) fail("07 B/C 打开报名", "#signup-sheet 未显示");
  if (!result?.visibleText["#signup-sheet"]?.includes("确认报名")) {
    fail("07 B/C 打开报名", "报名抽屉缺「确认报名」");
  }
}
if (confirmed && !confirmed.error) {
  const result = confirmed.interaction;
  if (!result?.visible["#signed-note"]) fail("07 B/C 确认报名", "#signed-note 未显示");
  if (!result?.visibleText["#signed-note"]?.includes("已报名")) {
    fail("07 B/C 确认报名", "报名回执缺「已报名」");
  }
  if (result?.visible["#signup-sheet"]) fail("07 B/C 确认报名", "确认后报名抽屉应关闭");
}

if (failures.length) {
  for (const reason of failures) console.log(`FAIL ${reason}`);
  console.log(`07 通知报名 B/C：${failures.length} 条失败。`);
  process.exitCode = 1;
} else {
  console.log("07 通知报名 B/C：默认只读 + 横幅 / 我要报名 / 确认报名 全部通过。");
}
