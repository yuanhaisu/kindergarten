import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { defaultEvidenceRoot, validateGuardContract } from '../design-evidence.mjs';
import { build, root, save, read, hash, dimensions } from './core.mjs';
import { connect, screenshot } from './live.mjs';

const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
async function pageAt(mp,route) {
  for (let n=0;n<20;n++) {
    await wait(350);
    const page = await mp.currentPage();
    if (page?.path === route) return page;
  }
  throw Error('没有进入 '+route);
}

async function check(mp, guard, buildSha256, dir) {
  const {targetId,route,query} = guard;
  const url = '/'+route+(query?'?'+query:'');
  const start = new Date().toISOString();
  await mp.callWxMethod('reLaunch',{url});
  const page = await pageAt(mp,'pages/unavailable/index');
  await wait(900);
  const boxes = {};
  for (const selector of ['.unavailable','.page-bar','.content','.title','.description','.return-home']) {
    const element = await page.$(selector);
    assert.ok(element,selector);
    const {left,top} = await element.offset();
    const {width,height} = await element.size();
    assert.ok(left>=-0.5 && width>0 && height>0 && left+width<=390.5,selector+' 超出屏幕');
    boxes[selector] = {left,top,width,height};
  }
  const button = await page.$('.return-home');
  assert.equal(await button.text(),'返回首页');
  assert.equal(await (await page.$('.title')).text(),'该功能暂未开放');
  const png = await screenshot(mp);
  const capturedAt = new Date().toISOString();
  assert.equal((await mp.currentPage()).path,page.path);
  await button.tap();
  const returned = await pageAt(mp,'pages/index/index');
  await wait(1500);
  assert.equal((await mp.currentPage()).path,returned.path);
  const action = {targetId,route,action:'redirect',buildSha256,screenshotSha256:hash(png),
    timestamp:new Date().toISOString(),ok:true,start,url,redirect:page.path,button:'返回首页',returned:returned.path,boxes};
  save(path.join(dir,'shot.png'),png);
  save(path.join(dir,'interaction.json'),action);
  return {targetId, capturedAt,...dimensions(png),sha256:action.screenshotSha256};
}

const contract = read(path.join(root,'docs/design-evidence/guard-design-contract.json'));
assert.deepEqual(validateGuardContract(contract,root),[]);
const session = build('parent');
const stamp = read(path.join(root,'parent/dist/build/mp-weixin/design-build.json'));
assert.equal(session.source,stamp.sourceSha256);
assert.equal(session.session,stamp.createdAt);
const folder = path.resolve(process.env.DESIGN_EVIDENCE_ROOT || defaultEvidenceRoot(root),'guards',stamp.sha256);
const {mp} = await connect(session,true);
let errors = 0;
mp.on('exception',()=>errors++);
mp.on('console',e=>{if(e.type==='error')errors++;});
try {
  for(const guard of contract.guards) {
    const dir = path.join(folder,guard.targetId.replaceAll(':','_'));
    const record = path.join(dir,'capture.json');
    if (process.argv.includes('--resume') && fs.existsSync(record)) {
      const saved = read(record);
      const interaction = read(path.join(dir,'interaction.json'));
      if (saved.sha256===hash(fs.readFileSync(path.join(dir,'shot.png'))) &&
          interaction.screenshotSha256===saved.sha256 && interaction.buildSha256===stamp.sha256 &&
          interaction.targetId===guard.targetId && saved.consoleErrors===0) {
        console.log(guard.targetId,'续用'); continue;
      }
    }
    errors=0;
    try {
      const result = await check(mp,guard,stamp.sha256,dir);
      assert.equal(errors,0,'console/pageerror');
      save(record,{...result,consoleErrors:errors,session:session.session});
      console.log(guard.targetId,'返回首页通过',result.sha256.slice(0,10));
    } catch(e) {
      process.exitCode=1;
      console.error(guard.targetId,e.message);
    }
  }
} finally { await mp.disconnect(); }
