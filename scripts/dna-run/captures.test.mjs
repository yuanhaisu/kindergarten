import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hash, read, root, save } from './core.mjs';
import { inspectCapture } from './captures.mjs';
import { inventory } from './plan.mjs';

const parent = read(path.join(root,'docs/design-previews/2026-11-13-parent-dna-opendesign/parent-dna.lock.json'));
const rows = inventory(parent, {v1:{},baseline:{}}, []);
const stamp = {sha256:'current',createdAt:'2026-12-17T00:00:00Z'};
const time = n => new Date(Date.parse(stamp.createdAt) + n * 1000).toISOString();

test('独立状态和同目录的页面复测分别清点', t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(),'dna-repeat-'));
  t.after(() => fs.rmSync(folder,{recursive:true,force:true}));
  const png = Buffer.alloc(33);
  png.write('89504e470d0a1a0a0000000d49484452',0,'hex');
  png.writeUInt32BE(390,16);
  png.writeUInt32BE(844,20);
  const second = Buffer.concat([png,Buffer.from('repeat')]);
  const pairs = rows.filter(r => r.kind === 'state' &&
    rows.some(p => p.kind === 'page' && p.id === r.id.split(':')[0] && p.states.includes(r.states[0])));
  assert.equal(pairs.length,13);
  for (const entry of pairs) {
    const [state] = entry.states;
    const page = rows.find(p => p.id === entry.id.split(':')[0]);
    const dir = path.join(folder,'parent',stamp.sha256,page.id,state);
    const put = (name,value) => save(path.join(dir,name),value);
    const check = (row=page) => inspectCapture(row,state,stamp,folder);
    const data = {title:{box:{width:98}}};
    const act = {targetId:entry.id,state,route:parent.pages[page.id].route,ok:true,driver:'wechat_automator',
      timestamp:time(3),buildSha256:stamp.sha256,screenshotSha256:hash(png)};
    put('shot.png',png);
    put('capture.json',{state,sha256:hash(png),consoleErrors:0,capturedAt:time(1),data});
    put('interaction.json',act);
    assert.equal(check(entry),'captured');
    assert.equal(check(),'incomplete');
    const repeat = {data,original:hash(png),buildSha256:stamp.sha256,checkSha256:hash(second),measuredAt:time(6)};
    const trace = {...act,targetId:page.id,start:time(4),timestamp:time(7),repeatSha256:hash(second),repeatCapturedAt:time(5)};
    put('page-repeat.json',repeat);
    put('page-repeat-interaction.json',trace);
    assert.equal(check(),'incomplete');
    put('page-second-shot.png',second);
    assert.equal(check(),'captured',page.id);
    for (const change of [{ok:false},{state:'wrong'},{route:'other'},{targetId:entry.id},{driver:'other'},
      {start:time(1)},{repeatCapturedAt:time(-1)},{buildSha256:'old'},{repeatSha256:'wrong'},{screenshotSha256:'wrong'}]) {
      put('page-repeat-interaction.json',{...trace,...change});
      assert.notEqual(check(),'captured');
    }
    put('page-repeat-interaction.json',trace);
    for (const change of [{original:'wrong'},{data:{}},{measuredAt:time(-1)},{checkSha256:'wrong'},{buildSha256:'old'}]) {
      put('page-repeat.json',{...repeat,...change});
      assert.notEqual(check(),'captured');
    }
    put('page-repeat.json',repeat);
    put('page-second-shot.png',png);
    assert.equal(check(),'invalid');
    assert.equal(check(entry),'captured');
    put('page-second-shot.png',second);
    put('interaction.json',{...act,ok:false});
    assert.notEqual(check(),'captured');
  }
});
