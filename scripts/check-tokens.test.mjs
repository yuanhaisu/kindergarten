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
