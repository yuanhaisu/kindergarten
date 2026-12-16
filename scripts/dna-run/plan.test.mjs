import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { hash, save } from './core.mjs';
import { inventory, inspect, titleRisks, radiusRisks } from './plan.mjs';
import { checkpointFor } from './vision-checkpoint.mjs';

test('固定 px 令牌按原值核对，仍报告偏离的字号和圆角', () => {
  const files=[{source:'page.vue',text:'font-size: $typography-font-size-h1;\nborder-radius: $border-radius-full;'}];
  const tokens='$typography-font-size-h1: 30px;\n$border-radius-full: 9999px;';
  assert.deepEqual(titleRisks(files,tokens,30,0.5),[]);
  assert.deepEqual(radiusRisks(files,tokens,9999,0.5),[]);
  assert.equal(titleRisks(files,tokens,28,0.5)[0].estimated,30);
  assert.equal(radiusRisks(files,tokens,9990,0.5)[0].estimated,9999);
});

test('隐藏页不计入正式页面，受限入口与功能基线独立统计', () => {
  const rows = inventory({pages:{'32-unavailable':{},hidden:{status:'hidden'}},states:{'11-growth:empty':{state:'empty'}}},
    {v1:{},baseline:{'06-growth-index':{}}},[{targetId:'hidden:guard'}]);
  assert.deepEqual(rows.map(r=>r.states.length),[2,1,4,1]);
  assert.equal(inspect(rows[0],null,null),'pending');
  assert.equal(inspect(rows[3],null,null),'missing');
  assert.equal(inspect(rows[0],{sha256:'same',createdAt:'today'},{build:{sha256:'same',createdAt:'yesterday'}}),'stale');
  assert.equal(inspect(rows[0],{sha256:'a',createdAt:'x'},{build:{sha256:'a',createdAt:'x'},screenshots:[]}), 'missing');
});

test('仅报告超出 390px 容差的未换算 H1', () => {
  const files=[{source:'example.vue',text:'font-size: $typography-font-size-h1;\nfont-size: calc($typography-font-size-h1 / 2rpx * 1px);'}];
  assert.deepEqual(titleRisks(files,'$typography-font-size-h1: 60rpx;',30,0.5).map(i=>i.line),[1]);
  assert.equal(titleRisks(files,'$typography-font-size-h1: 60rpx;',30,1.5).length,0);
});

test('圆角扫描包括单行样式，排除已换算的值', () => {
  const files=[{source:'pill.vue',text:'.pill { border-radius: $border-radius-full; }\nborder-radius: calc($border-radius-full / 2rpx * 1px);'}];
  const risks=radiusRisks(files,'$border-radius-full: 19998rpx;',9999,0.5);
  assert.deepEqual(risks.map(r=>r.line),[1]);
  assert.equal(Math.floor(risks[0].estimated),10398);
});

test('同批次保留失败原文，换图、换模型、换提示词和损坏记录不能复用', t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dna-parts-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'fixture'), out=path.join(dir,'out');
  save(file,'fixture');
  const entry={file,page:'demo',state:'empty',sha:hash('fixture'),prompt:'review'};
  const reviewer={model:'example'};
  const checkpoint=checkpointFor(out,entry,reviewer);
  const raw=JSON.stringify({verdict:'fail',blocking:['clipped']});
  const record={...entry,...reviewer,...JSON.parse(raw),raw,parse_ok:true,reviewed_at:new Date().toISOString()};
  checkpoint.store(record);
  assert.deepEqual(checkpointFor(out,entry,reviewer).load(JSON.parse),record);
  assert.equal(checkpointFor(out,entry,{model:'other'}).load(JSON.parse),undefined);
  assert.equal(checkpointFor(out,{...entry,prompt:'changed'},reviewer).load(JSON.parse),undefined);
  assert.equal(checkpointFor(out,{...entry,state:'other'},reviewer).load(JSON.parse),undefined);
  save(path.join(out+'.parts',fs.readdirSync(out+'.parts')[0]),'broken');
  assert.equal(checkpoint.load(JSON.parse),undefined);
  save(file,'changed');
  assert.throws(()=>checkpointFor(out,entry,reviewer),/不一致/);
  assert.throws(()=>checkpoint.store(record),/变化/);
});
