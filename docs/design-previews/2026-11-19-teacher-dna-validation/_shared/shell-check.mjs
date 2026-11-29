#!/usr/bin/env node
/**
 * 共享页面骨架自检（T01a）。
 *
 * 检查缝在「每页 HTML 演示页 + 共享设计样式」这一层，只看外部可见结果：
 *   - 01 / 02 主稿 / 03 / 04 / 05 在 390×844 下无横向溢出、无 console error；
 *   - 共享页头、dock、toast、照片占位符在真实页面里可用；
 *   - 空 / 错误 / 骨架块按共享类名注入后能渲染，且颜色、圆角、命中区来自共享样式；
 *   - 减少动效偏好下 toast 与骨架不做动画。
 *
 *   node _shared/shell-check.mjs                 # 只跑 DOM / 行为检查
 *   node _shared/shell-check.mjs --shots <dir>   # 同时输出 390×844 截图
 */
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const batch = path.resolve(here, "..");
const shotIndex = process.argv.indexOf("--shots");
const shotsDir = shotIndex > -1 ? path.resolve(process.argv[shotIndex + 1]) : null;

const CANVAS_LIGHT = "rgb(244, 240, 231)";
const BONE = "rgb(236, 230, 215)";
const CARD = "rgb(255, 255, 255)";
const SAGE_DEEP = "rgb(92, 115, 89)";
const TERRACOTTA_DEEP = "rgb(160, 77, 42)";
const SERIF = "Instrument Serif";

const PAGES = [
  {
    slug: "01-growth-create",
    canvas: CANVAS_LIGHT,
    hasPageHead: true,
    states: ["", "?state=ready", "?state=published"],
  },
  {
    slug: "02-home-feed",
    canvas: CANVAS_LIGHT,
    hasPageHead: false,
    states: [""],
  },
  {
    slug: "03-notice-create",
    canvas: CANVAS_LIGHT,
    hasPageHead: true,
    states: ["", "?state=ready", "?state=scheduled", "?state=edit&id=207"],
  },
  {
    slug: "03a-notice-preview",
    canvas: CANVAS_LIGHT,
    hasPageHead: true,
    states: ["", "?state=preview-scheduled"],
  },
  {
    slug: "03b-notice-templates",
    canvas: CANVAS_LIGHT,
    hasPageHead: true,
    states: ["", "?state=mine", "?state=create", "?state=edit&id=m1"],
  },
  {
    slug: "08a-notice-detail",
    canvas: CANVAS_LIGHT,
    hasPageHead: true,
    states: ["?id=202", "?id=204", "?id=205", "?id=206", "?id=207"],
  },
  {
    slug: "08b-notice-receipts",
    canvas: CANVAS_LIGHT,
    hasPageHead: true,
    states: ["?id=202", "?id=202&tab=unconfirmed", "?id=201", "?id=207", "?state=error"],
  },
  {
    slug: "04-checkin",
    canvas: CANVAS_LIGHT,
    hasPageHead: true,
    states: ["", "?state=exceptions", "?state=submitted"],
  },
  {
    slug: "05-pickup",
    canvas: CANVAS_LIGHT,
    hasPageHead: true,
    states: ["", "?state=verified", "?state=confirmed", "?state=unauthorized"],
  },
];

const DOCK_BG = {
  "01-growth-create": BONE,
  "03-notice-create": BONE,
  "03a-notice-preview": CANVAS_LIGHT,
  "03b-notice-templates": CANVAS_LIGHT,
  "04-checkin": CANVAS_LIGHT,
  "05-pickup": CANVAS_LIGHT,
  "08a-notice-detail": CANVAS_LIGHT,
};

const chromeCandidates = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
];
const chrome = chromeCandidates.find((p) => fs.existsSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function contrast(rgbA, rgbB) {
  const lum = (rgb) => {
    const [r, g, b] = rgb.match(/\d+/g).slice(0, 3).map((v) => {
      const c = Number(v) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const a = lum(rgbA);
  const b = lum(rgbB);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const FIXTURE_HTML = `
<section id="shell-fixtures">
  <div class="state-block" id="fx-empty">
    <span class="state-mark" aria-hidden="true">✓</span>
    <p class="state-title">还没有内容</p>
    <p class="state-copy">记录一次，家长就能看到。</p>
    <button class="btn btn--ghost" type="button">去记录</button>
  </div>
  <div class="state-block state-block--error" id="fx-error">
    <span class="state-mark" aria-hidden="true">!</span>
    <p class="state-title">没有加载出来</p>
    <p class="state-copy">检查网络后再试一次。</p>
    <button class="link-btn" type="button">重试</button>
  </div>
  <div class="state-block state-block--skeleton" id="fx-skeleton" aria-busy="true" aria-label="加载中">
    <span class="skeleton-line skeleton-line--title"></span>
    <span class="skeleton-line"></span>
    <span class="skeleton-line skeleton-line--short"></span>
  </div>
</section>`;

const ok = [];
const fail = [];
function check(name, condition, detail = "") {
  if (condition) ok.push(name);
  else fail.push(`${name}${detail ? ` — ${detail}` : ""}`);
}
const eq = (name, actual, expected) =>
  check(name, actual === expected, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);

async function main() {
  if (!chrome) throw new Error("no Chrome/Edge found");

  const port = await freePort();
  const profile = path.join(process.env.TEMP || "/tmp", `shell-check-${randomUUID()}`);
  const child = spawn(
    chrome,
    [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--allow-file-access-from-files",
      "about:blank",
    ],
    { stdio: "ignore" },
  );

  let ws;
  let seq = 0;
  const pending = new Map();
  const send = (method, params = {}) => {
    const id = ++seq;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reject(new Error(`timeout ${method}`));
        }
      }, 20000);
    });
  };

  let consoleErrors = [];
  let exceptions = [];
  try {
    let target = null;
    for (let i = 0; i < 80 && !target; i += 1) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
        target = list.find((t) => t.type === "page");
      } catch {}
      if (!target) await sleep(250);
    }
    if (!target) throw new Error("devtools not reachable");

    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener("open", resolve);
      ws.addEventListener("error", reject);
    });
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
        return;
      }
      if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
        consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description ?? a.type).join(" "));
      }
      if (msg.method === "Runtime.exceptionThrown") {
        exceptions.push(msg.params.exceptionDetails.text || "exception");
      }
      if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") {
        consoleErrors.push(msg.params.entry.text);
      }
    });

    await send("Page.enable");
    await send("Runtime.enable");
    await send("Log.enable");
    await send("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 1,
      mobile: true,
    });

    const evaluate = async (expression) => {
      const { result } = await send("Runtime.evaluate", {
        expression,
        returnByValue: true,
        awaitPromise: true,
      });
      if (result.subtype === "error") throw new Error(result.description || "evaluate failed");
      return result.value;
    };

    for (const page of PAGES) {
      const html = path.join(batch, "teacher", page.slug, "index.html");
      if (!fs.existsSync(html)) {
        check(`${page.slug} exists`, false);
        continue;
      }
      for (const query of page.states) {
        consoleErrors = [];
        exceptions = [];
        const stateName = query ? query.replace("?state=", "") : "default";
        const label = `${page.slug}/${stateName}`;
        const url = `file:///${html.replace(/\\/g, "/")}${query}`;
        await send("Page.navigate", { url });
        await sleep(800);

        const info = await evaluate(`(() => {
          const app = document.querySelector('.mp-app');
          const main = document.querySelector('.mp-main');
          const dock = document.querySelector('.dock');
          const head = document.querySelector('.page-head');
          const title = document.querySelector('.page-title');
          const px = (el, prop) => el ? getComputedStyle(el)[prop] : null;
          return {
            href: location.href,
            viewport: window.innerWidth,
            app: app ? { w: app.getBoundingClientRect().width, h: app.getBoundingClientRect().height, bg: px(app, 'backgroundColor'), sw: app.scrollWidth } : null,
            docSw: document.documentElement.scrollWidth,
            mainSw: main ? main.scrollWidth : null,
            dock: dock ? { bg: px(dock, 'backgroundColor'), w: dock.getBoundingClientRect().width, bottom: Math.round(390 - dock.getBoundingClientRect().right) } : null,
            head: head ? {
              display: px(head, 'display'),
              alignItems: px(head, 'alignItems'),
              paddingTop: px(head, 'paddingTop'),
              paddingBottom: px(head, 'paddingBottom'),
              hasCopy: !!head.querySelector('.head-copy'),
            } : null,
            title: title ? { text: title.textContent.trim(), family: px(title, 'fontFamily'), size: px(title, 'fontSize') } : null,
            photoCount: document.querySelectorAll('.photo-img').length,
            sampleLabel: document.querySelector('.photo-sample') ? document.querySelector('.photo-sample').textContent.trim() : null,
            photoBg: document.querySelector('.photo-img') ? px(document.querySelector('.photo-img'), 'backgroundImage') : null,
            hiddenTile: (() => { const el = document.getElementById('photo-tile'); return el ? px(el, 'display') : null; })(),
            hiddenSuccess: (() => { const el = document.getElementById('success-strip'); return el ? px(el, 'display') : null; })(),
            previewDisabled: (() => { const el = document.getElementById('preview'); return el ? el.disabled : null; })(),
            hiddenResult: (() => { const el = document.getElementById('result-panel'); return el ? px(el, 'display') : null; })(),
            teacherDNA: typeof window.TeacherDNA?.toast,
          };
        })()`);

        eq(`${label} url`, info.href, url);
        eq(`${label} viewport`, info.viewport, 390);
        check(`${label} app exists`, !!info.app);
        if (info.app) {
          eq(`${label} app width`, info.app.w, 390);
          eq(`${label} app height`, info.app.h, 844);
          eq(`${label} canvas`, info.app.bg, page.canvas);
          check(`${label} no app overflow`, info.app.sw <= 390, `scrollWidth ${info.app.sw}`);
        }
        check(`${label} no document overflow`, info.docSw <= 390, `scrollWidth ${info.docSw}`);
        if (info.mainSw != null) {
          check(`${label} no main overflow`, info.mainSw <= 390, `scrollWidth ${info.mainSw}`);
        }

        if (page.hasPageHead) {
          check(`${label} page head`, !!info.head);
          if (info.head) {
            eq(`${label} page head display`, info.head.display, "flex");
            eq(`${label} page head align`, info.head.alignItems, "flex-start");
            eq(`${label} page head padding-top`, info.head.paddingTop, "2px");
            check(`${label} page head copy`, info.head.hasCopy);
            check(
              `${label} page head padding-bottom`,
              info.head.paddingBottom === "12px" || info.head.paddingBottom === "14px",
              info.head.paddingBottom,
            );
          }
          check(`${label} title text`, !!info.title?.text, "empty");
          if (info.title) {
            eq(`${label} title size`, info.title.size, "22px");
            check(`${label} title serif`, info.title.family.includes(SERIF), info.title.family);
          }
        }

        if (DOCK_BG[page.slug]) {
          check(`${label} dock exists`, !!info.dock);
          if (info.dock) {
            eq(`${label} dock background`, info.dock.bg, DOCK_BG[page.slug]);
            eq(`${label} dock width`, info.dock.w, 390);
            eq(`${label} dock bottom`, info.dock.bottom, 0);
          }
        }

        // 共享 toast 必须由 _shared/teacher-dna.js 提供，且每页只出现一个。
        eq(`${label} shared toast`, info.teacherDNA, "function");
        if (info.teacherDNA === "function") {
          const toastInfo = await evaluate(`(async () => {
            window.TeacherDNA.toast('骨架自检');
            await new Promise((r) => setTimeout(r, 60));
            const all = document.querySelectorAll('#demo-toast');
            const el = all[0];
            return {
              count: all.length,
              on: !!el && el.classList.contains('is-on'),
              text: el ? el.textContent : null,
              role: el ? el.getAttribute('role') : null,
              parent: el ? el.parentElement.className : null,
            };
          })()`);
          eq(`${label} toast count`, toastInfo.count, 1);
          check(`${label} toast visible`, toastInfo.on);
          eq(`${label} toast text`, toastInfo.text, "骨架自检");
          eq(`${label} toast role`, toastInfo.role, "status");
          check(`${label} toast inside app`, String(toastInfo.parent).includes("mp-app"), toastInfo.parent);
        }

        // [hidden] 由共享样式接管后，页面自身的隐藏区仍然不可见。
        if (page.slug === "01-growth-create") {
          const visible = stateName === "ready" || stateName === "published";
          eq(`${label} hidden photo tile`, info.hiddenTile, visible ? "block" : "none");
        }
        if (page.slug === "03-notice-create") {
          const previewEnabled = stateName === "ready" || stateName === "scheduled" || stateName.startsWith("edit");
          eq(`${label} preview enabled`, info.previewDisabled, !previewEnabled);
        }
        if (page.slug === "05-pickup") {
          const visiblePanels = {
            default: "none",
            verified: "block",
            confirmed: "none",
            unauthorized: "none",
          };
          eq(`${label} hidden result panel`, info.hiddenResult, visiblePanels[stateName]);
        }

        // 照片占位：02 首屏必须带「示例照片」标签；01 ready 状态同样可见。
        if (page.slug === "02-home-feed") {
          check(`${label} photo placeholders`, info.photoCount >= 3, `count ${info.photoCount}`);
          eq(`${label} photo label`, info.sampleLabel, "示例照片");
          check(`${label} photo gradient`, String(info.photoBg).includes("radial-gradient"), info.photoBg);
        }
        if (page.slug === "01-growth-create" && stateName === "ready") {
          eq(`${label} photo label`, info.sampleLabel, "示例照片");
        }

        eq(`${label} console errors`, consoleErrors.length, 0);
        eq(`${label} exceptions`, exceptions.length, 0);
        if (consoleErrors.length) fail.push(`${label} console: ${consoleErrors.join(" | ")}`);

        if (shotsDir) {
          fs.mkdirSync(shotsDir, { recursive: true });
          const shot = await send("Page.captureScreenshot", { format: "png" });
          fs.writeFileSync(path.join(shotsDir, `${page.slug}-${stateName}.png`), Buffer.from(shot.data, "base64"));
        }
      }
    }

    // ---------- 共享空 / 错误 / 骨架块 ----------
    {
      const html = path.join(batch, "teacher", "02-home-feed", "index.html");
      await send("Page.navigate", { url: `file:///${html.replace(/\\/g, "/")}` });
      await sleep(700);
      const fixture = await evaluate(`(() => {
        document.querySelector('.mp-main').insertAdjacentHTML('beforeend', ${JSON.stringify(FIXTURE_HTML)});
        const px = (el, prop) => getComputedStyle(el)[prop];
        const empty = document.getElementById('fx-empty');
        const error = document.getElementById('fx-error');
        const skeleton = document.getElementById('fx-skeleton');
        const mark = (el) => el.querySelector('.state-mark');
        const line = skeleton.querySelector('.skeleton-line:not(.skeleton-line--title)');
        const errorTitle = error.querySelector('.state-title');
        return {
          docSw: document.documentElement.scrollWidth,
          empty: {
            bg: px(empty, 'backgroundColor'),
            radius: px(empty, 'borderTopLeftRadius'),
            border: px(empty, 'borderTopWidth'),
            padding: px(empty, 'paddingTop'),
            markBg: px(mark(empty), 'backgroundColor'),
            markColor: px(mark(empty), 'color'),
            markSize: px(mark(empty), 'width'),
          },
          error: {
            bg: px(error, 'backgroundColor'),
            markBg: px(mark(error), 'backgroundColor'),
            markColor: px(mark(error), 'color'),
            titleColor: px(errorTitle, 'color'),
          },
          skeleton: {
            bg: px(skeleton, 'backgroundColor'),
            lineHeight: px(line, 'height'),
            lineBg: px(line, 'backgroundImage'),
            animation: px(line, 'animationName'),
            duration: px(line, 'animationDuration'),
          },
        };
      })()`);

      check("fixture no overflow", fixture.docSw <= 390, `scrollWidth ${fixture.docSw}`);
      eq("empty block card", fixture.empty.bg, CARD);
      eq("empty block radius", fixture.empty.radius, "18px");
      eq("empty block border", fixture.empty.border, "1px");
      eq("empty block padding", fixture.empty.padding, "22px");
      eq("empty mark bg", fixture.empty.markBg, "rgba(141, 163, 134, 0.18)");
      eq("empty mark color", fixture.empty.markColor, SAGE_DEEP);
      eq("empty mark size", fixture.empty.markSize, "26px");
      eq("error block card", fixture.error.bg, CARD);
      eq("error mark bg", fixture.error.markBg, "rgba(195, 101, 64, 0.14)");
      eq("error mark color", fixture.error.markColor, TERRACOTTA_DEEP);
      eq("error title color", fixture.error.titleColor, TERRACOTTA_DEEP);
      check(
        "error title contrast",
        contrast(fixture.error.titleColor, CARD) >= 4.5,
        `${contrast(fixture.error.titleColor, CARD).toFixed(2)}:1`,
      );
      eq("skeleton block card", fixture.skeleton.bg, CARD);
      eq("skeleton line height", fixture.skeleton.lineHeight, "12px");
      check("skeleton line gradient", String(fixture.skeleton.lineBg).includes("linear-gradient"), fixture.skeleton.lineBg);
      check("skeleton animates", fixture.skeleton.animation !== "none", fixture.skeleton.animation);
      check("skeleton duration", fixture.skeleton.duration !== "0s", fixture.skeleton.duration);

      // 减少动效偏好：toast 与骨架都不做动画。
      await send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: "reduce" }],
      });
      await sleep(80);
      const reduced = await evaluate(`(() => {
        const line = document.querySelector('#fx-skeleton .skeleton-line');
        window.TeacherDNA?.toast('减少动效');
        const toast = document.getElementById('demo-toast');
        const px = (el, prop) => el ? getComputedStyle(el)[prop] : null;
        return {
          lineAnimation: px(line, 'animationName'),
          lineTransition: px(line, 'transitionDuration'),
          toastTransition: px(toast, 'transitionDuration'),
        };
      })()`);
      eq("reduced motion skeleton", reduced.lineAnimation, "none");
      eq("reduced motion line transition", reduced.lineTransition, "0s");
      eq("reduced motion toast transition", reduced.toastTransition, "0s");
      await send("Emulation.setEmulatedMedia", { features: [] });
    }

    // ---------- 页面交互回归（真实点击，不是 MCP 导航） ----------
    {
      const html = path.join(batch, "teacher", "01-growth-create", "index.html");
      await send("Page.navigate", { url: `file:///${html.replace(/\\/g, "/")}` });
      await sleep(700);
      const interaction = await evaluate(`(async () => {
        document.getElementById('add-photo').click();
        await new Promise((r) => setTimeout(r, 80));
        const tile = document.getElementById('photo-tile');
        const label = tile.querySelector('.photo-sample');
        const enabled = !document.getElementById('publish').disabled;
        const note = document.getElementById('note');
        note.value = '今天第一次自己系好了鞋带。';
        note.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 40));
        const publish = document.getElementById('publish');
        return {
          tileDisplay: getComputedStyle(tile).display,
          label: label ? label.textContent.trim() : null,
          publishDisabledAfterTyping: publish.disabled,
        };
      })()`);
      eq("01 add photo shows tile", interaction.tileDisplay, "block");
      eq("01 add photo label", interaction.label, "示例照片");
      eq("01 publish enabled after typing", interaction.publishDisabledAfterTyping, false);
    }

    {
      const html = path.join(batch, "teacher", "02-home-feed", "index.html");
      await send("Page.navigate", { url: `file:///${html.replace(/\\/g, "/")}` });
      await sleep(700);
      const interaction = await evaluate(`(async () => {
        const quick = document.querySelector('.quick');
        quick.click();
        await new Promise((r) => setTimeout(r, 60));
        const toast = document.getElementById('demo-toast');
        const fab = document.getElementById('record-fab');
        return {
          text: toast ? toast.textContent : null,
          on: toast ? toast.classList.contains('is-on') : false,
          fabLabel: fab ? fab.getAttribute('aria-label') : null,
        };
      })()`);
      check("02 quick action toast", interaction.on);
      eq("02 quick action text", interaction.text, "发通知");
      eq("02 record fab", interaction.fabLabel, "写成长记录");
    }

    {
      const html = path.join(batch, "teacher", "05-pickup", "index.html");
      await send("Page.navigate", { url: `file:///${html.replace(/\\/g, "/")}?state=verified` });
      await sleep(700);
      const interaction = await evaluate(`(async () => {
        document.getElementById('dock-confirm').click();
        await new Promise((r) => setTimeout(r, 80));
        const strip = document.getElementById('success-strip');
        const title = strip.querySelector('.success-title');
        return {
          display: getComputedStyle(strip).display,
          title: title ? title.textContent.trim() : null,
          state: document.querySelector('.mp-app').dataset.state,
        };
      })()`);
      eq("05 confirm strip visible", interaction.display, "flex");
      eq("05 confirm state", interaction.state, "confirmed");
      check("05 confirm copy", String(interaction.title).includes("已接走"), interaction.title);
    }
  } finally {
    try { ws?.close(); } catch {}
    child.kill();
    await sleep(150);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  }

  console.log(`共享骨架检查：${ok.length} 通过，${fail.length} 失败。`);
  for (const item of fail) console.log(`FAIL ${item}`);
  process.exitCode = fail.length ? 1 : 0;
}

main().catch((error) => {
  console.error(`[shell-check] FAILED ${error.message}`);
  process.exitCode = 2;
});
