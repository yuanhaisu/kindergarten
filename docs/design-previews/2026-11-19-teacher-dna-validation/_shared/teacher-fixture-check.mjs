#!/usr/bin/env node
/**
 * T04 (#233) · teacher shared fixture check.
 *
 * Locks the demo clock and the shared numbers used by 01 / 02 / 08 / 08a /
 * 08b / 09 / 10 / 10a:
 *   - every page reads the same DEMO_CLOCK (2026-11-20, 星期五) and stamps it
 *     on .mp-app[data-demo-date];
 *   - GET /todos has 3 fixtures with the contract reference ids 101 / 201;
 *   - 202 = 7 unread / 3 pending confirmations, 203 = 2 / 2, 201 = 28 unread;
 *   - 02's pending entry = 2 notices / 5 deduped parent accounts;
 *   - TASK_301 = 28 students / 18 participants (17 current + 1 transferred) /
 *     8 unsubmitted + 3 unbound / 10 pending responses / 15 responded.
 *
 * The fixture values are design-only; production fields stay in backend/api.
 *
 *   node _shared/teacher-fixture-check.mjs
 */
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const batch = path.resolve(here, "..");
const chromeCandidates = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
];
const chrome = chromeCandidates.find((p) => fs.existsSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SHARED_PAGES = [
  "01-growth-create",
  "02-home-feed",
  "08-notice-index",
  "08a-notice-detail",
  "08b-notice-receipts",
  "09-tasks-index",
  "10-tasks-detail",
  "10a-tasks-create",
];

const DEMO_LABEL = "今天 · 11 月 20 日 周五";

const ok = [];
const fail = [];
function check(name, condition, detail = "") {
  if (condition) ok.push(name);
  else fail.push(`${name}${detail ? ` — ${detail}` : ""}`);
}
const eq = (name, actual, expected) =>
  check(name, actual === expected, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);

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

async function main() {
  if (!chrome) throw new Error("no Chrome/Edge found");

  const port = await freePort();
  const profile = path.join(process.env.TEMP || "/tmp", `teacher-fixture-${randomUUID()}`);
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

    const probe = async (slug) => {
      const html = path.join(batch, "teacher", slug, "index.html");
      const url = `file:///${html.replace(/\\/g, "/")}`;
      consoleErrors = [];
      exceptions = [];
      await send("Page.navigate", { url });
      await sleep(800);
      const info = await evaluate(`(() => {
        const text = (sel) => {
          const el = document.querySelector(sel);
          return el ? (el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim() : null;
        };
        const app = document.querySelector(".mp-app");
        const F = window.TeacherFixtures;
        const receipt = (id) => {
          if (!F) return null;
          const r = F.noticeReceipt(id);
          return r && { id: r.id, total: r.total, read: r.read, unread: r.unread, confirmed: r.confirmed, pending: r.pending };
        };
        return {
          hasFixtures: !!F,
          demoDate: app ? app.getAttribute("data-demo-date") : null,
          demoWeekday: app ? app.getAttribute("data-demo-weekday") : null,
          todayLabel: text("#today-label"),
          dateLabel: text("#date-label"),
          todoText: text("#today-todo-text"),
          pendingBadge: text("#notice-pending .notice-entry__badge"),
          pendingAria: (() => {
            const el = document.getElementById("notice-pending");
            return el ? el.getAttribute("aria-label") : null;
          })(),
          statRead: text("#stat-read"),
          statUnread: text("#stat-unread"),
          statConfirmed: text("#stat-confirmed"),
          participants: text("#stat-participants"),
          total: text("#stat-total"),
          transferred: text("#stat-transferred"),
          pendingCount: text("#stat-pending"),
          responded: text("#stat-responded"),
          missing: text("#stat-missing"),
          fixture: F ? {
            clockDate: F.DEMO_CLOCK.date,
            clockWeekday: F.DEMO_CLOCK.weekday,
            clockLabel: F.DEMO_CLOCK.todayLabel,
            todoCount: F.HOME_TODOS.length,
            todoTypes: F.HOME_TODOS.map((t) => t.type),
            todoActions: F.HOME_TODOS.map((t) => Array.from(t.actions)),
            todoRefs: F.HOME_TODOS.map((t) => t.reference_id),
            todoSummary: F.todoSummary(),
            receipt201: receipt(201),
            receipt202: receipt(202),
            receipt203: receipt(203),
            pendingEntry: (() => {
              const entry = F.pendingNoticeEntry();
              return {
                label: entry.label,
                noticeCount: entry.noticeCount,
                accountCount: entry.accountCount,
                perNotice: entry.perNotice
              };
            })(),
            unread: (() => {
              const u = F.unreadAcrossNotices([202, 203]);
              return { label: u.label, accounts: u.accounts, occurrences: u.occurrences, perNotice: u.perNotice };
            })(),
            accounts: {
              total: F.PARENT_ACCOUNTS.total,
              unit: F.PARENT_ACCOUNTS.unit,
              primaryPerFamily: F.PARENT_ACCOUNTS.primaryPerFamily,
              note: F.PARENT_ACCOUNTS.note
            },
            task: (() => {
              const t = F.task301();
              return t && {
                studentCount: t.studentCount,
                participant: t.participant,
                currentParticipant: t.currentParticipant,
                transferredParticipants: t.transferredParticipants,
                unsubmitted: t.unsubmitted,
                unbound: t.unbound,
                unsubmittedTotal: t.unsubmittedTotal,
                pendingResponses: t.pendingResponses,
                pendingPeriod: t.pendingPeriod,
                respondedCount: t.respondedCount
              };
            })(),
            rawTask: window.TaskFixtures ? {
              studentCount: window.TaskFixtures.TASK_301.studentCount,
              participant: window.TaskFixtures.TASK_301.participant,
              currentParticipant: window.TaskFixtures.TASK_301.currentParticipant,
              transferredCount: window.TaskFixtures.TASK_301.transferredCount,
              unsubmittedOnly: window.TaskFixtures.TASK_301.unsubmittedOnly,
              unboundCount: window.TaskFixtures.TASK_301.unboundCount,
              pendingResponses: window.TaskFixtures.TASK_301.pendingResponses,
              respondedCount: window.TaskFixtures.TASK_301.respondedCount,
              breakdown: window.TaskFixtures.TASK_301_BREAKDOWN
            } : null
          } : null
        };
      })()`);
      eq(`${slug} console errors`, consoleErrors.length, 0);
      eq(`${slug} exceptions`, exceptions.length, 0);
      if (consoleErrors.length) fail.push(`${slug}: ${consoleErrors.join(" | ")}`);
      return info;
    };

    // ---------- every shared page reads the same clock ----------
    const pages = {};
    for (const slug of SHARED_PAGES) {
      const info = await probe(slug);
      pages[slug] = info;
      check(`${slug} loads TeacherFixtures`, info.hasFixtures);
      eq(`${slug} data-demo-date`, info.demoDate, "2026-11-20");
      eq(`${slug} data-demo-weekday`, info.demoWeekday, "星期五");
      if (info.fixture) {
        eq(`${slug} DEMO_CLOCK.date`, info.fixture.clockDate, "2026-11-20");
        eq(`${slug} DEMO_CLOCK.label`, info.fixture.clockLabel, DEMO_LABEL);
      }
    }

    // ---------- 02: clock, todos, pending entry ----------
    const home = pages["02-home-feed"];
    eq("02 today label", home.todayLabel, DEMO_LABEL);
    eq("02 todo summary", home.todoText, "3 件待处理");
    eq("02 pending badge", home.pendingBadge, "2 条通知 · 5 位待确认家长");
    eq("02 pending aria-label", home.pendingAria, "待确认通知：2 条通知，5 位待确认家长");
    if (home.fixture) {
      const f = home.fixture;
      eq("home todos length", f.todoCount, 3);
      eq("home todo types", JSON.stringify(f.todoTypes), JSON.stringify(["leave_approval", "notice_unread_remind", "growth_pending"]));
      eq("home leave todo actions", JSON.stringify(f.todoActions[0]), JSON.stringify(["approve", "reject"]));
      eq("home notice todo actions", JSON.stringify(f.todoActions[1]), JSON.stringify(["remind"]));
      eq("home growth todo actions", JSON.stringify(f.todoActions[2]), JSON.stringify(["go_record"]));
      eq("home todo reference ids", JSON.stringify(f.todoRefs), JSON.stringify([101, 201, null]));
      eq("home todo summary helper", f.todoSummary, "3 件待处理");
      eq("notice 201 unread", f.receipt201 && f.receipt201.unread, 28);
      eq("notice 202 unread", f.receipt202 && f.receipt202.unread, 7);
      eq("notice 202 pending confirmations", f.receipt202 && f.receipt202.pending, 3);
      eq("notice 203 unread", f.receipt203 && f.receipt203.unread, 2);
      eq("notice 203 pending confirmations", f.receipt203 && f.receipt203.pending, 2);
      eq("pending entry label", f.pendingEntry.label, "2 条通知 · 5 位待确认家长");
      eq("pending entry notice count", f.pendingEntry.noticeCount, 2);
      eq("pending entry account count", f.pendingEntry.accountCount, 5);
      eq("pending entry per notice", JSON.stringify(f.pendingEntry.perNotice), JSON.stringify({ 202: 3, 203: 2 }));
      eq("unread across notices label", f.unread.label, "7 位 / 9 人次");
      eq("unread accounts", f.unread.accounts, 7);
      eq("unread occurrences", f.unread.occurrences, 9);
      eq("parent account total", f.accounts.total, 28);
      eq("parent account unit", f.accounts.unit, "家长账号");
      eq("parent account primary per family", f.accounts.primaryPerFamily, true);
      check("parent account note", String(f.accounts.note).startsWith("28 位家长账号"), String(f.accounts.note));
    }

    // ---------- 08b: 202 receipt numbers on screen ----------
    const receiptsPage = pages["08b-notice-receipts"];
    eq("08b 202 read", receiptsPage.statRead, "21");
    eq("08b 202 unread", receiptsPage.statUnread, "7");
    eq("08b 202 confirmed", receiptsPage.statConfirmed, "18");

    // ---------- 10: task 301 stats from the shared fixture ----------
    const detail = pages["10-tasks-detail"];
    if (detail.fixture) {
      const t = detail.fixture.task;
      check("task301 fixture present", !!t);
      if (t) {
        eq("task301 studentCount", t.studentCount, 28);
        eq("task301 participant", t.participant, 18);
        eq("task301 currentParticipant", t.currentParticipant, 17);
        eq("task301 transferred", t.transferredParticipants, 1);
        eq("task301 unsubmitted", t.unsubmitted, 8);
        eq("task301 unbound", t.unbound, 3);
        eq("task301 unsubmitted total", t.unsubmittedTotal, 11);
        eq("task301 pending responses", t.pendingResponses, 10);
        eq("task301 pending period", t.pendingPeriod, 3);
        eq("task301 responded", t.respondedCount, 15);
      }
      const raw = detail.fixture.rawTask;
      check("TASK_301 raw present", !!raw);
      if (raw) {
        eq("TASK_301 raw participant", raw.participant, 18);
        eq("TASK_301 raw currentParticipant", raw.currentParticipant, 17);
        eq("TASK_301 raw transferredCount", raw.transferredCount, 1);
        eq("TASK_301 breakdown", JSON.stringify(raw.breakdown), JSON.stringify({ currentEnrolled: 11, unsubmitted: 8, unbound: 3, transferred: 1, rows: 12 }));
      }
    }
    eq("10 rendered participants", detail.participants, "17");
    eq("10 rendered total", detail.total, "/28");
    eq("10 rendered transferred aside", detail.transferred, "另 1 位已转班");
    eq("10 rendered pending", detail.pendingCount, "10");
    eq("10 rendered responded", detail.responded, "15");
    eq("10 rendered missing", detail.missing, "11");

    // ---------- 01: growth-create header follows the same clock ----------
    check(
      "01 header date",
      String(pages["01-growth-create"].dateLabel || "").includes("11 月 20 日"),
      String(pages["01-growth-create"].dateLabel)
    );
  } finally {
    try { ws?.close(); } catch {}
    child.kill();
    await sleep(150);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  }

  console.log(`teacher fixture check：${ok.length} 通过，${fail.length} 失败。`);
  for (const item of fail) console.log(`FAIL ${item}`);
  process.exitCode = fail.length ? 1 : 0;
}

main().catch((error) => {
  console.error(`[teacher-fixture-check] FAILED ${error.message}`);
  process.exitCode = 2;
});
