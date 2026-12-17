// Local capture triage only. This never accepts a target or submits an image.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { defaultEvidenceRoot, ensureBuildManifest } from '../design-evidence.mjs';
import { base, dimensions, hash, read, root, save } from './core.mjs';
import { inventory } from './plan.mjs';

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
