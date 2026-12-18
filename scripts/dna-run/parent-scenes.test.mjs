import test from 'node:test';
import assert from 'node:assert/strict';
import { checkBound, checkAlbumRecovery } from './parent-scenes.mjs';
import { recordPermissions, transferHistory } from './parent-fixtures.mjs';

test('record fixture respects active submissions, withdrawal and closure',()=>{
  for(const [flags,expected] of [
    [{submitted:true,ended:false},true],
    [{submitted:true,ended:true},false],
    [{submitted:true,ended:false,withdrawn:true},false],
    [{submitted:false,ended:false},false]
  ]) assert.deepEqual(recordPermissions(flags),{can_modify:expected,can_withdraw:expected});
});

test('transfer history shows distinct current and former-class media',()=>{
  const [recent,prior]=transferHistory().groups;
  assert.ok(recent.date>prior.date);
  assert.equal(prior.media[0].source,'class_album');
  assert.equal(recent.media[0].source,'growth');
  assert.notEqual(recent.media[0].file_url,prior.media[0].file_url);
  for(const group of [recent,prior])assert.match(group.media[0].file_url,/^data:image\/png;base64,iVBOR/);
});

test('40900 clears the form after retry',async()=>{
  let retry=false;
  const page={$:async selector=>{
    if (selector==='.alert-action') return {tap:()=>{retry=true}};
    if (selector==='.alert-title') return retry?null:{text:()=>'已经绑定'};
    if (selector==='.submit-button') return retry?{}:null;
    if (selector==='.field-count') return {text:()=>'0/7'};
    if (selector==='.switch-button') return {};
  }};
  await checkBound(page,selectors=>assert.ok(selectors.includes('.alert-title')));
  assert.ok(retry);
});

for (const state of ['signature-refresh','media-error']) {
  test('album '+state,async t=>{
    t.mock.timers.enable({apis:['setTimeout']});
    let mode='default', stage='closed', captured;
    const page={
      $:async s=>{
        if (s==='.photo-tile') return {tap:()=>{stage='image'}};
        if (s==='.viewer-close') return {tap:()=>{stage='closed'}};
        if (s==='.viewer') return stage==='closed'?null:{};
        if (s==='.viewer-image' && stage==='image') return {trigger:()=>{stage=mode}};
        if (s==='.viewer-actions' && stage==='image') return {};
        if (s==='.viewer-error-title' && ['refresh','error'].includes(stage)) return {text:()=>'正在刷新图片'};
      },
      $$:async()=>[{tagName:'component',$:async()=>({text:()=>'刷新图片',tap:()=>{
        stage=mode==='refresh'?'refresh':'image';
        if (stage==='refresh') setTimeout(()=>{stage='image'},13500);
      }})}]
    };
    const pending=checkAlbumRecovery(page,state,m=>{mode=m},()=>{captured=stage},'.data-v-abc');
    for (const ms of [1100,1550,1500,14000,1100]) {
      await new Promise(resolve=>setImmediate(resolve));
      t.mock.timers.tick(ms);
    }
    await pending;
    assert.equal(captured,state==='media-error'?'error':'refresh');
    assert.equal(stage,'closed');
  });
}
