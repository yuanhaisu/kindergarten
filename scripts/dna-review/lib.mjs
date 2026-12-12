// Headless Chrome harness core for the teacher DNA design prototypes.
// Public seam: runPage() / openSession(). No production code is imported.
//
// Design notes:
// - One Chrome process per call, OS-assigned CDP port, temp profile, so parallel
//   workers never fight over 9222 or a stale browser.
// - Generic checks are opt-in so a page only fails on rules the brief pins.
// - Every problem carries severity: "blocking" fails the gate, "warning" is
//   evidence for the reviewer but does not fail the harness on its own.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { checkDesignSystem } from './design-system.mjs';
import { measureContrast } from './contrast.mjs';

// This harness runs on Windows dev machines and on Linux CI, so browser lookup
// cannot assume one OS. An explicit env var always wins (CI points it at the
// installed Chrome); then we probe the platform's usual install locations, then
// PATH. Keep the Windows paths first so existing local behavior is unchanged.
const CHROME_ENV_VARS = ['CHROME_BIN', 'CHROME_PATH', 'PUPPETEER_EXECUTABLE_PATH'];

const CHROME_CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/local/bin/google-chrome',
  '/snap/bin/chromium',
];

const CHROME_BIN_NAMES = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome'];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function findOnPath(names) {
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const suffixes = process.platform === 'win32' ? ['', '.exe'] : [''];
  for (const dir of dirs) {
    for (const name of names) {
      for (const suffix of suffixes) {
        const candidate = path.join(dir, `${name}${suffix}`);
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }
  return null;
}

function findChrome() {
  for (const name of CHROME_ENV_VARS) {
    const fromEnv = process.env[name];
    if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  }
  const found = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
  if (found) return found;
  const fromPath = findOnPath(CHROME_BIN_NAMES);
  if (fromPath) return fromPath;
  throw new Error(
    `headless Chrome/Chromium not found; set CHROME_BIN to the browser executable (tried: ${CHROME_CANDIDATES.join(', ')})`,
  );
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

const GENERIC_EXPRESSION = (opts) => `(() => {
  const opts = ${JSON.stringify(opts)};
  // Mobile emulation can widen the layout viewport to fit overflowing content,
  // so the pinned device width is visualViewport.width (390), not innerWidth.
  const vw = Math.round((window.visualViewport && window.visualViewport.width) || window.innerWidth);
  const doc = document.documentElement;
  const problems = [];
  const info = {};
  const push = (rule, severity, detail) => problems.push({ rule, severity, detail });
  const cls = (el) => (el.className && typeof el.className === 'string' ? el.className.split(/\\s+/).filter(Boolean).slice(0, 2).join('.') : '');

  if (doc.scrollWidth > vw + 1) {
    push('horizontal-overflow', 'blocking', 'document scrollWidth ' + doc.scrollWidth + ' > viewport ' + vw);
  }

  const inHScroller = (el) => {
    let node = el.parentElement;
    while (node && node !== document.body) {
      const cs = getComputedStyle(node);
      if (/(auto|scroll)/.test(cs.overflowX) && node.scrollWidth > node.clientWidth + 1) return true;
      node = node.parentElement;
    }
    return false;
  };
  const offenders = [];
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if ((r.right > vw + 1.5 || r.left < -1.5) && !inHScroller(el)) {
      offenders.push({ tag: el.tagName.toLowerCase(), cls: cls(el), left: Math.round(r.left), right: Math.round(r.right), text: (el.textContent || '').trim().slice(0, 18) });
    }
  }
  if (offenders.length) push('element-outside-viewport', 'warning', JSON.stringify(offenders.slice(0, 6)));
  info.scrollWidth = doc.scrollWidth;

  if (opts.canvas) {
    const el = document.querySelector(opts.canvas.selector || '.mp-app');
    if (!el) {
      push('canvas-color', 'blocking', 'canvas element ' + (opts.canvas.selector || '.mp-app') + ' missing');
    } else {
      const bg = getComputedStyle(el).backgroundColor;
      info.canvas = bg;
      if (bg !== opts.canvas.expected) push('canvas-color', 'blocking', 'expected ' + opts.canvas.expected + ', got ' + bg);
    }
  }

  if (opts.title) {
    const el = document.querySelector(opts.title.selector || '.page-title');
    if (!el) {
      push('page-title-typography', 'blocking', 'page title element missing');
    } else {
      const cs = getComputedStyle(el);
      info.title = { size: cs.fontSize, family: cs.fontFamily };
      if (opts.title.size && cs.fontSize !== opts.title.size) {
        push('page-title-typography', 'blocking', 'title font-size ' + cs.fontSize + ' != ' + opts.title.size);
      }
      if (opts.title.serif && !/Instrument Serif|Noto Serif|Songti|STSong|SimSun|Georgia|serif/i.test(cs.fontFamily)) {
        push('page-title-typography', 'blocking', 'title font-family is not serif: ' + cs.fontFamily);
      }
    }
  }

  const tiny = [];
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('.sr-only, [aria-hidden="true"], .mp-statusbar, script, style, svg, noscript')) continue;
    const hasText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!hasText) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const size = parseFloat(cs.fontSize);
    if (size < 11) tiny.push({ tag: el.tagName.toLowerCase(), cls: cls(el), size, text: (el.textContent || '').trim().slice(0, 14) });
  }
  if (tiny.length) push('tiny-text', 'blocking', JSON.stringify(tiny.slice(0, 6)));

  const shadows = [];
  for (const el of document.querySelectorAll('.card')) {
    const cs = getComputedStyle(el);
    if (cs.boxShadow && cs.boxShadow !== 'none') shadows.push({ cls: cls(el), shadow: cs.boxShadow });
  }
  if (shadows.length) push('card-shadow', 'blocking', JSON.stringify(shadows.slice(0, 4)));

  info.targets = {};
  for (const sel of opts.primary || []) {
    const el = document.querySelector(sel);
    if (!el) {
      push('primary-target-missing', 'blocking', sel + ' not found');
      continue;
    }
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) {
      push('primary-target-missing', 'blocking', sel + ' not visible');
      continue;
    }
    const x = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const hit = (y) => {
      const at = document.elementFromPoint(x, y);
      return Boolean(at && (at === el || el.contains(at)));
    };
    let top = null;
    let bottom = null;
    for (let dy = -60; dy <= 60; dy += 0.5) {
      if (hit(cy + dy)) { if (top === null) top = dy; bottom = dy; }
    }
    const h = top === null ? 0 : bottom - top;
    info.targets[sel] = Math.round(h * 10) / 10;
    if (h < 44) push('primary-target-too-small', 'blocking', sel + ' effective hit ' + h + 'px < 44px');
  }

  return { problems, info };
})()`;

export async function openSession(file, { width = 390, height = 844, timeout = 20000 } = {}) {
  const chrome = findChrome();
  const port = await freePort();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), `dna-check-${randomUUID()}-`));
  const child = spawn(
    chrome,
    [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      `--window-size=${width},${height}`,
      // CI runs in a container/AppArmor context where the Chrome sandbox cannot
      // start; these pages are trusted local file:// prototypes only.
      ...(process.platform === 'linux' ? ['--no-sandbox', '--disable-dev-shm-usage'] : []),
      '--no-first-run',
      '--no-default-browser-check',
      '--allow-file-access-from-files',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );

  let ws;
  let seq = 0;
  const pending = new Map();
  const eventHandlers = new Map();
  const errors = [];
  let currentState = 'default';

  const send = (method, params = {}) => {
    const id = ++seq;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reject(new Error(`CDP timeout: ${method}`));
        }
      }, timeout);
    });
  };

  const evaluate = async (expression) => {
    const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (res.exceptionDetails) throw new Error(`JS exception: ${JSON.stringify(res.exceptionDetails).slice(0, 600)}`);
    return res.result.value;
  };

  try {
    let page = null;
    for (let i = 0; i < 60 && !page; i += 1) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        page = list.find((t) => t.type === 'page');
      } catch {
        // devtools endpoint not up yet
      }
      if (!page) await sleep(200);
    }
    if (!page) throw new Error('Chrome devtools endpoint never became reachable');

    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve);
      ws.addEventListener('error', reject);
    });
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      const handlers = eventHandlers.get(msg.method);
      if (handlers) {
        for (const handler of handlers) {
          try {
            handler(msg.params);
          } catch {
            // an event listener must not break the protocol loop
          }
        }
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params?.exceptionDetails || {};
        errors.push({ state: currentState, type: 'exception', text: d.text || d.exception?.description || 'uncaught exception' });
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        errors.push({ state: currentState, type: 'console.error', text });
      }
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: true,
    });

    const fileUrl = pathToFileURL(path.resolve(file)).href;

    const session = {
      file,
      fileUrl,
      errors,
      get currentState() {
        return currentState;
      },
      async navigate(state = 'default') {
        currentState = state;
        const url = state === 'default' || state === '' ? fileUrl : `${fileUrl}?state=${encodeURIComponent(state)}`;
        await send('Page.navigate', { url });
        for (let i = 0; i < 80; i += 1) {
          await sleep(50);
          try {
            const ready = await evaluate(
              `document.readyState === 'complete' && (!document.fonts || document.fonts.status === 'loaded')`,
            );
            if (ready) break;
          } catch {
            // navigation in flight
          }
        }
        await sleep(120);
      },
      evaluate,
      send,
      on(method, handler) {
        if (!eventHandlers.has(method)) eventHandlers.set(method, new Set());
        eventHandlers.get(method).add(handler);
        return () => eventHandlers.get(method)?.delete(handler);
      },
      async click(selector) {
        const ok = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`);
        if (!ok) throw new Error(`click: selector not found ${selector}`);
        await sleep(60);
      },
      async setValue(selector, value) {
        const ok = await evaluate(`(() => {
          const el = document.querySelector(${JSON.stringify(selector)});
          if (!el) return false;
          el.value = ${JSON.stringify(value)};
          el.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        })()`);
        if (!ok) throw new Error(`setValue: selector not found ${selector}`);
        await sleep(60);
      },
      async screenshot(outFile) {
        const res = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
        fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
        fs.writeFileSync(outFile, Buffer.from(res.data, 'base64'));
        return path.resolve(outFile);
      },
      async genericChecks(checks) {
        return evaluate(GENERIC_EXPRESSION(checks || {}));
      },
      errorsFor(state) {
        return errors.filter((e) => e.state === state);
      },
      async close() {
        try { ws?.close(); } catch { /* already closed */ }
        child.kill();
        await sleep(150);
        try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* profile may be locked briefly */ }
      },
    };
    return session;
  } catch (error) {
    try { ws?.close(); } catch { /* already closed */ }
    child.kill();
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* best effort */ }
    throw error;
  }
}

/**
 * Load a page at each declared state, run the generic checks, and capture a
 * screenshot per state.
 *
 * @param {object} options
 * @param {string} options.file index.html path
 * @param {Array<{name:string, query?:string, primary?:string[]}>} options.states
 * @param {string} [options.outDir] screenshot directory (skipped when omitted)
 * @param {string} [options.slug] screenshot filename prefix
 * @param {object} [options.checks] { canvas, title, primary }
 * @param {object} [options.design] parsed DNA reference for design-system checks
 * @returns {Promise<{file:string, states:Array, consoleErrors:string[]}>}
 */
export async function runPage({ file, states = [{ name: 'default' }], outDir, slug, checks = {}, design = null, contrast = true, width = 390, height = 844 }) {
  const normalized = { ...checks };
  // Convenience forms keep page manifests short: `canvas: 'rgb(...)'` and
  // `title: true` mean the pinned teacher-DNA canvas + title typography.
  if (typeof normalized.canvas === 'string') normalized.canvas = { expected: normalized.canvas };
  if (normalized.title === true) normalized.title = { size: '22px', serif: true };
  const session = await openSession(file, { width, height });
  const shotSlug = slug || path.basename(path.dirname(path.resolve(file))) || 'page';
  const results = [];
  try {
    for (const state of states) {
      await session.navigate(state.query ?? state.name);
      const stateChecks = {
        ...normalized,
        primary: state.primary ?? normalized.primary ?? [],
      };
      const { problems, info } = await session.genericChecks(stateChecks);
      const designSystem = design ? await checkDesignSystem(session, design) : null;
      const contrastResult = contrast ? await measureContrast(session) : null;
      let screenshot = null;
      if (outDir) {
        screenshot = await session.screenshot(path.join(outDir, `${shotSlug}-${state.name || 'default'}.png`));
      }
      results.push({
        name: state.name || 'default',
        query: state.query ?? state.name ?? 'default',
        problems,
        info,
        design_system: designSystem,
        contrast: contrastResult,
        screenshot,
      });
    }
    return {
      file: path.resolve(file),
      states: results,
      consoleErrors: session.errors.map((e) => `${e.state}:${e.type}:${e.text}`),
    };
  } finally {
    await session.close();
  }
}
