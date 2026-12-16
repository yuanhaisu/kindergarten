import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { buildFingerprint, sourceFingerprint, designFingerprint } from '../design-evidence.mjs';

export const root = fileURLToPath(new URL('../../', import.meta.url));
export const base = path.join(root, '_verify/dna-run');
export const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
export const hash = data => createHash('sha256').update(data).digest('hex');
export function save(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(temp, typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data, null, 2));
  fs.renameSync(temp, file);
}

export const round4 = ['teacher:01','teacher:06','teacher:03','teacher:03b','teacher:03a','parent:11','parent:15'];
// Only enable a new route after identifying a stable ready marker and its test scope.
const cases = {
  'teacher:01': ['growth', '.photo-add'],
  'teacher:02': ['home', '.more-row'],
  'teacher:03': ['notice', '.field-input'],
  'teacher:03a': ['notice', '.preview-title'],
  'teacher:03b': ['notice', '.sheet-title'],
  'teacher:06': ['growth', '.record-card'],
  'teacher:07': ['growth', '.record-card'],
  'teacher:08': ['notice', '.notice-card'],
  'teacher:09': ['task', '.task-card'],
  'teacher:10a': ['task', '.card-title'],
  'parent:11': ['growth', '.record-body'],
  'parent:15': ['album', '.feature-card'],
  'parent:21': ['task', '.task-row'],
  'parent:29': ['settings', '.row-switch']
};
export function select(keys) {
  const catalog = {};
  return [...new Set(keys)].map(key => {
    if (!Object.hasOwn(cases, key)) throw Error('未注册场景 ' + key);
    const [app, id] = key.split(':');
    const [scope, marker] = cases[key];
    const dir = path.join(root, 'docs/design-previews', app === 'parent'
      ? '2026-11-13-parent-dna-opendesign' : '2026-11-19-teacher-dna-validation');
    const lock = catalog[app] ??= read(path.join(dir, app + '-dna.lock.json'));
    const page = Object.values(lock.pages ?? {...lock.v1, ...lock.baseline})
      .find(p => (p.slug ?? p.face).split('-')[0] === id);
    if (!page || page.status === 'hidden') throw Error('场景不可用 ' + key);
    const slug = page.slug ?? page.face;
    const variant = key === 'parent:21' ? '-record' : '';
    const ref = path.join(dir, page.designDir ?? 'parent-chosen/' + slug, 'preview' + variant + '.png');
    return {key, app, slug, marker, scope, route: page.route, design: page.designSha256 ?? page.designSha, ref};
  });
}
export function build(app) {
  const dir = path.join(root, app, 'dist/build/mp-weixin');
  const s = read(path.join(dir, 'design-build-session.json'));
  const config = read(path.join(dir, 'project.config.json'));
  if (s.surface !== app || s.attestation !== 'build-command' || !s.completedAt ||
      s.sourceSha256 !== sourceFingerprint(root, app) || s.designSha256 !== designFingerprint(root, app) ||
      s.distSha256 !== buildFingerprint(root, app)) throw Error(app + ' 构建已失效，请重新构建');
  if (config.setting?.urlCheck !== true || !config.appid) throw Error(app + ' 域名校验或 AppID 异常');
  return {app, appid: config.appid, source: s.sourceSha256, session: s.completedAt};
}
export function dimensions(png) {
  if (png.length < 33 || png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
      png.toString('ascii',12,16) !== 'IHDR') throw Error('非 PNG 文件');
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  if (width !== 390 || height !== 844) throw Error('原图 ' + width + '×' + height + '，请最大化开发者工具并设置 100%');
  return {width, height};
}
export function validate(item, session, meta, png) {
  const expected = {app:item.app, slug:item.slug, actual:item.route, session:session.session,
    source:session.source, sha256:hash(png), ...dimensions(png), errors:0, exceptions:0};
  for (const [key, value] of Object.entries(expected)) {
    if (meta[key] !== value) throw Error('截图校验失败 ' + key);
  }
  if (meta.issue || (meta.design && meta.design !== item.design) ||
      !(Date.parse(meta.capturedAt) >= Date.parse(session.session))) throw Error('截图状态、设计或时间异常');
}
export function loadShot(dir, item, session) {
  const stem = path.join(dir, item.app, item.slug);
  const meta = read(stem + '.json'), png = fs.readFileSync(stem + '.png');
  validate(item, session, meta, png);
  return {meta, png};
}

function tool(script, args) {
  const r = spawnSync(process.execPath, [script, ...args], {encoding:'utf8', windowsHide:true, timeout:60000});
  if (r.status !== 0 && !(script.endsWith('verify.mjs') && r.status === 2)) {
    throw Error('配色工具运行失败 ' + path.basename(script) + ' ' + (r.error?.message ?? r.stderr?.slice(0,180)));
  }
  return JSON.parse(r.stdout);
}
export function compare(ref, shot, cache = path.join(base,'cache')) {
  const dir = path.join(root,'.agents/skills/design-dna/scripts');
  const scripts = ['measure-colors','verify','color-math'].map(name => path.join(dir,name+'.mjs'));
  const fingerprint = hash(scripts.map(file => hash(fs.readFileSync(file))).join('') + hash(fs.readFileSync(ref)));
  const measured = path.join(cache,fingerprint+'.json');
  if (!fs.existsSync(measured)) save(measured,tool(scripts[0],[ref]));
  const result = path.join(cache, fingerprint + '-' + hash(fs.readFileSync(shot)) + '.json');
  const cached = fs.existsSync(result);
  const d = cached ? read(result) : tool(scripts[1],[shot,measured]);
  if (typeof d.pass !== 'boolean' || ![d.meanDeltaE,d.maxDeltaE,d.coverageDrift].every(Number.isFinite)) {
    throw Error('无效的配色检查结果');
  }
  if (!cached) save(result,d);
  return {cached, pass:d.pass, mean:d.meanDeltaE, max:d.maxDeltaE, drift:d.coverageDrift};
}
