/**
 * 本批共用的无头 Chrome CDP 驱动。
 *
 * chosen 渲染（chosen-render）、logo 栅格化（export-logo-png）与字体检查
 * （font-check）原先各自复制了一份「找 Chrome / 挑空闲端口 / 轮询 DevTools
 * 目标 / 发送命令 / 清理」的代码，超时还各不相同。这里收成一份：
 * - 统一 15s 命令与导航超时（原来的 5s / 15s / 20s 混用）；
 * - 连接期失败不再 `catch {}` 吞掉，最终错误带上最后一次的真实原因；
 * - 清理失败写 stderr，而不是静默。
 */
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

export const CHROME_CANDIDATES = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];

/** 统一超时：CDP 命令与页面导航共用。 */
export const TIMEOUT_MS = 15000;

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function findChrome() {
  const chrome = CHROME_CANDIDATES.find((candidate) => fs.existsSync(candidate));
  if (!chrome) throw new Error("找不到 Chrome / Edge，无法启动无头渲染");
  return chrome;
}

export function buildChromeArgs({ port, profile, extraArgs = [], platform = process.platform }) {
  // CI 的 Ubuntu AppArmor 策略会让 Chrome 没有可用 sandbox；这里只渲染仓库内受信任的 file:// 页面。
  const linuxFlags = platform === "linux" ? ["--no-sandbox", "--disable-dev-shm-usage"] : [];
  return [
    "--headless=new",
    "--disable-gpu",
    ...linuxFlags,
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--allow-file-access-from-files",
    ...extraArgs,
    "about:blank",
  ];
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** 等待 page target；Chrome 提前退出时立即带出 stderr，避免把启动失败伪装成端口超时。 */
export async function waitForPageTarget(
  port,
  {
    child,
    fetchImpl = globalThis.fetch,
    sleepImpl = sleep,
    timeoutMs = 15000,
    pollMs = 250,
    getStderr = () => "",
  } = {},
) {
  let lastError = null;
  let exit = null;
  const onExit = (code, signal) => {
    exit = { code, signal };
  };
  const onError = (error) => {
    exit = { error };
  };
  child.once("exit", onExit);
  child.once("error", onError);

  const startupError = () => {
    const details = [];
    if (exit?.error) details.push(`spawn: ${exit.error.message}`);
    else if (exit) details.push(`exit=${exit.code ?? "unknown"} signal=${exit.signal ?? "none"}`);
    const stderr = getStderr().trim();
    if (stderr) details.push(`stderr: ${stderr}`);
    if (lastError) details.push(`endpoint: ${lastError.message}`);
    return new Error(
      `Chrome DevTools 启动失败（127.0.0.1:${port}）：${details.join("; ") || `轮询 ${timeoutMs}ms 无 page target`}`,
    );
  };

  try {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (exit) throw startupError();
      let page = null;
      try {
        const response = await fetchImpl(`http://127.0.0.1:${port}/json`, {
          signal: AbortSignal.timeout(Math.min(1000, Math.max(1, deadline - Date.now()))),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const list = await response.json();
        page = Array.isArray(list) ? list.find((target) => target.type === "page") : null;
        if (!page) lastError = new Error("DevTools 已响应但无 page target");
      } catch (error) {
        lastError = error;
      }
      if (exit) throw startupError();
      if (page) return page;
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      await sleepImpl(Math.min(pollMs, remaining));
    }
    throw startupError();
  } finally {
    child.off("exit", onExit);
    child.off("error", onError);
  }
}

const toUrl = (target) =>
  /^[a-z][a-z0-9+.-]*:/i.test(target) ? target : pathToFileURL(path.resolve(target)).href;

/**
 * 启动一个无头 Chrome 并连上第一个 page target。
 *
 * @param {{extraArgs?: string[]}} [options]
 * @returns {Promise<{
 *   port: number,
 *   send: (method: string, params?: object, timeoutMs?: number) => Promise<any>,
 *   evaluate: (expression: string) => Promise<any>,
 *   navigate: (target: string, options?: {timeoutMs?: number}) => Promise<string>,
 *   setViewport: (metrics: object) => Promise<void>,
 *   close: () => Promise<void>,
 * }>}
 */
export async function launchChrome({ extraArgs = [] } = {}) {
  const chrome = findChrome();
  const port = await freePort();
  const profile = path.join(process.env.TEMP || "/tmp", `chosen-cdp-${randomUUID()}`);
  const child = spawn(
    chrome,
    buildChromeArgs({ port, profile, extraArgs }),
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-4000);
  });

  const cleanup = () => {
    try {
      child.kill();
    } catch (error) {
      console.error(`[cdp] 结束 Chrome 进程失败：${error.message}`);
    }
    try {
      fs.rmSync(profile, { recursive: true, force: true });
    } catch (error) {
      console.error(`[cdp] 清理临时 profile 失败：${error.message}`);
    }
  };

  let ws = null;
  let seq = 0;
  const pending = new Map();
  let closed = false;

  const rejectPending = (reason) => {
    for (const { reject } of pending.values()) reject(new Error(reason));
    pending.clear();
  };

  const send = (method, params = {}, timeoutMs = TIMEOUT_MS) => {
    if (!ws || closed) return Promise.reject(new Error(`CDP 会话已关闭，无法发送 ${method}`));
    const id = ++seq;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      setTimeout(() => {
        if (!pending.has(id)) return;
        pending.delete(id);
        reject(new Error(`CDP ${method} 超时（${timeoutMs}ms）`));
      }, timeoutMs);
    });
  };

  try {
    const page = await waitForPageTarget(port, { child, getStderr: () => stderr });

    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener("open", resolve, { once: true });
      ws.addEventListener("error", (event) => reject(new Error(`WebSocket 连接失败：${event.message || "unknown"}`)), {
        once: true,
      });
    });

    ws.addEventListener("message", (event) => {
      let message;
      try {
        message = JSON.parse(event.data);
      } catch (error) {
        console.error(`[cdp] 无法解析 DevTools 消息：${error.message}`);
        return;
      }
      if (!message.id || !pending.has(message.id)) return;
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    });
    ws.addEventListener("close", () => {
      closed = true;
      rejectPending("CDP WebSocket 已断开");
    });
  } catch (error) {
    cleanup();
    throw error;
  }

  const session = {
    port,
    send,
    async evaluate(expression) {
      const { result } = await send("Runtime.evaluate", {
        expression,
        returnByValue: true,
        awaitPromise: true,
      });
      return result.value;
    },
    async navigate(target, { timeoutMs = TIMEOUT_MS } = {}) {
      const url = toUrl(target);
      await new Promise((resolve, reject) => {
        let settled = false;
        const finish = (fn, value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          ws.removeEventListener("message", onMessage);
          fn(value);
        };
        const timer = setTimeout(
          () => finish(reject, new Error(`页面加载超时（${timeoutMs}ms）：${url}`)),
          timeoutMs,
        );
        const onMessage = (event) => {
          let message;
          try {
            message = JSON.parse(event.data);
          } catch (error) {
            console.error(`[cdp] 无法解析 DevTools 消息：${error.message}`);
            return;
          }
          if (message.method === "Page.loadEventFired") finish(resolve);
        };
        ws.addEventListener("message", onMessage);
        send("Page.navigate", { url }, timeoutMs)
          .then((result) => {
            if (result && result.errorText) {
              finish(reject, new Error(`页面导航失败（${result.errorText}）：${url}`));
            }
          })
          .catch((error) => finish(reject, new Error(`页面导航失败：${url}：${error.message}`)));
      });
      return url;
    },
    async setViewport({ width, height, deviceScaleFactor, mobile }) {
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor, mobile });
    },
    async screenshot(params) {
      const { data } = await send("Page.captureScreenshot", params);
      return data;
    },
    async close() {
      if (closed) {
        cleanup();
        return;
      }
      closed = true;
      try {
        ws?.close();
      } catch (error) {
        console.error(`[cdp] 关闭 WebSocket 失败：${error.message}`);
      }
      rejectPending("CDP 会话已关闭");
      child.kill();
      await sleep(150);
      try {
        fs.rmSync(profile, { recursive: true, force: true });
      } catch (error) {
        console.error(`[cdp] 清理临时 profile 失败：${error.message}`);
      }
    },
  };

  return session;
}
