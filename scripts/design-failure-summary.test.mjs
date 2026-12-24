import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { summarizeFailures } from './design-failure-summary.mjs';

test('每条错误只计一次，保留状态目标、未知问题和真正的交互失败', () => {
  const lines = [
    '[design-final] Parent final gate 失败:',
    '- page:04-consent: build.commit 与当前值不匹配',
    '- page:04-consent: build.commit 与当前值不匹配',
    '- page:04-consent: build.createdAt 早于当前 build/design/source 绑定基线',
    '- state:15-album-index:empty: reviews[12].semanticGate.measuredAt 早于当前 build/design/source 绑定基线',
    '- state:15-album-index:empty: lock deps 指纹与当前值不匹配',
    '- page:04-consent: codeSha256 与当前值不匹配',
    '- page:04-consent: evidence 已陈旧过期',
    '- page:04-consent: screenshots[0].capturedAt 已陈旧过期',
    '- page:04-consent: interactions[0] 必须 ok=true',
    '- page:04-consent: build.commit 与当前值不匹配，另有阻断',
    '- 未知错误',
    '  原始异常堆栈',
  ];
  const { total, counts, report } = summarizeFailures(lines.join('\r\n'));
  assert.equal(total, 11);
  assert.deepEqual(counts, { build: 2, baseline: 2, page: 2, expiry: 2, other: 3 });
  assert.match(report, /state:15-album-index:empty/);
  for (const line of lines.slice(-4)) assert.ok(report.includes(line));
  assert.match(report, /构建不一致.*2/);
  assert.match(report, /其余问题.*3/);
});

test('批量失败只显示代表性目标，未识别的错误全部保留', () => {
  const repeated = Array.from({ length: 2000 }, (_, i) => `- page:${i}: build.sha256 与当前值不匹配`);
  const unknown = Array.from({ length: 10 }, (_, i) => `- page:${i}: 违反交互契约 ${i}`);
  const { total, report } = summarizeFailures([...repeated, ...unknown].join('\n'));
  assert.equal(total, 2010);
  assert.ok(report.includes('page:0'));
  assert.ok(!report.includes('page:1999'));
  for (const line of unknown) assert.ok(report.includes(line));
});

const release = fileURLToPath(new URL('./design-release.mjs', import.meta.url));

function fixture(t, { blockLogs = false } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'design-release-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  if (blockLogs) writeFileSync(join(cwd, '_verify'), 'existing file');
  mkdirSync(join(cwd, 'scripts'));
  for (const name of ['check-tokens', 'design-sync', 'design-final-gate']) {
    writeFileSync(join(cwd, 'scripts', name + '.mjs'), `
      import { appendFileSync } from 'node:fs';
      appendFileSync('calls', '${name} ' + process.argv[2] + '\\n');
      if (process.env.TEST_GATE_FAIL === '1') {
        console.error('原始错误 ' + process.argv[2]);
        if ('${name}' === 'design-final-gate') {
          console.error('- page:first: build.commit 与当前值不匹配');
          console.error('- page:last: interactions[0] 必须 ok=true');
        }
        process.exitCode = 1;
      }
    `);
  }
  return (fail = true) => {
    const result = spawnSync(process.execPath, [release], {
      cwd, encoding: 'utf8', env: { ...process.env, TEST_GATE_FAIL: fail ? '1' : '0' },
    });
    const calls = readFileSync(join(cwd, 'calls'), 'utf8').trim().split('\n');
    assert.deepEqual(calls, ['check-tokens teacher', 'check-tokens parent', 'design-sync check',
      'design-final-gate teacher', 'design-final-gate parent']);
    return { cwd, ...result };
  };
}

test('失败仍运行五项检查，保留非零状态、原始日志和未知错误', t => {
  const { cwd, status, stderr } = fixture(t)();
  assert.equal(status, 1);
  assert.match(stderr, /构建不一致/);
  assert.match(stderr, /interactions\[0\] 必须 ok=true/);
  assert.match(stderr, /_verify/);
  const root = join(cwd, '_verify');
  const logs = readdirSync(root, { recursive: true }).filter(file => file.endsWith('.log'))
    .map(file => readFileSync(join(root, file), 'utf8')).join('\n');
  assert.equal(logs.match(/原始错误/g)?.length, 5);
  assert.equal(logs.match(/- page:first: build.commit 与当前值不匹配/g)?.length, 2);
});

test('成功仍运行五项检查并以零退出', t => {
  const { status, stdout } = fixture(t)(false);
  assert.equal(status, 0);
  assert.match(stdout, /双端设计发布检查通过/);
});

test('日志不可写时仍运行五项检查，直接输出错误且不覆盖已有文件', t => {
  const { cwd, status, stderr } = fixture(t, { blockLogs: true })();
  assert.equal(status, 1);
  assert.match(stderr, /原始日志保存失败/);
  assert.equal(stderr.match(/原始错误/g)?.length, 5);
  assert.equal(readFileSync(join(cwd, '_verify'), 'utf8'), 'existing file');
});
