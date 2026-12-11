#!/usr/bin/env node
/**
 * 老师端画廊截图 manifest（spec #229 · T15）。
 *
 * 记录：8 个 v1 页面的代码 hash、共享夹具 hash、每张预览图的 sha256 与尺寸。
 * `gallery-verify.mjs` 用它判断「页面改了但截图没重出」。
 *
 *   node _shared/shots-manifest.mjs          # 写 manifest
 *   node _shared/shots-manifest.mjs --check  # 只比对
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import inventory from "./inventory.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const TEACHER_ROOT = path.join(root, "teacher");
const MANIFEST = path.join(here, "shots-manifest.json");
const CLOCK = "2026-11-20";
const checkOnly = process.argv.includes("--check");

// G9（#299/#318）：这些截图仍是归档原型资产，但不属于 10 的 v1 页集。
// 保留 PNG 文件本身，只从 v1 截图 manifest 中过滤，避免画廊/验收重新引用。
const NON_V1_SHOTS = {
  "10-tasks-detail": [
    /^preview-select/,
    /^preview-batch-/,
    /^preview-voice-text/,
    /^preview-missing/,
    /^preview-invite-roster/,
    /^preview-remind-/,
    /^preview-end-confirm/,
    /^preview-withdraw-/
  ]
};

const sha256 = (buffer) => crypto.createHash("sha256").update(buffer).digest("hex");

const pageCodeHash = (dir) => {
  const parts = [];
  for (const name of ["index.html", "app.js", "styles.css"]) {
    const file = path.join(TEACHER_ROOT, dir, name);
    parts.push(`${name}\u0000`);
    if (fs.existsSync(file)) parts.push(fs.readFileSync(file));
    parts.push("\u0001");
  }
  return sha256(Buffer.concat(parts.map((part) => (Buffer.isBuffer(part) ? part : Buffer.from(part)))));
};

const sharedHash = () => {
  const parts = [];
  for (const name of ["teacher-fixtures.js", "task-fixtures.js", "notice-mock.js", "mock-data.json"]) {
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

const shotsOf = (dir) => {
  const pageDir = path.join(TEACHER_ROOT, dir);
  const excluded = NON_V1_SHOTS[dir] || [];
  return fs
    .readdirSync(pageDir)
    .filter((name) => name.endsWith(".png"))
    .filter((name) => !excluded.some((pattern) => pattern.test(name)))
    .sort()
    .map((name) => {
      const buffer = fs.readFileSync(path.join(pageDir, name));
      const size = pngSize(buffer);
      return { file: name, sha256: sha256(buffer), width: size?.width ?? null, height: size?.height ?? null };
    });
};

const manifest = {
  clock: CLOCK,
  viewport: { width: 390, height: 844, deviceScaleFactor: 1 },
  expected: inventory.expected,
  sharedHash: sharedHash(),
  pages: {},
};

const problems = [];
for (const page of inventory.v1) {
  const shots = shotsOf(page.dir);
  if (!shots.some((shot) => shot.file === "preview.png")) problems.push(`${page.dir}: 缺少 preview.png`);
  manifest.pages[page.dir] = { codeHash: pageCodeHash(page.dir), shots };
}

if (problems.length) {
  for (const problem of problems) console.log(`MISSING ${problem}`);
  console.log(`截图不齐：${problems.length} 张缺失`);
  process.exitCode = 1;
} else if (checkOnly) {
  if (!fs.existsSync(MANIFEST)) {
    console.log("缺少 _shared/shots-manifest.json；先跑 node _shared/shots-manifest.mjs");
    process.exitCode = 1;
  } else {
    const current = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
    const stale = [];
    if (current.sharedHash !== manifest.sharedHash) stale.push("共享夹具");
    for (const page of inventory.v1) {
      const old = current.pages?.[page.dir];
      if (!old) {
        stale.push(`${page.dir}（manifest 无记录）`);
        continue;
      }
      if (old.codeHash !== manifest.pages[page.dir].codeHash) stale.push(`${page.dir} 页面代码`);
      const oldShots = new Map((old.shots ?? []).map((shot) => [shot.file, shot]));
      for (const shot of manifest.pages[page.dir].shots) {
        const previous = oldShots.get(shot.file);
        if (!previous) stale.push(`${page.dir}/${shot.file}（manifest 未记录）`);
        else if (previous.sha256 !== shot.sha256) stale.push(`${page.dir}/${shot.file} 截图内容`);
      }
    }
    if (stale.length) {
      console.log(`manifest 过期 ${stale.length} 项：`);
      for (const item of stale) console.log(`  STALE ${item}`);
      process.exitCode = 1;
    } else {
      console.log(
        `manifest 新鲜：${inventory.v1.length} 页 / ` +
          `${Object.values(manifest.pages).reduce((n, page) => n + page.shots.length, 0)} 张截图。`,
      );
    }
  }
} else {
  fs.writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  console.log(
    `manifest 已写入 ${path.relative(root, MANIFEST)}：${inventory.v1.length} 页 / ` +
      `${Object.values(manifest.pages).reduce((n, page) => n + page.shots.length, 0)} 张截图 / ${CLOCK}。`,
  );
}
