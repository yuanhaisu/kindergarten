#!/usr/bin/env node
/**
 * 家长端全量设计稿画廊生成器。
 *
 *   node _shared/build-gallery.mjs           # 生成 index.html
 *   node _shared/build-gallery.mjs --check   # 只报告缺失的页面/截图
 *
 * 页面截图由 scripts/od-shot.mjs 产出（390×844，dsf 2）。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import inventory from "./checks-chosen/inventory.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CHOSEN = process.argv.includes("--chosen");
const pagesRoot = path.join(root, CHOSEN ? "parent-chosen" : "parent");
const PREFIX = CHOSEN ? "parent-chosen" : "parent";

// 页面清单唯一来源：_shared/checks-chosen/inventory.mjs。
// chosen 画廊 = inventory.groups（29 个 v1 页）；
// baseline 画廊只渲染 parent/ 里真实存在的页面，hidden 页单独成组参照。
const existsUnder = (base, ...parts) => fs.existsSync(path.join(base, ...parts));

function baselineGroups() {
  const list = inventory.groups
    .map((group) => ({
      ...group,
      pages: group.pages
        .filter((page) => existsUnder(pagesRoot, page.dir))
        .map((page) => {
          // inventory 的 mainFile/mainImg 指向 chosen 的记录型夹具；baseline parent/
          // 没有这些截图时回落到该目录自己的 index.html + preview.png。
          const chosenMain = page.mainFile ?? "index.html";
          const chosenImg = page.mainImg ?? "preview.png";
          const hasChosenMain =
            existsUnder(pagesRoot, page.dir, chosenMain.split("?")[0]) &&
            existsUnder(pagesRoot, page.dir, chosenImg);
          return {
            ...page,
            mainFile: hasChosenMain ? chosenMain : "index.html",
            mainImg: hasChosenMain ? chosenImg : "preview.png",
            variants: (page.variants ?? []).filter((variant) => existsUnder(pagesRoot, page.dir, variant.img)),
          };
        }),
    }))
    .filter((group) => group.pages.length);
  const hidden = inventory.hiddenMeta.filter((page) => existsUnder(pagesRoot, page.dir));
  if (hidden.length) {
    list.push({
      title: "隐藏页（不在 v1）",
      note: "保留文件与并排参照；不进 v1 画廊、不计入验收通过数",
      pages: hidden.map((page) => ({ dir: page.dir, title: page.title })),
    });
  }
  return list;
}

const groups = CHOSEN ? inventory.groups : baselineGroups();

const missing = [];
const rootFor = (page) => (page.prefix ? path.join(root, page.prefix) : pagesRoot);
const prefixFor = (page) => page.prefix ?? PREFIX;
for (const group of groups) {
  for (const page of group.pages) {
    const pageRoot = rootFor(page);
    const mainFile = (page.mainFile ?? "index.html").split("?")[0];
    const mainImg = page.mainImg ?? "preview.png";
    if (!fs.existsSync(path.join(pageRoot, page.dir, mainFile))) missing.push(`${page.dir}/${mainFile}`);
    if (!fs.existsSync(path.join(pageRoot, page.dir, mainImg))) missing.push(`${page.dir}/${mainImg}`);
    for (const v of page.variants ?? []) {
      if (!v.file.startsWith("index.html?")) {
        if (!fs.existsSync(path.join(pageRoot, page.dir, v.file))) missing.push(`${page.dir}/${v.file}`);
      }
      if (!fs.existsSync(path.join(pageRoot, page.dir, v.img))) missing.push(`${page.dir}/${v.img}`);
    }
  }
}

if (process.argv.includes("--check")) {
  if (missing.length) {
    console.log(`缺少 ${missing.length} 个文件：`);
    for (const m of missing) console.log(`  - ${m}`);
    process.exitCode = 1;
  } else {
    console.log("画廊所需文件齐全。");
  }
  process.exit();
}

const total = groups.reduce((n, g) => n + g.pages.length, 0);
const variants = groups.reduce((n, g) => n + g.pages.reduce((m, p) => m + (p.variants?.length ?? 0), 0), 0);

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const groupHtml = groups
  .map(
    (group, gi) => `
    <section class="group" id="g${gi + 1}">
      <div class="group-head">
        <span class="group-num">${String(gi + 1).padStart(2, "0")}</span>
        <div class="group-title">
          <h2>${esc(group.title)}</h2>
          <p>${esc(group.note)}</p>
        </div>
        <span class="group-count">${group.pages.length} 页</span>
      </div>
      <div class="cards">
        ${group.pages
          .map((page) => {
            const pagePrefix = prefixFor(page);
            const mainFile = page.mainFile ?? "index.html";
            const mainImg = page.mainImg ?? "preview.png";
            const n = page.idx ?? String(
              Number(page.dir.slice(0, 2)),
            ).padStart(2, "0");
            const variantHtml = (page.variants ?? [])
              .map(
                (v) => `<a class="variant" href="${pagePrefix}/${page.dir}/${v.file}"><img src="${pagePrefix}/${page.dir}/${v.img}" alt="${esc(page.title)} · ${esc(v.label)}" loading="lazy" /><span>${esc(v.label)}</span></a>`,
              )
              .join("");
            return `
          <article class="card">
            <a class="shot" href="${pagePrefix}/${page.dir}/${mainFile}" aria-label="${esc(page.title)}">
              <img src="${pagePrefix}/${page.dir}/${mainImg}" alt="${esc(page.title)}" loading="lazy" />
            </a>
            <div class="meta">
              <span class="idx">${n}</span>
              <h3>${esc(page.title)}</h3>
              <p>${page.tab ? "tab 页" : "二级页"}</p>
            </div>
            ${variantHtml ? `<div class="variants">${variantHtml}</div>` : ""}
          </article>`;
          })
          .join("")}
      </div>
    </section>`,
  )
  .join("");

const pageTitle = CHOSEN ? "养成星球 · 家长端已选方案" : "养成星球 · 家长端全量设计稿";
const eyebrowText = CHOSEN ? "养成星球 · 家长端 · CHOSEN" : "养成星球 · 家长端 · OPENDESIGN DNA PREVIEW";
const h1Text = CHOSEN ? "家长端 · 已选方案" : "家长端设计稿 · OpenDesign 版";
const ledeText = CHOSEN
  ? `v1 收口：${total} 个 v1 页面（含 07a）+ ${inventory.hiddenMeta.length} 个 hidden 页面（${inventory.hiddenMeta.map((page) => `${page.dir.slice(0, 2)} ${page.title}`).join(" / ")}，不在本画廊）。只展示记录型亲子任务和只读通知；通知报名 B/C 参考、置顶、确认截止不在本画廊。<a href="variants.html">7 组变体 →</a> · <a href="index.html">baseline 画廊 →</a>`
  : `同一份 DNA v1 交给 OpenDesign 重新生成，用于与手工全量稿并排比较。本批只是探索稿，不替换手工稿，也不改产品代码。本画廊只收录 parent/ 中真实存在的 ${total} 个页面；v1 交付页集（${inventory.expected.pages} 个 v1 页面 + ${inventory.expected.hidden} 个 hidden 页面）见 chosen.html。<a href="chosen.html">已选方案 →</a> · <a href="compare.html">逐页并排对照 →</a> · <a href="variants.html">7 组变体 →</a> · <a href="../2026-11-12-parent-dna-full/index.html">手工稿画廊 →</a>`;
const outName = CHOSEN ? "chosen.html" : "index.html";

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="color-scheme" content="light" />
<title>${pageTitle}</title>
<style>
  @font-face { font-family: "Instrument Serif"; src: url("./_shared/fonts/instrument-serif-regular.woff2") format("woff2"); font-weight: 400; font-style: normal; font-display: swap; }
  @font-face { font-family: "Noto Serif SC"; src: url("./_shared/fonts/noto-serif-sc-subset.woff2") format("woff2"); font-weight: 400; font-style: normal; font-display: swap; }
  :root {
    --bone: #ece6d7; --bone-cool: #f2edde; --card: #fff; --pine: #173220; --ink: #55616f; --ink-card: #5e6b7a;
    --sage: #8da386; --sage-soft: #cfd9c5; --marigold: #ddb14a; --terracotta: #c36540; --hair: rgba(23,50,32,.12);
    --serif: "Instrument Serif", "Noto Serif SC", "Songti SC", "STSong", "SimSun", Georgia, serif;
    --sans: "Geist", "Inter", -apple-system, "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; background: var(--bone); color: var(--pine); font-family: var(--sans); -webkit-font-smoothing: antialiased; }
  body { padding: 48px 40px 96px; }
  header.top { max-width: 1360px; margin: 0 auto 56px; }
  .eyebrow { margin: 0 0 10px; font-size: 11px; font-weight: 600; letter-spacing: .16em; color: #55616f; }
  h1 { margin: 0; font-family: var(--serif); font-size: 46px; font-weight: 400; line-height: 1.25; letter-spacing: 0; }
  .lede { margin: 14px 0 0; max-width: 620px; font-family: var(--serif); font-size: 17px; line-height: 1.8; color: #3d5141; }
  .facts { display: flex; flex-wrap: wrap; gap: 28px; margin-top: 30px; }
  .fact b { display: block; font-family: var(--serif); font-size: 28px; font-weight: 400; line-height: 1; }
  .fact span { display: block; margin-top: 5px; font-size: 11px; color: var(--ink-card); }
  .swatches { display: flex; gap: 10px; margin-top: 26px; align-items: center; }
  .swatch { width: 30px; height: 30px; border-radius: 50%; border: 1px solid rgba(23,50,32,.12); }
  .swatch-note { margin-left: 6px; font-size: 11px; color: var(--ink-card); }
  nav.toc { max-width: 1360px; margin: 0 auto 24px; display: flex; flex-wrap: wrap; gap: 8px; }
  nav.toc a { display: inline-flex; height: 30px; align-items: center; padding: 0 13px; border: 1px solid rgba(23,50,32,.22); border-radius: 999px; font-size: 12px; color: var(--pine); text-decoration: none; }
  nav.toc a:hover { background: var(--bone-cool); }
  main { max-width: 1360px; margin: 0 auto; }
  .group { margin-top: 64px; }
  .group-head { display: flex; align-items: baseline; gap: 14px; padding-bottom: 14px; border-bottom: 1px solid var(--hair); margin-bottom: 22px; }
  .group-num { font-family: var(--serif); font-size: 15px; color: #728173; }
  .group-title { flex: 1; }
  .group-title h2 { margin: 0; font-family: var(--serif); font-size: 26px; font-weight: 400; line-height: 1.2; }
  .group-title p { margin: 4px 0 0; font-size: 11.5px; color: var(--ink-card); }
  .group-count { font-size: 11px; color: var(--ink-card); }
  .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(236px, 1fr)); gap: 26px; }
  .card { background: transparent; }
  .shot { display: block; aspect-ratio: 390 / 844; overflow: hidden; border-radius: 26px; border: 1px solid var(--hair); background: #ded6c6; box-shadow: 0 18px 36px -26px rgba(23,50,32,.45); }
  .shot img { display: block; width: 100%; height: 100%; object-fit: cover; object-position: top; }
  .shot:hover img { transform: translateY(-4px); transition: transform .3s cubic-bezier(.2,.8,.2,1); }
  .meta { display: flex; align-items: baseline; gap: 8px; margin-top: 12px; }
  .idx { font-family: var(--serif); font-size: 13px; color: #728173; }
  .meta h3 { margin: 0; flex: 1; font-size: 14px; font-weight: 600; }
  .meta p { margin: 0; font-size: 10.5px; color: var(--ink-card); }
  .variants { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
  .variant { display: inline-flex; align-items: center; gap: 6px; padding: 3px 9px 3px 3px; border: 1px solid var(--hair); border-radius: 999px; background: var(--card); font-size: 10.5px; color: var(--pine); text-decoration: none; }
  .variant img { width: 22px; height: 40px; object-fit: cover; object-position: top; border-radius: 9px; }
  footer { max-width: 1360px; margin: 80px auto 0; padding-top: 18px; border-top: 1px solid var(--hair); display: flex; justify-content: space-between; gap: 20px; font-size: 11px; color: var(--ink-card); }
  @media (max-width: 720px) { body { padding: 28px 18px 64px; } h1 { font-size: 34px; } .cards { grid-template-columns: repeat(2, 1fr); gap: 14px; } .group { margin-top: 44px; } }
</style>
</head>
<body>
  <header class="top">
    <p class="eyebrow">${eyebrowText}</p>
    <h1>${h1Text}</h1>
    <p class="lede">${ledeText}</p>
    <div class="facts">
      <div class="fact"><b>${total}</b><span>页面</span></div>
      <div class="fact"><b>${variants}</b><span>状态变体</span></div>
      <div class="fact"><b>390</b><span>设计宽度</span></div>
      <div class="fact"><b>v1.0</b><span>DNA 版本</span></div>
    </div>
    <div class="swatches" aria-label="DNA 色板">
      <span class="swatch" style="background:#ece6d7" title="bone"></span>
      <span class="swatch" style="background:#173220" title="pine"></span>
      <span class="swatch" style="background:#8da386" title="sage"></span>
      <span class="swatch" style="background:#ddb14a" title="marigold"></span>
      <span class="swatch" style="background:#c36540" title="terracotta"></span>
      <span class="swatch" style="background:#f2edde" title="bone-cool"></span>
      <span class="swatch-note">暖纸底 · 松绿墨 · 鼠尾草 / 金盏 / 赤陶</span>
    </div>
  </header>

  <nav class="toc" aria-label="分组">
    ${groups.map((g, i) => `<a href="#g${i + 1}">${esc(g.title)}</a>`).join("")}
  </nav>

  <main>${groupHtml}</main>

  <footer>
    <span>来源：docs/design-previews/2026-11-13-parent-dna-opendesign · 基线：docs/design-dna/2026-11-11-kinderly/DESIGN.md</span>
    <span>截图 390×844 · 字体 Instrument Serif + Noto Serif SC</span>
  </footer>
</body>
</html>`;

fs.writeFileSync(path.join(root, outName), html);
console.log(`已生成 ${path.join(root, outName)}（${total} 页 / ${variants} 个状态变体）`);
if (missing.length) {
  console.log(`注意：仍有 ${missing.length} 个文件缺失`);
  for (const m of missing) console.log(`  - ${m}`);
  process.exitCode = 1;
}
