import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { select, round4, hash, dimensions, loadShot, save, validate } from './core.mjs';
import { checkLogin, measuredStyle, screenshot } from './live.mjs';
import { inspectCapture } from './captures.mjs';

test('微信计算样式必须读到全部四角，一致时才可合并', async () => {
  const el = { style: key => key.endsWith('radius') ? '26px' : 'none' };
  const result = await measuredStyle(el);
  assert.equal(result.borderRadius, '26px');
  assert.equal(result.borderBottomRightRadius, '26px');
  assert.equal(result.backgroundImage, 'none');
  for (const bad of [null, '', '0px']) {
    await assert.rejects(measuredStyle({ style: key => key === 'border-bottom-left-radius' ? bad : el.style(key) }));
  }
});

const item = select(['parent:11'])[0];
const session = {session:'2026-12-13T10:00:00Z',source:'build'};
function header(width = 390, height = 844) {
  const data = Buffer.alloc(33);
  data.write('89504e470d0a1a0a0000000d49484452',0,'hex');
  data.writeUInt32BE(width,16);
  data.writeUInt32BE(height,20);
  return data;
}
const png = header();

test('采集进度区分旧构建、同页不同目标与截图篡改', t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(),'dna-triage-'));
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
  const stamp = {sha256:'current',createdAt:'2026-12-13T10:00:00Z'};
  const row = {app:'parent',id:'11-growth:empty',kind:'state'};
  const dir = path.join(folder,'parent',stamp.sha256,'11-growth','empty');
  const check = () => inspectCapture(row,'empty',stamp,folder);
  assert.equal(check(),'missing');
  save(path.join(dir,'shot.png'),png);
  const capture = {state:'empty',capturedAt:'2026-12-13T10:01:00Z',consoleErrors:0,sha256:hash(png)};
  const interaction = {targetId:row.id,ok:true,buildSha256:stamp.sha256,screenshotSha256:hash(png)};
  save(path.join(dir,'capture.json'),capture);
  save(path.join(dir,'interaction.json'),interaction);
  assert.equal(check(),'captured');
  assert.equal(inspectCapture({...row,id:'11-growth'},'empty',stamp,folder),'incomplete');
  save(path.join(dir,'interaction.json'),{...interaction,buildSha256:'old'});
  assert.equal(check(),'incomplete');
  save(path.join(dir,'shot.png'),Buffer.concat([png,Buffer.from('changed')]));
  assert.equal(check(),'invalid');
});
const meta = {app:item.app, slug:item.slug, actual:item.route, ...session, ...dimensions(png),
  errors:0, exceptions:0, sha256:hash(png), capturedAt:'2026-12-13T10:01:00Z'};

test('第四轮从设计锁定位 7 个不同参考稿，排除未注册和受保护页面',()=>{
  const pages = select([...round4, round4[0]]);
  assert.equal(new Set(pages.map(x=>x.ref)).size,7);
  assert.ok(pages.every(x=>fs.existsSync(x.ref)));
  for (const key of ['parent:14','parent:../11','toString']) assert.throws(()=>select([key]));
});

test('原始截图尺寸独立于模拟器逻辑尺寸',()=>{
  assert.throws(()=>dimensions(header(381,823)),/381×823/);
  assert.throws(()=>dimensions(Buffer.alloc(32)),/PNG/);
});

test('路由、版本、异常、截图时间及设计指纹不符均拒绝复用',()=>{
  validate(item,session,meta,png);
  for (const bad of [{actual:'pages/auth/login'},{source:'old'},{session:'old'},{errors:1},
    {exceptions:1},{issue:'timeout'},{capturedAt:'2020-01-01'},{design:'other'},{sha256:'bad'}]) {
    assert.throws(()=>validate(item,session,{...meta,...bad},png));
  }
});

test('断点文件接受原图，拒绝被改动的截图',t=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'dna-review-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const stem = path.join(dir,item.app,item.slug);
  save(stem+'.json',meta);
  save(stem+'.png',png);
  assert.deepEqual(loadShot(dir,item,session).meta,meta);
  save(stem+'.png',Buffer.concat([png,Buffer.from('modified')]));
  assert.throws(()=>loadShot(dir,item,session),/sha256/);
});

test('自动化超时才重试，缩放错误立即终止',async()=>{
  let count = 0;
  const mp = {screenshot:async()=>{
    if (++count === 1) throw Error('timeout waiting for automator response');
    return png.toString('base64');
  }};
  assert.deepEqual(await screenshot(mp,async()=>{}),png);
  assert.equal(count,2);
  await assert.rejects(screenshot({screenshot:async()=>header(381,823)},async()=>assert.fail()),/381/);
});

test('只读预检不导航，实时模式仅允许 401 时回首页刷新一次',async()=>{
  let calls = 0;
  const mp = {evaluate:async()=> 'HTTP 401 / 40100',callWxMethod:async(method,data)=>{
    assert.equal(method,'reLaunch');
    assert.equal(data.url,'/pages/index/index');
    calls++;
  }};
  await assert.rejects(checkLogin(mp,'teacher',false),/401/);
  assert.equal(calls,0);
  await assert.rejects(checkLogin(mp,'teacher',true,async()=>{}),/401/);
  assert.equal(calls,1);
});
