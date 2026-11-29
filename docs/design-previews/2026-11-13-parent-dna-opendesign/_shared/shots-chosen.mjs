#!/usr/bin/env node
/**
 * 重出 parent-chosen v1 页面的默认截图、画廊变体截图与 13 个契约状态截图。
 *
 * 清单唯一来源：`_shared/checks-chosen/inventory.mjs`。
 * hidden 页（14/23/24/28）不重出；07 报名 B/C 深链单独出图，不进 v1 画廊。
 *
 *   node _shared/shots-chosen.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import inventory from "./checks-chosen/inventory.mjs";

const BATCH_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(BATCH_ROOT, "../../..");
const SHOT = path.join(REPO_ROOT, "scripts", "od-shot.mjs");
const ROOT = path.join(BATCH_ROOT, "parent-chosen");

const queryOf = (file) => {
  const index = file.indexOf("?");
  return index === -1 ? "" : file.slice(index + 1);
};

// slug + query 唯一确定一张图；同一 query 指向不同文件说明清单自相矛盾。
const shots = new Map();
function add(slug, query, file) {
  const key = `${slug}\u0000${query}`;
  const previous = shots.get(key);
  if (previous && previous !== file) {
    throw new Error(`截图清单冲突：${slug} ?${query} 同时指向 ${previous} 与 ${file}`);
  }
  shots.set(key, file);
}

for (const group of inventory.groups) {
  for (const page of group.pages) {
    add(page.dir, "", "preview.png");
    const mainFile = page.mainFile ?? "index.html";
    add(page.dir, queryOf(mainFile), page.mainImg ?? "preview.png");
    for (const variant of page.variants ?? []) add(page.dir, queryOf(variant.file), variant.img);
  }
}
for (const state of inventory.states) {
  add(state.slug, `state=${encodeURIComponent(state.state)}`, state.file);
}
for (const shot of inventory.extraShots) add(shot.slug, shot.query, shot.file);
for (const shot of inventory.bcShots) add(shot.slug, shot.query, shot.file);

for (const slug of shots.keys()) {
  if (!inventory.pages.includes(slug.split("\u0000")[0])) {
    throw new Error(`截图清单引用了 v1 清单外的页面：${slug}`);
  }
}

function shot(html, out, query) {
  return new Promise((resolve) => {
    const args = [SHOT, html, out, "--width", "390", "--height", "844", "--dsf", "2"];
    if (query) args.push("--query", query);
    const child = spawn(process.execPath, args, { cwd: REPO_ROOT, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    child.on("close", (code) => {
      console.log(`${path.basename(path.dirname(out))} ${query || "default"}: ${code === 0 ? "OK" : "FAIL"} ${output.trim()}`);
      resolve(code === 0);
    });
  });
}

let failed = 0;
for (const [key, file] of shots) {
  const [slug, query] = key.split("\u0000");
  const html = path.join(ROOT, slug, "index.html");
  if (!fs.existsSync(html)) {
    console.log(`MISSING ${slug}/index.html`);
    failed += 1;
    continue;
  }
  if (!(await shot(html, path.join(ROOT, slug, file), query))) failed += 1;
}
console.log(`done; ${shots.size} 张截图，failed=${failed}`);
process.exitCode = failed ? 1 : 0;
