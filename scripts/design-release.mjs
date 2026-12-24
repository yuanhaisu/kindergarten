// Run locally on the machine holding the original evidence. No uploads or lock writes.
import { spawnSync } from 'node:child_process';
import { closeSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { summarizeFailures } from './design-failure-summary.mjs';

export function releaseFailures(run) {
  const failures = [];
  for (const args of [
    ['scripts/check-tokens.mjs', 'teacher'],
    ['scripts/check-tokens.mjs', 'parent'],
    ['scripts/design-sync.mjs', 'check'],
    ['scripts/design-final-gate.mjs', 'teacher'],
    ['scripts/design-final-gate.mjs', 'parent'],
  ]) {
    if (run(args) !== 0) failures.push(args.join(' '));
  }
  return failures;
}

function runCheck(args, directory) {
  let fd;
  const log = join(directory, args.join('-').replace('scripts/', '') + '.log');
  try {
    fd = openSync(log, 'wx', 0o600);
  } catch (error) {
    console.error('无法保存原始日志，继续执行并直接显示输出', error);
    spawnSync(process.execPath, args, { stdio: 'inherit' });
    return 1;
  }
  // Redirect directly to disk so a long gate failure cannot exceed spawnSync's pipe buffer.
  let result;
  try {
    result = spawnSync(process.execPath, args, { stdio: ['inherit', fd, fd] });
  } finally {
    closeSync(fd);
  }
  if (result.error) console.error(result.error);
  if (result.signal) console.error('检查被信号终止', result.signal);
  const output = readFileSync(log, 'utf8');
  if (result.status === 0) process.stdout.write(output);
  else if (args[0] === 'scripts/design-final-gate.mjs') console.error(summarizeFailures(output).report);
  else process.stderr.write(output);
  return result.status;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let directory;
  try {
    mkdirSync('_verify', { recursive: true, mode: 0o700 });
    if (!lstatSync('_verify').isDirectory()) throw new Error('_verify 必须是本机目录，不能是链接');
    directory = mkdtempSync(join('_verify', 'design-release-'));
  } catch (error) {
    console.error('无法创建本机日志目录，继续执行全部检查', error);
  }
  const failures = releaseFailures(args => {
    if (!directory) return spawnSync(process.execPath, args, { stdio: 'inherit' }).status;
    try {
      return runCheck(args, directory);
    } catch (error) {
      console.error(args.join(' '), error);
      return 1;
    }
  });
  if (directory) console.error('完整原始日志', directory);
  else failures.push('原始日志保存失败');
  if (failures.length) {
    console.error('小程序设计发布检查未通过\n' + failures.join('\n'));
    process.exitCode = 1;
  } else console.log('双端设计发布检查通过，仅适用于本次已核验的构建。');
}
