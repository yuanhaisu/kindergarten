import fs from 'node:fs';
import path from 'node:path';

// The miniapp consumes the website's v2 agreement copy directly.
const site = 'website/content/site.ts';
const pages = new Set(['parent/src/pages/auth/consent.vue', 'parent/src/pages/auth/policy.vue']);

export function policyInputFor(source) {
  return pages.has(source?.replaceAll('\\', '/')) ? site : null;
}

export function policyBuildInputs(root, surface) {
  if (surface !== 'parent' || ![...pages].some(name => fs.existsSync(path.join(root, name)))) return [];
  const file = path.join(root, site);
  if (!fs.statSync(file).isFile()) throw Error('Expected file ' + site);
  return [file];
}
