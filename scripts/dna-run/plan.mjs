import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { base, build, read, root, save } from './core.mjs';
import { defaultEvidenceRoot, verifyEvidenceFiles } from '../design-evidence.mjs';
import { PARENT_PAGE_STATES, TEACHER_BASELINE_FACE_STATES, TEACHER_V1_FACE_STATES } from '../design-state-matrix.mjs';

// This inventory never writes a lock or replaces the final gate.
export function inventory(parent, teacher, guards) {
  const rows = [];
  function add(app, kind, entries, matrix) {
    for (const [id, entry] of Object.entries(entries)) {
      if (entry.status === 'hidden') continue;
      const states = matrix ? matrix[id] : [entry.state];
      if (!states?.length || !states.every(Boolean)) throw Error('缺少状态定义 ' + id);
      rows.push({app, kind, id, states, source:entry.source, status:entry.status, manifest:entry.evidence?.manifest});
    }
  }
  add('parent','page',parent.pages,PARENT_PAGE_STATES);
  add('parent','state',parent.states);
  add('teacher','v1',teacher.v1,TEACHER_V1_FACE_STATES);
  add('teacher','baseline',teacher.baseline,TEACHER_BASELINE_FACE_STATES);
  for (const guard of guards) rows.push({app:'parent',kind:'guard',id:guard.targetId,
    source:guard.source, states:['redirect'], manifest:'docs/design-evidence/guard-evidence.json'});
  return rows;
}

export function inspect(row, session, target, evidenceRoot) {
  if (!target) return row.manifest ? 'missing' : 'pending';
  if (!session || target.build?.sha256 !== session.sha256 || target.build?.createdAt !== session.createdAt) return 'stale';
  if (row.states.some(s=>!target.screenshots?.some(i=>i.state===s))) return 'missing';
  return verifyEvidenceFiles(target,evidenceRoot).length ? 'damaged' : 'recorded';
}

export function titleRisks(files, tokens, expected, tolerance) {
  // rpx rounding varies by runtime. These are candidates for measurement only.
  const match = tokens.match(/\$typography-font-size-h1:\s*([\d.]+)(r?px)\s*;/);
  if (!match) throw Error('未找到 H1 尺寸');
  const estimated = Number(match[1]) * (match[2] === 'px' ? 1 : 390/750);
  if (Math.abs(estimated-expected)<=tolerance) return [];
  return files.flatMap(({source,text})=>text.split('\n').flatMap((line,index)=>
    /^\s*font-size:\s*\$typography-font-size-h1\s*;/.test(line)
      ? [{source,line:index+1,expected,estimated}] : []));
}

export function radiusRisks(files, tokens, expected, tolerance) {
  const match = tokens.match(/\$border-radius-full:\s*([\d.]+)(r?px)\s*;/);
  if (!match) return [];
  const estimated = Number(match[1]) * (match[2] === 'px' ? 1 : 390/750);
  if (Math.abs(estimated-expected)<=tolerance) return [];
  return files.flatMap(({source,text})=>text.split('\n').flatMap((line,index)=>
    /\bborder-radius:\s*\$border-radius-full\s*;/.test(line)
      ? [{source,line:index+1,expected,estimated}] : []));
}

function main() {
  const local = file=>read(path.join(root,file));
  const rows = inventory(local('docs/design-previews/2026-11-13-parent-dna-opendesign/parent-dna.lock.json'),
    local('docs/design-previews/2026-11-19-teacher-dna-validation/teacher-dna.lock.json'),
    local('docs/design-evidence/guard-design-contract.json').guards);
  const report = {updatedAt:new Date().toISOString(), surfaces:{}, rows};
  const evidenceRoot = process.env.DESIGN_EVIDENCE_ROOT || defaultEvidenceRoot(root);
  for (const app of ['parent','teacher']) {
    const group = rows.filter(r=>r.app===app);
    const side = report.surfaces[app] = {targets:group.length, states:group.reduce((n,r)=>n+r.states.length,0), counts:{}};
    let session;
    try {
      const current = build(app);
      const stamp = local(app+'/dist/build/mp-weixin/design-build.json');
      if (stamp.createdAt!==current.session || stamp.sourceSha256!==current.source) throw Error('构建与指纹时间不一致');
      session = side.session = {sha256:stamp.sha256,createdAt:stamp.createdAt};
    } catch (e) { side.buildError = e.message.split('\n')[0]; }
    for (const row of group) {
      try {
        const target = row.manifest && local(row.manifest).targets.find(t=>t.targetId===row.id && t.surface===app);
        row.check = inspect(row,session,target,evidenceRoot);
      } catch { row.check='damaged'; }
      side.counts[row.check]=(side.counts[row.check]||0)+1;
    }
    const policy = local('docs/design-evidence/semantic-policy'+(app==='parent'?'':'-teacher')+'.json');
    const tokens = local(policy.tokenSource);
    const files = [...new Set(group.map(r=>r.source))].map(source=>({source,text:fs.readFileSync(path.join(root,source),'utf8')}));
    const scss = fs.readFileSync(path.join(root,'shared-design-tokens/build/scss/tokens-'+app+'.scss'),'utf8');
    side.titleRisks = titleRisks(files,scss,
      (tokens[app]?.typography?.fontSize?.h1 ?? tokens.shared.typography.fontSize.h1).value,policy.tolerance.px);
    side.radiusRisks = radiusRisks(files,scss,
      (tokens[app]?.borderRadius?.full ?? tokens.shared.borderRadius.full).value,policy.tolerance.px);
    console.log(app,side.targets+' 项 / '+side.states+' 态',side.counts,'H1 待测',side.titleRisks.length,'圆角待测',side.radiusRisks.length,side.buildError ?? '');
    if (!session || group.some(r=>['damaged','missing','stale'].includes(r.check))) process.exitCode=1;
  }
  save(path.join(base,'plan.json'),report);
  console.log('本地排查清单 _verify/dna-run/plan.json（不代表最终通过）');
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) main();
