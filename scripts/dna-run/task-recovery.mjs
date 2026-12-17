import {connect,screenshot} from './live.mjs';
import {save,read,build} from './core.mjs';
import assert from 'node:assert/strict';
const session=build('teacher'), stamp=read('teacher/dist/build/mp-weixin/design-build.json');
const targetId='09-tasks-index';
assert.ok(stamp.targets[targetId]);
assert.equal(stamp.createdAt,session.session);
console.log('connecting');const {mp}=await connect(session,true);console.log('connected');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
let errors=0,mocked=false;
mp.on('exception',()=>errors++);
mp.on('console',e=>{if(e.type==='error')errors++});

async function reset(){if(mocked){await mp.restoreWxMethod('request');mocked=false}}

const pause=()=>wait(3200);
async function mock(kind){
 await mp.mockWxMethod('request',function(o,k){
 const u=o.url.split('?')[0];
 if(o.method==='GET'&&((k==='roster'&&u.endsWith('/teacher/class/students'))||(k==='detail'&&/\/teacher\/tasks\/\d+\/detail$/.test(u))||(k==='filter'&&u.endsWith('/teacher/tasks'))))
 return {statusCode:503,data:{code:50300,message:'测试服务暂不可用'}};
 return new Promise((resolve,reject)=>this.origin(Object.assign({},o,{success:resolve,fail:reject})));
 },kind);mocked=true;
}
async function open(name){await mp.callWxMethod('reLaunch',{url:'/pages/tasks/'+name});await pause();const p=await mp.currentPage();assert.equal(p.path,'pages/tasks/'+name);return p}
try {
for(const kind of ['filter','detail','roster']){
 try{
 errors=0;
 let p;
 if(kind==='roster'){
 await mock(kind);p=await open('create');
 await (await p.$('.text-input')).input('验收测试草稿');
 }else{
 p=await open('index');await mock(kind);
 if(kind==='filter')await (await p.$$('.filter'))[2].tap();
 else await (await p.$('.task-card')).tap();
 await pause();p=await mp.currentPage();
 }
 const selector={filter:'.state-action',detail:'.state-action',roster:'.inline-error'}[kind],retry=await p.$(selector);
 console.log(kind,p.path,!!retry,'console errors',errors,'visible rows',(await p.$$('.task-card')).length);
 save('_verify/dna-run/retest-'+kind+'.png',await screenshot(mp));
 assert.ok(retry);assert.equal(errors,0);
 if(kind==='filter'){
 assert.equal((await p.$$('.task-card')).length,0);
 assert.match(await (await p.$('.filter.is-active')).text(),/待回应/);
 }
 await reset();await retry.tap();await pause();
 assert.ok(!await p.$(selector));assert.equal(errors,0);
 if(kind==='filter'){
 assert.ok(await p.$('.task-list'));assert.match(await (await p.$('.filter.is-active')).text(),/待回应/);
 }
 if(kind==='detail')assert.ok(await p.$('.hero-title'));
 if(kind==='roster')assert.equal(await (await p.$('.text-input')).value(),'验收测试草稿');
 console.log(kind,'recovered');
 }catch(e){console.log(kind,e.message.slice(0,120));process.exitCode=1}finally{await reset()}
}
} finally {
 try { await reset(); await open('index'); } finally { await mp.disconnect(); }
}
