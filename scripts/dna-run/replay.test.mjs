import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hash } from './core.mjs';
import { verified } from './replay.mjs';
import { estimate } from './vision-budget.mjs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('vision estimate checks binding, bounds, duplicates and worst-case retries', t=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'dna-budget-'));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const dir=path.join(tmp,'images');
  fs.mkdirSync(dir);
  const file=path.join(dir,'shot.png');
  const header=Buffer.alloc(33);
  header.write('89504e470d0a1a0a0000000d49484452',0,'hex');
  header.writeUInt32BE(390,16);
  header.writeUInt32BE(844,20);
  fs.writeFileSync(file,header);
  const entry={file,page:'03-bind',state:'bound',prompt:'test',sha:hash(header)};
  assert.deepEqual(estimate([entry],dir,3),{images:1,maxCalls:3});
  for (const limit of [2,NaN,Infinity,3.1]) assert.throws(()=>estimate([entry],dir,limit),/预算/);
  assert.throws(()=>estimate([entry,entry],dir),/重复/);
  assert.throws(()=>estimate([],dir),/为空/);
  assert.throws(()=>verified(dir,file,'bad'),/SHA256/);
  fs.copyFileSync(file,path.join(tmp,'outside.png'));
  assert.throws(()=>verified(dir,'../outside.png',entry.sha),/越界/);
  header.writeUInt32BE(381,16);
  fs.writeFileSync(file,header);
  assert.throws(()=>estimate([entry],dir),/SHA256/);
  assert.throws(()=>estimate([{...entry,sha:hash(header)}],dir),/381/);
});

test('retired external review commands reject sending before reading files',()=>{
  for(const file of ['./vision-budget.mjs','../dna-review/vision.mjs']){
    const result=spawnSync(process.execPath,[fileURLToPath(new URL(file,import.meta.url)),'--send-reviewed'],{encoding:'utf8'});
    assert.notEqual(result.status,0);
    assert.match(result.stderr,/外部视觉评审已停用/);
  }
});
