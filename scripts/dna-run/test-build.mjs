import { spawnSync } from 'node:child_process';
import { parseEnv } from 'node:util';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
import { root, read } from './core.mjs';

const app = process.argv[2];
assert.ok(['teacher', 'parent'].includes(app), '需要 teacher 或 parent');
const source = parseEnv(readFileSync(path.join(root, app, '.env.test'), 'utf8'));
const env = { ...process.env };
for (const key of ['ENV', 'API_BASE_URL', 'UPLOAD_URL', 'SITE_URL', 'APP_ID', 'CLIENT_VERSION']) {
  const name = 'VITE_' + key;
  assert.ok(source[name], name);
  env[name] = source[name];
}
assert.equal(env.VITE_ENV, 'test');
assert.equal(env.VITE_API_BASE_URL, 'https://test-api.nurtureplanet.cn/api/v1');
assert.equal(env.VITE_UPLOAD_URL, env.VITE_API_BASE_URL + '/common/upload');
assert.equal(env.VITE_SITE_URL, 'https://test-www.nurtureplanet.cn');
if (!process.argv.includes('--check-only')) {
  const result = spawnSync(process.execPath, ['scripts/design-build-session.mjs', '--surface', app],
    { cwd: root, env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
const dir = path.join(root, app, 'dist/build/mp-weixin');
const config = read(path.join(dir, 'project.config.json'));
assert.equal(config.appid, env.VITE_APP_ID);
assert.equal(config.setting.urlCheck, true);
const compiled = readFileSync(path.join(dir, 'config/env.js'), 'utf8');
for (const value of [env.VITE_API_BASE_URL, env.VITE_UPLOAD_URL, env.VITE_SITE_URL]) {
  assert.ok(compiled.includes(value), '构建未包含 ' + value);
}
assert.ok(!compiled.includes('xxx.com'), '禁止使用占位域名的构建');
console.log(app, '已验证测试域名、AppID 与域名校验');
