import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { defaultEvidenceRoot } from '../design-evidence.mjs';
import { root, read, dimensions, hash } from './core.mjs';
import { verified } from './replay.mjs';

export function estimate(entries, dir, limit) {
  if (!Array.isArray(entries) || !entries.length) throw Error('清单为空');
  const keys = new Set();
  for (const e of entries) {
    if (![e.page,e.state,e.file,e.prompt,e.sha].every(v=>typeof v==='string' && v.trim())) throw Error('清单字段缺失');
    const key=JSON.stringify([e.page,e.state]);
    if (keys.has(key)) throw Error('重复页面状态');
    keys.add(key);
    dimensions(verified(dir,path.resolve(e.file),e.sha));
  }
  const maxCalls=3*entries.length;
  if (limit!==undefined && (!Number.isSafeInteger(limit) || limit<maxCalls)) throw Error('调用预算不足或无效，最坏需 '+maxCalls);
  return {images:entries.length,maxCalls};
}

function main() {
  const {values:v}=parseArgs({options:{manifest:{type:'string'},batch:{type:'string'},
    'max-calls':{type:'string'},'send-reviewed':{type:'boolean'}}});
  if (v['send-reviewed']) throw Error('外部视觉评审已停用');
  const entries=read(v.manifest);
  const limit=v['max-calls']===undefined ? undefined : Number(v['max-calls']);
  const report=estimate(entries,process.env.DESIGN_EVIDENCE_ROOT || defaultEvidenceRoot(root),limit);
  console.log(report);
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) main();
