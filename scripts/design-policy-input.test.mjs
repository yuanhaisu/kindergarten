import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sourceFingerprint } from './design-evidence.mjs';
import { impacts } from './design-pr.mjs';
import { catalog, snapshot, impact } from './design-baseline.mjs';

const site = 'website/content/site.ts';
const rows = ['auth/policy', 'auth/consent', 'growth/detail'].map(id => ({
  id, app: 'parent', source: 'parent/src/pages/' + id + '.vue',
}));

async function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kg-policy-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function put(name, text = 'fixture') {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  for (const name of ['design-sync.mjs', 'build-theme-css.mjs', 'design-policy-input.mjs']) {
    const src = new URL(name, import.meta.url);
    if (fs.existsSync(src)) put('scripts/' + name, fs.readFileSync(src));
  }
  const preview = 'docs/design-previews/2026-11-13-parent-dna-opendesign/';
  for (const name of ['parent-chosen/a.css', '_shared/fonts.css', '_shared/demo-fixtures.js', '_shared/demo-state.js', '_shared/nav.js']) put(preview + name);
  for (const name of ['shared-ui/a.vue', 'shared-design-tokens/build/css/themes.css',
    'docs/design-evidence/semantic-policy.json', 'docs/design-evidence/guard-policy.json']) put(name);
  put('shared-design-tokens/tokens.json', '{}');
  for (const app of ['parent', 'teacher']) {
    put(app + '/src/components/a.vue');
    put('shared-design-tokens/build/css/tokens-' + app + '.css');
    put('shared-design-tokens/build/scss/tokens-' + app + '.scss');
  }
  for (const row of rows) put(row.source, row.id.startsWith('auth/') ? "import {site} from '../../../../website/content/site.ts'" : 'ordinary');
  put(site, "export const site = {policyEffectiveDate: '待定'}");
  const { depsSha } = await import(pathToFileURL(path.join(root, 'scripts/design-sync.mjs')));
  return { root, put, deps: row => depsSha({surface:'parent', path:row.source}) };
}

test('policy source participates in the parent build, independently of git metadata', async t => {
  const {root, put} = await fixture(t);
  const source = app => sourceFingerprint(root, app);
  const parent = source('parent'), teacher = source('teacher');
  put('docs/notes.md');
  assert.equal(source('parent'), parent);
  put(site, "export const site = {policyEffectiveDate: '2026-12-28'}");
  assert.notEqual(source('parent'), parent);
  assert.equal(source('teacher'), teacher);
  fs.unlinkSync(path.join(root, site));
  assert.throws(() => source('parent'), /site.ts/);
});

test('both external consumers change in page fingerprints and baseline, unrelated pages stay stable', async t => {
  const {root, put, deps} = await fixture(t);
  const old = snapshot(root, 'parent', rows);
  const before = rows.map(deps);
  put(site, "export const site = {policyEffectiveDate: '2026-12-28'}");
  const now = snapshot(root, 'parent', rows);
  assert.deepEqual(rows.map((row,i) => deps(row) !== before[i]), [true,true,false]);
  assert.deepEqual(rows.map(row => impact(old, now, row.source).length > 0), [true,true,false]);
  fs.unlinkSync(path.join(root, site));
  assert.throws(() => deps(rows[0]), /site.ts/);
  assert.throws(() => snapshot(root, 'parent', rows), /site.ts/);
});

test('PR identifies both consumers even for a site-only diff', () => {
  assert.deepEqual(impacts([site], rows), ['parent/auth/consent','parent/auth/policy']);
  assert.deepEqual(impacts(['docs/notes.md'], rows), []);
});

test('actual agreement imports and the PR inventory agree with the reviewed scope', () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const found = [];
  for (const app of ['parent', 'teacher']) {
    const src = path.join(root, app, 'src');
    for (const name of fs.readdirSync(src, {recursive:true})) {
      if (!/\.(vue|[cm]?[jt]sx?)$/.test(name)) continue;
      const file = path.join(src, name);
      if (/website\/content\/site\b/.test(fs.readFileSync(file, 'utf8'))) {
        found.push(path.relative(root, file).split(path.sep).join('/'));
      }
    }
  }
  assert.deepEqual(found.sort(), rows.slice(0, 2).map(row => row.source).sort());
  assert.deepEqual(impacts([site], catalog()), ['parent/04-consent', 'parent/05-policy']);
});
