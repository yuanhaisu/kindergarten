/**
 * 老师端 DNA 画廊页集 smoke（ticket #230 / spec #229）。
 *
 * 校验三件事：
 * 1. 画廊 index.html 恰好包含 inventory 里的 15 个页面分区（8 v1 + 7 baseline），
 *    每区的 data-page / data-tier / id / 标题 / 徽标都与清单一致；
 * 2. 15 个页面目录都有 index.html / styles.css / app.js / preview.png；
 * 3. 7 个 baseline 页的源码文件 hash 与 baseline-lock.json 一致（未改动 smoke），
 *    README 同时出现「8 个 v1 页面」「7 个 baseline 页面」两个口径。
 *
 * 用法：
 *   node _shared/inventory-check.mjs                 # 校验
 *   node _shared/inventory-check.mjs --update-baseline  # baseline 有意改动后重锁
 */
import { createHash } from "node:crypto";
import { access, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import inventory from "./inventory.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GALLERY = path.join(ROOT, "index.html");
const README = path.join(ROOT, "README.md");
const LOCK = path.join(ROOT, "_shared", "baseline-lock.json");
const REQUIRED_FILES = ["index.html", "styles.css", "app.js", "preview.png"];
const LOCKED_FILES = ["index.html", "styles.css", "app.js"];
const UPDATE_BASELINE = process.argv.includes("--update-baseline");
const V1_PHRASE = `${inventory.expected.v1} 个 v1 页面`;
const BASELINE_PHRASE = `${inventory.expected.baseline} 个 baseline 页面`;

const failures = [];

const fail = (message) => failures.push(message);
const exists = async (file) => {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
};
const sha256 = async (file) =>
  createHash("sha256").update(await readFile(file)).digest("hex");

function parseSections(html) {
  return [...html.matchAll(/<section class="section"([^>]*)>([\s\S]*?)<\/section>/g)]
    .map(([, attrs, body]) => ({
      attrs,
      body,
      page: attrs.match(/data-page="([^"]+)"/)?.[1],
      tier: attrs.match(/data-tier="([^"]+)"/)?.[1],
      id: attrs.match(/id="([^"]+)"/)?.[1],
    }))
    .filter((section) => section.page);
}

async function checkGallery() {
  const html = await readFile(GALLERY, "utf8");
  const sections = parseSections(html);
  const expectedDirs = new Set(inventory.pages.map((page) => page.dir));
  const seen = new Set();

  for (const page of inventory.pages) {
    const matches = sections.filter((section) => section.page === page.dir);
    if (matches.length === 0) {
      fail(`画廊缺少页面分区：${page.dir}`);
      continue;
    }
    if (matches.length > 1) fail(`画廊页面分区重复：${page.dir} × ${matches.length}`);
    seen.add(page.dir);

    const section = matches[0];
    if (section.tier !== page.tier) {
      fail(`${page.dir} 的 data-tier=${section.tier ?? "(缺失)"}，清单为 ${page.tier}`);
    }
    if (section.id !== `page-${page.dir}`) {
      fail(`${page.dir} 的 id=${section.id ?? "(缺失)"}，应为 page-${page.dir}`);
    }
    if (!section.body.includes(`<h2>${page.heading}`)) {
      fail(`${page.dir} 缺少标题：${page.heading}`);
    }
    const badge = `tier-badge tier-badge--${page.tier}`;
    if (!section.body.includes(badge)) {
      fail(`${page.dir} 缺少 tier 徽标：${badge}`);
    }
  }

  for (const section of sections) {
    if (!expectedDirs.has(section.page)) {
      fail(`画廊出现清单外页面分区：${section.page}`);
    }
  }

  const v1Count = sections.filter((section) => section.tier === "v1").length;
  const baselineCount = sections.filter((section) => section.tier === "baseline").length;
  if (v1Count !== inventory.expected.v1) {
    fail(`画廊 v1 分区 ${v1Count} 个，清单为 ${inventory.expected.v1}`);
  }
  if (baselineCount !== inventory.expected.baseline) {
    fail(`画廊 baseline 分区 ${baselineCount} 个，清单为 ${inventory.expected.baseline}`);
  }

  for (const phrase of [V1_PHRASE, BASELINE_PHRASE]) {
    if (!html.includes(phrase)) fail(`画廊缺少口径文案：${phrase}`);
  }
}

async function checkFiles() {
  for (const page of inventory.pages) {
    const dir = path.join(ROOT, "teacher", page.dir);
    for (const file of REQUIRED_FILES) {
      if (!(await exists(path.join(dir, file)))) {
        fail(`${page.dir} 缺少文件：${file}`);
      }
    }
  }
}

async function checkBaselineLock() {
  const current = {};
  for (const page of inventory.baseline) {
    current[page.dir] = {};
    for (const file of LOCKED_FILES) {
      const full = path.join(ROOT, "teacher", page.dir, file);
      if (await exists(full)) current[page.dir][file] = await sha256(full);
    }
  }

  if (UPDATE_BASELINE) {
    const lock = {
      note: "老师端 baseline 页面源码 hash。有意改动 baseline 后运行 node _shared/inventory-check.mjs --update-baseline 重锁。",
      generatedAt: new Date().toISOString(),
      files: LOCKED_FILES,
      pages: current,
    };
    await writeFile(LOCK, `${JSON.stringify(lock, null, 2)}\n`, "utf8");
    console.log(`已重锁 ${inventory.baseline.length} 个 baseline 页面 → ${path.relative(ROOT, LOCK)}`);
    return;
  }

  if (!(await exists(LOCK))) {
    fail("缺少 baseline-lock.json；先运行 --update-baseline 建立基线");
    return;
  }

  const lock = JSON.parse(await readFile(LOCK, "utf8"));
  const lockedPages = Object.keys(lock.pages ?? {});
  for (const page of inventory.baseline) {
    if (!lockedPages.includes(page.dir)) {
      fail(`baseline-lock.json 缺少 ${page.dir}`);
      continue;
    }
    for (const file of LOCKED_FILES) {
      const expected = lock.pages[page.dir][file];
      if (!expected) {
        fail(`baseline-lock.json 缺少 ${page.dir}/${file}`);
        continue;
      }
      if (current[page.dir][file] !== expected) {
        fail(`baseline 页面被改动：${page.dir}/${file}`);
      }
    }
  }
  for (const dir of lockedPages) {
    if (!inventory.baseline.some((page) => page.dir === dir)) {
      fail(`baseline-lock.json 含清单外页面：${dir}`);
    }
  }
}

async function checkReadme() {
  const readme = await readFile(README, "utf8");
  for (const phrase of [V1_PHRASE, BASELINE_PHRASE]) {
    if (!readme.includes(phrase)) fail(`README 缺少口径文案：${phrase}`);
  }
}

await checkGallery();
await checkFiles();
await checkReadme();
await checkBaselineLock();

if (failures.length > 0) {
  for (const message of failures) console.log(`FAIL ${message}`);
  const pageCount = inventory.pages.length;
  console.log(`\n老师画廊检查失败：${failures.length} 项（清单 ${pageCount} 页：${inventory.expected.v1} v1 + ${inventory.expected.baseline} baseline）。`);
  process.exit(1);
}

const lockState = UPDATE_BASELINE ? "已重锁" : `${inventory.baseline.length}/${inventory.baseline.length} 未改动`;
console.log(`OK   ${inventory.expected.v1} 个 v1 页面（画廊分区 / 标题 / 徽标 / 文件齐全）`);
console.log(`OK   ${inventory.expected.baseline} 个 baseline 页面（画廊分区 / 标题 / 徽标 / 文件齐全）`);
console.log(`OK   baseline 源码 hash：${lockState}`);
console.log(`\n老师画廊页集检查通过（${inventory.expected.v1} v1 + ${inventory.expected.baseline} baseline）。`);
