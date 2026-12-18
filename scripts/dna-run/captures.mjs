// Local capture triage only. This never accepts a target or submits an image.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { defaultEvidenceRoot, ensureBuildManifest } from '../design-evidence.mjs';
import { base, dimensions, hash, read, root, save } from './core.mjs';
import { inventory } from './plan.mjs';

// A standalone state owns the first interaction. Its page needs a second run.
function inspectPageRepeat(dir, row, state, stamp, capture, first) {
  if (first.state !== state || !first.route || first.ok !== true ||
      first.buildSha256 !== stamp.sha256 || first.screenshotSha256 !== capture.sha256) return 'incomplete';
  const files = ['page-repeat.json','page-repeat-interaction.json','page-second-shot.png']
    .map(name => path.join(dir,name));
  if (!files.every(file => fs.existsSync(file))) return 'incomplete';
  const repeat = read(files[0]);
  const trace = read(files[1]);
  const png = fs.readFileSync(files[2]);
  dimensions(png);
  const digest = hash(png);
  if (repeat.original !== capture.sha256 || repeat.checkSha256 !== digest ||
      repeat.buildSha256 !== stamp.sha256 || !Object.keys(capture.data ?? {}).length ||
      !isDeepStrictEqual(repeat.data,capture.data)) return 'invalid';
  if (trace.targetId !== row.id || trace.state !== state || trace.route !== first.route ||
      trace.driver !== first.driver || trace.driver !== 'wechat_automator' ||
      trace.ok !== true || trace.buildSha256 !== stamp.sha256 ||
      trace.screenshotSha256 !== capture.sha256 || trace.repeatSha256 !== digest) return 'incomplete';
  const times = [capture.capturedAt,first.timestamp,trace.start,trace.repeatCapturedAt,
    repeat.measuredAt,trace.timestamp].map(Date.parse);
  if (!times.every((t,i) => Number.isFinite(t) && (!i || t >= times[i-1]))) return 'invalid';
  return 'captured';
}

export function inspectCapture(row, state, stamp, folder) {
  const guard = row.kind === 'guard';
  const slug = row.id.split(':')[0];
  const dir = guard ? path.join(folder,'guards',stamp.sha256,row.id.replaceAll(':','_'))
    : path.join(folder,row.app,stamp.sha256,slug,state);
  const file = path.join(dir,'shot.png');
  if (!fs.existsSync(file)) return 'missing';
  try {
    const capture = read(path.join(dir,'capture.json'));
    const png = fs.readFileSync(file);
    dimensions(png);
    const digest = hash(png);
    if (capture.sha256 !== digest || capture.consoleErrors !== 0 ||
        !(Date.parse(capture.capturedAt) >= Date.parse(stamp.createdAt))) return 'invalid';
    if (!guard && capture.state !== state) return 'invalid';
    const after = row.id === '32-unavailable' && state === 'return-home';
    const act = read(path.join(after ? path.join(dir,'../default') : dir,'interaction.json'));
    if (row.app === 'parent' && row.kind === 'page' && row.states.includes(state) &&
        act.targetId === row.id + ':' + state) {
      return inspectPageRepeat(dir,row,state,stamp,capture,act);
    }
    if (act.targetId !== row.id || act.buildSha256 !== stamp.sha256 || !act.ok ||
        (after ? act.afterSha256 : act.screenshotSha256) !== digest) return 'incomplete';
    return 'captured';
  } catch { return 'invalid'; }
}

function main() {
  const local = file => read(path.join(root,file));
  const rows = inventory(local('docs/design-previews/2026-11-13-parent-dna-opendesign/parent-dna.lock.json'),
    local('docs/design-previews/2026-11-19-teacher-dna-validation/teacher-dna.lock.json'),
    local('docs/design-evidence/guard-design-contract.json').guards);
  const folder = process.env.DESIGN_EVIDENCE_ROOT || defaultEvidenceRoot(root);
  const out = {};
  for (const app of ['parent','teacher']) {
    const stamp = ensureBuildManifest(root, app);
    const counts = {}, states = {};
    for (const row of rows.filter(r=>r.app===app)) {
      states[row.id] = {};
      for (const state of row.states) {
        const status = inspectCapture(row,state,stamp,folder);
        states[row.id][state] = status;
        counts[status] = (counts[status] || 0) + 1;
      }
    }
    out[app] = {build:stamp.sha256,session:stamp.createdAt,counts,states};
    console.log(app, counts);
  }
  save(path.join(base,'captures.json'),out);
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) main();
