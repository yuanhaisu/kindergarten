// Run locally on the machine holding the original evidence. No uploads or lock writes.
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const failures = releaseFailures(args => spawnSync(process.execPath, args, { stdio: 'inherit' }).status);
  if (failures.length) {
    console.error('小程序设计发布检查未通过\n' + failures.join('\n'));
    process.exitCode = 1;
  } else console.log('双端设计发布检查通过，仅适用于本次已核验的构建。');
}
