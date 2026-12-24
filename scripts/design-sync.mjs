#!/usr/bin/env node
/**
 * Keep the design-preview batch in sync with the mini-program sources.
 *
 * The code is the single source of truth for UI. The HTML prototypes under
 * docs/design-previews/2026-10-25-full-redesign are a visual reference, so the
 * parts that can be derived are generated here instead of hand-maintained:
 *
 *   - tokens.css           <- shared-design-tokens/tokens.json
 *   - _shared/pages.json   <- teacher|parent/src/pages.json + design.config.json
 *   - index.html / README  <- od-gallery.mjs
 *   - design.lock.json     <- sha256 of every page's .vue + title / tabBar
 *
 * Commands:
 *   node scripts/design-sync.mjs sync                 regenerate tokens + manifest + gallery; add unreviewed lock entries
 *   node scripts/design-sync.mjs check                fail when tokens / manifest / lock / gallery drift
 *   node scripts/design-sync.mjs check --quick        warn only, for the pre-commit hook
 *   node scripts/design-sync.mjs accept <slug>        mark one page reviewed
 *   node scripts/design-sync.mjs reopen <slug>        mark changed pages pending with current baselines
 *   node scripts/design-sync.mjs reopen --shared --reopen-affected  reopen every accepted page after support drift
 *   node scripts/design-sync.mjs accept --shared [--reopen-affected]  登记 shared；有 accepted 页时必须重开
 *   node scripts/design-sync.mjs accept --all [--shared]  bulk-accept; shared drift requires prior reopen or --force
 *
 * Exit codes: 0 ok / 1 drift or usage error / 2 infrastructure error.
 */
import fs from 'node:fs';
import { policyInputFor } from './design-policy-input.mjs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { renderThemesCss, writeThemesCss } from './build-theme-css.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BATCH = path.join(repoRoot, 'docs/design-previews/2026-10-25-full-redesign');
const CONFIG = path.join(BATCH, 'design.config.json');
const MANIFEST = path.join(BATCH, '_shared/pages.json');
const LOCK = path.join(BATCH, 'design.lock.json');
const PREVIEW_LOCK = path.join(BATCH, 'design.preview.lock.json');
const GALLERY = path.join(BATCH, 'index.html');
const README = path.join(BATCH, 'README.md');
const SURFACES = ['teacher', 'parent'];

const argv = process.argv.slice(2);
const command = argv[0] || 'check';
const VALUE_FLAGS = new Set(['--reason']);
const flags = new Set();
const positional = [];
for (let index = 1; index < argv.length; index += 1) {
  const arg = argv[index];
  if (VALUE_FLAGS.has(arg)) {
    index += 1;
    continue;
  }
  if (arg.startsWith('--')) flags.add(arg);
  else positional.push(arg);
}
const REASON = (() => {
  const index = argv.indexOf('--reason');
  return index > -1 ? String(argv[index + 1] || '') : '';
})();

function localDate() {
  const date = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const TODAY = localDate();

function fail(message, code = 1) {
  console.error(message);
  process.exit(code);
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    fail(`无法读取 ${path.relative(repoRoot, file)}: ${error.message}`, 2);
  }
}

function normalize(text) {
  return String(text).replace(/\r\n/g, '\n');
}

function sha256Buffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function sha256File(file) {
  if (!fs.existsSync(file)) return null;
  return sha256Buffer(normalize(fs.readFileSync(file, 'utf8')));
}

function rel(file) {
  return path.relative(repoRoot, file).split(path.sep).join('/');
}

function codePages(surface) {
  const file = path.join(repoRoot, surface, 'src/pages.json');
  const json = readJson(file);
  const pages = new Map();
  for (const node of json.pages || []) {
    pages.set(node.path, node.style?.navigationBarTitleText || '');
  }
  for (const group of json.subPackages || json.subpackages || []) {
    const root = String(group.root || '').replace(/\/$/, '');
    for (const node of group.pages || []) {
      const route = root ? `${root}/${node.path}` : node.path;
      pages.set(route, node.style?.navigationBarTitleText || '');
    }
  }
  return pages;
}

function codeTabbarRoutes(surface) {
  if (surface === 'parent') {
    const json = readJson(path.join(repoRoot, 'parent/src/pages.json'));
    return new Set((json.tabBar?.list || []).map((item) => item.pagePath));
  }
  // 老师端 pages.json 没有 tabBar，4 个常驻页由 BottomNav 决定。
  const file = path.join(repoRoot, 'teacher/src/components/BottomNav.vue');
  if (!fs.existsSync(file)) return new Set();
  const text = fs.readFileSync(file, 'utf8');
  return new Set([...text.matchAll(/path:\s*["']\/?(pages\/[^"']+)["']/g)].map((match) => match[1]));
}

function buildManifest() {
  const config = readJson(CONFIG);
  const entries = [];
  const errors = [];

  for (const surface of SURFACES) {
    const pages = codePages(surface);
    const meta = config[surface] || {};
    const tabbarRoutes = codeTabbarRoutes(surface);
    const seenSlugs = new Set();
    const seenNumbers = new Set();

    for (const [route, item] of Object.entries(meta)) {
      if (item.prototype === false) continue;
      if (seenSlugs.has(item.slug)) errors.push(`slug 重复: ${surface}/${item.slug}`);
      if (seenNumbers.has(item.n)) errors.push(`编号重复: ${surface}/${item.n}`);
      if (Boolean(item.tabbar) !== tabbarRoutes.has(route)) {
        errors.push(`design.config.json 的 tabbar 与代码不一致: ${surface}/${route}` +
          `（代码 ${tabbarRoutes.has(route)}）`);
      }
      seenSlugs.add(item.slug);
      seenNumbers.add(item.n);
    }

    for (const [route, item] of Object.entries(meta)) {
      if (!pages.has(route)) {
        errors.push(`design.config.json 登记了不存在的页面: ${surface}/${route}`);
        continue;
      }
      const source = `${surface}/src/${route}.vue`;
      if (!fs.existsSync(path.join(repoRoot, source))) {
        errors.push(`pages.json 登记了 ${surface}/${route}，但源码 ${source} 不存在`);
        continue;
      }
      if (item.prototype === false) {
        if (!item.why) errors.push(`prototype:false 缺少 why: ${surface}/${route}`);
        continue;
      }
      entries.push({
        n: item.n,
        surface,
        slug: item.slug,
        path: source,
        title: pages.get(route),
        tabbar: tabbarRoutes.has(route),
      });
    }

    for (const route of pages.keys()) {
      if (!meta[route]) {
        errors.push(`代码新增页面未登记到 design.config.json: ${surface}/${route}`);
      }
    }
  }

  if (errors.length) {
    fail(`[design-sync] 页面清单无法生成:\n- ${errors.join('\n- ')}\n` +
      '  新页面请先在 design.config.json 里补 slug / n / tabbar，并补对应原型目录。');
  }

  const order = new Map(SURFACES.map((surface, index) => [surface, index]));
  entries.sort((a, b) => order.get(a.surface) - order.get(b.surface) || a.n - b.n || a.slug.localeCompare(b.slug));
  return entries;
}

function manifestText(entries) {
  const groups = [];
  for (const surface of SURFACES) {
    const rows = entries.filter((entry) => entry.surface === surface);
    if (!rows.length) continue;
    groups.push(rows.map((entry) => (
      `  { "n": ${entry.n}, "surface": ${JSON.stringify(entry.surface)}, ` +
      `"slug": ${JSON.stringify(entry.slug)}, "path": ${JSON.stringify(entry.path)}, ` +
      `"title": ${JSON.stringify(entry.title)}, "tabbar": ${entry.tabbar} }`
    )).join(',\n'));
  }
  return '[\n' + groups.join(',\n\n') + '\n]\n';
}

function sameJson(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function prototypeDir(entry) {
  return path.join(BATCH, entry.surface, entry.slug);
}

function walkFiles(dir, base = dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git') continue;
    const full = path.join(dir, name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) out.push(...walkFiles(full, base));
    else out.push(rel(full));
  }
  return out;
}

function supportHash() {
  // 页面表现不只由 .vue 决定：共享组件、utils 里的状态文案、api 层的字段映射都会影响原型。
  // 这些目录跨页面复用，逐页归因噪声太大，因此做一个全局指纹并只告警。
  const roots = [
    'shared-ui',
    'parent/src/utils', 'parent/src/api', 'parent/src/components', 'parent/src/custom-tab-bar',
    'teacher/src/utils', 'teacher/src/api', 'teacher/src/components',
  ];
  const files = roots.flatMap((root) => walkFiles(path.join(repoRoot, root))).sort();
  const hash = crypto.createHash('sha256');
  for (const file of files) {
    hash.update(file);
    hash.update('\0');
    hash.update(normalize(fs.readFileSync(path.join(repoRoot, file), 'utf8')));
    hash.update('\n');
  }
  return { hash: hash.digest('hex'), files: files.length };
}

function sourceCommit(file) {
  try {
    return execFileSync('git', ['log', '-1', '--format=%h', '--', file], { cwd: repoRoot, encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

function isDirty(file) {
  try {
    return execFileSync('git', ['status', '--porcelain', '--', file], { cwd: repoRoot, encoding: 'utf8' }).trim() !== '';
  } catch {
    return false;
  }
}

function generateTokens() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'design-sync-'));
  try {
    execFileSync(process.execPath, [path.join(repoRoot, 'scripts/sync-open-design-adapter.mjs')], {
      cwd: repoRoot,
      env: { ...process.env, OPEN_DESIGN_ROOT: tempRoot },
      stdio: 'pipe',
    });
    const file = path.join(tempRoot, '.od/design-systems/nurture-planet/tokens.css');
    return normalize(fs.readFileSync(file, 'utf8'));
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

// 这些 utils 是登录/请求/格式化等基础设施，几乎每页都引用；放进逐页指纹只会制造噪声。
// 内容型 utils（leave / relation / tasks / notice / calendar / albums…）才逐页归因。
const DEP_DENY = new Set([
  'utils/auth', 'utils/login', 'utils/mediaRefresh', 'utils/time', 'utils/tabbar',
  'utils/currentStudent', 'utils/pendingRoute', 'utils/media', 'utils/nav',
]);

function resolveModule(base) {
  const candidates = [base, `${base}.js`, `${base}.ts`, path.join(base, 'index.js'), path.join(base, 'index.ts')];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function collectUtilDeps(file, surface, seen = new Set(), includeMjs = false) {
  if (seen.has(file)) return seen;
  seen.add(file);
  const text = fs.readFileSync(file, 'utf8');
  const srcRoot = path.join(repoRoot, surface, 'src');
  for (const match of text.matchAll(/(?:from\s+|import\s+)["']([^"']+)["']/g)) {
    const spec = match[1];
    let base = null;
    if (spec.startsWith('@/')) base = path.join(srcRoot, spec.slice(2));
    else if (spec.startsWith('./') || spec.startsWith('../')) base = path.resolve(path.dirname(file), spec);
    if (!base) continue;

    const relPath = path.relative(srcRoot, base).split(path.sep).join('/').replace(/\.(js|ts)$/, '');
    if (!relPath.startsWith('utils/')) continue;
    if (DEP_DENY.has(relPath)) continue;

    const resolved = resolveModule(base);
    if (resolved && (resolved.endsWith('.js') || resolved.endsWith('.ts') || (includeMjs && resolved.endsWith('.mjs')))) {
      collectUtilDeps(resolved, surface, seen, includeMjs);
    }
  }
  return seen;
}

// Offline diagnostics only. Preserve the historical digest used by existing locks.
export function unboundModules(entry) {
  return [...collectUtilDeps(path.join(repoRoot, entry.path), entry.surface, new Set(), true)]
    .filter(file => file.endsWith('.mjs')).map(rel).sort();
}

function depsSha(entry) {
  const deps = [...collectUtilDeps(path.join(repoRoot, entry.path), entry.surface)];
  const input = policyInputFor(entry.path);
  if (input) deps.push(path.join(repoRoot, input));
  deps.sort();
  const hash = crypto.createHash('sha256');
  for (const dep of deps) {
    hash.update(rel(dep));
    hash.update('\0');
    hash.update(normalize(fs.readFileSync(dep, 'utf8')));
    hash.update('\n');
  }
  return hash.digest('hex');
}

function lockKey(entry) {
  return `${entry.surface}/${entry.slug}`;
}

function loadLock() {
  if (!fs.existsSync(LOCK)) {
    return { version: 1, supportHash: '', supportReviewedAt: '', supportReason: '', pages: {} };
  }
  return readJson(LOCK);
}

function writeLock(lock) {
  const root = { version: 1 };
  if (lock.supportHash) root.supportHash = lock.supportHash;
  if (lock.supportReviewedAt) root.supportReviewedAt = lock.supportReviewedAt;
  if (lock.supportReason) root.supportReason = lock.supportReason;
  root.pages = Object.fromEntries(Object.entries(lock.pages).sort(([a], [b]) => a.localeCompare(b)));
  fs.writeFileSync(LOCK, JSON.stringify(root, null, 2) + '\n');
}

function lockEntry(entry, reason) {
  const commit = sourceCommit(entry.path);
  return {
    source: entry.path,
    sha256: sha256File(path.join(repoRoot, entry.path)),
    depsSha: depsSha(entry),
    title: entry.title,
    tabbar: entry.tabbar,
    status: 'accepted',
    reviewedAt: TODAY,
    codeCommit: commit ? (isDirty(entry.path) ? `${commit}-dirty` : commit) : '',
    reason,
  };
}

function pendingLockEntry(entry, reason) {
  const commit = sourceCommit(entry.path);
  return {
    source: entry.path,
    sha256: sha256File(path.join(repoRoot, entry.path)),
    depsSha: depsSha(entry),
    title: entry.title,
    tabbar: entry.tabbar,
    status: 'pending',
    reviewedAt: null,
    codeCommit: commit ? (isDirty(entry.path) ? `${commit}-dirty` : commit) : '',
    reason,
  };
}

function reopenLockEntries(lock, entries, targets, reason) {
  if (!reason.trim()) throw new Error('reopen 需要 --reason');
  if (reason.length > 200) throw new Error('--reason 最多 200 字');
  const selected = entries.filter((entry) => targets.includes(lockKey(entry)) || targets.includes(entry.slug));
  const unknown = targets.filter((target) => !selected.some((entry) => target === lockKey(entry) || target === entry.slug));
  if (unknown.length) throw new Error(`未知 reopen 目标: ${unknown.join('、')}`);
  if (!selected.length) throw new Error('用法: design:reopen -- <surface>/<slug> --reason "..."');
  for (const entry of selected) lock.pages[lockKey(entry)] = pendingLockEntry(entry, reason);
  return selected;
}

function isAcceptedLockEntry(saved) {
  return saved?.status === 'accepted' || (saved?.status == null && Boolean(saved?.reviewedAt));
}

function staleReasons(entry, saved, drift) {
  if (!saved) return ['未登记'];
  const reasons = [];
  if (saved.status === 'pending') {
    if (!saved.reason) reasons.push('缺少 pending 原因');
  } else if (!isAcceptedLockEntry(saved)) reasons.push('新页面未复核');
  if (saved.source !== entry.path) reasons.push(`source 从 ${saved.source} 变为 ${entry.path}`);
  if (saved.sha256 !== sha256File(path.join(repoRoot, entry.path))) (drift && /^[a-f0-9]{64}$/.test(saved.sha256) ? drift : reasons).push('页面源码变了');
  if (saved.depsSha === undefined) reasons.push('依赖指纹未登记');
  else if (saved.depsSha !== depsSha(entry)) (drift && /^[a-f0-9]{64}$/.test(saved.depsSha) ? drift : reasons).push('依赖的 utils 变了');
  if (saved.title !== entry.title) reasons.push(`导航标题变了: ${saved.title ?? '(空)'} → ${entry.title}`);
  if (saved.tabbar !== entry.tabbar) reasons.push('tabBar 归属变了');
  return reasons;
}

function checkPrototypeInventory(entries) {
  const errors = [];
  const known = new Set(entries.map((entry) => `${entry.surface}/${entry.slug}`));
  const config = readJson(CONFIG);
  const skipped = new Set();
  for (const surface of SURFACES) {
    for (const item of Object.values(config[surface] || {})) {
      if (item.prototype === false && item.slug) skipped.add(`${surface}/${item.slug}`);
    }
  }

  for (const entry of entries) {
    const dir = prototypeDir(entry);
    if (!fs.existsSync(path.join(dir, 'index.html'))) {
      errors.push(`缺少原型页面: ${rel(dir)}/index.html`);
    }
  }

  for (const surface of SURFACES) {
    const root = path.join(BATCH, surface);
    if (!fs.existsSync(root)) continue;
    for (const name of fs.readdirSync(root)) {
      const dir = path.join(root, name);
      if (!fs.statSync(dir).isDirectory()) continue;
      // 只有带 index.html 的目录才算页面原型，避免把 .file-versions 等辅助目录误报。
      if (!fs.existsSync(path.join(dir, 'index.html'))) continue;
      if (skipped.has(`${surface}/${name}`)) continue;
      if (!known.has(`${surface}/${name}`)) {
        errors.push(`设计稿有页面但代码清单没有: ${surface}/${name}`);
      }
    }
  }
  return errors;
}

function prototypeTitle(entry) {
  const file = path.join(prototypeDir(entry), 'index.html');
  if (!fs.existsSync(file)) return null;
  const html = fs.readFileSync(file, 'utf8');
  const match = html.match(/<h1[^>]*class="[^"]*\bmp-title\b[^"]*"[^>]*>([\s\S]*?)<\/h1>/);
  if (!match) return null;
  return match[1]
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function checkPrototypeTitles(entries) {
  const errors = [];
  for (const entry of entries) {
    const title = prototypeTitle(entry);
    if (title === null) {
      errors.push(`原型缺少 .mp-title: ${entry.surface}/${entry.slug}`);
    } else if (title !== entry.title) {
      errors.push(`原型导航标题与 pages.json 不一致: ${entry.surface}/${entry.slug} ` +
        `proto="${title}" manifest="${entry.title}"`);
    }
  }
  return errors;
}

function checkGallery(entries) {
  const errors = [];
  if (!fs.existsSync(GALLERY)) return ['缺少画廊 index.html → 运行 npm run design:sync'];
  const html = fs.readFileSync(GALLERY, 'utf8');
  const readme = fs.existsSync(README) ? fs.readFileSync(README, 'utf8') : '';
  const known = new Set(entries.map((entry) => `${entry.surface}/${entry.slug}`));
  for (const entry of entries) {
    const needle = `${entry.surface}/${entry.slug}/`;
    if (!html.includes(needle)) errors.push(`画廊缺少页面: ${entry.surface}/${entry.slug}`);
    if (readme && !readme.includes(needle)) errors.push(`README 缺少页面: ${entry.surface}/${entry.slug}`);
  }
  for (const match of html.matchAll(/href="(teacher|parent)\/([^/"]+)\/index\.html"/g)) {
    const key = `${match[1]}/${match[2]}`;
    if (!known.has(key)) errors.push(`画廊有不存在页面: ${key}`);
  }
  return errors;
}

function prototypeAssetsSha(entry) {
  const dir = prototypeDir(entry);
  const files = [
    path.join(dir, 'index.html'),
    path.join(dir, 'styles.css'),
    path.join(dir, 'app.js'),
    path.join(dir, 'tokens.css'),
    // 外壳与主题由所有页面共享；它们变了，截图同样过期。
    path.join(BATCH, '_shared/shell.css'),
    path.join(BATCH, '_shared/themes.css'),
    path.join(BATCH, '_shared/shell.js'),
    path.join(BATCH, '_shared/theme.js'),
  ];
  const hash = crypto.createHash('sha256');
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    hash.update(rel(file));
    hash.update('\0');
    hash.update(normalize(fs.readFileSync(file, 'utf8')));
    hash.update('\n');
  }
  return hash.digest('hex');
}

function loadPreviewLock() {
  if (!fs.existsSync(PREVIEW_LOCK)) return { version: 1, pages: {} };
  return readJson(PREVIEW_LOCK);
}

function previewIsStale(entry, previewLock) {
  const saved = previewLock.pages?.[lockKey(entry)];
  if (!saved) return true;
  const preview = path.join(prototypeDir(entry), 'preview.png');
  if (!fs.existsSync(preview)) return true;
  // 图片被手工替换/回滚时 previewSha 会失配，不只依赖原型资源哈希。
  if (saved.previewSha !== sha256Buffer(fs.readFileSync(preview))) return true;
  return saved.assetsSha !== prototypeAssetsSha(entry);
}

function regenerateGallery() {
  execFileSync(process.execPath, [path.join(repoRoot, 'scripts/od-gallery.mjs'), BATCH, '--manifest', MANIFEST], {
    cwd: repoRoot,
    stdio: 'pipe',
  });
}

function commandSync() {
  const entries = buildManifest();
  fs.writeFileSync(MANIFEST, manifestText(entries));

  const tokens = generateTokens();
  let written = 0;
  for (const entry of entries) {
    const file = path.join(prototypeDir(entry), 'tokens.css');
    if (!fs.existsSync(path.dirname(file))) continue;
    const current = fs.existsSync(file) ? normalize(fs.readFileSync(file, 'utf8')) : '';
    if (current !== tokens) {
      fs.writeFileSync(file, tokens);
      written += 1;
    }
  }

  const themeCount = writeThemesCss({ quiet: true });

  const lock = loadLock();
  const known = new Set(entries.map(lockKey));
  let pruned = 0;
  for (const key of Object.keys(lock.pages)) {
    if (!known.has(key)) {
      delete lock.pages[key];
      pruned += 1;
    }
  }
  let added = 0;
  for (const entry of entries) {
    const key = lockKey(entry);
    if (lock.pages[key]) continue;
    lock.pages[key] = {
      source: entry.path,
      sha256: null,
      depsSha: null,
      title: null,
      tabbar: null,
      reviewedAt: null,
      codeCommit: '',
    };
    added += 1;
  }
  writeLock(lock);

  try {
    regenerateGallery();
  } catch (error) {
    fail(`[design-sync] 画廊重建失败: ${error.message}`);
  }

  const stale = entries
    .map((entry) => ({ entry, reasons: staleReasons(entry, lock.pages[lockKey(entry)]) }))
    .filter((item) => item.reasons.length);

  console.log(`[design-sync] manifest: ${entries.length} 页`);
  console.log(`[design-sync] tokens.css: 更新 ${written} 个`);
  console.log(`[design-sync] themes.css: 更新 ${themeCount} 份`);
  console.log(`[design-sync] lock: 新增 ${added} 页（未复核），清理 ${pruned} 条失效条目`);
  console.log('[design-sync] 画廊: 已重建');
  const titleDrift = checkPrototypeTitles(entries);
  if (titleDrift.length) {
    console.log('[design-sync] 以下原型导航标题需手动同步到 pages.json:');
    for (const item of titleDrift) console.log(`  - ${item}`);
  }
  if (stale.length) {
    console.log('[design-sync] 以下页面需要复核：');
    for (const item of stale) console.log(`  - ${lockKey(item.entry)}: ${item.reasons.join('；')}`);
    console.log('  复核后运行: npm run design:accept -- <surface>/<slug>');
  } else {
    console.log('[design-sync] 所有页面标题 / tabBar / 源码指纹一致');
  }
}

export function commandCheck(review) {
  const quick = flags.has('--quick');
  const entries = buildManifest();

  if (quick) {
    const staged = new Set(
      execFileSync('git', ['diff', '--cached', '--name-only'], { cwd: repoRoot, encoding: 'utf8' })
        .split('\n').map((line) => line.trim()).filter(Boolean),
    );
    const lock = loadLock();
    const stale = entries.filter((entry) => {
      if (!staged.has(entry.path) && !staged.has(`${entry.surface}/src/pages.json`)) return false;
      return staleReasons(entry, lock.pages[lockKey(entry)]).length > 0;
    });
    if (stale.length) {
      console.warn('[design-sync] 提醒：以下页面源码已改，设计稿指纹未更新（需复核）：');
      for (const entry of stale) console.warn(`  - ${lockKey(entry)}  (${entry.path})`);
      console.warn('  复核后运行: npm run design:accept -- <surface>/<slug>');
    }
    return;
  }

  const errors = [];
  const warnings = [];

  const current = fs.existsSync(MANIFEST) ? readJson(MANIFEST) : null;
  if (!sameJson(current, entries)) {
    errors.push('_shared/pages.json 与代码页面清单不一致 → 运行 npm run design:sync');
  }

  errors.push(...checkPrototypeInventory(entries));
  errors.push(...checkPrototypeTitles(entries));
  errors.push(...checkGallery(entries));

  const lock = loadLock();
  for (const entry of entries) {
    const drift = [];
    const reasons = staleReasons(entry, lock.pages[lockKey(entry)], review && drift);
    if (drift.length) review.warn(lockKey(entry), drift.join("、"));
    if (reasons.length) errors.push(`${lockKey(entry)}: ${reasons.join('；')}`);
  }
  const known = new Set(entries.map(lockKey));
  const extras = Object.keys(lock.pages).filter((key) => !known.has(key));
  if (extras.length) {
    errors.push(`design.lock.json 有不存在页面的条目（${extras.join(', ')}）→ 运行 npm run design:sync`);
  }

  const tokens = generateTokens();
  const tokenDrift = entries.filter((entry) => {
    const file = path.join(prototypeDir(entry), 'tokens.css');
    return !fs.existsSync(file) || normalize(fs.readFileSync(file, 'utf8')) !== tokens;
  });
  if (tokenDrift.length) {
    errors.push(`tokens.css 与 tokens.json 不一致（${tokenDrift.length} 页）→ 运行 npm run design:sync`);
  }

  const themesFile = path.join(BATCH, '_shared/themes.css');
  if (!fs.existsSync(themesFile) ||
      normalize(fs.readFileSync(themesFile, 'utf8')) !== normalize(renderThemesCss())) {
    errors.push('_shared/themes.css 与 themes.json 不一致 → 运行 npm run design:sync');
  }

  const support = supportHash();
  if (!lock.supportHash) {
    warnings.push('支撑代码尚未登记基线：运行 npm run design:accept -- --shared（有 accepted 页时加 --reopen-affected）');
  } else if (lock.supportHash !== support.hash) {
    warnings.push(review ? '共享代码已变化，请按依赖范围复核，勿批量刷新验收记录' : 'shared-ui / utils / api / components 已变更：复核影响后运行 npm run design:accept -- --shared --reopen-affected');
  }

  const previewLock = loadPreviewLock();
  const staleShots = entries.filter((entry) => previewIsStale(entry, previewLock));
  if (staleShots.length) {
    warnings.push(`${staleShots.length} 页截图与原型内容不一致：运行 npm run design:shots 重出截图`);
  }

  for (const warning of warnings) console.warn(`[design-sync] 警告: ${warning}`);
  if (errors.length) {
    console.error('[design-sync] 检查失败:');
    for (const error of errors) console.error(`- ${error}`);
    process.exit(1);
  }
  console.log(review ? '[design-sync] 日常结构检查通过，源码差异另列' : `[design-sync] 通过：${entries.length} 页，tokens / manifest / lock / 画廊一致`);
}

function commandAccept() {
  const entries = buildManifest();
  const lock = loadLock();
  const reason = REASON.trim();
  if (!reason) {
    fail('accept 需要 --reason "<为什么可以接受：实现 commit / 变更单 / 差异原因>"');
  }
  if (reason.length > 200) {
    fail('--reason 最多 200 字，写清楚依据即可');
  }

  // --shared 与 --all 同时出现时走批量分支，避免静默忽略 --all。
  if (flags.has('--shared') && !flags.has('--all')) {
    const accepted = entries.filter((entry) => isAcceptedLockEntry(lock.pages[lockKey(entry)]));
    const reopenAffected = flags.has('--reopen-affected');
    if (accepted.length && !reopenAffected) {
      fail('[design-sync] --shared 会影响已 accepted 页面；必须同时显式 --reopen-affected。\n' +
        '  请运行 design:accept -- --shared --reopen-affected --reason "...",重开受影响页面后再逐页复核。');
    }
    let reopened = [];
    if (reopenAffected && accepted.length) {
      try {
        reopened = reopenLockEntries(lock, entries, accepted.map(lockKey), reason);
      } catch (error) {
        fail(error.message);
      }
    }
    lock.supportHash = supportHash().hash;
    lock.supportReviewedAt = TODAY;
    lock.supportReason = reason;
    writeLock(lock);
    console.log(`[design-sync] 已登记支撑代码当前状态：${reason}`);
    if (reopened.length) {
      console.log(`[design-sync] 已重开 ${reopened.length} 个受影响页面：`);
      for (const entry of reopened) console.log(`  - ${lockKey(entry)}`);
    }
    return;
  }

  const all = flags.has('--all');
  if (all) {
    const changed = entries
      .map((entry) => ({ entry, reasons: staleReasons(entry, lock.pages[lockKey(entry)]) }))
      .filter((item) => item.reasons.length);
    const support = supportHash();
    const supportChanged = Boolean(lock.supportHash) && lock.supportHash !== support.hash;
    const blockers = changed.map((item) => `- ${lockKey(item.entry)}: ${item.reasons.join('；')}`);
    if (supportChanged) blockers.push('- shared-ui / utils / api / components 已变更（--shared 不能跳过受影响页面重新验收）');
    if (blockers.length && !flags.has('--force')) {
      fail('[design-sync] 拒绝 --all：以下内容需要显式确认。\n' + blockers.join('\n') +
        '\n  页面变化请逐页 accept；shared support 变化请先 reopen 受影响页面；确需覆盖全部加 --force。');
    }
  }

  const targets = all
    ? entries
    : entries.filter((entry) => positional.includes(lockKey(entry)) || positional.includes(entry.slug));

  if (!targets.length) {
    fail('用法: npm run design:accept -- <surface>/<slug>  或  --all / --shared');
  }

  for (const entry of targets) {
    lock.pages[lockKey(entry)] = lockEntry(entry, reason);
  }
  if (all) {
    lock.supportHash = supportHash().hash;
    lock.supportReviewedAt = TODAY;
    lock.supportReason = reason;
  }
  writeLock(lock);

  console.log(`[design-sync] 已登记 ${targets.length} 页，理由：${reason}`);
  for (const entry of targets) console.log(`  - ${lockKey(entry)}`);
  if (all) {
    console.log('  --all 已同时登记支撑代码（shared-ui / utils / api / components）当前状态。');
  }
}

function commandReopen() {
  const entries = buildManifest();
  const lock = loadLock();
  const reason = REASON.trim();
  const shared = flags.has('--shared');
  const reopenAffected = flags.has('--reopen-affected');
  if (reopenAffected && !shared) fail('--reopen-affected 只能与 --shared 一起使用');

  const accepted = entries.filter((entry) => isAcceptedLockEntry(lock.pages[lockKey(entry)]));
  const acceptedKeys = accepted.map(lockKey);
  const selectedTargets = new Set(positional);
  const allAcceptedTargeted = accepted.every((entry) => (
    selectedTargets.has(lockKey(entry)) || selectedTargets.has(entry.slug)
  ));
  const support = supportHash();
  const supportChanged = Boolean(lock.supportHash) && lock.supportHash !== support.hash;
  if (supportChanged && !shared && !allAcceptedTargeted) {
    fail('[design-sync] shared-ui / utils / api / components 已变更；只 reopen 部分页面会绕过受影响页面的重新验收。\n' +
      '  请显式运行 design:reopen -- --shared --reopen-affected --reason "..."，或重开全部受影响 accepted 页面。');
  }
  if (shared && accepted.length && !reopenAffected) {
    fail('[design-sync] --shared 会影响已 accepted 页面；必须同时显式 --reopen-affected。');
  }

  const targets = shared && reopenAffected
    ? [...new Set([...positional, ...acceptedKeys])]
    : positional;
  let selected;
  try {
    selected = reopenLockEntries(lock, entries, targets, reason);
  } catch (error) {
    fail(error.message);
  }
  if (shared) {
    lock.supportHash = support.hash;
    lock.supportReviewedAt = TODAY;
    lock.supportReason = reason;
  }
  writeLock(lock);
  console.log(`[design-sync] 已将 ${selected.length} 页标记为 pending，理由：${reason}`);
  for (const entry of selected) console.log(`  - ${lockKey(entry)}`);
}

function main() {
  switch (command) {
    case 'sync':
      commandSync();
      break;
    case 'check':
      commandCheck();
      break;
    case 'accept':
      commandAccept();
      break;
    case 'reopen':
      commandReopen();
      break;
    case '--help':
    case 'help':
      console.log('用法: node scripts/design-sync.mjs <sync|check|accept|reopen> [--quick|--all|--force|--shared|--reopen-affected] [--reason "..."] [slug]');
      break;
    default:
      fail(`未知命令: ${command}\n用法: node scripts/design-sync.mjs <sync|check|accept|reopen> [--reason "..."]`, 2);
  }
}

const invokedDirectly = process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();

if (invokedDirectly) {
  main();
}

export {
  BATCH,
  buildManifest,
  manifestText,
  sha256File,
  prototypeTitle,
  codeTabbarRoutes,
  staleReasons,
  pendingLockEntry,
  reopenLockEntries,
  loadLock,
  loadPreviewLock,
  prototypeAssetsSha,
  previewIsStale,
  depsSha,
};
