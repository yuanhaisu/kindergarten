#!/usr/bin/env node
// mcp-vision client for the review harness.
//
// Calls the real `mcp-vision.analyze_image` tool over MCP stdio, one call per
// screenshot in a manifest. It reads the server definition from the user-level
// Claude config so credentials never live in the repo; set MCP_VISION_CMD to a
// launcher/executable to bypass `uvx` (the resolver is slow on a cold cache).
//
// Usage:
//   node scripts/dna-review/vision.mjs --manifest .claude/runs/.../vision-manifest.json \
//     --out .claude/runs/.../vision.json [--only 01,03]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { checkpointFor } from '../dna-run/vision-checkpoint.mjs';
import { hash, save } from '../dna-run/core.mjs';

const args = process.argv.slice(2);
const getFlag = (name, fallback = null) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};

const MANIFEST = getFlag('--manifest');
const OUT = getFlag('--out');
const RESUME = args.includes('--resume');
const ONLY = getFlag('--only') ? new Set(getFlag('--only').split(',')) : null;
const TIMEOUT_MS = Number(getFlag('--timeout', '240000'));

if (!MANIFEST || !OUT) {
  console.error('usage: node scripts/dna-review/vision.mjs --manifest <vision-manifest.json> --out <vision.json> [--only 01,03]');
  process.exit(2);
}

function loadServerConfig() {
  const files = [path.join(os.homedir(), '.claude.json')];
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    try {
      const config = JSON.parse(fs.readFileSync(file, 'utf8'));
      const server = config.mcpServers?.['mcp-vision'];
      if (server) return server;
    } catch (error) {
      console.error(`vision: cannot read ${file}: ${error.message}`);
    }
  }
  return null;
}

class McpClient {
  constructor() {
    const server = loadServerConfig();
    const env = { ...process.env, ...(server?.env || {}) };
    let argv;
    if (process.env.MCP_VISION_CMD) {
      argv = [process.env.MCP_VISION_CMD];
    } else if (server?.command) {
      argv = [server.command, ...(server.args || [])];
      if (argv[0] === 'uvx' && argv.includes('mcp-vision') && !argv.some((a) => String(a).startsWith('mcp<'))) {
        argv = [argv[0], '--with', 'mcp<2', ...argv.slice(1)];
      }
    } else {
      argv = ['uvx', '--with', 'mcp<2', 'mcp-vision'];
    }
    if (!env.MCP_OCR_MODEL) env.MCP_OCR_MODEL = 'unknown';
    this.model = env.MCP_OCR_MODEL;
    this.argv = argv;
    this.reviewer = { model:this.model, argv, config:hash(JSON.stringify(server ?? {})),
      script:hash(fs.readFileSync(new URL(import.meta.url))) };
    this.env = env;
  }

  start() {
    const { argv, env } = this;
    this.stderr = [];
    this.p = spawn(argv[0], argv.slice(1), {
      stdio: ['pipe', 'pipe', 'pipe'],
      env,
      windowsHide: true,
    });
    delete this.env;
    this.p.stderr.on('data', (chunk) => {
      this.stderr.push(chunk.toString('utf8'));
      if (this.stderr.length > 200) this.stderr.shift();
    });
    this.buffer = '';
    this.pending = new Map();
    this.seq = 0;
    this.closed = false;
    this.p.on('exit', (code) => {
      this.closed = true;
      for (const { reject } of this.pending.values()) {
        reject(new Error(`mcp-vision exited with code ${code}: ${this.stderr.join('').slice(-800)}`));
      }
      this.pending.clear();
    });
    this.p.stdout.on('data', (chunk) => this._onData(chunk.toString('utf8')));
  }

  _onData(chunk) {
    this.buffer += chunk;
    let index;
    while ((index = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, index).trim();
      this.buffer = this.buffer.slice(index + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg.id && this.pending.has(msg.id)) {
        const entry = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) entry.reject(new Error(JSON.stringify(msg.error)));
        else entry.resolve(msg.result || {});
      }
    }
  }

  send(method, params = undefined) {
    this.seq += 1;
    const id = this.seq;
    const message = { jsonrpc: '2.0', id, method };
    if (params !== undefined) message.params = params;
    if (this.closed) return Promise.reject(new Error('mcp-vision is not running'));
    this.p.stdin.write(`${JSON.stringify(message)}\n`);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`mcp-vision timeout after ${TIMEOUT_MS}ms for ${method}`));
        }
      }, TIMEOUT_MS);
      this.pending.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      });
    });
  }

  notify(method, params = undefined) {
    const message = { jsonrpc: '2.0', method };
    if (params !== undefined) message.params = params;
    this.p.stdin.write(`${JSON.stringify(message)}\n`);
  }

  close() {
    if (!this.p) return;
    try { this.p.stdin.end(); } catch { /* already closed */ }
    try { this.p.kill(); } catch { /* already dead */ }
  }
}

function extractText(result) {
  const content = result?.content || [];
  return content
    .filter((item) => item && item.type === 'text')
    .map((item) => item.text || '')
    .join('\n');
}

function parseVerdict(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  const slice = text.slice(start, end + 1);
  try {
    const parsed = JSON.parse(slice);
    return {
      verdict: parsed.verdict === 'fail' ? 'fail' : parsed.verdict === 'pass' ? 'pass' : 'unknown',
      blocking: Array.isArray(parsed.blocking) ? parsed.blocking : [],
      suggestions: Array.isArray(parsed.suggestions) ? parsed.suggestions : [],
      summary: typeof parsed.summary === 'string' ? parsed.summary : '',
    };
  } catch {
    return null;
  }
}

function inferArgs(schema, file, prompt) {
  const props = (schema?.inputSchema || {}).properties || {};
  const out = {};
  let imageSet = false;
  for (const key of ['image', 'image_path', 'path', 'file', 'image_base64', 'base64']) {
    if (!(key in props)) continue;
    if (key === 'image_base64' || key === 'base64') {
      out[key] = fs.readFileSync(file).toString('base64');
    } else {
      out[key] = file;
    }
    imageSet = true;
    break;
  }
  const promptKey = ['prompt', 'question', 'text', 'instruction'].find((key) => key in props);
  if (promptKey) out[promptKey] = prompt;
  return imageSet ? out : null;
}

async function main() {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  const entries = manifest.filter((entry) => !ONLY || ONLY.has(entry.page.slice(0, 2)));
  if (!entries.length) throw Error('没有匹配的截图');
  const client = new McpClient();
  const results = [];
  let tools = [];
  try {
    let tool;
    async function initialize() {
    client.start();
    await client.send('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'dna-review-harness', version: '1.0' },
    });
    client.notify('notifications/initialized');
    const listed = await client.send('tools/list');
    tools = listed.tools || [];
    tool = tools.find((item) => item.name === 'analyze_image');
    if (!tool) throw new Error(`analyze_image not offered; tools: ${tools.map((t) => t.name).join(', ')}`);
    }

    for (const entry of entries) {
      const checkpoint = RESUME ? checkpointFor(OUT,entry,client.reviewer) : null;
      const previous = checkpoint?.load(parseVerdict);
      if (previous) {
        results.push(previous);
        console.log(`vision: ${entry.page}/${entry.state} 续用 ${previous.verdict}`);
        continue;
      }
      if (!tool) await initialize();
      const file = path.resolve(entry.file);
      const argsForTool = inferArgs(tool, file, entry.prompt);
      if (!argsForTool) throw new Error(`cannot infer analyze_image arguments from schema: ${JSON.stringify(tool.inputSchema)}`);
      console.log(`vision: ${entry.page}/${entry.state} ...`);
      const started = Date.now();
      let raw = '';
      let parsed = null;
      let tries = 0;
      for (; tries < 3; tries += 1) {
        const response = await client.send('tools/call', { name: 'analyze_image', arguments: argsForTool });
        raw = extractText(response);
        parsed = parseVerdict(raw);
        if (parsed && parsed.verdict !== 'unknown') break;
        console.log(`  retry ${tries + 1}: unparseable response`);
      }
      const record = {
        page: entry.page,
        state: entry.state,
        file: entry.file,
        model: client.model,
        duration_ms: Date.now() - started,
        reviewed_at: new Date().toISOString(),
        attempts: Math.min(tries + 1,3),
        verdict: parsed?.verdict || 'unknown',
        blocking: parsed?.blocking || [],
        suggestions: parsed?.suggestions || [],
        summary: parsed?.summary || '',
        raw,
        parse_ok: Boolean(parsed),
      };
      checkpoint?.store(record);
      results.push(record);
      console.log(`  -> ${record.verdict}${record.blocking.length ? ` (${record.blocking.length} blocking)` : ''}`);
    }
  } catch (error) {
    console.error(`vision: BLOCKED: ${error.message}`);
    results.push({ fatal: error.message, stderr: client.stderr?.join('').slice(-4000), tools: tools.map((t) => t.name) });
  } finally {
    client.close();
  }

  const fatal = results.find((entry) => entry.fatal);
  const report = {
    kind: 'dna-review.mcp-vision',
    version: 1,
    generated_at: new Date().toISOString(),
    command: client.argv.join(' '),
    model: client.model,
    tools: tools.map((t) => t.name),
    ok: !fatal && results.every((entry) => entry.parse_ok && entry.verdict === 'pass' && !entry.blocking.length),
    blocked: Boolean(fatal),
    results,
  };
  save(OUT, report);
  console.log(`vision: ${report.blocked ? 'BLOCKED' : report.ok ? 'PASS' : 'FAIL'} -> ${OUT}`);
  process.exit(report.blocked ? 2 : report.ok ? 0 : 1);
}

main().catch((error) => {
  console.error(`vision: ${error.stack || error.message}`);
  process.exit(2);
});
