#!/usr/bin/env node
/**
 * 生成 / 刷新 `_shared/shots-manifest.json`（spec #229 · T15）。
 *
 * 记录两类事实，供 `gallery-verify.mjs` 比对：
 * - 每个 v1 页面的代码 hash（index.html / app.js / styles.css）；
 * - 共享夹具与导航脚本 hash；
 * - 每张截图的文件名、sha256、像素尺寸。
 *
 *   node _shared/shots-manifest.mjs          # 写 manifest
 *   node _shared/shots-manifest.mjs --check  # 只比对，不写
 *
 * 页面代码变了但截图没重出，manifest 比对就会失败（07a / 10 的旧图问题）。
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import inventory from "./checks-chosen/inventory.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const CHOSEN_ROOT = path.join(root, "parent-chosen");
const MANIFEST = path.join(here, "shots-manifest.json");
const CLOCK = "2026-11-12";
const checkOnly = process.argv.includes("--check");

const sha256 = (buffer) => crypto.createHash("sha256").update(buffer).digest("hex");

const pageCodeHash = (slug) => {
  const parts = [];
  for (const name of ["index.html", "app.js", "styles.css"]) {
    const file = path.join(CHOSEN_ROOT, slug, name);
    parts.push(`${name}\u0000`);
    if (fs.existsSync(file)) parts.push(fs.readFileSync(file));
    parts.push("\u0001");
  }
  return sha256(Buffer.concat(parts.map((part) => (Buffer.isBuffer(part) ? part : Buffer.from(part)))));
};

const sharedHash = () => {
  const parts = [];
  for (const name of ["demo-fixtures.js", "demo-state.js", "leave-fixtures.js", "nav.js"]) {
    const file = path.join(here, name);
    parts.push(`${name}\u0000`);
    if (fs.existsSync(file)) parts.push(fs.readFileSync(file));
    parts.push("\u0001");
  }
  return sha256(Buffer.concat(parts.map((part) => (Buffer.isBuffer(part) ? part : Buffer.from(part)))));
};

const pngSize = (buffer) => {
  if (buffer.length < 24 || buffer.toString("ascii", 1, 4) !== "PNG") return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
};

function shotsOf(slug) {
  const dir = path.join(CHOSEN_ROOT, slug);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".png"))
    .sort()
    .map((name) => {
      const buffer = fs.readFileSync(path.join(dir, name));
      const size = pngSize(buffer);
      return { file: name, sha256: sha256(buffer), width: size?.width ?? null, height: size?.height ?? null };
    });
}

// inventory 里声明的每一张图都必须存在；额外 PNG（评审补充态）也纳入清单。
const requiredShots = new Map(inventory.pages.map((slug) => [slug, new Set(["preview.png"])]));
for (const group of inventory.groups) {
  for (const page of group.pages) {
    const set = requiredShots.get(page.dir);
    if (page.mainFile && page.mainImg) set.add(page.mainImg);
    for (const variant of page.variants ?? []) set.add(variant.img);
  }
}
for (const state of inventory.states) requiredShots.get(state.slug)?.add(state.file);
for (const shot of [...inventory.extraShots, ...inventory.bcShots]) requiredShots.get(shot.slug)?.add(shot.file);

const manifest = {
  clock: CLOCK,
  viewport: { width: 390, height: 844, deviceScaleFactor: 2 },
  expected: inventory.expected,
  sharedHash: sharedHash(),
  pages: {},
};

const problems = [];
for (const slug of inventory.pages) {
  const shots = shotsOf(slug);
  const byFile = new Map(shots.map((shot) => [shot.file, shot]));
  for (const file of requiredShots.get(slug) ?? []) {
    if (!byFile.has(file)) problems.push(`${slug}: 缺少截图 ${file}`);
  }
  manifest.pages[slug] = { codeHash: pageCodeHash(slug), shots };
}

if (problems.length) {
  for (const problem of problems) console.log(`MISSING ${problem}`);
  console.log(`截图不齐：${problems.length} 张缺失（先跑 node _shared/shots-chosen.mjs）`);
  process.exitCode = 1;
} else if (checkOnly) {
  if (!fs.existsSync(MANIFEST)) {
    console.log("缺少 _shared/shots-manifest.json；先跑 node _shared/shots-manifest.mjs");
    process.exitCode = 1;
  } else {
    const current = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
    const stale = [];
    if (current.sharedHash !== manifest.sharedHash) stale.push("共享夹具 / 导航脚本");
    for (const slug of inventory.pages) {
      const page = current.pages?.[slug];
      if (!page) {
        stale.push(`${slug}（manifest 无记录）`);
        continue;
      }
      if (page.codeHash !== manifest.pages[slug].codeHash) stale.push(`${slug} 页面代码`);
      const oldShots = new Map((page.shots ?? []).map((shot) => [shot.file, shot]));
      for (const shot of manifest.pages[slug].shots) {
        const old = oldShots.get(shot.file);
        if (!old) stale.push(`${slug}/${shot.file}（manifest 未记录）`);
        else if (old.sha256 !== shot.sha256) stale.push(`${slug}/${shot.file} 截图内容`);
      }
    }
    if (stale.length) {
      console.log(`manifest 过期 ${stale.length} 项：`);
      for (const item of stale) console.log(`  STALE ${item}`);
      process.exitCode = 1;
    } else {
      console.log(`manifest 新鲜：${inventory.pages.length} 页 / ${Object.values(manifest.pages).reduce((n, page) => n + page.shots.length, 0)} 张截图。`);
    }
  }
} else {
  fs.writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  console.log(
    `manifest 已写入 ${path.relative(root, MANIFEST)}：${inventory.pages.length} 页 / ` +
      `${Object.values(manifest.pages).reduce((n, page) => n + page.shots.length, 0)} 张截图 / ${CLOCK}。`,
  );
}
