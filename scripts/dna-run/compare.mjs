// Read-only shadow comparison. Never writes approvals or substitutes for design:release.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { parentFinalInputs, teacherFinalInputs, validateParentFinal, validateTeacherFinal } from '../design-final-gate.mjs';
import { buildEvidence } from '../design-evidence.mjs';
import { unboundModules } from '../design-sync.mjs';
import { base, root, read, save, hash } from './core.mjs';
import { inventory } from './plan.mjs';
import { inspectCapture } from './captures.mjs';
import { reviewTarget } from './replay.mjs';

const bindings = ['codeSha256','depsSha','supportSha256','sharedSha256','tokenSha256','designSha256'];
const digest = /^[a-f0-9]{64}$/;

export function changedBindings(current, previous) {
  return bindings.filter(key => !digest.test(current?.[key]) || current[key] !== previous?.[key]);
}

// A commit can land after review without changing source bytes. Preserve its
// timestamps in the report, and require a new capture after the current build.
export function objectBindings(current) {
  return Object.fromEntries([...bindings,'surface','policySha256','notBefore'].map(k=>[k,current[k]]));
}

export function compareStates({ states, current, target, issues, inspect }) {
  const reasons = [...issues];
  reasons.push(...changedBindings(current,target));
  const shots = target?.screenshots ?? [];
  if (shots.length !== states.length || states.some(s => shots.filter(x=>x.state===s).length !== 1)) {
    reasons.push('state coverage');
  }
  return states.map(state => {
    if (reasons.length) return { state, status:'review', reasons };
    const old = shots.find(x=>x.state===state);
    try {
      const actual = inspect(state);
      assert.match(actual,digest);
      return { state, status:actual===old.sha256?'candidate':'review', previous:old.sha256, actual,
        reasons:actual===old.sha256?[]:['screenshot changed'] };
    } catch (e) {
      return { state, status:'recapture', reasons:[e.message] };
    }
  });
}

export function checkTrace(trace, expected, built, captured) {
  for (const [key,value] of Object.entries({...expected,driver:'wechat_automator',ok:true})) {
    assert.equal(trace[key],value,key);
  }
  const times = [built,trace.start,captured,trace.timestamp].map(Date.parse);
  assert(times.every((t,i)=>Number.isFinite(t) && (!i || t>=times[i-1]) && t<=Date.now()+300000),'interaction time');
}

function inspectCurrent(row,state,stamp,folder,target) {
  // Navigation guards and the return-home pair have different trace contracts.
  assert(row.kind!=='guard' && row.id!=='32-unavailable','navigation requires separate review');
  assert.equal(inspectCapture(row,state,stamp,folder),'captured','capture integrity');
  const dir = path.join(folder,row.app,stamp.sha256,row.id.split(':')[0],state);
  const file = name => {
    const real = fs.realpathSync(path.join(dir,name));
    assert(real.startsWith(fs.realpathSync(folder)+path.sep),'capture outside evidence directory');
    return real;
  };
  const first = read(file('interaction.json'));
  const repeat = first.targetId !== row.id;
  const trace = repeat ? read(file('page-repeat-interaction.json')) : first;
  const png = hash(fs.readFileSync(file(repeat?'page-second-shot.png':'shot.png')));
  const time = repeat ? trace.repeatCapturedAt : read(file('capture.json')).capturedAt;
  checkTrace(trace, {state,targetId:row.id,route:target.route,buildSha256:stamp.sha256,
    [repeat?'repeatSha256':'screenshotSha256']:png},stamp.createdAt,time);
  const history = target.interactions.filter(i=>i.state===state);
  assert(history.length===1,'ambiguous historical interaction');
  assert(isDeepStrictEqual(trace.query??null,history[0].query??null),'scenario query changed');
  return png;
}

// Keep the original validator and its full output. In the second pass only,
// compare object-level bindings independently of packaging metadata.
async function compareApp(app) {
  const stamp = buildEvidence(root,app);
  const prior = process.env.DESIGN_PREVIOUS_ROOT
    ? read(path.resolve(process.env.DESIGN_PREVIOUS_ROOT,app,'design-build.json')) : null;
  const parent = app==='parent';
  const inputs = await (parent?parentFinalInputs():teacherFinalInputs());
  const validate = parent?validateParentFinal:validateTeacherFinal;
  const rows = inventory(parent?inputs.lock:{pages:{},states:{}},
    parent?{v1:{},baseline:{}}:inputs.lock,inputs.context.guardContract?.guards??[]);
  const byId = new Map();
  const strict = validate({...inputs,context:{...inputs.context,currentForTarget(target,expected){
    const current = inputs.context.currentForTarget(target,expected);
    assert.equal(current.buildSha256,stamp.sha256);
    assert.equal(current.buildCreatedAt,stamp.createdAt);
    byId.set(target.targetId,current);
    return current;
  }}});
  const objectErrors = validate({...inputs,context:{...inputs.context,currentForTarget(target){
    const current = byId.get(target.targetId);
    return objectBindings(current);
  }}});
  const prefixes = inputs.targets.map(t=>t.targetType+':'+t.targetId+': ');
  const global = [...inputs.errors,...objectErrors.filter(e=>!prefixes.some(p=>e.startsWith(p)))];
  const folder = path.resolve(process.env.DESIGN_CAPTURE_ROOT || inputs.context.evidenceRoot);
  const policy = read(path.join(root,'docs/design-evidence/semantic-policy'+(parent?'':'-teacher')+'.json'));
  const tokens = read(path.resolve(root,policy.tokenSource));
  const objects = rows.map(row=>{
    const target = inputs.targets.find(t=>t.targetId===row.id);
    const current = byId.get(row.id);
    const issues = global.length?['inventory or manifest invalid']:[];
    const unbound = row.source ? unboundModules({path:row.source,surface:app}) : [];
    if (unbound.length) issues.push('modules outside historical depsSha: '+unbound.join(', '));
    if (!target || !current) issues.push('no approved target');
    else {
      const prefix = target.targetType+':'+row.id+': ';
      issues.push(...objectErrors.filter(e=>e.startsWith(prefix)).map(e=>e.slice(prefix.length)));
      if (!issues.length && !['guard','baseline'].includes(row.kind)) {
        try { reviewTarget(row,target,target.build,inputs.context.evidenceRoot,policy,tokens); }
        catch(e){ issues.push('historical semantic replay: '+e.message); }
      }
    }
    const states = compareStates({states:row.states,current,target,issues,
      inspect:state=>inspectCurrent(row,state,stamp,folder,target)});
    const delta = prior ? changedBindings(stamp.targets[row.id],prior.targets?.[row.id]) : undefined;
    return {id:row.id,delta,unbound,previousBuild:target?.build?.sha256,sourceChangedAt:current?.sourceChangedAt,
      designChangedAt:current?.designChangedAt,previousBuildAt:target?.build?.createdAt,states};
  });
  const counts = {};
  for (const {status} of objects.flatMap(o=>o.states)) counts[status]=(counts[status]||0)+1;
  const {targets,...build} = stamp;
  assert.deepEqual(buildEvidence(root,app),stamp,'build changed while comparing');
  return {build,comparedWith:prior?.sha256,counts,objects,global,strictErrors:[...inputs.errors,...strict]};
}

async function main(){
  const report = {mode:'comparison-only',startedAt:new Date().toISOString()};
  for (const app of ['parent','teacher']) {
    try {
      const result = report[app] = await compareApp(app);
      console.log(app,result.counts,'原门禁问题',result.strictErrors.length);
      if (result.strictErrors.length) process.exitCode=1;
    } catch(e) {
      report[app]={error:e.message};
      console.error(app,e.message);
      process.exitCode=1;
    }
    save(path.join(base,'compare.json'),report);
  }
  console.log('仅离线对照，candidate 需要复核。正式发布仍须 design:release。');
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) await main();
