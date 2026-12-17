import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { defaultEvidenceRoot } from '../design-evidence.mjs';
import { base, root, read, save, dimensions, hash } from './core.mjs';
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
  const entries=read(v.manifest);
  const limit=v['max-calls']===undefined ? undefined : Number(v['max-calls']);
  const report=estimate(entries,process.env.DESIGN_EVIDENCE_ROOT || defaultEvidenceRoot(root),limit);
  if (!v['send-reviewed']) return console.log('仅离线预估',report);
  if (limit===undefined || !v.batch || !/^[a-zA-Z0-9_-]+$/.test(v.batch)) throw Error('发送需指定 --max-calls 和 --batch');
  const dir=path.join(base,'vision',v.batch);
  fs.mkdirSync(dir,{recursive:true});
  const manifest=path.join(dir,'checked.json');
  const out=path.join(dir,'result.json');
  const body=JSON.stringify(entries);
  if (!fs.existsSync(manifest)) fs.writeFileSync(manifest,body,{flag:'wx'});
  if (hash(fs.readFileSync(manifest))!==hash(body)) throw Error('清单已变，请使用新批次');
  const started=Date.now();
  const run=spawnSync(process.execPath,[path.join(root,'scripts/dna-review/vision.mjs'),
    '--manifest',manifest,'--out',out,'--resume'],{stdio:'inherit',windowsHide:true});
  const result=fs.existsSync(out) ? read(out) : null;
  const fresh=result && Date.parse(result.generated_at)>=started;
  const records=fresh ? result.results.filter(r=>r.reviewed_at) : [];
  const current=records.filter(r=>Date.parse(r.reviewed_at)>=started);
  const attempts=current.reduce((n,r)=>n+r.attempts,0);
  const usage={...report,limit,startedAt:new Date(started).toISOString(),elapsedMs:Date.now()-started,
    reused:records.length-current.length,completed:current.length,completedCalls:attempts,
    retries:attempts-current.length,incomplete:!fresh || result.blocked,exitCode:run.status};
  save(path.join(dir,'usage-'+started+'.json'),usage);
  console.log(usage);
  process.exitCode=run.status??2;
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) main();
