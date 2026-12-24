import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const labels = {
  build: '构建不一致',
  baseline: '早于基线',
  page: '页面差异',
  expiry: '时效',
  other: '其余问题',
};

// Only fold complete, known gate messages. A new suffix or a compound error stays visible.
const timestamp = /^(?:build\.createdAt|screenshots\[\d+\]\.capturedAt|(?:reviews\[\d+\]\.)?(?:reviewer\.reviewedAt|mcpVision\.generatedAt|semanticGate\.measuredAt)|interactions\[\d+\]\.timestamp|generatedAt)$/;

function classify(reason) {
  if (/^build\.(?:sha256|commit|tree|dirty|sourceSha256|designSourceSha256|createdAt) 与当前值不匹配$/.test(reason)) return 'build';
  if (/^(?:(?:designSha256|codeSha256|depsSha|supportSha256|sharedSha256|tokenSha256) 与当前值不匹配|lock (?:design|code|deps|support|shared|token) 指纹与当前值不匹配)$/.test(reason)) return 'page';
  const field = reason.split(' ', 1)[0];
  if (timestamp.test(field) && reason === field + ' 早于当前 build/design/source 绑定基线') return 'baseline';
  if ((timestamp.test(field) || field === 'evidence' || field === 'manifest.generatedAt') && reason === field + ' 已陈旧过期') return 'expiry';
  return 'other';
}

export function summarizeFailures(output) {
  const counts = { build: 0, baseline: 0, page: 0, expiry: 0, other: 0 };
  const targets = Object.fromEntries(Object.keys(labels).map(key => [key, new Set()]));
  const visible = [];
  let total = 0;
  for (const line of output.split(/\r?\n/)) {
    if (!line.startsWith('- ')) {
      if (line) visible.push(line);
      continue;
    }
    const match = /^- (\S+): (.+)$/.exec(line);
    const group = match ? classify(match[2]) : 'other';
    total++;
    counts[group]++;
    if (match) targets[group].add(match[1]);
    if (group === 'other') visible.push(line);
  }
  if (!total) return { total, counts, report: output };
  const summary = [`正式门禁错误 ${total} 条（按错误条目计数）`];
  for (const [key, label] of Object.entries(labels)) {
    const items = [...targets[key]];
    const examples = items.length ? ` · ${items.length} 个目标 · ${items.slice(0, 3).join('、')}${items.length > 3 ? ' 等' : ''}` : '';
    summary.push(`  ${label} ${counts[key]} 条${examples}`);
  }
  return { total, counts, report: [...visible, ...summary].join('\n') };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw new Error('请指定本机门禁日志路径');
  console.log(summarizeFailures(readFileSync(process.argv[2], 'utf8')).report);
}
