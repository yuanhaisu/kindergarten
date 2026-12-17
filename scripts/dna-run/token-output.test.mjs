import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { root, read } from './core.mjs';

const dir = path.join(root, 'shared-design-tokens');
const tokens = read(path.join(dir, 'tokens.json'));

for (const app of ['parent', 'teacher']) {
  test(app + ' 的标题与全圆角单位在 CSS、SCSS 中一致，常规字号继续使用 rpx', () => {
    const size = value => app === 'parent' ? value + 'px' : value * 2 + 'rpx';
    const h1 = tokens[app]?.typography?.fontSize?.h1 ?? tokens.shared.typography.fontSize.h1;
    const base = tokens[app]?.typography?.fontSize?.base ?? tokens.shared.typography.fontSize.base;
    const full = tokens.shared.borderRadius.full.value;
    for (const [ext, prefix] of [['css', '--'], ['scss', '$']]) {
      const output = fs.readFileSync(path.join(dir, 'build', ext, 'tokens-' + app + '.' + ext), 'utf8');
      for (const [key, value] of Object.entries({
        'typography-font-size-h1': size(h1.value),
        'typography-font-size-base': base.value * 2 + 'rpx',
        'border-radius-full': size(full),
        'component-badge-radius': size(full),
      })) {
        const line = prefix + key + ': ' + value + ';';
        assert.ok(output.includes(line), line);
      }
    }
  });
}
