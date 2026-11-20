// Design-reference resolution and parsing: the harness must follow the page's
// declared DNA document, never the repo-root DESIGN.md, and must understand the
// complete type scale (frontmatter plus body scale lines).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseDesignDoc, resolveDesignRef, loadPageDesign } from './design-ref.mjs';

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `dna-ref-${prefix}-`));
}

const DESIGN_MD = `---
name: Test DNA
colors:
  pine: "#173220"
  bone: "#ECE6D7"
rounded:
  card: "18px"
  pill: "999px"
typography:
  body:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "14px"
  label:
    fontFamily: "Instrument Serif"
    fontSize: "11px"
---

## Rules

- 标题：**Instrument Serif**（或同类高对比衬线），正文 **Geist**。
- 尺寸阶梯：80 / 56 / 36 / 20 / 16 / 14 / 12。
- 完整刻度：\`xs 11\` / \`sm 12\` / \`base 13\` / \`md 14\` / \`lg 15\` / \`xl 16\` / \`2xl 18\` / \`3xl 20\`（px）。
- 卡片：白底、20px 圆角；底部抽屉上圆角 24px。overlay 10.5px。
`;

test('parseDesignDoc merges frontmatter with body scale and radius prose', () => {
  const dir = tempDir('parse');
  const file = path.join(dir, 'DESIGN.md');
  fs.writeFileSync(file, DESIGN_MD);
  const design = parseDesignDoc(file);
  assert.ok(design.colors.includes('#173220'));
  assert.ok(design.colors.includes('#ece6d7'));
  assert.ok(design.fonts.some((f) => /^geist$/i.test(f)), `fonts: ${design.fonts}`);
  assert.ok(design.fonts.some((f) => /^instrument serif$/i.test(f)), `fonts: ${design.fonts}`);
  for (const size of [11, 12, 13, 14, 15, 16, 18, 20, 36, 56, 80, 10.5]) {
    assert.ok(design.fontSizes.includes(size), `missing font size ${size}: ${design.fontSizes}`);
  }
  for (const radius of [18, 20, 24, 999]) {
    assert.ok(design.radii.includes(radius), `missing radius ${radius}: ${design.radii}`);
  }
  assert.ok(design.sources.length > 0);
});

test('resolveDesignRef prefers a page meta declaration', () => {
  const dir = tempDir('meta');
  const pageDir = path.join(dir, 'teacher', '01-page');
  fs.mkdirSync(pageDir, { recursive: true });
  fs.writeFileSync(
    path.join(pageDir, 'index.html'),
    '<!doctype html><html><head><meta name="design-ref" content="docs/design-dna/x/DESIGN.md"></head><body></body></html>',
  );
  const doc = path.join(dir, 'docs/design-dna/x/DESIGN.md');
  fs.mkdirSync(path.dirname(doc), { recursive: true });
  fs.writeFileSync(doc, '# DNA\n');
  const resolved = resolveDesignRef(pageDir);
  assert.equal(resolved.source, 'page-meta');
  assert.equal(resolved.path, path.resolve(dir, 'docs/design-dna/x/DESIGN.md'));
});

test('resolveDesignRef falls back to the batch README declaration', () => {
  const dir = tempDir('batch');
  const pageDir = path.join(dir, 'teacher', '08-notice-index');
  fs.mkdirSync(pageDir, { recursive: true });
  fs.writeFileSync(path.join(pageDir, 'index.html'), '<!doctype html><html><body></body></html>');
  fs.writeFileSync(
    path.join(dir, 'README.md'),
    '# Batch\n\n- 规则：DNA v1（`docs/design-dna/2026-11-11-kinderly/DESIGN.md`，2026-11-12 冻结）\n',
  );
  const doc = path.join(dir, 'docs/design-dna/2026-11-11-kinderly/DESIGN.md');
  fs.mkdirSync(path.dirname(doc), { recursive: true });
  fs.writeFileSync(doc, '# DNA\n');
  const resolved = resolveDesignRef(pageDir);
  assert.equal(resolved.source, 'batch-readme');
  assert.equal(resolved.path, path.resolve(dir, 'docs/design-dna/2026-11-11-kinderly/DESIGN.md'));
});

test('resolveDesignRef returns unresolved instead of reading repo-root DESIGN.md', () => {
  const dir = tempDir('none');
  const pageDir = path.join(dir, 'teacher', 'page');
  fs.mkdirSync(pageDir, { recursive: true });
  fs.writeFileSync(path.join(pageDir, 'index.html'), '<!doctype html><html><body></body></html>');
  const resolved = resolveDesignRef(pageDir);
  assert.equal(resolved.path, null);
  assert.equal(resolved.source, 'unresolved');
});

test('loadPageDesign merges the batch shared tokens into the DNA reference', () => {
  const dir = tempDir('shared');
  const pageDir = path.join(dir, 'teacher', '01-page');
  fs.mkdirSync(pageDir, { recursive: true });
  fs.writeFileSync(path.join(pageDir, 'index.html'), '<!doctype html><html><body></body></html>');
  fs.writeFileSync(
    path.join(dir, 'README.md'),
    '# Batch\n\n- 规则：DNA v1（`docs/design-dna/x/DESIGN.md`）\n',
  );
  const doc = path.join(dir, 'docs/design-dna/x/DESIGN.md');
  fs.mkdirSync(path.dirname(doc), { recursive: true });
  fs.writeFileSync(doc, '# DNA\n\n- pine #173220\n- 尺寸阶梯：16 / 14\n');
  fs.mkdirSync(path.join(dir, '_shared'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, '_shared', 'teacher-dna.css'),
    ':root {\n  --canvas-light: #f4f0e7;\n  --r-pill: 999px;\n  --t-caption: 11.5px;\n}\n',
  );
  const { resolved, design } = loadPageDesign(pageDir);
  assert.equal(resolved.source, 'batch-readme');
  for (const color of ['#173220', '#f4f0e7']) {
    assert.ok(design.colors.includes(color), `missing ${color}: ${design.colors}`);
  }
  assert.ok(design.fontSizes.includes(11.5), `sizes: ${design.fontSizes}`);
  assert.ok(design.radii.includes(999), `radii: ${design.radii}`);
  assert.deepEqual(design.ignoreSelectors, ['.mp-app']);
});
