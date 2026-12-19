import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const index = 'docs/knowledge/README.md';
const status = 'docs/status/miniapp-acceptance.md';
const runbook = 'docs/runbooks/wechat-dna.md';
const topics = fs.readdirSync(path.join(root,'docs/knowledge'))
  .filter(name=>name.endsWith('.md')).map(name=>'docs/knowledge/'+name);

function links(file) {
  const content = fs.readFileSync(path.join(root,file),'utf8').replace(/```[\s\S]*?```/g,'');
  const targets = new Set();
  for (const [,href] of content.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
    if (/^(https?:|mailto:|#)/i.test(href)) continue;
    const target = path.resolve(root,path.dirname(file),decodeURIComponent(href.split('#')[0]));
    const rel = path.relative(root,target).split(path.sep).join('/');
    assert.ok(!path.isAbsolute(rel) && !rel.startsWith('../') && fs.existsSync(target),file+' -> '+href);
    targets.add(rel);
  }
  return targets;
}

test('release freeze and triage are reachable from both session entry points',()=>{
  const readiness = 'docs/status/release-readiness.md';
  const handoff = links(readiness);
  for (const entry of ['AGENTS.md', index]) {
    const paths = links(entry);
    assert.ok(paths.has(readiness), entry);
    for (const topic of ['defect-management', 'release-management']) {
      const file = 'docs/knowledge/'+topic+'.md';
      assert.ok(paths.has(file) && handoff.has(file), file);
    }
  }
});

test('knowledge links work without local evidence, private skills or a device',()=>{
  for (const file of [...topics,status,runbook,'docs/handoffs/README.md','scripts/dna-run/README.md']) links(file);
});

test('new sessions can find the index, handoff and specialist guides',()=>{
  const entry = links('AGENTS.md');
  const catalog = links(index);
  for (const target of [index,status,runbook,'docs/tests/miniapp-device.md'])
    assert.ok(entry.has(target),'missing AGENTS link to '+target);
  for (const target of [...topics,status,runbook,'docs/tests/miniapp-device.md'])
    if (target!==index) assert.ok(catalog.has(target),'missing index link to '+target);
  assert.ok(links(status).has(runbook));
});
