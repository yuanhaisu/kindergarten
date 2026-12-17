#!/usr/bin/env node
/**
 * Parent DNA B-baseline lock.
 *
 * B is the only visual baseline for parent-chosen. This lock is deliberately
 * separate from the legacy 2026-10-25 design lock: it maps the 29 v1 pages,
 * 4 hidden pages and 13 contract states to production routes without treating
 * pending work as accepted.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { depsSha, sha256File } from './design-sync.mjs';
import { collectDesignSources } from './design-source-graph.mjs';
import {
  buildEvidence,
  defaultEvidenceRoot,
  sharedFingerprint,
  tokenFingerprint,
  tokenSourceContent,
  latestGitTimestamp,
  stableChangedAt,
  semanticPolicyFingerprint,
  sha256File as evidenceSha256File,
  sha256EvidenceFile,
  validateBuildTarget,
  validateEvidenceReference,
} from './design-evidence.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const designRoot = path.join(repoRoot, 'docs/design-previews/2026-11-13-parent-dna-opendesign');
const chosenRoot = path.join(designRoot, 'parent-chosen');
const inventoryFile = path.join(designRoot, '_shared/checks-chosen/inventory.mjs');
const lockFile = path.join(designRoot, 'parent-dna.lock.json');
const checkpointFile = path.join(repoRoot, 'docs/design-evidence/gate-checkpoint.json');

const ROUTE_BY_SLUG = {
  '01-home': 'pages/index/index',
  '02-login': 'pages/auth/login',
  '03-bind': 'pages/auth/bind',
  '04-consent': 'pages/auth/consent',
  '05-policy': 'pages/auth/policy',
  '06-notice-index': 'pages/notice/index',
  '07-notice-detail': 'pages/notice/detail',
  '07a-notice-confirm': 'pages/notice/detail',
  '08-leave-index': 'pages/leave/index',
  '09-leave-create': 'pages/leave/create',
  '10-leave-detail': 'pages/leave/detail',
  '11-growth': 'pages/growth/index',
  '12-growth-detail': 'pages/growth/detail',
  '13-growth-album': 'pages/growth/album',
  '14-growth-report': 'pages/growth/report',
  '15-album-index': 'pages/album/index',
  '16-album-detail': 'pages/album/detail',
  '17-pickup': 'pages/pickup/index',
  '18-pickup-qrcode': 'pages/pickup/qrcode',
  '19-pickup-authorized': 'pages/pickup/authorized',
  '20-pickup-authorized-create': 'pages/pickup/authorized-create',
  '21-tasks': 'pages/tasks/index',
  '22-tasks-detail': 'pages/tasks/detail',
  '23-tasks-wall': 'pages/tasks/wall',
  '24-points': 'pages/points/index',
  '25-class': 'pages/class/index',
  '26-calendar': 'pages/calendar/index',
  '27-student': 'pages/student/index',
  '28-feedback': 'pages/feedback/index',
  '29-settings': 'pages/settings/index',
  '30-messages': 'pages/messages/index',
  '31-profile': 'pages/profile/index',
  '32-unavailable': null,
};

const WAVE1_SLUGS = new Set(['01-home', '11-growth', '17-pickup', '31-profile', '09-leave-create']);
const WAVE2_SLUGS = new Set(['02-login', '12-growth-detail']);
const WAVE3_SLUGS = new Set(['03-bind', '04-consent']);
// Compatibility export: Wave 2 replaces the Phase 0 carry-over classification.
const CARRY_OVER_SLUGS = WAVE2_SLUGS;
const HIDDEN_SLUGS = new Set(['14-growth-report', '23-tasks-wall', '24-points', '28-feedback']);
const DESIGN_STATE_BY_SLUG = { '07a-notice-confirm': 'need_confirm' };
const ALLOWED_PAGE_STATUSES = new Set(['pending', 'carry-over', 'accepted', 'hidden']);
const ALLOWED_STATE_STATUSES = new Set(['pending', 'accepted']);
const DESIGN_REOPEN_REASON = 'B 设计源变化，待重新复核';
const TEXT_EXTENSIONS = new Set(['.vue', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '.css', '.scss', '.html', '.md', '.txt', '.csv', '.conf', '.ini', '.yaml', '.yml', '.xml', '.svg']);

const argv = process.argv.slice(2);
const command = argv[0] || 'check';
const VALUE_FLAGS = new Set(['--reason', '--evidence', '--evidence-root', '--route', '--source']);
let reason = '';
let evidenceFile = '';
let evidenceRoot = '';
let routeOverride = '';
let sourceOverride = '';
const shared = argv.includes('--shared');
const reopenAffected = argv.includes('--reopen-affected');
const testOnlySyntheticFixture = process.env.NODE_ENV === 'test' && argv.includes('--test-only-synthetic-fixture');
const positional = [];
for (let index = 1; index < argv.length; index += 1) {
  const arg = argv[index];
  if (VALUE_FLAGS.has(arg)) {
    const value = String(argv[index + 1] || '').trim();
    if (arg === '--reason') reason = value;
    if (arg === '--evidence') evidenceFile = value;
    if (arg === '--evidence-root') evidenceRoot = value;
    if (arg === '--route') routeOverride = value;
    if (arg === '--source') sourceOverride = value;
    index += 1;
    continue;
  }
  if (!arg.startsWith('--')) positional.push(arg);
}

function fail(message, code = 1) {
  console.error(`[parent-dna] ${message}`);
  process.exit(code);
}

function rel(file) {
  return path.relative(repoRoot, file).split(path.sep).join('/');
}

function resolveRepoSource(source) {
  if (typeof source !== 'string' || !source.trim()) fail('source 必须是非空路径');
  const full = path.resolve(repoRoot, source);
  const relative = path.relative(repoRoot, full);
  if (relative.startsWith('..') || path.isAbsolute(relative)) fail(`source 不得位于 repo 外: ${source}`);
  if (!fs.existsSync(full)) fail(`source 不存在: ${source}`);
  const real = fs.realpathSync(full);
  const realRelative = path.relative(fs.realpathSync(repoRoot), real);
  if (realRelative.startsWith('..') || path.isAbsolute(realRelative)) fail(`source symlink 逃逸 repo: ${source}`);
  if (!fs.statSync(real).isFile()) fail(`source 不是普通文件: ${source}`);
  return real;
}

function resolveRepoManifest(file, label = 'evidence manifest') {
  const full = path.resolve(repoRoot, file);
  const relative = path.relative(repoRoot, full);
  if (relative.startsWith('..') || path.isAbsolute(relative)) fail(`${label} 不得位于 repo 外: ${file}`);
  let cursor = full;
  while (true) {
    try {
      fs.lstatSync(cursor);
      break;
    } catch (error) {
      if (error.code !== 'ENOENT') fail(`${label} 路径不可读: ${file}`);
      const parent = path.dirname(cursor);
      if (parent === cursor) fail(`${label} 路径不存在: ${file}`);
      cursor = parent;
    }
  }
  let realAncestor;
  try {
    realAncestor = fs.realpathSync(cursor);
  } catch (error) {
    fail(`${label} symlink 不可解析: ${file}`);
  }
  const realRelative = path.relative(fs.realpathSync(repoRoot), realAncestor);
  if (realRelative.startsWith('..') || path.isAbsolute(realRelative)) fail(`${label} symlink 逃逸 repo: ${file}`);
  return full;
}

function normalize(text) {
  return String(text).replace(/\r\n/g, '\n');
}

function sha256Buffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function sha256Text(text) {
  return sha256Buffer(Buffer.from(normalize(text)));
}

function localDate() {
  const date = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    fail(`无法读取 ${rel(file)}: ${error.message}`, 2);
  }
}

function writeJson(file, value) {
  fs.writeFileSync(resolveRepoManifest(rel(file), 'DNA lock'), `${JSON.stringify(value, null, 2)}\n`);
}

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out.sort();
}

function hashFiles(files, contentOverrides = new Map()) {
  const hash = crypto.createHash('sha256');
  for (const file of files.sort()) {
    if (!fs.existsSync(file)) throw new Error(`必需文件缺失: ${rel(file)}`);
    hash.update(rel(file));
    hash.update('\0');
    const raw = contentOverrides.has(file)
      ? Buffer.from(contentOverrides.get(file))
      : fs.readFileSync(file);
    let content = raw;
    if (TEXT_EXTENSIONS.has(path.extname(file).toLowerCase())) {
      let text = raw.toString('utf8').replace(/\r\n/g, '\n');
      if (file.endsWith('.scss')) text = text.replace(/^\/\/ Generated on .*$/m, '// Generated on <stable>');
      content = Buffer.from(text);
    }
    hash.update(content);
    hash.update('\n');
  }
  return hash.digest('hex');
}

const B_SHARED_FILES = [
  '_shared/fonts.css',
  '_shared/demo-fixtures.js',
  '_shared/demo-state.js',
  '_shared/nav.js',
].map((file) => path.join(designRoot, file));

const DESIGN_PAGE_FILES = ['index.html', 'styles.css', 'app.js', 'tokens.css', 'notes.md', 'index.html.artifact.json'];

function designSha(slug) {
  const dir = path.join(chosenRoot, slug);
  for (const name of ['index.html', 'styles.css', 'app.js']) {
    if (!fs.existsSync(path.join(dir, name))) throw new Error(`设计必需文件缺失: ${rel(path.join(dir, name))}`);
  }
  let linkedSources;
  try {
    linkedSources = collectDesignSources({ repoRoot, designRoot, entryFile: path.join(dir, 'index.html') });
  } catch (error) {
    fail(error.message);
  }
  const files = [
    ...DESIGN_PAGE_FILES.map((file) => path.join(dir, file)).filter((file) => fs.existsSync(file)),
    ...linkedSources,
    ...B_SHARED_FILES,
  ];
  return hashFiles([...new Set(files)]);
}

function supportFingerprint() {
  const tokenFile = path.join(repoRoot, 'shared-design-tokens/tokens.json');
  const required = [
    tokenFile,
    path.join(repoRoot, 'shared-design-tokens/build/css/themes.css'),
    path.join(repoRoot, 'shared-design-tokens/build/css/tokens-parent.css'),
    path.join(repoRoot, 'shared-design-tokens/build/scss/tokens-parent.scss'),
    path.join(repoRoot, 'parent/src/pages.json'),
    path.join(repoRoot, 'parent/src/App.vue'),
  ];
  for (const file of required) if (!fs.existsSync(file)) fail(`DNA 底座必需文件缺失: ${rel(file)}`);
  const dirs = [
    path.join(repoRoot, 'parent/src/dna'),
    path.join(repoRoot, 'parent/src/custom-tab-bar'),
    path.join(repoRoot, 'parent/src/static/icons/dna'),
  ];
  for (const dir of dirs) if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) fail(`DNA 底座必需目录缺失: ${rel(dir)}`);
  const files = [
    ...required,
    ...dirs.flatMap((dir) => walkFiles(dir)),
  ];
  return { version: 2, sha256: hashFiles(files, new Map([[tokenFile, tokenSourceContent(repoRoot, 'parent')]])), files: files.length };
}

function pageFingerprint(route) {
  if (!route) return { sha256: null, depsSha: null };
  const source = `parent/src/${route}.vue`;
  const absolute = resolveRepoSource(source);
  return {
    sha256: sha256File(absolute),
    depsSha: depsSha({ surface: 'parent', path: source }),
  };
}

function pageEvidenceFingerprints(route, { targetId, designSha256, allowUnstamped = false, allowSyntheticFixture = false } = {}) {
  if (!targetId) throw new Error('pageEvidenceFingerprints 必须提供 targetId');
  const fingerprint = pageFingerprint(route);
  const source = `parent/src/${route}.vue`;
  const build = buildEvidence(repoRoot, 'parent', { allowSyntheticFixture });
  const current = {
    codeSha256: fingerprint.sha256,
    depsSha: fingerprint.depsSha,
    designSha256,
    supportSha256: supportFingerprint().sha256,
    sharedSha256: sharedFingerprint(repoRoot, 'parent'),
    tokenSha256: tokenFingerprint(repoRoot, 'parent'),
  };
  if (!allowUnstamped) validateBuildTarget(build, targetId, current);
  return {
    ...current,
    policySha256: semanticPolicyFingerprint(repoRoot, 'parent'),
    surface: 'parent',
    sourceChangedAt: stableChangedAt(latestGitTimestamp(repoRoot, [path.join(repoRoot, source)], { allowSyntheticFixture }), build.createdAt),
    buildSha256: build.sha256,
    buildCommit: build.commit,
    buildTree: build.tree,
    buildDirty: build.dirty,
    buildSourceSha256: build.sourceSha256,
    buildDesignSourceSha256: build.designSourceSha256,
    buildCreatedAt: build.createdAt,
    commit: build.commit,
  };
}

function guardEvidenceFingerprints({ targetId, source, designSha256, allowUnstamped = false, allowSyntheticFixture = false }) {
  const build = buildEvidence(repoRoot, 'parent', { allowSyntheticFixture });
  const current = {
    codeSha256: sha256File(resolveRepoSource(source)),
    depsSha: depsSha({ surface: 'parent', path: source }),
    designSha256,
    supportSha256: supportFingerprint().sha256,
    sharedSha256: sharedFingerprint(repoRoot, 'parent'),
    tokenSha256: tokenFingerprint(repoRoot, 'parent'),
  };
  if (!allowUnstamped) validateBuildTarget(build, targetId, current);
  return {
    ...current,
    policySha256: semanticPolicyFingerprint(repoRoot, 'parent'),
    surface: 'parent',
    sourceChangedAt: stableChangedAt(latestGitTimestamp(repoRoot, [path.join(repoRoot, source)], { allowSyntheticFixture }), build.createdAt),
    buildSha256: build.sha256,
    buildCommit: build.commit,
    buildTree: build.tree,
    buildDirty: build.dirty,
    buildSourceSha256: build.sourceSha256,
    buildDesignSourceSha256: build.designSourceSha256,
    buildCreatedAt: build.createdAt,
    commit: build.commit,
  };
}

function loadAcceptanceEvidence(target, current) {
  if (!evidenceFile) fail('accept 需要 --evidence "<evidence manifest>"');
  const file = resolveRepoManifest(evidenceFile);
  const root = path.resolve(repoRoot, evidenceRoot || process.env.DESIGN_EVIDENCE_ROOT || defaultEvidenceRoot(repoRoot));
  const ref = {
    manifest: rel(file),
    sha256: sha256EvidenceFile(file),
    targetType: target.targetType,
    targetId: target.targetId,
    surface: target.surface,
    tier: target.tier,
    route: target.route,
    source: target.source,
    query: target.query,
    ...(target.designRef ? { designRef: target.designRef } : {}),
    ...(target.designSha256 ? { designSha256: target.designSha256 } : {}),
  };
  const errors = validateEvidenceReference({ repoRoot, ref, target, current, evidenceRoot: root, checkpointFile: rel(checkpointFile), allowSyntheticFixture: testOnlySyntheticFixture });
  if (errors.length) fail(`evidence 校验失败:\n- ${errors.join('\n- ')}`);
  return ref;
}

function routeExists(route) {
  const pages = readJson(path.join(repoRoot, 'parent/src/pages.json'));
  const routes = new Set((pages.pages || []).map((page) => page.path));
  for (const group of pages.subPackages || pages.subpackages || []) {
    const root = String(group.root || '').replace(/\/$/, '');
    for (const page of group.pages || []) routes.add(root ? `${root}/${page.path}` : page.path);
  }
  return routes.has(route);
}

function validateRouteSource(slug, route, source) {
  if (slug !== '32-unavailable') fail('--route/--source 仅用于 32-unavailable 的真实映射');
  if (!route || !source) fail('32-unavailable 必须同时提供 --route 与 --source');
  if (source !== `parent/src/${route}.vue`) fail('32-unavailable source 必须与 route 对应');
  if (!routeExists(route)) fail(`32-unavailable route 不在 parent/src/pages.json: ${route}`);
  resolveRepoSource(source);
}

async function loadInventory() {
  let inventory;
  try {
    inventory = (await import(pathToFileURL(inventoryFile).href)).default;
  } catch (error) {
    fail(`无法读取 B inventory: ${error.message}`, 2);
  }
  const actual = {
    pages: inventory.pages.length,
    hidden: inventory.hidden.length,
    states: inventory.states.length,
  };
  if (JSON.stringify(actual) !== JSON.stringify(inventory.expected)) {
    fail(`B inventory 数量契约漂移: expected=${JSON.stringify(inventory.expected)} actual=${JSON.stringify(actual)}`);
  }
  return inventory;
}

async function buildEntries() {
  const inventory = await loadInventory();
  const previous = loadLock();
  const routeOverrides = previous?.routeOverrides || {};
  const titleBySlug = new Map();
  const tabBySlug = new Map();
  for (const group of inventory.groups) {
    for (const page of group.pages) {
      titleBySlug.set(page.dir, page.title);
      tabBySlug.set(page.dir, Boolean(page.tab));
    }
  }
  for (const page of inventory.hiddenMeta) {
    titleBySlug.set(page.dir, page.title);
    tabBySlug.set(page.dir, false);
  }

  const pages = inventory.pages.map((slug) => {
    const override = routeOverrides[slug];
    if (override) validateRouteSource(slug, override.route, override.source);
    const route = override?.route ?? ROUTE_BY_SLUG[slug];
    if (route === undefined) fail(`B inventory 页面缺少代码映射: ${slug}`);
    const source = route ? `parent/src/${route}.vue` : null;
    if (source && !fs.existsSync(path.join(repoRoot, source))) fail(`代码页面不存在: ${source}`);
    const hidden = HIDDEN_SLUGS.has(slug);
    const status = hidden ? 'hidden' : 'pending';
    const fingerprint = pageFingerprint(route);
    return {
      slug,
      title: titleBySlug.get(slug) || slug,
      route,
      source,
      tab: tabBySlug.get(slug) || false,
      designState: DESIGN_STATE_BY_SLUG[slug] || null,
      wave: WAVE1_SLUGS.has(slug) ? 1 : WAVE2_SLUGS.has(slug) ? 2 : WAVE3_SLUGS.has(slug) ? 3 : null,
      status,
      designSha: designSha(slug),
      codeSha256: status === 'pending' || hidden ? null : fingerprint.sha256,
      depsSha: status === 'pending' || hidden ? null : fingerprint.depsSha,
      reviewedAt: status === 'carry-over' ? localDate() : null,
      reason: status === 'carry-over' ? '既有 B 风格页面，Phase 0 仅登记基线' : '',
    };
  });

  const hidden = inventory.hidden.map((slug) => {
    const route = ROUTE_BY_SLUG[slug];
    if (route === undefined) fail(`B hidden 页面缺少代码映射: ${slug}`);
    const source = `parent/src/${route}.vue`;
    if (!fs.existsSync(path.join(repoRoot, source))) fail(`hidden 代码页面不存在: ${source}`);
    return {
      slug,
      title: titleBySlug.get(slug) || slug,
      route,
      source,
      tab: false,
      designState: null,
      wave: null,
      status: 'hidden',
      designSha: designSha(slug),
      codeSha256: null,
      depsSha: null,
      reviewedAt: null,
      reason: 'B hidden 页，不进入 Wave 1',
    };
  });

  const bySlug = new Map([...pages, ...hidden].map((page) => [page.slug, page]));
  const states = inventory.states.map((item) => {
    if (typeof item.file !== 'string' || !item.file.trim()) fail(`B 状态缺少 file 映射: ${item.slug}:${item.state}`);
    const page = bySlug.get(item.slug);
    if (!page) fail(`B 状态缺少页面映射: ${item.slug}`);
    const query = item.slug === '21-tasks' ? `fixture=record&state=${item.state}` : `state=${item.state}`;
    return {
      key: `${item.slug}:${item.state}`,
      slug: item.slug,
      state: item.state,
      route: page.route,
      source: page.source,
      query,
      file: item.file,
      status: 'pending',
      designSha: page.designSha,
      reviewedAt: null,
      reason: '',
    };
  });

  return {
    inventory: {
      sha256: evidenceSha256File(inventoryFile),
      expected: inventory.expected,
    },
    pages: Object.fromEntries([...pages, ...hidden].map((page) => [page.slug, page])),
    states: Object.fromEntries(states.map((state) => [state.key, state])),
  };
}

function loadLock() {
  if (!fs.existsSync(lockFile)) return null;
  return readJson(resolveRepoManifest(rel(lockFile), 'DNA lock'));
}

function sortObject(value) {
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)));
}

function commandSync(entries) {
  const previous = loadLock();
  const hashMigration = previous?.hashVersion !== 3;
  const currentSupport = supportFingerprint();
  const currentShared = sharedFingerprint(repoRoot, 'parent');
  const currentToken = tokenFingerprint(repoRoot, 'parent');
  if (hashMigration) {
    const drift = [];
    if (previous?.support?.sha256 && previous.support.sha256 !== currentSupport.sha256) drift.push('support 基线');
    if (previous?.shared?.sha256 && previous.shared.sha256 !== currentShared) drift.push('shared 基线');
    if (previous?.token?.sha256 && previous.token.sha256 !== currentToken) drift.push('token 基线');
    for (const [slug, saved] of Object.entries(previous?.pages || {})) {
      if (!['carry-over', 'accepted'].includes(saved.status)) continue;
      const current = entries.pages[slug];
      const fingerprint = pageFingerprint(current.route);
      if (saved.designSha !== current.designSha) drift.push(`${slug} design`);
      if (saved.codeSha256 !== fingerprint.sha256 || saved.depsSha !== fingerprint.depsSha) drift.push(`${slug} code/deps`);
    }
    for (const [key, saved] of Object.entries(previous?.states || {})) {
      if (saved.status !== 'accepted') continue;
      const current = entries.states[key];
      if (!current || saved.designSha !== current.designSha) drift.push(`${key} design`);
      if (current) {
        const fingerprint = pageFingerprint(current.route);
        if (saved.codeSha256 !== fingerprint.sha256 || saved.depsSha !== fingerprint.depsSha) drift.push(`${key} code/deps`);
      }
    }
    if (drift.length) fail(`hashVersion 迁移检测到已验收基线漂移（${drift.join('、')}），拒绝静默更新；请先重新验收后再迁移`);
  }
  const pages = {};
  for (const [slug, current] of Object.entries(entries.pages)) {
    const saved = previous?.pages?.[slug];
    const designChanged = Boolean(saved && saved.designSha !== current.designSha);
    const reopen = !hashMigration && designChanged && ['carry-over', 'accepted'].includes(saved.status);
    const preserveLegacyWave2 = WAVE2_SLUGS.has(slug) && saved?.wave === 0 &&
      ['carry-over', 'accepted'].includes(saved.status) && !reopen;
    pages[slug] = saved
      ? {
          ...saved,
          title: current.title,
          route: current.route,
          source: current.source,
          tab: current.tab,
          designState: current.designState,
          wave: preserveLegacyWave2 ? saved.wave : current.wave,
          designSha: current.designSha,
          ...(reopen
            ? {
                status: 'pending',
                codeSha256: null,
                depsSha: null,
                reviewedAt: null,
                reason: DESIGN_REOPEN_REASON,
              }
            : {}),
        }
      : current;
    if (reopen) delete pages[slug].evidence;
  }
  const states = {};
  for (const [key, current] of Object.entries(entries.states)) {
    const saved = previous?.states?.[key];
    const designChanged = Boolean(saved && saved.designSha !== current.designSha);
    const reopen = !hashMigration && designChanged && saved.status === 'accepted';
    states[key] = saved
      ? {
          ...saved,
          slug: current.slug,
          state: current.state,
          route: current.route,
          source: current.source,
          query: current.query,
          file: current.file,
          designSha: current.designSha,
          ...(reopen
            ? {
                status: 'pending',
                reviewedAt: null,
                reason: DESIGN_REOPEN_REASON,
              }
            : {}),
        }
      : current;
    if (reopen) delete states[key].evidence;
  }
  const support = previous?.support?.version === 2 ? previous.support : currentSupport;
  const sharedBaseline = previous?.shared?.sha256 ? previous.shared : { sha256: currentShared };
  const tokenBaseline = previous?.token?.sha256 ? previous.token : { sha256: currentToken };
  const lock = {
    version: 1,
    hashVersion: 3,
    baseline: 'B parent-chosen DNA v1',
    inventory: entries.inventory,
    support,
    shared: sharedBaseline,
    token: tokenBaseline,
    ...(previous?.routeOverrides && Object.keys(previous.routeOverrides).length ? { routeOverrides: previous.routeOverrides } : {}),
    pages: sortObject(pages),
    states: sortObject(states),
  };
  writeJson(lockFile, lock);
  console.log(`[parent-dna] 已同步 29 v1 / 4 hidden / 13 states → ${rel(lockFile)}`);
}

function stalePageReasons(current, saved, drift) {
  if (!saved) return ['未登记'];
  const reasons = [];
  if (saved.designSha !== current.designSha) reasons.push('B 设计源变了');
  if (saved.title !== current.title) reasons.push('设计标题变了');
  if (saved.route !== current.route) reasons.push('代码路由映射变了');
  if (saved.source !== current.source) reasons.push('代码源码路径变了');
  if (saved.tab !== current.tab) reasons.push('tabBar 归属变了');
  const legacyWave2 = WAVE2_SLUGS.has(current.slug) && saved.wave === 0 &&
    ['carry-over', 'accepted'].includes(saved.status);
  if (saved.wave !== current.wave && !legacyWave2) reasons.push('Wave 归属变了');
  if (!ALLOWED_PAGE_STATUSES.has(saved.status)) reasons.push(`非法状态: ${saved.status}`);
  if (HIDDEN_SLUGS.has(current.slug) && saved.status !== 'hidden') reasons.push('hidden 页必须保持 hidden');
  if (WAVE1_SLUGS.has(current.slug) && !['pending', 'accepted'].includes(saved.status)) {
    reasons.push('Wave 1 页面只能是 pending 或 accepted');
  }
  if (WAVE2_SLUGS.has(current.slug)) {
    if (!['pending', 'carry-over', 'accepted'].includes(saved.status)) {
      reasons.push('Wave 2 页面只能是 pending、carry-over 或 accepted');
    }
    if (saved.status === 'pending' && saved.wave !== 2) reasons.push('Wave 2 pending 页面必须为 wave 2');
    if (saved.status === 'carry-over' && saved.wave !== 0) reasons.push('legacy carry-over 页面必须为 wave 0');
    if (saved.status === 'accepted' && ![0, 2].includes(saved.wave)) {
      reasons.push('Wave 2 accepted 页面必须是 legacy wave 0 或 wave 2');
    }
  } else if (WAVE3_SLUGS.has(current.slug)) {
    if (!['pending', 'accepted'].includes(saved.status)) {
      reasons.push('Wave 3 页面只能是 pending 或 accepted');
    }
    if (saved.status === 'pending' && saved.wave !== 3) reasons.push('Wave 3 pending 页面必须为 wave 3');
    if (saved.status === 'accepted' && saved.wave !== 3) reasons.push('Wave 3 accepted 页面必须为 wave 3');
  } else if (CARRY_OVER_SLUGS.has(current.slug) && !['carry-over', 'accepted'].includes(saved.status)) {
    const reopenedForDesign = saved.status === 'pending' && saved.reason === DESIGN_REOPEN_REASON;
    if (!reopenedForDesign) reasons.push('carry-over 页面不能降级为 pending');
  }
  if (['carry-over', 'accepted'].includes(saved.status)) {
    const fingerprint = pageFingerprint(current.route);
    if (!saved.reviewedAt) reasons.push('缺少复核日期');
    if (!saved.reason) reasons.push('缺少复核理由');
    if (saved.status === 'accepted' && !saved.route) reasons.push(`${current.slug}: accepted 页面缺少真实 route`);
    if (saved.status === 'accepted' && !saved.source) reasons.push(`${current.slug}: accepted 页面缺少真实 source`);
    if (saved.status === 'accepted' && !saved.codeSha256) reasons.push(`${current.slug}: accepted 页面缺少 code 指纹`);
    if (saved.status === 'accepted' && !saved.depsSha) reasons.push(`${current.slug}: accepted 页面缺少 deps 指纹`);
    if (saved.codeSha256 !== fingerprint.sha256) (drift && /^[a-f0-9]{64}$/.test(saved.codeSha256) ? drift : reasons).push('页面源码变了');
    if (saved.depsSha !== fingerprint.depsSha) (drift && /^[a-f0-9]{64}$/.test(saved.depsSha) ? drift : reasons).push('页面依赖变了');
  }
  return reasons;
}

function acceptedStateErrors(current, saved) {
  if (saved?.status !== 'accepted') return [];
  const errors = [];
  if (!saved.reviewedAt || !saved.reason) errors.push('缺少复核日期或理由');
  if (!saved.evidence || saved.evidence.targetType !== 'state' || saved.evidence.targetId !== current.key || !saved.evidence.manifest || !saved.evidence.sha256) {
    errors.push('缺少完整 state evidence 绑定');
  }
  const fingerprint = pageFingerprint(current.route);
  if (!saved.codeSha256) errors.push('缺少 code 指纹');
  if (!saved.depsSha) errors.push('缺少 deps 指纹');
  if (saved.codeSha256 !== fingerprint.sha256) errors.push('code 指纹与当前源码不匹配');
  if (saved.depsSha !== fingerprint.depsSha) errors.push('deps 指纹与当前依赖不匹配');
  if (errors.length) return errors;
  try {
    const target = {
      targetType: 'state',
      targetId: current.key,
      surface: 'parent',
      tier: 'v1',
      route: current.route,
      source: current.source,
      query: current.query,
      designRef: rel(path.join(chosenRoot, current.slug)),
      designSha256: current.designSha,
    };
    const currentFingerprints = pageEvidenceFingerprints(current.route, { targetId: current.key, designSha256: current.designSha, allowSyntheticFixture: testOnlySyntheticFixture });
    for (const field of ['supportSha256', 'sharedSha256', 'tokenSha256']) {
      if (saved[field] !== currentFingerprints[field]) errors.push(`${field} 与当前基线不匹配`);
    }
    const root = path.resolve(repoRoot, evidenceRoot || process.env.DESIGN_EVIDENCE_ROOT || defaultEvidenceRoot(repoRoot));
    errors.push(...validateEvidenceReference({ repoRoot, ref: saved.evidence, target, current: currentFingerprints, evidenceRoot: root, checkpointFile: rel(checkpointFile), allowSyntheticFixture: testOnlySyntheticFixture }));
  } catch (error) {
    errors.push(`evidence 校验无法运行: ${error.message}`);
  }
  return errors;
}

function reopenedState(saved, current, reason, baselines) {
  const fingerprint = pageFingerprint(current.route);
  const reopened = {
    ...saved,
    ...current,
    status: 'pending',
    codeSha256: fingerprint.sha256,
    depsSha: fingerprint.depsSha,
    supportSha256: baselines.support.sha256,
    sharedSha256: baselines.shared,
    tokenSha256: baselines.token,
    reviewedAt: null,
    reason,
  };
  delete reopened.evidence;
  return reopened;
}

function reopenPages(lock, entries, targets, reason) {
  if (!reason.trim()) throw new Error('reopen 需要 --reason');
  if (reason.length > 200) throw new Error('--reason 最多 200 字');
  const selected = Object.values(entries.pages).filter((page) => targets.includes(page.slug) || targets.includes(page.route));
  const unknown = targets.filter((target) => !selected.some((page) => target === page.slug || target === page.route));
  if (unknown.length) throw new Error(`未知 reopen 目标: ${unknown.join('、')}`);
  if (!selected.length) throw new Error('用法: design:parent-dna:reopen -- <slug|route> --reason "..."');
  for (const page of selected) {
    if (HIDDEN_SLUGS.has(page.slug)) throw new Error(`hidden 页不能 reopen: ${page.slug}`);
    if (!page.route) throw new Error(`${page.slug}: pending 页面必须有真实 route`);
    const fingerprint = pageFingerprint(page.route);
    const reopened = {
      ...lock.pages[page.slug],
      ...page,
      status: 'pending',
      codeSha256: fingerprint.sha256,
      depsSha: fingerprint.depsSha,
      supportSha256: supportFingerprint().sha256,
      sharedSha256: sharedFingerprint(repoRoot, 'parent'),
      tokenSha256: tokenFingerprint(repoRoot, 'parent'),
      reviewedAt: null,
      reason,
    };
    const invalid = stalePageReasons(page, reopened);
    if (invalid.length) {
      throw new Error(`${page.slug}: reopen 会写出 check 不接受的锁（${invalid.join('；')}）`);
    }
    lock.pages[page.slug] = reopened;
    delete lock.pages[page.slug].evidence;
  }
  return selected;
}

function commandReopen(entries) {
  if (!reason) fail('reopen 需要 --reason "<实现 commit / 变更单 / 差异原因>"');
  if (reason.length > 200) fail('--reason 最多 200 字');
  if (reopenAffected && !shared) fail('--reopen-affected 只能与 --shared 一起使用');
  const savedLock = loadLock();
  if (!savedLock) fail('缺少 parent-dna.lock.json → 先运行 design:parent-dna:sync');
  const lock = structuredClone(savedLock);
  const support = supportFingerprint();
  const sharedHash = sharedFingerprint(repoRoot, 'parent');
  const tokenHash = tokenFingerprint(repoRoot, 'parent');
  const baselines = { support, shared: sharedHash, token: tokenHash };
  const driftChanged = lock.support?.sha256 !== support.sha256 || lock.shared?.sha256 !== sharedHash || lock.token?.sha256 !== tokenHash;
  const acceptedPages = Object.values(lock.pages || {}).filter((page) => page.status === 'accepted');
  const acceptedStates = Object.entries(lock.states || {}).filter(([, state]) => state.status === 'accepted');
  const targeted = new Set(positional);
  const pageTargeted = (page) => targeted.has(page.slug) || targeted.has(page.route);
  const allAcceptedTargeted = acceptedPages.every(pageTargeted) && acceptedStates.every(([key]) => targeted.has(key));

  if (driftChanged && !shared && !allAcceptedTargeted) {
    fail('DNA 底座/共享组件/主题 token 已变化；只 reopen 部分目标会绕过其他 accepted 页面/状态的重新验收。\n' +
      '  请显式运行 design:parent-dna:reopen -- --shared --reopen-affected --reason "..."，或重开全部受影响 accepted 页面/状态。');
  }
  if (shared && (acceptedPages.length || acceptedStates.length) && !reopenAffected) {
    fail('--shared 会影响已 accepted 页面/状态；必须同时显式 --reopen-affected。');
  }

  const pageTargets = positional.filter((target) => !entries.states[target]);
  const stateTargets = positional.filter((target) => entries.states[target]);
  if (shared && reopenAffected) {
    pageTargets.push(...acceptedPages.map((page) => page.slug));
    stateTargets.push(...acceptedStates.map(([key]) => key));
  }
  const uniquePageTargets = [...new Set(pageTargets)];
  const uniqueStateTargets = [...new Set(stateTargets)];
  if (!uniquePageTargets.length && !uniqueStateTargets.length) {
    fail('用法: design:parent-dna:reopen -- <slug|route|slug:state> [--shared --reopen-affected] --reason "..."');
  }

  let selectedPages = [];
  try {
    if (uniquePageTargets.length) selectedPages = reopenPages(lock, entries, uniquePageTargets, reason);
  } catch (error) {
    fail(error.message);
  }
  for (const key of uniqueStateTargets) {
    lock.states[key] = reopenedState(lock.states[key], entries.states[key], reason, baselines);
  }
  // 显式重开全部 accepted 目标时，共享漂移的影响面已被完整覆盖，可以同步全局基线。
  if (shared || (driftChanged && allAcceptedTargeted)) {
    lock.support = support;
    lock.shared = { sha256: sharedHash };
    lock.token = { sha256: tokenHash };
  }
  lock.pages = sortObject(lock.pages);
  lock.states = sortObject(lock.states);
  writeJson(lockFile, lock);
  console.log(`[parent-dna] 已将 ${selectedPages.length + uniqueStateTargets.length} 个页面/状态标记为 pending，理由：${reason}`);
  for (const page of selectedPages) console.log(`  - ${page.slug}`);
  for (const key of uniqueStateTargets) console.log(`  - ${key}`);
}

export function commandCheck(entries, review) {
  const lock = loadLock();
  if (!lock) fail('缺少 parent-dna.lock.json → 运行 npm run design:parent-dna:sync');
  const errors = [];
  if (lock.version !== 1) errors.push(`lock version 不支持: ${lock.version}`);
  if (lock.hashVersion !== 3) errors.push('lock hashVersion 不支持 → 运行 design:parent-dna:sync 迁移 canonical hash');
  if (lock.baseline !== 'B parent-chosen DNA v1') errors.push('lock baseline 不是 B parent-chosen DNA v1');
  if (lock.inventory?.sha256 !== entries.inventory.sha256) errors.push('B inventory 变了 → 运行 design:parent-dna:sync');
  if (JSON.stringify(lock.inventory?.expected) !== JSON.stringify(entries.inventory.expected)) {
    errors.push('B inventory 数量契约变了 → 运行 design:parent-dna:sync');
  }

  const expectedPages = Object.keys(entries.pages).sort();
  const savedPages = Object.keys(lock.pages || {}).sort();
  if (JSON.stringify(expectedPages) !== JSON.stringify(savedPages)) {
    errors.push('页面清单不一致 → 运行 design:parent-dna:sync');
  }
  for (const [slug, current] of Object.entries(entries.pages)) {
    const saved = lock.pages?.[slug];
    const drift = [];
    const reasons = stalePageReasons(current, saved, review && drift);
    if (drift.length) review.warn('parent/' + slug, drift.join('、'));
    if (review && saved?.status === 'accepted') review.evidence('parent', 'page', slug, saved, current, lock);
    if (reasons.length) errors.push(`${slug}: ${reasons.join('；')}`);
  }

  const expectedStates = Object.keys(entries.states).sort();
  const savedStates = Object.keys(lock.states || {}).sort();
  if (JSON.stringify(expectedStates) !== JSON.stringify(savedStates)) {
    errors.push('13 个契约状态清单不一致 → 运行 design:parent-dna:sync');
  }
  for (const [key, current] of Object.entries(entries.states)) {
    const saved = lock.states?.[key];
    if (!saved) continue;
    if (saved.designSha !== current.designSha) errors.push(`${key}: B 设计源变了`);
    if (saved.route !== current.route || saved.source !== current.source || saved.query !== current.query || saved.file !== current.file) {
      errors.push(`${key}: 状态映射变了`);
    }
    if (!ALLOWED_STATE_STATUSES.has(saved.status)) errors.push(`${key}: 非法状态 ${saved.status}`);
    if (review && saved.status === 'accepted') {
      review.evidence('parent', 'state', key, saved, current, lock);
    } else {
      for (const reason of acceptedStateErrors(current, saved)) errors.push(`${key}: accepted ${reason}`);
    }
  }

  const support = supportFingerprint();
  const shared = sharedFingerprint(repoRoot, 'parent');
  const token = tokenFingerprint(repoRoot, 'parent');
  if (lock.support?.sha256 !== support.sha256) {
    errors.push('DNA 底座/图标/tabBar 变了 → 运行 design:parent-dna:accept -- --shared --reopen-affected --reason "..."');
  }
  if (lock.shared?.sha256 !== shared) {
    if (review && /^[a-f0-9]{64}$/.test(lock.shared?.sha256)) review.warn('parent/*', '共享组件变化，复核全端');
    else errors.push('共享组件/shared-ui 变了 → 运行 design:parent-dna:accept -- --shared --reopen-affected --reason "..."');
  }
  if (lock.token?.sha256 !== token) {
    errors.push('主题/token 产物变了 → 运行 design:parent-dna:accept -- --shared --reopen-affected --reason "..."');
  }

  if (errors.length) {
    fail(`检查失败:\n- ${errors.join('\n- ')}`);
  }
  const counts = Object.values(lock.pages).reduce((acc, page) => {
    acc[page.status] = (acc[page.status] || 0) + 1;
    return acc;
  }, {});
  console.log(review ? "[parent-dna] 历史绑定与页面映射检查通过" : `[parent-dna] 通过：29 v1 / 4 hidden / 13 states；pending=${counts.pending || 0} carry-over=${counts['carry-over'] || 0} accepted=${counts.accepted || 0} hidden=${counts.hidden || 0}`);
}

function commandAccept(entries) {
  if (!reason) fail('accept 需要 --reason "<实现 commit / 变更单 / 差异原因>"');
  if (reason.length > 200) fail('--reason 最多 200 字');
  if (reopenAffected && !shared) fail('--reopen-affected 只能与 --shared 一起使用');
  const lock = loadLock();
  if (!lock) fail('缺少 parent-dna.lock.json → 先运行 design:parent-dna:sync');
  const reopeningShared = shared && reopenAffected;
  const reacceptStates = new Set(positional.filter((target) => entries.states[target]));
  const incompleteAcceptedStates = reopeningShared ? [] : Object.entries(entries.states).flatMap(([key, current]) => {
    if (reacceptStates.has(key)) return [];
    const saved = lock.states?.[key];
    return acceptedStateErrors(current, saved).map((error) => `${key}: ${error}`);
  });
  if (incompleteAcceptedStates.length) fail(`已 accepted state 证据不完整，拒绝继续 accept:\n- ${incompleteAcceptedStates.join('\n- ')}`);
  const support = supportFingerprint();
  const sharedHash = sharedFingerprint(repoRoot, 'parent');
  const tokenHash = tokenFingerprint(repoRoot, 'parent');
  const driftChanged = lock.support?.sha256 !== support.sha256 || lock.shared?.sha256 !== sharedHash || lock.token?.sha256 !== tokenHash;
  const acceptedPages = Object.values(lock.pages || {}).filter((page) => page.status === 'accepted');
  const acceptedStates = Object.values(lock.states || {}).filter((state) => state.status === 'accepted');

  if (shared) {
    if ((acceptedPages.length || acceptedStates.length) && !reopenAffected) {
      const affected = [...acceptedPages.map((page) => page.slug), ...acceptedStates.map((state) => state.key)];
      fail(`--shared 会影响已 accepted 目标（${affected.join('、')}）；必须显式 --reopen-affected 重新验收`);
    }
    if (reopenAffected) {
      for (const page of acceptedPages) {
        Object.assign(page, {
          status: 'pending',
          codeSha256: null,
          depsSha: null,
          supportSha256: null,
          sharedSha256: null,
          tokenSha256: null,
          reviewedAt: null,
          reason: '共享底座变化，需重新验收',
        });
        delete page.evidence;
      }
      for (const state of acceptedStates) {
        Object.assign(state, {
          status: 'pending',
          supportSha256: null,
          sharedSha256: null,
          tokenSha256: null,
          reviewedAt: null,
          reason: '共享底座变化，需重新验收',
        });
        delete state.evidence;
      }
    }
    lock.support = support;
    lock.shared = { sha256: sharedHash };
    lock.token = { sha256: tokenHash };
  } else if (driftChanged) {
    fail('DNA 底座/共享组件/主题 token 已变化；先运行 design:parent-dna:accept -- --shared --reopen-affected --reason "..."');
  }

  if (!positional.length && !shared) fail('用法: design:parent-dna:accept -- <slug|route|slug:state> [--shared] [--reopen-affected] --evidence "..." --reason "..."');

  let accepted = 0;
  for (const target of positional) {
    const pageEntry = Object.values(entries.pages).find((page) => page.slug === target || page.route === target);
    if (pageEntry) {
      if (HIDDEN_SLUGS.has(pageEntry.slug)) fail(`hidden 页不能 accept: ${pageEntry.slug}`);
      let acceptEntry = pageEntry;
      if (routeOverride || sourceOverride) {
        validateRouteSource(pageEntry.slug, routeOverride, sourceOverride);
        acceptEntry = { ...pageEntry, route: routeOverride, source: sourceOverride };
        lock.routeOverrides = lock.routeOverrides || {};
        lock.routeOverrides[pageEntry.slug] = { route: routeOverride, source: sourceOverride };
      }
      if (!acceptEntry.route || !acceptEntry.source) fail(`${pageEntry.slug}: accepted 页面必须有真实 route/source`);
      if (!evidenceFile) fail('accept 需要 --evidence "<evidence manifest>"');
      resolveRepoManifest(evidenceFile);
      const current = {
        ...pageEvidenceFingerprints(acceptEntry.route, { targetId: acceptEntry.slug, designSha256: acceptEntry.designSha, allowSyntheticFixture: testOnlySyntheticFixture }),
        designChangedAt: latestGitTimestamp(repoRoot, [path.join(chosenRoot, acceptEntry.slug), ...B_SHARED_FILES], { allowSyntheticFixture: testOnlySyntheticFixture }),
      };
      const evidenceRef = loadAcceptanceEvidence({
        targetType: 'page',
        targetId: acceptEntry.slug,
        surface: 'parent',
        tier: 'v1',
        route: acceptEntry.route,
        source: acceptEntry.source,
        query: null,
        designRef: `${rel(path.join(chosenRoot, acceptEntry.slug))}`,
        designSha256: acceptEntry.designSha,
      }, current);
      lock.pages[acceptEntry.slug] = {
        ...lock.pages[acceptEntry.slug],
        ...acceptEntry,
        status: 'accepted',
        codeSha256: current.codeSha256,
        depsSha: current.depsSha,
        supportSha256: current.supportSha256,
        sharedSha256: current.sharedSha256,
        tokenSha256: current.tokenSha256,
        reviewedAt: localDate(),
        reason,
        evidence: evidenceRef,
      };
      accepted += 1;
      continue;
    }
    const stateEntry = Object.values(entries.states).find((state) => state.key === target);
    if (stateEntry) {
      const source = `parent/src/${stateEntry.route}.vue`;
      if (!evidenceFile) fail('accept 需要 --evidence "<evidence manifest>"');
      resolveRepoManifest(evidenceFile);
      const current = {
        ...pageEvidenceFingerprints(stateEntry.route, { targetId: stateEntry.key, designSha256: stateEntry.designSha, allowSyntheticFixture: testOnlySyntheticFixture }),
        designChangedAt: latestGitTimestamp(repoRoot, [path.join(chosenRoot, stateEntry.slug), ...B_SHARED_FILES], { allowSyntheticFixture: testOnlySyntheticFixture }),
      };
      const evidenceRef = loadAcceptanceEvidence({
        targetType: 'state',
        targetId: stateEntry.key,
        surface: 'parent',
        tier: 'v1',
        route: stateEntry.route,
        source,
        query: stateEntry.query,
        designRef: `${rel(path.join(chosenRoot, stateEntry.slug))}`,
        designSha256: stateEntry.designSha,
      }, current);
      lock.states[stateEntry.key] = {
        ...lock.states[stateEntry.key],
        ...stateEntry,
        source,
        status: 'accepted',
        codeSha256: current.codeSha256,
        depsSha: current.depsSha,
        supportSha256: current.supportSha256,
        sharedSha256: current.sharedSha256,
        tokenSha256: current.tokenSha256,
        reviewedAt: localDate(),
        reason,
        evidence: evidenceRef,
      };
      accepted += 1;
      continue;
    }
    fail(`未知 accept 目标: ${target}`);
  }
  lock.pages = sortObject(lock.pages);
  lock.states = sortObject(lock.states);
  writeJson(lockFile, lock);
  console.log(`[parent-dna] 已登记 ${accepted} 个页面/状态${shared ? '，并更新 DNA 底座指纹' : ''}；理由：${reason}`);
}

async function main() {
  if (command === '--help' || command === 'help') {
    console.log('用法: node scripts/parent-dna-sync.mjs <sync|check|accept|reopen> [--shared] [--reopen-affected] [--evidence "<manifest>"] [--evidence-root "<dir>"] [--route "<route>"] [--source "<source>"] [--reason "..."] [slug|route|slug:state]');
    return;
  }
  if (!['sync', 'check', 'accept', 'reopen'].includes(command)) fail(`未知命令: ${command}`, 2);
  const entries = await buildEntries();
  if (command === 'sync') commandSync(entries);
  else if (command === 'check') commandCheck(entries);
  else if (command === 'reopen') commandReopen(entries);
  else commandAccept(entries);
}

const invokedDirectly = process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (invokedDirectly) {
  main().catch((error) => fail(error.message, 2));
}

export {
  ROUTE_BY_SLUG,
  WAVE1_SLUGS,
  WAVE2_SLUGS,
  WAVE3_SLUGS,
  CARRY_OVER_SLUGS,
  HIDDEN_SLUGS,
  loadInventory,
  buildEntries,
  loadLock,
  supportFingerprint,
  pageFingerprint,
  pageEvidenceFingerprints,
  guardEvidenceFingerprints,
  validateRouteSource,
  stalePageReasons,
  reopenPages,
};
