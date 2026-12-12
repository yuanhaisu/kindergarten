import fs from 'node:fs';
import path from 'node:path';

const SOURCE_EXTENSIONS = new Set(['.html', '.css', '.js', '.mjs', '.svg']);
const ASSET_PATH = /(["'`])((?:\.{1,2}\/|[A-Za-z0-9_.-]+\/)[^"'`\n]+\.(?:svg|png|jpe?g|webp|gif|woff2?|css|js|mjs|html))(?:\?[^"'`]*)?\1/gi;

export function localDependencyRefs(file, content) {
  const text = content.toString('utf8');
  const extension = path.extname(file).toLowerCase();
  const refs = [];
  const patterns = extension === '.html' || extension === '.svg'
    ? [
        /<(?:link|script|img|source|use|image)\b[^>]*?\b(?:href|src)=["']([^"']+)["'][^>]*>/gi,
        /\bdata-(?:share-image|src|image|cover|poster|asset)=["']([^"']+)["']/gi,
      ]
    : extension === '.css'
      ? [/url\(\s*["']?([^"')]+)["']?\s*\)/gi, /@import\s+["']([^"']+)["']/gi]
      : [
          /(?:import|export)\s+(?:[^;'"]*?\s+from\s+)?['"]([^'"]+)['"]/g,
          /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
          /\bnew\s+URL\s*\(\s*['"]([^'"]+)['"]\s*,/g,
          ASSET_PATH,
        ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) refs.push(match[1] || match[2]);
  }
  return refs.filter((ref) => {
    const clean = String(ref || '').split(/[?#]/)[0];
    return clean && !clean.endsWith('/') && /\.(?:html|css|js|mjs|svg|png|jpe?g|webp|gif|woff2?)$/i.test(clean);
  });
}

export function collectDesignSources({ repoRoot, designRoot, entryFile }) {
  const visited = new Set();
  const realRepoRoot = fs.realpathSync(repoRoot);
  const realDesignRoot = fs.realpathSync(designRoot);
  const visit = (file) => {
    const full = path.resolve(file);
    if (!fs.existsSync(full)) throw new Error(`设计依赖不存在: ${full}`);
    const real = fs.realpathSync(full);
    const repoRelative = path.relative(realRepoRoot, real);
    const designRelative = path.relative(realDesignRoot, real);
    if (repoRelative.startsWith('..') || path.isAbsolute(repoRelative)) throw new Error(`设计依赖逃逸 repo: ${full}`);
    if (designRelative.startsWith('..') || path.isAbsolute(designRelative)) throw new Error(`设计依赖逃逸 design root: ${full}`);
    if (visited.has(real)) return;
    visited.add(real);
    if (!SOURCE_EXTENSIONS.has(path.extname(real).toLowerCase())) return;
    for (const ref of localDependencyRefs(real, fs.readFileSync(real))) {
      if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#|\/)/i.test(ref)) continue;
      const clean = ref.split(/[?#]/)[0];
      if (!clean) continue;
      visit(path.resolve(path.dirname(real), decodeURIComponent(clean)));
    }
  };
  visit(entryFile);
  return [...visited].sort();
}
