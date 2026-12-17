import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const root = resolve(process.env.OPEN_DESIGN_ROOT || resolve(import.meta.dirname, '../../open-design'));
const daemon = 'http://127.0.0.1:7456';
const web = 'http://127.0.0.1:5173';

// The web server proxies /api to its daemon. Check both before reusing it.
async function healthy(url) {
  try {
    const response = await fetch(url + '/api/health', {
      signal: AbortSignal.timeout(3000), redirect: 'error',
    });
    const data = await response.json();
    return response.ok && data.ok === true && !!data.amrTerminalReporter;
  } catch {
    return false;
  }
}

async function ready() {
  return await healthy(daemon) && await healthy(web);
}

if (!(await ready())) {
  const args = ['tools-dev', 'start', 'web', '--daemon-port', '7456', '--web-port', '5173'];
  const windows = process.platform === 'win32';
  const result = spawnSync(windows ? 'cmd.exe' : 'pnpm', windows ? ['/d', '/c', 'pnpm.cmd', ...args] : args, {
    cwd: root, stdio: 'inherit', windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
  const deadline = Date.now() + 60000;
  while (!(await ready())) {
    if (Date.now() >= deadline) throw new Error(`OpenDesign 未就绪，请在 ${root} 运行 pnpm tools-dev check`);
    await delay(1000);
  }
}
console.log(`OpenDesign 已就绪  ${web}  (API ${daemon})`);
