#!/usr/bin/env node
/**
 * 老师端画廊验收脚本（spec #229 · T15）。
 *
 * 断言「评审打开老师端画廊时能看到什么」：
 *   1. `_shared/shots-manifest.json` 新鲜：8 个 v1 页面代码 / 共享夹具 / 截图 hash 对得上；
 *   2. 8 个 v1 页面截图齐全，PNG 为 390×844（dsf=1）；
 *   3. 画廊 index.html 为每个 v1 / baseline 页面都有 section，引用的图片都存在；
 *   4. 画廊与 8 个 v1 页面可见文案不含内部口径（原型 / 提案 / 接口 / Phase 2 / API）；
 *   5. README 声明「8 v1 + 7 baseline」，不再出现 32/32。
 *
 * 横向溢出由各页 `.claude/runs/teacher-dna/` 下的 check.mjs 用真实渲染断言。
 *
 *   node _shared/gallery-verify.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import inventory from "./inventory.mjs";
import { isV1TaskDetailShot } from "./task-shot-scope.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const GALLERY = path.join(root, "index.html");
const README = path.join(root, "README.md");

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
const manifestFile = path.join(here, "shots-manifest.json");
const manifest = fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, "utf8")) : { pages: {} };
let shotCount = 0;
for (const page of inventory.v1) {
  const dir = path.join(root, "teacher", page.dir);
  const preview = path.join(dir, "preview.png");
  if (!fs.existsSync(preview)) {
    check(`${page.dir} 默认截图`, false, "缺少 preview.png");
    continue;
  }
  // 只数 manifest 中的 v1 截图；目录里保留的 G9 归档 PNG 不得抬高通过数。
  const recorded = new Set((manifest.pages?.[page.dir]?.shots || []).map((shot) => shot.file));
  const pngs = fs.readdirSync(dir).filter((file) => file.endsWith(".png") && recorded.has(file));
  shotCount += pngs.length;
  for (const name of pngs) {
    const shot = pngSize(fs.readFileSync(path.join(dir, name)));
    if (!shot || shot.width !== 390 || shot.height !== 844) {
      check(`${page.dir}/${name} 尺寸`, false, shot ? `${shot.width}×${shot.height}` : "不是 PNG");
    }
  }
}
const detailDir = path.join(root, "teacher", "10-tasks-detail");
const detailRecorded = new Set((manifest.pages?.["10-tasks-detail"]?.shots || []).map((shot) => shot.file));
const detailScopeErrors = fs.readdirSync(detailDir)
  .filter((file) => file.endsWith(".png"))
  .filter((file) => detailRecorded.has(file) !== isV1TaskDetailShot(file));
check("10 v1/归档截图范围与 manifest 一致", detailScopeErrors.length === 0, detailScopeErrors.slice(0, 8).join(" / "));
check("v1 页面数", inventory.v1.length === 8, `inventory 声明 ${inventory.v1.length} 页`);
check("baseline 页面数", inventory.baseline.length === 7, `inventory 声明 ${inventory.baseline.length} 页`);
check("v1 截图总数", shotCount >= inventory.v1.length, `只有 ${shotCount} 张`);

// ---- 3. 画廊 section 与引用图 ----
if (!fs.existsSync(GALLERY)) {
  check("画廊 index.html 存在", false, "缺少 index.html");
} else {
  const html = fs.readFileSync(GALLERY, "utf8");
  const v1Sections = [...html.matchAll(/data-page="([^"]+)"\s+data-tier="v1"/g)].map((match) => match[1]);
  const baselineSections = [...html.matchAll(/data-page="([^"]+)"\s+data-tier="baseline"/g)].map((match) => match[1]);
  const missingV1 = inventory.v1.filter((page) => !v1Sections.includes(page.dir)).map((page) => page.dir);
  const missingBaseline = inventory.baseline.filter((page) => !baselineSections.includes(page.dir)).map((page) => page.dir);
  check("画廊含全部 v1 section", missingV1.length === 0, missingV1.join(" / "));
  check("画廊含全部 baseline section", missingBaseline.length === 0, missingBaseline.join(" / "));
  check("画廊 v1 section 数", v1Sections.length === 8, `实际 ${v1Sections.length}`);
  check("画廊 baseline section 数", baselineSections.length === 7, `实际 ${baselineSections.length}`);

  const refs = [...html.matchAll(/<img[^>]+src="([^"]+)"/g)].map((match) => match[1]);
  const missing = refs.filter((src) => !/^(https?:|data:)/.test(src) && !fs.existsSync(path.join(root, src)));
  check("画廊图片齐全", missing.length === 0, missing.slice(0, 8).join(" / "));

  // ---- 4. 禁用词 ----
  const banned = ["原型", "提案", "接口", "Phase 2", "API"];
  const galleryHits = banned.filter((word) => visibleText(html).includes(word));
  check("画廊可见文案禁用词", galleryHits.length === 0, galleryHits.join(" / "));
  for (const page of inventory.v1) {
    const file = path.join(root, "teacher", page.dir, "index.html");
    if (!fs.existsSync(file)) continue;
    const hits = banned.filter((word) => visibleText(fs.readFileSync(file, "utf8")).includes(word));
    check(`${page.dir} 禁用词`, hits.length === 0, hits.join(" / "));
  }
}

// ---- 5. README 声明 ----
if (!fs.existsSync(README)) {
  check("README 存在", false, "缺少 README.md");
} else {
  const readme = fs.readFileSync(README, "utf8");
  check("README 声明 8 v1", /8\s*个?\s*v1|v1（8\s*页/.test(readme));
  check("README 声明 7 baseline", /7\s*个?\s*baseline|baseline（7\s*页/.test(readme));
  check("README 不再写 32/32", !readme.includes("32/32"));
}

console.log(`gallery-verify：${ok.length} 通过，${fail.length} 失败。`);
for (const item of fail) console.log(`FAIL ${item}`);
process.exitCode = fail.length ? 1 : 0;
