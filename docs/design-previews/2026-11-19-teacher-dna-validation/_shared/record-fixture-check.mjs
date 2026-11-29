#!/usr/bin/env node
/**
 * A0 (#186) · record / light fixture check.
 *
 * The design-only contract this locks:
 *   - record task surfaces carry data-task-type="record" + data-record-state;
 *   - light task surfaces carry data-task-type="light" and never data-record-state;
 *   - 09 / 10 / 10a render record states only from the record fixture.
 *
 * The task_type field is a prototype fixture, not a production payload field.
 * A1-A6 may replace the placeholder state values but must keep the marker gate.
 *
 *   node _shared/record-fixture-check.mjs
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
  const profile = path.join(process.env.TEMP || "/tmp", `record-fixture-${randomUUID()}`);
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

    const probe = (slug, query = "") => {
      const html = path.join(batch, "teacher", slug, "index.html");
      const url = `file:///${html.replace(/\\/g, "/")}${query}`;
      return (async () => {
        consoleErrors = [];
        exceptions = [];
        await send("Page.navigate", { url });
        await sleep(800);
        const info = await evaluate(`(() => {
          const visible = (el) => {
            if (!el) return false;
            const rect = el.getBoundingClientRect();
            return !el.hidden && rect.width > 0 && rect.height > 0 && getComputedStyle(el).display !== "none";
          };
          const text = (document.body.innerText || "").replace(/\\s+/g, " ").trim();
          return {
            href: location.href,
            text,
            cards: document.querySelectorAll(".task-card").length,
            record: document.querySelectorAll('[data-task-type="record"]').length,
            light: document.querySelectorAll('[data-task-type="light"]').length,
            recordState: document.querySelectorAll("[data-record-state]").length,
            formRecord: document.querySelectorAll('#task-form[data-task-type="record"]').length,
            createdRecord: document.querySelectorAll('#created-panel .task-card[data-task-type="record"]').length,
            createdState: document.querySelectorAll('#created-panel .task-card[data-record-state]').length,
            pendingPanelVisible: visible(document.getElementById("panel-pending")),
            dockVisible: visible(document.querySelector(".dock")),
            fixtures: (() => {
              const F = window.TaskFixtures;
              if (!F) return null;
              return {
                record: F.isRecordTask(F.FIXTURES.record),
                light: F.isRecordTask(F.FIXTURES.light),
                recordState: F.recordState(F.FIXTURES.record, "sent"),
                lightState: F.recordState(F.FIXTURES.light, "sent")
              };
            })(),
          };
        })()`);
        eq(`${slug}${query} console errors`, consoleErrors.length, 0);
        eq(`${slug}${query} exceptions`, exceptions.length, 0);
        if (consoleErrors.length) fail.push(`${slug}${query}: ${consoleErrors.join(" | ")}`);
        return info;
      })();
    };

    // ---------- fixture gate itself ----------
    const gate = await probe("09-tasks-index");
    check("TaskFixtures global exists", !!gate.fixtures);
    if (gate.fixtures) {
      eq("record fixture is record", gate.fixtures.record, true);
      eq("light fixture is not record", gate.fixtures.light, false);
      eq("record fixture enters record state", gate.fixtures.recordState, "sent");
      eq("light fixture cannot enter record state", gate.fixtures.lightState, null);
    }

    // ---------- 09 record default ----------
    eq("09 default cards", gate.cards, 4);
    eq("09 default record markers", gate.record, 4);
    eq("09 default light markers", gate.light, 0);
    eq("09 default record states", gate.recordState, 4);
    check("09 default record copy", gate.text.includes("已参与") && gate.text.includes("查看回应"), gate.text);

    // ---------- 09 light fixture ----------
    const nineLight = await probe("09-tasks-index", "?fixture=light");
    eq("09 light fixture cards", nineLight.cards, 1);
    eq("09 light fixture record markers", nineLight.record, 0);
    eq("09 light fixture light markers", nineLight.light, 1);
    eq("09 light fixture record states", nineLight.recordState, 0);
    check(
      "09 light fixture has no record copy",
      !nineLight.text.includes("已参与") && !nineLight.text.includes("查看回应") && !nineLight.text.includes("待回应"),
      nineLight.text
    );

    // ---------- 10 record default ----------
    const ten = await probe("10-tasks-detail");
    eq("10 record markers", ten.record, 1);
    eq("10 record states", ten.recordState, 1);
    eq("10 light markers", ten.light, 0);
    check("10 record copy", ten.text.includes("待回应") && ten.text.includes("未提交"), ten.text);

    // ---------- 10 light fixture ----------
    const tenLight = await probe("10-tasks-detail", "?fixture=light");
    eq("10 light fixture record markers", tenLight.record, 0);
    eq("10 light fixture light markers", tenLight.light, 1);
    eq("10 light fixture record states", tenLight.recordState, 0);
    eq("10 light fixture pending panel hidden", tenLight.pendingPanelVisible, false);
    eq("10 light fixture dock hidden", tenLight.dockVisible, false);
    check(
      "10 light fixture has no record copy",
      !tenLight.text.includes("待回应") && !tenLight.text.includes("未提交"),
      tenLight.text
    );

    // ---------- 10a record form / created snapshot ----------
    const create = await probe("10a-tasks-create");
    eq("10a form record marker", create.formRecord, 1);
    eq("10a form light markers", create.light, 0);
    check("10a form copy", create.text.includes("新建任务"), create.text);

    const created = await probe("10a-tasks-create", "?state=created");
    eq("10a created record marker", created.createdRecord, 1);
    eq("10a created record state", created.createdState, 1);
    check("10a created copy", created.text.includes("任务已创建"), created.text);
  } finally {
    try { ws?.close(); } catch {}
    child.kill();
    await sleep(150);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  }

  console.log(`record fixture check：${ok.length} 通过，${fail.length} 失败。`);
  for (const item of fail) console.log(`FAIL ${item}`);
  process.exitCode = fail.length ? 1 : 0;
}

main().catch((error) => {
  console.error(`[record-fixture-check] FAILED ${error.message}`);
  process.exitCode = 2;
});
