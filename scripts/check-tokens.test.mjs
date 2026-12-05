import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-tokens-wxss-'));
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(root, 'shared-design-tokens'), { recursive: true });
  fs.mkdirSync(path.join(root, 'shared-design-tokens/build'), { recursive: true });
  fs.mkdirSync(path.join(root, 'parent/src/custom-tab-bar'), { recursive: true });
  fs.copyFileSync(path.join(repoRoot, 'scripts/check-tokens.mjs'), path.join(root, 'scripts/check-tokens.mjs'));
  fs.copyFileSync(path.join(repoRoot, 'shared-design-tokens/tokens.json'), path.join(root, 'shared-design-tokens/tokens.json'));
  fs.copyFileSync(path.join(repoRoot, 'shared-design-tokens/themes.json'), path.join(root, 'shared-design-tokens/themes.json'));
  return {
    root,
    wxss: path.join(root, 'parent/src/custom-tab-bar/index.wxss'),
    run() {
      return spawnSync(process.execPath, [path.join(root, 'scripts/check-tokens.mjs'), 'parent'], {
        cwd: root,
        encoding: 'utf8',
      });
    },
  };
}

function setMtime(file, iso) {
  const time = new Date(iso);
  fs.utimesSync(file, time, time);
}

test('WXSS hardcoded colors fail the token CLI and CSS variables pass', () => {
  const { root, wxss, run } = fixture();
  try {
    fs.writeFileSync(wxss, '.tab { color: #173220; border-color: rgba(23, 50, 32, 0.1); }\n');
    const rejected = run();
    assert.equal(rejected.status, 1, rejected.stdout + rejected.stderr);
    assert.match(rejected.stdout, /Hardcoded color in WXSS/);
    assert.match(rejected.stdout, /var\(--color-identity-dna-pine\)/);
    assert.match(rejected.stdout, /var\(--color-identity-dna-hair\)/);

    fs.writeFileSync(wxss, '.tab { color: var(--color-identity-dna-pine); border-color: var(--color-identity-dna-hair); }\n');
    const accepted = run();
    assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);
    assert.match(accepted.stdout, /No design token violations found/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('clean checkout accepts themes.css newer than themes.json despite newer tokens.json', () => {
  const { root, run } = fixture();
  try {
    const buildCss = path.join(root, 'shared-design-tokens/build/css');
    fs.mkdirSync(buildCss, { recursive: true });
    const themesCss = path.join(buildCss, 'themes.css');
    fs.writeFileSync(themesCss, ':root {}\n');
    setMtime(path.join(root, 'shared-design-tokens/themes.json'), '2026-01-01T00:00:00Z');
    setMtime(themesCss, '2026-01-02T00:00:00Z');
    setMtime(path.join(root, 'shared-design-tokens/tokens.json'), '2026-01-03T00:00:00Z');

    const result = run();
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.doesNotMatch(result.stderr, /STALE: .*themes\.css/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('stale themes.css fails against themes.json', () => {
  const { root, run } = fixture();
  try {
    const buildCss = path.join(root, 'shared-design-tokens/build/css');
    fs.mkdirSync(buildCss, { recursive: true });
    const themesCss = path.join(buildCss, 'themes.css');
    fs.writeFileSync(themesCss, ':root {}\n');
    setMtime(path.join(root, 'shared-design-tokens/tokens.json'), '2026-01-01T00:00:00Z');
    setMtime(themesCss, '2026-01-02T00:00:00Z');
    setMtime(path.join(root, 'shared-design-tokens/themes.json'), '2026-01-03T00:00:00Z');

    const result = run();
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /STALE: .*themes\.css \(older than themes\.json\)/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('non-theme token artifacts still fail against tokens.json', () => {
  const { root, run } = fixture();
  try {
    const buildCss = path.join(root, 'shared-design-tokens/build/css');
    fs.mkdirSync(buildCss, { recursive: true });
    const tokensCss = path.join(buildCss, 'tokens-parent.css');
    fs.writeFileSync(tokensCss, ':root {}\n');
    setMtime(tokensCss, '2026-01-01T00:00:00Z');
    setMtime(path.join(root, 'shared-design-tokens/themes.json'), '2026-01-02T00:00:00Z');
    setMtime(path.join(root, 'shared-design-tokens/tokens.json'), '2026-01-03T00:00:00Z');

    const result = run();
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /STALE: .*tokens-parent\.css \(older than tokens\.json\)/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
