// Resolve and parse the page's declared design reference.
//
// Precedence: page meta (`<meta name="design-ref">`) → batch README declaration
// → unresolved. The repo-root DESIGN.md is never a fallback: it describes the
// orange platform system, not the frozen DNA that these prototypes follow.
import fs from 'node:fs';
import path from 'node:path';

const DESIGN_META = /<meta\s+[^>]*name=["']design-ref["'][^>]*content=["']([^"']+)["'][^>]*>/i;
const README_REF = /(docs\/design-dna\/[^`)\s]+\/DESIGN\.md)/;

const FONT_KEYWORDS = /字号|字体|衬线|正文|标题|overline|caption|meta|说明|导语|小节标题|标签|overlay/i;
const SIZE_EXCLUDE = /(圆角|半径|高|宽|内边距|间距|padding|margin|gap|描边|字距|行高|最大宽|top|left|right|bottom|inset|radius|size|height|width)\s*[:：]?\s*$/i;
const SCALE_LINE = /尺寸阶梯|完整刻度|字号阶梯/;
const FONT_LEXICON = [
  'Instrument Serif',
  'Geist',
  'Gochi Hand',
  'Noto Serif SC',
  'Noto Sans SC',
  'Inter',
  'PingFang SC',
  'Microsoft YaHei',
  'Songti SC',
  'STSong',
  'SimSun',
  'Georgia',
];

function batchRootFor(pageDir) {
  return path.resolve(pageDir, '..', '..');
}

function repoRootFor(start) {
  let dir = path.resolve(start);
  for (let i = 0; i < 8; i += 1) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function readIf(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function resolveCandidate(raw, bases) {
  if (path.isAbsolute(raw)) return fs.existsSync(raw) ? raw : path.normalize(raw);
  for (const base of bases) {
    if (!base) continue;
    const candidate = path.resolve(base, raw);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

export function resolveDesignRef(pageDir) {
  const dir = /\.html?$/i.test(pageDir) ? path.dirname(pageDir) : path.resolve(pageDir);
  const batchRoot = batchRootFor(dir);
  const repoRoot = repoRootFor(dir);
  const bases = [batchRoot, dir, repoRoot];

  const html = readIf(path.join(dir, 'index.html'));
  if (html) {
    const meta = html.match(DESIGN_META);
    if (meta) {
      const resolved = resolveCandidate(meta[1].trim(), bases);
      if (resolved) return { path: resolved, source: 'page-meta', declaration: meta[1].trim() };
    }
  }

  const readme = readIf(path.join(batchRoot, 'README.md'));
  if (readme) {
    const ref = readme.match(README_REF);
    if (ref) {
      const resolved = resolveCandidate(ref[1], [batchRoot, repoRoot]);
      if (resolved) return { path: resolved, source: 'batch-readme', declaration: ref[1] };
    }
  }

  return { path: null, source: 'unresolved', declaration: null };
}

function addNumeric(list, value) {
  const number = Number(value);
  if (Number.isFinite(number) && number > 0 && !list.includes(number)) list.push(number);
}

function parseFrontmatter(text, design, lines) {
  if (!text.startsWith('---')) return;
  const end = text.indexOf('\n---', 3);
  if (end < 0) return;
  let section = null;
  const body = text.slice(3, end).split(/\r?\n/);
  for (let i = 0; i < body.length; i += 1) {
    const line = body[i];
    const top = line.match(/^([A-Za-z0-9_-]+):\s*$/);
    if (top) {
      section = top[1].toLowerCase();
      continue;
    }
    const hex = line.match(/(#[0-9A-Fa-f]{6}|#[0-9A-Fa-f]{3})\b/);
    if (hex) {
      const value = hex[1].toLowerCase();
      if (!design.colors.includes(value)) design.colors.push(value);
      lines.push({ kind: 'color', value, line: i + 2, source: 'frontmatter' });
    }
    const size = line.match(/fontSize:\s*"?([\d.]+)px"?/);
    if (size) {
      addNumeric(design.fontSizes, size[1]);
      lines.push({ kind: 'font-size', value: Number(size[1]), line: i + 2, source: 'frontmatter' });
    }
    const family = line.match(/fontFamily:\s*"([^"]+)"/);
    if (family) {
      for (const part of family[1].split(',')) {
        const name = part.trim().replace(/^["']|["']$/g, '');
        if (name && !design.fonts.includes(name)) design.fonts.push(name);
      }
      lines.push({ kind: 'font', value: family[1], line: i + 2, source: 'frontmatter' });
    }
    if (section === 'rounded') {
      const radius = line.match(/^\s+[A-Za-z0-9_-]+:\s*"?([\d.]+)(?:px)?"?/);
      if (radius) {
        addNumeric(design.radii, radius[1]);
        lines.push({ kind: 'radius', value: Number(radius[1]), line: i + 2, source: 'frontmatter' });
      }
    }
  }
}

export function parseDesignDoc(file) {
  const text = fs.readFileSync(file, 'utf8');
  const design = { colors: [], fonts: [], fontSizes: [], radii: [], sources: [] };
  parseFrontmatter(text, design, design.sources);

  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const lineNo = i + 1;

    for (const match of line.matchAll(/#[0-9A-Fa-f]{6}\b|#[0-9A-Fa-f]{3}\b/g)) {
      const value = match[0].toLowerCase();
      if (!design.colors.includes(value)) design.colors.push(value);
      design.sources.push({ kind: 'color', value, line: lineNo, source: 'body' });
    }

    if (SCALE_LINE.test(line)) {
      for (const match of line.matchAll(/(?<![\d.])(\d{2}(?:\.\d+)?)(?![\d.])/g)) {
        const value = Number(match[1]);
        if (value >= 8 && value <= 96) {
          addNumeric(design.fontSizes, value);
          design.sources.push({ kind: 'font-size', value, line: lineNo, source: 'scale-line' });
        }
      }
    }

    if (FONT_KEYWORDS.test(line)) {
      for (const match of line.matchAll(/(\d+(?:\.\d+)?)px/g)) {
        const left = line.slice(0, match.index).slice(-14);
        if (SIZE_EXCLUDE.test(left)) continue;
        const value = Number(match[1]);
        if (value >= 8 && value <= 96) {
          addNumeric(design.fontSizes, value);
          design.sources.push({ kind: 'font-size', value, line: lineNo, source: 'body' });
        }
      }
    }

    for (const match of line.matchAll(/(\d+(?:\.\d+)?)px\s*的?圆角|(?:上)?圆角\s*(\d+(?:\.\d+)?)px/g)) {
      const value = Number(match[1] || match[2]);
      addNumeric(design.radii, value);
      design.sources.push({ kind: 'radius', value, line: lineNo, source: 'body' });
    }

    for (const font of FONT_LEXICON) {
      if (line.includes(font) && !design.fonts.includes(font)) {
        design.fonts.push(font);
        design.sources.push({ kind: 'font', value: font, line: lineNo, source: 'body' });
      }
    }
    for (const match of line.matchAll(/\*\*([A-Z][A-Za-z0-9 ]{1,30})\*\*\s*（或同类/g)) {
      const font = match[1].trim();
      if (!design.fonts.includes(font)) {
        design.fonts.push(font);
        design.sources.push({ kind: 'font', value: font, line: lineNo, source: 'body' });
      }
    }
  }

  design.fontSizes.sort((a, b) => a - b);
  design.radii.sort((a, b) => a - b);
  design.path = path.resolve(file);
  return design;
}

function rgbToHex(parts) {
  return `#${parts.slice(0, 3).map((n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('')}`;
}

// The batch's shared stylesheet implements the DNA and adds derived tokens
// (canvas, pill radius, caption size). Those are part of the frozen system, so
// they extend the reference; page-local declarations do not.
export function collectSharedDesign(pageDir) {
  const dir = /\.html?$/i.test(pageDir) ? path.dirname(pageDir) : path.resolve(pageDir);
  const sharedDir = path.join(batchRootFor(dir), '_shared');
  const collected = { colors: [], fontSizes: [], radii: [] };
  if (!fs.existsSync(sharedDir)) return collected;
  const files = fs.readdirSync(sharedDir).filter((entry) => entry.endsWith('.css')).sort();
  for (const fileName of files) {
    const text = readIf(path.join(sharedDir, fileName)) || '';
    for (const line of text.split(/\r?\n/)) {
      const declaration = line.match(/^\s*(--[A-Za-z0-9_-]+)\s*:\s*([^;]+);/);
      if (!declaration) continue;
      const token = declaration[1].toLowerCase();
      const value = declaration[2];
      for (const match of value.matchAll(/#[0-9A-Fa-f]{6}\b|#[0-9A-Fa-f]{3}\b/g)) {
        const hex = match[0].toLowerCase();
        if (!collected.colors.includes(hex)) collected.colors.push(hex);
      }
      for (const match of value.matchAll(/rgba?\(\s*([^)]+)\)/g)) {
        const parts = match[1].split(/[,\s/]+/).filter(Boolean).map(Number);
        if (parts.length < 3 || !parts.slice(0, 3).every(Number.isFinite)) continue;
        const hex = rgbToHex(parts);
        if (!collected.colors.includes(hex)) collected.colors.push(hex);
      }
      if (/^--r-|radius/.test(token)) {
        for (const match of value.matchAll(/(\d+(?:\.\d+)?)px/g)) addNumeric(collected.radii, match[1]);
      }
      if (/^--t-|font-size/.test(token)) {
        for (const match of value.matchAll(/(\d+(?:\.\d+)?)px/g)) addNumeric(collected.fontSizes, match[1]);
      }
    }
  }
  collected.fontSizes.sort((a, b) => a - b);
  collected.radii.sort((a, b) => a - b);
  return collected;
}

export function mergeDesign(design, overrides = {}) {
  const merged = {
    path: design.path,
    colors: [...new Set([...(design.colors || []), ...((overrides.colors || []).map((c) => c.toLowerCase()))])],
    fonts: [...new Set([...(design.fonts || []), ...(overrides.fonts || [])])],
    fontSizes: [...new Set([...(design.fontSizes || []), ...(overrides.fontSizes || [])])].sort((a, b) => a - b),
    radii: [...new Set([...(design.radii || []), ...(overrides.radii || [])])].sort((a, b) => a - b),
    ignoreSelectors: overrides.ignoreSelectors || ['.mp-app'],
    sources: design.sources || [],
    overrides,
  };
  return merged;
}

export function loadPageDesign(pageDir, overrides = {}) {
  const resolved = resolveDesignRef(pageDir);
  if (!resolved.path) return { resolved, design: null };
  const design = parseDesignDoc(resolved.path);
  const shared = collectSharedDesign(pageDir);
  return { resolved, design: mergeDesign(design, { ...shared, ...overrides }) };
}
