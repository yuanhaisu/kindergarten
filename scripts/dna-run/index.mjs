import path from 'node:path';
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { spawnSync } from 'node:child_process';
import { root, base, build, loadShot, select, round4, compare, save, validate, read } from './core.mjs';
import { connect, capture } from './live.mjs';

const {values:args} = parseArgs({options:{
  from:{type:'string'}, live:{type:'boolean'}, preflight:{type:'boolean'}, pages:{type:'string'},
  run:{type:'string'}, resume:{type:'boolean'}, tests:{type:'string',default:'none'}, help:{type:'boolean'}
}});
const usage = 'npm run design:review -- (--preflight | --live | --from <截图目录>) [--pages teacher:06,parent:11] [--run <批次名> --resume] [--tests related|all|none]';
if (args.help) { console.log(usage); process.exit(0); }
const name = args.run ?? new Date().toISOString().replace(/[:.]/g,'-');
if ([args.from,args.live,args.preflight].filter(Boolean).length !== 1 ||
    !/^[a-zA-Z0-9_-]{1,80}$/.test(name) || !['related','all','none'].includes(args.tests) ||
    (args.resume && (!args.live || !args.run))) {
  console.error(usage); process.exit(1);
}
const out = path.join(base,'runs',name);
if (fs.existsSync(out) && !args.resume) throw Error('批次已存在，请换名或使用 --resume');
const mode = args.live ? '实时采集' : args.from ? '历史复核' : '环境预检';
const previous = args.resume ? read(path.join(out,'status.json')) : null;
const items = select(args.pages?.split(',') ?? previous?.selection ?? round4);
const selection = items.map(item=>item.key);
if (previous && (previous.mode !== mode || previous.selection.join() !== selection.join())) {
  throw Error('续跑必须使用原实时批次及相同页面');
}
const state = {mode, selection, startedAt:previous?.startedAt ?? new Date().toISOString(), tests:{}, environment:{}, pages:{}};
const escape = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
function checkpoint() {
  state.updatedAt = new Date().toISOString();
  save(path.join(out,'status.json'),state);
}
function tests(app, group) {
  const cwd = path.join(root,app);
  const files = fs.readdirSync(path.join(cwd,'tests')).filter(n => n.endsWith('.test.mjs') &&
    (args.tests === 'all' || group.some(item => n.startsWith(item.scope + '-'))));
  if (!files.length) throw Error('没有匹配的测试');
  const log = path.join(out,app+'.log');
  const fd = fs.openSync(log,'w');
  try {
    const r = spawnSync(process.execPath,['--test','--test-reporter=tap',...files.map(n=>'tests/'+n)],
      {cwd,stdio:['ignore',fd,fd],windowsHide:true});
    const count = fs.readFileSync(log,'utf8').match(/^# pass (\d+)/m)?.[1];
    state.tests[app] = {files, pass:Number(count), ok:r.status===0 && Number(count)>0};
    if (!state.tests[app].ok) throw Error('测试失败，请检查 '+log);
    console.log(app,'测试通过',count);
  } finally { fs.closeSync(fd); }
}
function failure(e) {
  process.exitCode = 1;
  return String(e.message).split('\n')[0].slice(0,180);
}

checkpoint();
for (const app of new Set(items.map(i=>i.app))) {
  const group = items.filter(i=>i.app === app);
  let client;
  try {
    if (args.tests !== 'none') tests(app,group);
    const session = build(app);
    if (!args.from) client = await connect(session, !!args.live);
    state.environment[app] = {...session, model:client?.model, live:!!client};
    console.log(app,client ? '登录与原图尺寸正常' : '构建一致');
    checkpoint();
    if (args.preflight) continue;
    for (const item of group) {
      try {
        let shot, origin;
        if (args.from) {
          shot = loadShot(path.resolve(args.from),item,session);
          origin = '历史复核';
        } else if (args.resume) {
          try {
            shot = loadShot(out,item,session);
            origin = '续用';
          } catch { /* Missing, stale or damaged files must be recaptured. */ }
        }
        if (!shot) {
          shot = await capture(client,item,session);
          validate(item,session,shot.meta,shot.png);
          origin = '新采集';
        }
        const stem = app+'/'+item.slug;
        const file = path.join(out,stem);
        if (origin !== '续用') {
          save(file+'.png',shot.png);
          save(file+'.json',shot.meta);
        }
        const ref = fs.readFileSync(item.ref);
        save(file+'.ref.png',ref);
        const result = compare(file+'.ref.png',file+'.png');
        state.pages[item.key] = {origin,stem,capturedAt:shot.meta.capturedAt,...result};
        console.log(item.key,origin,result.cached?'缓存':'计算',result.pass?'配色通过':'需复核',result.mean);
      } catch (e) {
        state.pages[item.key] = {error:failure(e)};
        console.error(item.key,state.pages[item.key].error);
      }
      checkpoint();
    }
  } catch (e) {
    state.environment[app] = {error:failure(e)};
    console.error(app,state.environment[app].error);
  } finally {
    if (client) await client.mp.disconnect();
    checkpoint();
  }
}
const rows = Object.entries(state.pages).sort(([,a],[,b])=>Number(!!a.pass)-Number(!!b.pass));
const flagged = rows.filter(([,r])=>r.pass === false).length;
const summary = mode+' · 完成 '+rows.filter(([,r])=>r.stem).length+' 页 · 配色需复核 '+flagged+' 页';
const html = `<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>双端设计复核</title><style>body{max-width:980px;margin:auto;padding:24px;background:#f7f4ec;color:#173220;font:16px/1.6 system-ui}details{margin:14px 0;padding:16px;border-radius:14px;background:white}summary{cursor:pointer}a{color:inherit}section{display:flex;gap:2%}figure{width:49%;margin:12px 0}img{width:100%}strong{color:#9c3923}</style>
<h1>${summary}</h1><p>批次 ${name} · <a href="status.json">进度与构建记录</a></p>
<p>配色初筛不代表最终验收。历史复核与续用保留原采集时间。请结合数据状态和版式判断。</p>
${Object.entries(state.environment).map(([app,v])=>'<p>'+app+' · '+escape(v.error ?? (v.live?'预检通过':'已核对构建'))+(state.tests[app]?' · 测试通过 '+state.tests[app].pass:'')+'</p>').join('')}
${rows.map(([key,r])=>r.error?'<p><strong>'+key+' '+escape(r.error)+'</strong></p>':
`<details><summary>${key} · ${r.origin} · ${r.pass?'配色通过':'<strong>需复核</strong>'} · 平均 ΔE ${r.mean} · 最大 ΔE ${r.max} · 覆盖率偏差 ${r.drift}</summary>
<small>${escape(r.capturedAt)}</small><section>${['.ref.png','.png'].map((ext,i)=>`<figure><figcaption>${i?'模拟器原图':'设计稿'}</figcaption><a href="${r.stem+ext}"><img loading="lazy" src="${r.stem+ext}"></a></figure>`).join('')}</section></details>`).join('')}</html>`;
save(path.join(out,'index.html'),html);
console.log(summary,path.join(out,'index.html'));
