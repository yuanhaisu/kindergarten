import test from 'node:test';
import assert from 'node:assert/strict';
import { unboundModules } from '../design-sync.mjs';
test('两处任务页面均不能凭旧指纹沿用未绑定的 mjs 模块',()=>{
  for (const page of ['index','detail']) {
    const files = unboundModules({surface:'parent',path:'parent/src/pages/tasks/'+page+'.vue'});
    assert.ok(files.includes('parent/src/utils/taskRecord.mjs'));
  }
});
import { compareStates, checkTrace, objectBindings, changedBindings } from './compare.mjs';

const sha = 'a'.repeat(64);
const other = 'b'.repeat(64);
const shot = { state: 'default', sha256: sha };
const binding = Object.fromEntries(['codeSha256','depsSha','tokenSha256','supportSha256','sharedSha256','designSha256'].map(k=>[k,sha]));
test('冻结包对比只用于安排取证，任何缺失或损坏的指纹均需重新核对',()=>{
  assert.deepEqual(changedBindings(binding,binding),[]);
  for (const key of Object.keys(binding)) {
    assert.deepEqual(changedBindings(binding,{...binding,[key]:other}),[key]);
    assert.deepEqual(changedBindings({...binding,[key]:''},{...binding,[key]:''}),[key]);
  }
  assert.equal(changedBindings(undefined,binding).length,6);
});
const input = {
  states:['default'], issues:[], current:binding,
  target:{...binding,build:{sha256:other},screenshots:[shot]},
  inspect:()=>sha,
};
const status = data => compareStates({...input,...data})[0].status;
test('comparison separates packaging dates from content and preserves policy and checkpoint',()=>{
  const expected = {...binding,surface:'parent',policySha256:other,notBefore:'2026-01-01'};
  assert.deepEqual(objectBindings({...expected,buildSha256:sha,sourceChangedAt:'2026-02-01',
    designChangedAt:'2026-03-01',buildCreatedAt:'2026-04-01'}),expected);
});
test('an unchanged object can be compared across builds without mutating its original binding',()=>{
  const copy = structuredClone(input.target);
  assert.equal(status({}), 'candidate');
  assert.deepEqual(input.target,copy);
});
test('all object fingerprints fail closed on change or omission',()=>{
  for(const field of Object.keys(binding)) for(const value of [other,undefined,'']){
    assert.equal(status({current:{...binding,[field]:value}}),'review');
  }
});
test('a damaged archive, unresolved objection, or ambiguous screenshot cannot be reused',()=>{
  for(const reason of ['archive hash','objection','policy drift']) assert.equal(status({issues:[reason]}),'review');
  for(const screenshots of [[],[shot,shot],[shot,{...shot,state:'extra'}]])
    assert.equal(status({target:{...input.target,screenshots}}),'review');
});
test('unavailable evidence and changed screenshots are distinct, other states continue',()=>{
  const states=['bad','different','default'];
  const target={...input.target,screenshots:states.map(state=>({...shot,state}))};
  const result=compareStates({...input,states,target,inspect(state){
    if(state==='bad')throw Error('missing capture');
    return state==='different'?other:sha;
  }});
  assert.deepEqual(result.map(r=>r.status),['recapture','review','candidate']);
});
test('enforce current interaction identity, timing, outcome, route and bound hash',()=>{
  const expected={state:'default',targetId:'a',route:'pages/index',buildSha256:sha,screenshotSha256:other};
  const trace={...expected,driver:'wechat_automator',ok:true,start:'2026-01-01T01:01:00Z',timestamp:'2026-01-01T01:03:00Z'};
  const check = data=>checkTrace({...trace,...data},expected,'2026-01-01T01:00:00Z','2026-01-01T01:02:00Z');
  check({});
  for(const key of [...Object.keys(expected),'driver','ok','start','timestamp'])assert.throws(()=>check({[key]:'wrong'}));
  assert.throws(()=>check({start:'2025-01-01T00:00:00Z'}));
  assert.throws(()=>check({timestamp:trace.start}));
});
