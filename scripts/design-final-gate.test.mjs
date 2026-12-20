import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { validateParentFinal, validateTeacherFinal, validateParentEvidenceCheck, validateTeacherEvidenceCheck, validateGuardManifest, validateGuardContract } from './design-final-gate.mjs';
import { validateTargetEvidence } from './design-evidence.mjs';
import { requiredScreenshotStates } from './design-state-matrix.mjs';

const NOW = new Date().toISOString();
const at = (minutes) => new Date(Date.parse(NOW) + minutes * 60 * 1000).toISOString();
const HASH = 'a'.repeat(64);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CURRENT = {
  designSha256: HASH,
  codeSha256: HASH,
  depsSha: HASH,
  supportSha256: HASH,
  sharedSha256: HASH,
  tokenSha256: HASH,
  buildSha256: HASH,
  buildCommit: 'synthetic',
  buildTree: 'synthetic-tree',
  buildDirty: false,
  buildSourceSha256: HASH,
  buildDesignSourceSha256: HASH,
  policySha256: HASH,
};

const PARENT_PAGES = [
  '01-home', '02-login', '03-bind', '04-consent', '05-policy', '06-notice-index',
  '07-notice-detail', '07a-notice-confirm', '08-leave-index', '09-leave-create',
  '10-leave-detail', '11-growth', '12-growth-detail', '13-growth-album',
  '14-growth-report', '15-album-index', '16-album-detail', '17-pickup',
  '18-pickup-qrcode', '19-pickup-authorized', '20-pickup-authorized-create',
  '21-tasks', '22-tasks-detail', '23-tasks-wall', '24-points', '25-class',
  '26-calendar', '27-student', '28-feedback', '29-settings', '30-messages',
  '31-profile', '32-unavailable',
];
const HIDDEN = ['14-growth-report', '23-tasks-wall', '24-points', '28-feedback'];
const V1 = PARENT_PAGES.filter((slug) => !HIDDEN.includes(slug));
const STATES = [
  ['06-notice-index:empty', '06-notice-index', 'empty', 'state=empty'],
  ['08-leave-index:empty', '08-leave-index', 'empty', 'state=empty'],
  ['09-leave-create:error', '09-leave-create', 'error', 'state=error'],
  ['10-leave-detail:cancelled', '10-leave-detail', 'cancelled', 'state=cancelled'],
  ['11-growth:empty', '11-growth', 'empty', 'state=empty'],
  ['15-album-index:empty', '15-album-index', 'empty', 'state=empty'],
  ['17-pickup:away', '17-pickup', 'away', 'state=away'],
  ['17-pickup:done', '17-pickup', 'done', 'state=done'],
  ['19-pickup-authorized:detail', '19-pickup-authorized', 'detail', 'state=detail'],
  ['19-pickup-authorized:empty', '19-pickup-authorized', 'empty', 'state=empty'],
  ['21-tasks:empty', '21-tasks', 'empty', 'fixture=record&state=empty'],
  ['30-messages:detail', '30-messages', 'detail', 'state=detail'],
  ['30-messages:empty', '30-messages', 'empty', 'state=empty'],
];

function routeFor(slug) {
  if (slug === '32-unavailable') return 'pages/unavailable/index';
  return `pages/${slug.replace(/^\d+-?/, '')}/index`;
}

function makeTarget({ type, id, surface = 'parent', tier = 'v1', route, source, query = null, states = null }) {
  const guard = tier === 'guard';
  const resolvedStates = states || requiredScreenshotStates({ targetType: type, targetId: id, surface, tier }) || ['default'];
  const evidenceHash = (label) => crypto.createHash('sha256').update(`${surface}:${id}:${label}`).digest('hex');
  const semanticElements = [{ selector: `.synthetic-${id}`, component: 'DnaButton', variant: 'secondary', computed: { color: 'rgb(23, 50, 32)', backgroundColor: 'rgb(255, 255, 255)', backgroundImage: 'none', boxShadow: 'none', fontSize: surface === 'parent' ? '15px' : '13px', borderRadius: '8px' }, source: { origin: 'stylesheet', dynamic: false, byProperty: { color: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--color-identity-dna-pine'], tokenPaths: ['shared.color.identity.dna.pine'] }, backgroundColor: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--color-identity-dna-card'], tokenPaths: ['shared.color.identity.dna.card'] }, fontSize: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--typography-font-size-base'], tokenPaths: ['shared.typography.fontSize.base'] }, borderRadius: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--border-radius-lg'], tokenPaths: ['shared.borderRadius.lg'] } } } }];
  const shotHash = (state) => crypto.createHash('sha256').update(`${id}:${state}`).digest('hex');
  const referenceFor = (state) => ({ designRef: tier === 'guard' ? 'synthetic/guard-policy' : surface === 'parent' ? `docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/${id.split(':')[0]}` : `docs/design-previews/2026-11-19-teacher-dna-validation/teacher/${id}`, designSha256: HASH, screenshotSha256: shotHash(state), uri: `synthetic-${id}-reference-${state}.png`, sha256: crypto.createHash('sha256').update(`reference:${id}:${state}`).digest('hex'), width: 390, height: 844 });
  const referenceImage = referenceFor(resolvedStates[0]);
  return {
    targetType: type,
    targetId: id,
    surface,
    tier,
    route,
    source,
    query,
    designRef: tier === 'guard'
      ? 'synthetic/guard-policy'
      : surface === 'parent'
        ? `docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/${id.split(':')[0]}`
        : `docs/design-previews/2026-11-19-teacher-dna-validation/teacher/${id}`,
    designSha256: HASH,
    codeSha256: HASH,
    depsSha: HASH,
    supportSha256: HASH,
    sharedSha256: HASH,
    tokenSha256: HASH,
    build: { commit: 'synthetic', tree: 'synthetic-tree', dirty: false, sourceSha256: HASH, designSourceSha256: HASH, sha256: HASH, createdAt: at(-120) },
    screenshots: resolvedStates.map((state) => ({ state, uri: `synthetic-${id}-${state}.png`, sha256: shotHash(state), width: 390, height: 844, capturedAt: at(-60) })),
    reviewer: { verdict: 'PASS', uri: `synthetic-${id}-review.json`, sha256: evidenceHash('review'), screenshotSha256: shotHash(resolvedStates[0]), findings: [], consoleErrors: 0, overflow: false, reviewedAt: at(-30) },
    mcpVision: { uri: `synthetic-${id}-vision.json`, sha256: evidenceHash('vision'), model: 'synthetic', verdict: 'PASS', generatedAt: at(-20), screenshotSha256: shotHash(resolvedStates[0]) },
    ...(resolvedStates.length > 1 ? { reviews: resolvedStates.map((state) => ({
      state,
      screenshotSha256: shotHash(state),
      reviewer: { verdict: 'PASS', uri: `review-${id}-${state}.json`, sha256: crypto.createHash('sha256').update(`review:${id}:${state}`).digest('hex'), state, screenshotSha256: shotHash(state), findings: [], consoleErrors: 0, overflow: false, reviewedAt: at(-30) },
      mcpVision: { uri: `vision-${id}-${state}.json`, sha256: crypto.createHash('sha256').update(`vision:${id}:${state}`).digest('hex'), model: 'synthetic', verdict: 'PASS', generatedAt: at(-20), screenshotSha256: shotHash(state) },
      ...(surface === 'teacher' && tier === 'baseline' ? {} : { semanticGate: { policySha256: HASH, verdict: 'PASS', measuredAt: at(-10), uri: `semantic-${id}-${state}.json`, sha256: crypto.createHash('sha256').update(`semantic:${id}:${state}`).digest('hex'), elements: semanticElements, referenceImage: referenceFor(state) } }),
    })) } : {}),
    ...(surface === 'teacher' && tier === 'baseline' || guard ? {} : { semanticGate: { policySha256: HASH, verdict: 'PASS', measuredAt: at(-10), uri: `synthetic-${id}-semantic.json`, sha256: evidenceHash('semantic'), elements: semanticElements, referenceImage } }),
    interactions: [{ action: guard ? 'redirect' : 'synthetic-click', ok: true, evidenceUri: `synthetic-${id}-interaction.json`, sha256: evidenceHash('interaction'), targetId: id, route, buildSha256: HASH, screenshotSha256: shotHash(resolvedStates[0]), timestamp: at(-5) }],
    generatedAt: at(-5),
  };
}

function createFinalRepo(surface, routes, sources) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `design-final-${surface}-`));
  fs.mkdirSync(path.join(root, surface, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, surface, 'src/pages.json'), `${JSON.stringify({ pages: [...new Set(routes)].map((route) => ({ path: route })) }, null, 2)}\n`);
  for (const source of new Set(sources)) {
    const file = path.join(root, source);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '<!-- synthetic final-gate source fixture -->\n');
  }
  return root;
}

function parentFixture(withRepo = false) {
  const inventory = {
    inventorySha256: HASH,
    expected: { pages: 29, hidden: 4, states: 13 },
    pages: V1,
    hidden: HIDDEN,
    pageMeta: Object.fromEntries(PARENT_PAGES.map((slug) => [slug, { route: routeFor(slug), source: `parent/src/${routeFor(slug)}.vue` }])),
    states: STATES.map(([key, slug, state, query]) => ({ key, slug, state, query, route: routeFor(slug), file: `synthetic/${slug}-${state}.html` })),
  };
  const pages = {};
  for (const slug of PARENT_PAGES) {
    const hidden = HIDDEN.includes(slug);
    pages[slug] = {
      slug,
      status: hidden ? 'hidden' : 'accepted',
      route: routeFor(slug),
      source: `parent/src/${routeFor(slug)}.vue`,
      codeSha256: hidden ? null : HASH,
      depsSha: hidden ? null : HASH,
      designSha: hidden ? null : HASH,
      supportSha256: hidden ? null : HASH,
      sharedSha256: hidden ? null : HASH,
      tokenSha256: hidden ? null : HASH,
      ...(hidden ? {} : { evidence: { targetId: slug, targetType: 'page' } }),
    };
  }
  const states = {};
  for (const [key, slug, state, query] of STATES) {
    states[key] = { key, slug, state, query, route: routeFor(slug), source: `parent/src/${routeFor(slug)}.vue`, file: `synthetic/${slug}-${state}.html`, status: 'accepted', designSha: HASH, codeSha256: HASH, depsSha: HASH, supportSha256: HASH, sharedSha256: HASH, tokenSha256: HASH, evidence: { targetId: key, targetType: 'state', manifest: `synthetic-${key}.json`, sha256: HASH } };
  }
  const targets = [];
  for (const slug of V1) {
    targets.push(makeTarget({ type: 'page', id: slug, route: routeFor(slug), source: `parent/src/${routeFor(slug)}.vue` }));
  }
  for (const [key, slug, state, query] of STATES) {
    targets.push(makeTarget({ type: 'state', id: key, route: routeFor(slug), source: `parent/src/${routeFor(slug)}.vue`, query, states: [state] }));
  }
  for (const slug of HIDDEN) {
    targets.push(makeTarget({ type: 'hidden-guard', id: `${slug}:hidden-guard`, tier: 'guard', route: routeFor(slug), source: 'parent/src/App.vue' }));
  }
  targets.push(makeTarget({ type: 'signup-guard', id: '07-notice-detail:signup-guard', tier: 'guard', route: routeFor('07-notice-detail'), source: 'parent/src/App.vue', query: 'variant=signup' }));
  const context = { now: NOW, current: CURRENT };
  context.guardContract = {
    designRef: 'synthetic/guard-policy',
    designSha256: HASH,
    guards: [
      ...HIDDEN.map((slug) => ({ targetId: `${slug}:hidden-guard`, targetType: 'hidden-guard', route: routeFor(slug), source: 'parent/src/App.vue', query: null })),
      { targetId: '07-notice-detail:signup-guard', targetType: 'signup-guard', route: routeFor('07-notice-detail'), source: 'parent/src/App.vue', query: 'variant=signup' },
    ],
  };
  if (withRepo) {
    context.repoRoot = createFinalRepo('parent', [...V1, ...HIDDEN].map(routeFor), [...Object.values(inventory.pageMeta).map((meta) => meta.source), 'parent/src/App.vue']);
  }
  return { inventory, lock: { inventory: { sha256: HASH }, pages, states }, targets, context, cleanup: () => context.repoRoot && fs.rmSync(context.repoRoot, { recursive: true, force: true }) };
}

const TEACHER_V1 = [
  ['01-growth-create', 'pages/growth/create'],
  ['02-home-feed', 'pages/index/index'],
  ['08-notice-index', 'pages/notice/index'],
  ['08a-notice-detail', 'pages/notice/index'],
  ['08b-notice-receipts', 'pages/notice/index'],
  ['09-tasks-index', 'pages/tasks/index'],
  ['10-tasks-detail', 'pages/tasks/detail'],
  ['10a-tasks-create', 'pages/tasks/create'],
];
const TEACHER_BASELINE = [
  ['03-notice-create', 'pages/notice/create'],
  ['03a-notice-preview', 'pages/notice/create'],
  ['03b-notice-templates', 'pages/notice/create'],
  ['04-checkin', 'pages/doctor/checkin'],
  ['05-pickup', 'pages/pickup/index'],
  ['06-growth-index', 'pages/growth/index'],
  ['07-growth-detail', 'pages/growth/detail'],
];
const TEACHER_NO_DNA = [
  'pages/calendar/index', 'pages/calendar/create', 'pages/calendar/detail', 'pages/leave/index',
  'pages/pickup/records', 'pages/class/index', 'pages/album/index', 'pages/messages/index',
  'pages/more/index', 'pages/profile/index', 'pages/doctor/calendar', 'pages/auth/login',
  'pages/auth/consent', 'pages/kindergartens/index',
];

function teacherFixture(withRepo = false) {
  const inventory = {
    inventorySha256: HASH,
    expected: { routes: 25, v1Routes: 6, v1Faces: 8, baselineRoutes: 5, baselineFaces: 7, noDnaRoutes: 14 },
    v1Faces: TEACHER_V1.map(([face, route]) => ({ face, route, designDir: `teacher/${face}` })),
    baselineFaces: TEACHER_BASELINE.map(([face, route]) => ({ face, route, designDir: `teacher/${face}` })),
    noDnaRoutes: TEACHER_NO_DNA,
  };
  const v1 = Object.fromEntries(TEACHER_V1.map(([face, route]) => [face, { face, route, source: `teacher/src/${route}.vue`, status: 'accepted', designSha256: HASH, codeSha256: HASH, depsSha: HASH, supportSha256: HASH, sharedSha256: HASH, tokenSha256: HASH, evidence: { targetId: face, targetType: 'design-surface' } }]));
  const baseline = Object.fromEntries(TEACHER_BASELINE.map(([face, route]) => [face, { face, route, source: `teacher/src/${route}.vue`, status: 'functional-pass', designSha256: HASH, codeSha256: HASH, depsSha: HASH, supportSha256: HASH, sharedSha256: HASH, tokenSha256: HASH, evidence: { targetId: face, targetType: 'design-surface' } }]));
  const noDna = Object.fromEntries(TEACHER_NO_DNA.map((route) => [route, { route, source: `teacher/src/${route}.vue`, tier: 'no-dna', status: 'follow-up' }]));
  const targets = [
    ...TEACHER_V1.map(([face, route]) => makeTarget({ type: 'design-surface', id: face, surface: 'teacher', route, source: `teacher/src/${route}.vue` })),
    ...TEACHER_BASELINE.map(([face, route]) => makeTarget({ type: 'design-surface', id: face, surface: 'teacher', tier: 'baseline', route, source: `teacher/src/${route}.vue` })),
  ];
  const context = { now: NOW, current: CURRENT };
  context.inventoryContract = { schemaVersion: 1, inventorySha256: HASH, expected: structuredClone(inventory.expected), v1Faces: structuredClone(inventory.v1Faces), baselineFaces: structuredClone(inventory.baselineFaces), noDnaRoutes: structuredClone(inventory.noDnaRoutes) };
  if (withRepo) {
    const routes = [...TEACHER_V1, ...TEACHER_BASELINE].map(([, route]) => route);
    context.repoRoot = createFinalRepo('teacher', routes, routes.map((route) => `teacher/src/${route}.vue`));
  }
  return { inventory, lock: { inventorySha256: HASH, v1, baseline, noDna }, targets, context, cleanup: () => context.repoRoot && fs.rmSync(context.repoRoot, { recursive: true, force: true }) };
}

test('guard contract binds the complete guard identity payload', () => {
  const contract = JSON.parse(fs.readFileSync(path.join(repoRoot, 'docs/design-evidence/guard-design-contract.json'), 'utf8'));
  assert.deepEqual(validateGuardContract(contract, repoRoot), []);
  const mutated = structuredClone(contract);
  mutated.guards[0].route = 'pages/wrong/index';
  assert.ok(validateGuardContract(mutated, repoRoot).some((error) => /hash/.test(error)));
  const escaped = structuredClone(contract);
  escaped.designRef = '../outside-guard-policy.json';
  assert.ok(validateGuardContract(escaped, repoRoot).some((error) => /design|逃逸|不可读/.test(error)));
});

test('guard evidence requires redirect behavior and visual review without semantic reference evidence', () => {
  const target = makeTarget({ type: 'hidden-guard', id: '14-growth-report:hidden-guard', tier: 'guard', route: 'pages/growth/report', source: 'parent/src/App.vue' });
  delete target.semanticGate;
  target.interactions[0].action = 'redirect';
  const expected = { targetType: target.targetType, targetId: target.targetId, surface: 'parent', tier: 'guard', route: target.route, source: target.source, query: null, designRef: target.designRef, designSha256: HASH };
  assert.deepEqual(validateTargetEvidence(target, { expected, current: CURRENT, now: NOW }), []);
  const mutations = [
    (value) => { value.screenshots = []; },
    (value) => { delete value.reviewer; },
    (value) => { delete value.mcpVision; },
    (value) => { value.interactions = []; },
    (value) => { value.interactions[0].action = 'synthetic-click'; },
    (value) => { value.route = ''; },
    (value) => { value.source = ''; },
  ];
  for (const mutate of mutations) {
    const changed = structuredClone(target);
    mutate(changed);
    assert.ok(validateTargetEvidence(changed, { expected, current: CURRENT, now: NOW }).length > 0);
  }
  const signup = makeTarget({ type: 'signup-guard', id: '07-notice-detail:signup-guard', tier: 'guard', route: 'pages/notice/detail', source: 'parent/src/App.vue', query: 'variant=signup' });
  delete signup.semanticGate;
  signup.interactions[0].action = 'redirect';
  const signupExpected = { ...expected, targetType: signup.targetType, targetId: signup.targetId, route: signup.route, query: 'variant=signup' };
  assert.deepEqual(validateTargetEvidence(signup, { expected: signupExpected, current: CURRENT, now: NOW }), []);
  signup.query = null;
  assert.ok(validateTargetEvidence(signup, { expected: signupExpected, current: CURRENT, now: NOW }).some((error) => /query/.test(error)));
});

test('guard evidence requires a valid header, unique targets and content hash', () => {
  const checkpoint = { uri: 'docs/design-evidence/gate-checkpoint.json', sha256: HASH };
  const target = makeTarget({ type: 'hidden-guard', id: '14-growth-report:hidden-guard', tier: 'guard', route: 'pages/growth/report', source: 'parent/src/App.vue' });
  const payload = { schemaVersion: 1, generatedAt: NOW, checkpoint, targets: [target] };
  const manifest = { ...payload, manifestSha256: crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex') };
  assert.deepEqual(validateGuardManifest(manifest, checkpoint, { now: NOW }), []);
  const { manifestSha256, ...withoutHash } = manifest;
  assert.ok(validateGuardManifest(withoutHash, checkpoint, { now: NOW }).some((error) => /manifestSha256/.test(error)));
  const guardedPayload = { ...payload, targets: [{ ...target, surface: 'parent', tier: 'guard', route: 'pages/growth/report', source: 'parent/src/App.vue', query: null, designRef: 'guard-policy.json', designSha256: HASH }] };
  const guarded = { ...guardedPayload, manifestSha256: crypto.createHash('sha256').update(JSON.stringify(guardedPayload)).digest('hex') };
  const contract = { designRef: 'guard-policy.json', designSha256: HASH, guards: [{ ...guarded.targets[0] }] };
  assert.deepEqual(validateGuardManifest(guarded, checkpoint, { now: NOW, guardContract: contract }), []);
  guarded.targets[0].designSha256 = 'b'.repeat(64);
  assert.ok(validateGuardManifest(guarded, checkpoint, { now: NOW, guardContract: contract }).some((error) => /design/.test(error)));
  const missingReviewer = structuredClone(guarded);
  delete missingReviewer.targets[0].reviewer;
  const { manifestSha256: missingReviewerHash, ...missingReviewerPayload } = missingReviewer;
  missingReviewer.manifestSha256 = crypto.createHash('sha256').update(JSON.stringify(missingReviewerPayload)).digest('hex');
  assert.ok(validateGuardManifest(missingReviewer, checkpoint, { now: NOW, guardContract: contract }).some((error) => /reviewer/.test(error)));
  const incompleteContract = { ...contract, guards: [...contract.guards, { ...contract.guards[0], targetId: 'other:hidden-guard' }] };
  assert.ok(validateGuardManifest(guarded, checkpoint, { now: NOW, guardContract: incompleteContract }).some((error) => /完整覆盖/.test(error)));
  const lateTarget = structuredClone(guarded);
  lateTarget.targets[0].generatedAt = at(1);
  const { manifestSha256: lateHash, ...latePayload } = lateTarget;
  lateTarget.manifestSha256 = crypto.createHash('sha256').update(JSON.stringify(latePayload)).digest('hex');
  assert.ok(validateGuardManifest(lateTarget, checkpoint, { now: NOW, checkpointDocument: { verifiedAt: at(-30) } }).some((error) => /generatedAt/.test(error)));
});

test('current-session reviews cover the return-home shot and teacher cross-target uniqueness', t => {
  const parent = parentFixture(true);
  const teacher = teacherFixture(true);
  t.after(() => { parent.cleanup(); teacher.cleanup(); });
  function convert(target, row) {
    row.visualReview = { ...row.mcpVision, source: 'current-session', summary: '安全区完整', blocking: [],
      targetId: target.targetId, state: row.state ?? 'default', buildSha256: target.build.sha256 };
    delete row.mcpVision;
  }
  const page = parent.targets.find(x => x.targetId === '32-unavailable');
  const back = page.reviews.find(r => r.state === 'return-home');
  convert(page, back);
  assert.deepEqual(validateParentFinal(parent), []);
  back.visualReview.state = 'default';
  assert.ok(validateParentFinal(parent).length);
  const [a, b] = teacher.targets.filter(x => x.targetType === 'design-surface');
  convert(a, a);
  convert(b, b);
  assert.deepEqual(validateTeacherFinal(teacher), []);
  b.visualReview.uri = a.visualReview.uri;
  assert.ok(validateTeacherFinal(teacher).length);
});

test('parent final gate accepts a synthetic 29/4/13/0 fixture with all guard evidence', () => {
  const fixture = parentFixture(true);
  try {
    assert.deepEqual(validateParentFinal(fixture), []);
  } finally {
    fixture.cleanup();
  }
});

test('parent final gate rejects pending, missing guards, null 32 and stale evidence', () => {
  const cases = [
    (fixture) => { fixture.lock.pages['05-policy'].status = 'pending'; },
    (fixture) => { const target = fixture.targets.find((item) => item.targetId === '05-policy'); target.screenshots = target.screenshots.filter((shot) => shot.state !== 'loading'); target.reviews = target.reviews.filter((review) => review.state !== 'loading'); },
    (fixture) => { const target = fixture.targets.find((item) => item.targetId === '05-policy'); target.reviews = target.reviews.filter((review) => review.state !== 'default'); },
    (fixture) => { const target = fixture.targets.find((item) => item.targetId === '05-policy'); target.reviewer.screenshotSha256 = target.screenshots.find((shot) => shot.state === 'error').sha256; },
    (fixture) => { const target = fixture.targets.find((item) => item.targetId === '05-policy'); target.mcpVision.screenshotSha256 = target.screenshots.find((shot) => shot.state === 'error').sha256; },
    (fixture) => { const target = fixture.targets.find((item) => item.targetId === '05-policy'); target.semanticGate.referenceImage.screenshotSha256 = target.screenshots.find((shot) => shot.state === 'error').sha256; },
    (fixture) => { const target = fixture.targets.find((item) => item.targetId === '22-tasks-detail'); target.screenshots = target.screenshots.filter((shot) => shot.state !== 'ended-answered'); target.reviews = target.reviews.filter((review) => review.state !== 'ended-answered'); },
    (fixture) => { fixture.lock.states['09-leave-create:error'].status = 'pending'; },
    (fixture) => { fixture.targets = fixture.targets.filter((target) => target.targetId !== '14-growth-report:hidden-guard'); },
    (fixture) => { fixture.targets = fixture.targets.filter((target) => target.targetId !== '07-notice-detail:signup-guard'); },
    (fixture) => { fixture.lock.pages['32-unavailable'].route = null; fixture.lock.pages['32-unavailable'].source = null; fixture.targets.find((target) => target.targetId === '32-unavailable').route = null; },
    (fixture) => { delete fixture.targets.find((target) => target.targetId === '32-unavailable').reviews; },
    (fixture) => { fixture.targets.find((target) => target.targetId === '32-unavailable').reviews[1].reviewer.reviewedAt = at(-24 * 60); },
    (fixture) => { fixture.targets.find((target) => target.targetId === '32-unavailable').reviews[1].reviewer.screenshotSha256 = fixture.targets.find((target) => target.targetId === '32-unavailable').reviews[0].screenshotSha256; },
    (fixture) => { fixture.targets.find((target) => target.targetId === '32-unavailable').reviews[1].semanticGate.referenceImage.designSha256 = 'b'.repeat(64); },
    (fixture) => { fixture.targets.find((target) => target.targetId === '32-unavailable').screenshots[1].state = 'default'; },
    (fixture) => { fixture.targets.find((target) => target.targetId === '32-unavailable').screenshots[1].uri = fixture.targets.find((target) => target.targetId === '32-unavailable').screenshots[0].uri; },
    (fixture) => { fixture.targets.find((target) => target.targetId === '32-unavailable').reviews[1].reviewer.uri = fixture.targets.find((target) => target.targetId === '32-unavailable').reviews[0].reviewer.uri; },
    (fixture) => { const target = fixture.targets.find((target) => target.targetId === '32-unavailable'); target.reviews[1].semanticGate.referenceImage.uri = target.reviews[0].semanticGate.referenceImage.uri; },
    (fixture) => { const target = fixture.targets.find((target) => target.targetId === '32-unavailable'); target.reviews[1].semanticGate.referenceImage.sha256 = target.reviews[0].semanticGate.referenceImage.sha256; },
    (fixture) => { const target = fixture.targets.find((target) => target.targetId === '32-unavailable'); target.reviews[1].state = 'default'; },
    (fixture) => { const target = fixture.targets.find((target) => target.targetId === '32-unavailable'); delete target.reviews[1].semanticGate; },
    (fixture) => { fixture.targets.find((target) => target.targetId === '01-home').interactions[0].targetId = 'other'; },
    (fixture) => { fixture.targets.find((target) => target.targetId === '01-home').screenshots[0].state = 'error'; },
    (fixture) => { fixture.targets.find((target) => target.targetId === '01-home').codeSha256 = 'b'.repeat(64); },
    (fixture) => { fixture.lock.pages['01-home'].route = 'pages/wrong/index'; },
    (fixture) => { fixture.lock.pages['01-home'].codeSha256 = 'b'.repeat(64); },
    (fixture) => { fixture.lock.inventory.sha256 = 'b'.repeat(64); },
    (fixture) => { fixture.lock.states['09-leave-create:error'].source = 'parent/src/pages/wrong.vue'; },
    (fixture) => { fixture.lock.states['09-leave-create:error'].query = 'state=wrong'; },
    (fixture) => { delete fixture.lock.states['09-leave-create:error'].evidence; },
    (fixture) => { fixture.lock.states['09-leave-create:error'].codeSha256 = null; fixture.lock.states['09-leave-create:error'].depsSha = null; },
    (fixture) => { const key = STATES[0][0]; fixture.inventory.states[0].file = ''; fixture.lock.states[key].file = ''; },
    (fixture) => { const target = fixture.targets.find((item) => item.targetId === '07-notice-detail:signup-guard'); target.query = null; target.source = 'parent/src/pages/notice/detail.vue'; },
    (fixture) => { fixture.targets.find((item) => item.targetId === '14-growth-report:hidden-guard').designSha256 = 'b'.repeat(64); },
    (fixture) => { fixture.context.guardContract.guards[0].route = 'pages/wrong/index'; },
  ];
  for (const mutate of cases) {
    const fixture = parentFixture();
    mutate(fixture);
    assert.ok(validateParentFinal(fixture).length > 0);
  }
});

test('teacher final gate accepts eight v1 faces, seven functional baseline faces and fourteen NO_DNA routes', () => {
  const fixture = teacherFixture(true);
  try {
    assert.deepEqual(validateTeacherFinal(fixture), []);
  } finally {
    fixture.cleanup();
  }
});

test('teacher final gate rejects a missing notice face or baseline/NO_DNA DNA promotion', () => {
  const cases = [
    (fixture) => { fixture.targets = fixture.targets.filter((target) => target.targetId !== '08a-notice-detail'); },
    (fixture) => { const target = fixture.targets.find((item) => item.targetId === '01-growth-create'); target.screenshots = target.screenshots.filter((shot) => shot.state !== 'photo-text'); target.reviews = target.reviews.filter((review) => review.state !== 'photo-text'); },
    (fixture) => { const target = fixture.targets.find((item) => item.targetId === '01-growth-create'); target.reviewer.screenshotSha256 = target.screenshots.find((shot) => shot.state === 'error').sha256; },
    (fixture) => { const target = fixture.targets.find((item) => item.targetId === '08b-notice-receipts'); target.screenshots = target.screenshots.filter((shot) => shot.state !== 'receipts-unread'); target.reviews = target.reviews.filter((review) => review.state !== 'receipts-unread'); },
    (fixture) => { const target = fixture.targets.find((item) => item.targetId === '04-checkin'); target.screenshots = target.screenshots.filter((shot) => shot.state !== 'exception'); target.reviews = target.reviews.filter((review) => review.state !== 'exception'); },
    (fixture) => { const base = fixture.targets.find((target) => target.targetId === '08-notice-index'); const face = fixture.targets.find((target) => target.targetId === '08a-notice-detail'); face.screenshots[0] = { ...base.screenshots[0] }; },
    (fixture) => { const base = fixture.targets.find((target) => target.targetId === '08-notice-index'); const face = fixture.targets.find((target) => target.targetId === '08a-notice-detail'); face.reviewer = { ...base.reviewer }; },
    (fixture) => { const base = fixture.targets.find((target) => target.targetId === '08-notice-index'); const face = fixture.targets.find((target) => target.targetId === '08a-notice-detail'); face.mcpVision = { ...base.mcpVision }; },
    (fixture) => { const base = fixture.targets.find((target) => target.targetId === '08-notice-index'); const face = fixture.targets.find((target) => target.targetId === '08a-notice-detail'); face.semanticGate = { ...base.semanticGate }; },
    (fixture) => { const base = fixture.targets.find((target) => target.targetId === '08-notice-index'); const face = fixture.targets.find((target) => target.targetId === '08a-notice-detail'); face.semanticGate.referenceImage = { ...base.screenshots[0], designRef: face.designRef, designSha256: face.designSha256, screenshotSha256: face.screenshots[0].sha256 }; },
    (fixture) => { const base = fixture.targets.find((target) => target.targetId === '08-notice-index'); const face = fixture.targets.find((target) => target.targetId === '08a-notice-detail'); face.interactions = [{ ...base.interactions[0], targetId: face.targetId, screenshotSha256: face.screenshots[0].sha256 }]; },
    (fixture) => { fixture.targets.find((target) => target.targetId === '01-growth-create').screenshots[0].state = 'error'; },
    (fixture) => { fixture.lock.baseline['03-notice-create'].status = 'accepted'; },
    (fixture) => { fixture.lock.noDna['pages/calendar/index'].status = 'accepted'; },
    (fixture) => { fixture.lock.noDna['pages/calendar/index'].source = 'teacher/src/pages/wrong.vue'; },
    (fixture) => { fixture.lock.noDna['pages/calendar/create'].tier = 'v1'; },
    (fixture) => { fixture.inventory.v1Faces.pop(); },
    (fixture) => { fixture.inventory.v1Faces[0].route = 'pages/notice/index'; },
    (fixture) => { fixture.lock.v1['01-growth-create'].route = 'pages/wrong/index'; },
    (fixture) => { fixture.lock.v1['01-growth-create'].codeSha256 = 'b'.repeat(64); },
    (fixture) => { fixture.lock.inventorySha256 = 'b'.repeat(64); },
  ];
  for (const mutate of cases) {
    const fixture = teacherFixture();
    mutate(fixture);
    assert.ok(validateTeacherFinal(fixture).length > 0);
  }
});

test('evidence check derives parent expectations from lock and production inventory', () => {
  const fixture = parentFixture(true);
  try {
    const entries = {
      pages: Object.fromEntries(Object.entries(fixture.inventory.pageMeta).map(([slug, meta]) => [slug, { ...meta, designSha: HASH }])),
      states: Object.fromEntries(fixture.inventory.states.map((state) => [state.key, { ...state, designSha: HASH }])),
    };
    const targets = fixture.targets.filter((target) => ['page', 'state'].includes(target.targetType));
    assert.deepEqual(validateParentEvidenceCheck({ entries, lock: fixture.lock, targets, context: fixture.context }), []);
    const swapped = structuredClone(targets);
    swapped[0].route = 'pages/wrong/index';
    assert.ok(validateParentEvidenceCheck({ entries, lock: fixture.lock, targets: swapped, context: fixture.context }).length > 0);
    const wrongStateFile = structuredClone(entries);
    wrongStateFile.states['09-leave-create:error'].file = 'synthetic/wrong.html';
    assert.ok(validateParentEvidenceCheck({ entries: wrongStateFile, lock: fixture.lock, targets, context: fixture.context }).some((error) => /file/.test(error)));
    const emptyStateFile = structuredClone(entries);
    const emptyFileLock = structuredClone(fixture.lock);
    delete emptyStateFile.states['09-leave-create:error'].file;
    delete emptyFileLock.states['09-leave-create:error'].file;
    assert.ok(validateParentEvidenceCheck({ entries: emptyStateFile, lock: emptyFileLock, targets, context: fixture.context }).some((error) => /file/.test(error)));
  } finally {
    fixture.cleanup();
  }
});

test('evidence check derives teacher expectations from lock and production inventory', () => {
  const fixture = teacherFixture(true);
  try {
    const entries = {
      v1: Object.fromEntries(fixture.inventory.v1Faces.map((face) => [face.face, { ...face, source: `teacher/src/${face.route}.vue`, designSha256: HASH }])),
      baseline: Object.fromEntries(fixture.inventory.baselineFaces.map((face) => [face.face, { ...face, source: `teacher/src/${face.route}.vue`, designSha256: HASH }])),
      noDna: Object.fromEntries(fixture.inventory.noDnaRoutes.map((route) => [route, { route, source: `teacher/src/${route}.vue`, tier: 'no-dna', status: 'follow-up' }])),
    };
    assert.deepEqual(validateTeacherEvidenceCheck({ entries, lock: fixture.lock, targets: fixture.targets, context: fixture.context }), []);
    const swapped = structuredClone(fixture.targets);
    swapped[0].source = 'teacher/src/pages/wrong.vue';
    assert.ok(validateTeacherEvidenceCheck({ entries, lock: fixture.lock, targets: swapped, context: fixture.context }).length > 0);
    const baselinePromoted = structuredClone(fixture.lock);
    baselinePromoted.baseline['03-notice-create'].status = 'ACCEPTED';
    assert.ok(validateTeacherEvidenceCheck({ entries, lock: baselinePromoted, targets: fixture.targets, context: fixture.context }).some((error) => /baseline|functional-pass/.test(error)));
    const unknown = structuredClone(fixture.lock);
    unknown.baseline['03-notice-create'].status = 'FUNCTIONAL-PASS';
    assert.ok(validateTeacherEvidenceCheck({ entries, lock: unknown, targets: fixture.targets, context: fixture.context }).some((error) => /规范值|functional-pass/.test(error)));
    const noDnaPromoted = structuredClone(fixture.lock);
    noDnaPromoted.noDna['pages/calendar/index'].status = 'accepted';
    assert.ok(validateTeacherEvidenceCheck({ entries, lock: noDnaPromoted, targets: fixture.targets, context: fixture.context }).some((error) => /NO_DNA|follow-up/.test(error)));
  } finally {
    fixture.cleanup();
  }
});
