import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { root, base, build, read, hash, save, dimensions } from './core.mjs';
import { inventory, inspect } from './plan.mjs';
import { defaultEvidenceRoot } from '../design-evidence.mjs';
import { evaluateResolvedStyles } from '../design-semantic-gate.mjs';

export function verified(rootDir, uri, sha) {
  const dir = fs.realpathSync(rootDir);
  const file = fs.realpathSync(path.resolve(dir, uri));
  const rel = path.relative(dir,file);
  if (path.isAbsolute(rel) || rel.split(path.sep)[0] === '..') throw Error('路径越界');
  const bytes = fs.readFileSync(file);
  assert.equal(hash(bytes), sha, 'SHA256 不符 ' + uri);
  return bytes;
}

export function reviewTarget(row, target, stamp, dir, policy, tokens) {
  assert.equal(target.targetId,row.id);
  assert.equal(target.surface,row.app);
  assert.equal(inspect(row,stamp,target,dir),'recorded',row.id);
  const reviews = target.reviews ?? [{semanticGate:target.semanticGate,screenshotSha256:target.screenshots[0].sha256}];
  assert.deepEqual(reviews.map(r=>r.semanticGate.state).sort(),[...row.states].sort());
  let elements = 0;
  for (const {semanticGate:g,screenshotSha256} of reviews) {
    const shot = target.screenshots.find(s=>s.state===g.state);
    assert.equal(shot.sha256,screenshotSha256);
    dimensions(verified(dir,shot.uri,shot.sha256));
    const snapshot = JSON.parse(verified(dir,g.uri,g.sha256));
    assert.equal(snapshot.referenceImage.screenshotSha256,screenshotSha256);
    assert.equal(snapshot.referenceImage.designSha256,target.designSha256);
    const result = evaluateResolvedStyles({elements:snapshot.elements,referenceImage:snapshot.referenceImage,
      designSha256:target.designSha256,screenshotSha256,policy,tokens});
    if (!result.ok) throw Error(row.id+'/'+g.state+' '+result.findings.map(f=>f.message).join(', '));
    elements += snapshot.elements.length;
  }
  return {snapshots:reviews.length,elements};
}

function main() {
  const started = Date.now();
  const local = f=>read(path.join(root,f));
  const parent = local('docs/design-previews/2026-11-13-parent-dna-opendesign/parent-dna.lock.json');
  const teacher = local('docs/design-previews/2026-11-19-teacher-dna-validation/teacher-dna.lock.json');
  const tokens = local('shared-design-tokens/tokens.json');
  const dir = process.env.DESIGN_EVIDENCE_ROOT || defaultEvidenceRoot(root);
  const rows = inventory(parent,teacher,[]).filter(r=>r.kind!=='baseline');
  const manifests = new Map();
  const report = {startedAt:new Date(started).toISOString()};
  const [input,output,...extra] = process.argv.slice(2);
  if (extra.length || (input && input.startsWith('-'))) throw Error('用法 replay.mjs [家长端单项清单目录 [新文件名.json]]');
  const bundle = [];
  for (const app of input ? ['parent'] : ['parent','teacher']) {
    const session = build(app);
    const stamp = local(app+'/dist/build/mp-weixin/design-build.json');
    assert.equal(stamp.createdAt,session.session);
    assert.equal(stamp.sourceSha256,session.source);
    const policy = local('docs/design-evidence/semantic-policy'+(app==='parent'?'':'-teacher')+'.json');
    const stats = report[app] = {targets:0,snapshots:0,elements:0};
    for (const row of rows.filter(r=>r.app===app)) {
      let target;
      if (input) {
        if (row.id==='31-profile') continue;
        const m = read(path.join(input,row.id.replace(':','-')+'.json'));
        assert.equal(m.targets.length,1);
        assert.deepEqual(m.checkpoint,(bundle[0]??m).checkpoint);
        assert.equal(m.schemaVersion,(bundle[0]??m).schemaVersion);
        bundle.push(m);
        target=m.targets[0];
      } else {
        const entries = app==='teacher' ? teacher.v1 : row.kind==='page' ? parent.pages : parent.states;
        const ref = entries[row.id].evidence;
        const key = ref.manifest+'#'+ref.sha256;
        if (!manifests.has(key)) manifests.set(key,JSON.parse(verified(root,ref.manifest,ref.sha256)));
        target=manifests.get(key).targets.find(t=>t.targetId===row.id && t.surface===app);
        assert.equal(target.designSha256,ref.designSha256);
      }
      const counts = reviewTarget(row,target,stamp,dir,policy,tokens);
      stats.targets++;
      stats.snapshots+=counts.snapshots;
      stats.elements+=counts.elements;
    }
  }
  if (output) {
    if (!/^[\w-]+\.json$/.test(output)) throw Error('只允许新 JSON 文件名');
    const {schemaVersion,checkpoint} = bundle[0];
    const out = path.join(base,'bundles',output);
    fs.mkdirSync(path.dirname(out),{recursive:true});
    fs.writeFileSync(out,JSON.stringify({schemaVersion,generatedAt:new Date().toISOString(),checkpoint,
      targets:bundle.flatMap(m=>m.targets)},null,2),{flag:'wx'});
  }
  report.elapsedMs=Date.now()-started;
  save(path.join(base,input?'bundle-check.json':'replay.json'),report);
  console.log(report);
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) main();
