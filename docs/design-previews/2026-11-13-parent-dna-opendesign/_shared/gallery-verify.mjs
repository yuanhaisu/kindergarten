#!/usr/bin/env node
/**
 * 画廊验收脚本（spec #229 · T15）。
 *
 * 断言的是「评审打开画廊时能看到什么」，而不是页面内部实现：
 *   1. `_shared/shots-manifest.json` 新鲜：页面代码 / 共享脚本 / 截图内容 hash 全部对得上；
 *   2. 29 个 v1 页面的截图齐全，PNG 为 390×844 @2x（780×1688）；
 *   3. chosen.html 引用的每张图都真实存在；
 *   4. hidden 页（14/23/24/28）与 07 报名 B/C 深链不出现在 v1 画廊；
 *   5. v1 页面与 chosen.html 的可见文案不含内部口径（原型 / 提案 / 接口 / Phase 2 / API）。
 *
 * 横向溢出不在 PNG 上判断，由 `font-check.mjs --chosen` 用真实渲染断言。
 *
 *   node _shared/gallery-verify.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import inventory from "./checks-chosen/inventory.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const CHOSEN_ROOT = path.join(root, "parent-chosen");
const GALLERY = path.join(root, "chosen.html");

const ok = [];
const fail = [];
const check = (label, condition, detail = "") => {
  if (condition) ok.push(label);
  else fail.push(`${label}${detail ? ` — ${detail}` : ""}`);
};

const pngSize = (buffer) => {
  if (buffer.length < 24 || buffer.toString("ascii", 1, 4) !== "PNG") return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
};

const visibleText = (html) =>
  html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z]+;/gi, " ")
    .replace(/\s+/g, " ");

// ---- 1. manifest 新鲜 ----
const manifestCheck = spawnSync(process.execPath, [path.join(here, "shots-manifest.mjs"), "--check"], {
  cwd: root,
  encoding: "utf8",
});
check(
  "shots-manifest 新鲜",
  manifestCheck.status === 0,
  (manifestCheck.stdout || manifestCheck.stderr || "").trim().split("\n").slice(0, 6).join(" | "),
);

// ---- 2. v1 截图齐全 + 尺寸 ----
let sheetCount = 0;
for (const slug of inventory.pages) {
  const dir = path.join(CHOSEN_ROOT, slug);
  const preview = path.join(dir, "preview.png");
  if (!fs.existsSync(preview)) {
    check(`${slug} 默认截图`, false, "缺少 preview.png");
    continue;
  }
  const size = pngSize(fs.readFileSync(preview));
  check(
    `${slug} 截图尺寸`,
    size?.width === 780 && size?.height === 1688,
    size ? `${size.width}×${size.height}` : "不是 PNG",
  );
  for (const name of fs.readdirSync(dir).filter((file) => file.endsWith(".png"))) {
    const shot = pngSize(fs.readFileSync(path.join(dir, name)));
    sheetCount += 1;
    if (!shot || shot.width !== 780 || shot.height !== 1688) {
      check(`${slug}/${name} 尺寸`, false, shot ? `${shot.width}×${shot.height}` : "不是 PNG");
    }
  }
}
check("v1 页面数", inventory.pages.length === 29, `inventory 声明 ${inventory.pages.length} 页`);
check("v1 截图总数", sheetCount >= inventory.pages.length, `只有 ${sheetCount} 张`);

// ---- 3. 画廊引用图存在 ----
if (!fs.existsSync(GALLERY)) {
  check("chosen.html 存在", false, "先跑 node _shared/build-gallery.mjs --chosen");
} else {
  const html = fs.readFileSync(GALLERY, "utf8");
  const refs = [...html.matchAll(/<img[^>]+src="([^"]+)"/g)].map((match) => match[1]);
  const missing = refs.filter((src) => !/^(https?:|data:)/.test(src) && !fs.existsSync(path.join(root, src)));
  check("画廊图片齐全", missing.length === 0, missing.slice(0, 8).join(" / "));
  check("画廊图片数", refs.length >= inventory.pages.length + inventory.states.length, `${refs.length} 张`);

  // ---- 4. hidden / B/C 不进 v1 画廊 ----
  const leaked = inventory.hidden.filter((slug) => html.includes(slug));
  check("hidden 页不进 v1 画廊", leaked.length === 0, leaked.join(" / "));
  check("07 报名 B/C 不进 v1 画廊", !html.includes("variant=signup") && !html.includes("preview-bc-signup"), "出现 signup 深链");
  const count = html.match(/<b>(\d+)<\/b><span>页面<\/span>/);
  check("画廊页数", count && Number(count[1]) === inventory.pages.length, count ? `声称 ${count[1]} 页` : "缺少页数统计");

  // ---- 5. 禁用词 ----
  const banned = ["原型", "提案", "接口", "Phase 2", "API"];
  const galleryText = visibleText(html);
  const galleryHits = banned.filter((word) => galleryText.includes(word));
  check("画廊可见文案禁用词", galleryHits.length === 0, galleryHits.join(" / "));
  for (const slug of inventory.pages) {
    const file = path.join(CHOSEN_ROOT, slug, "index.html");
    if (!fs.existsSync(file)) continue;
    const text = visibleText(fs.readFileSync(file, "utf8"));
    const hits = banned.filter((word) => text.includes(word));
    check(`${slug} 禁用词`, hits.length === 0, hits.join(" / "));
  }
}

console.log(`gallery-verify：${ok.length} 通过，${fail.length} 失败。`);
for (const item of fail) console.log(`FAIL ${item}`);
process.exitCode = fail.length ? 1 : 0;
