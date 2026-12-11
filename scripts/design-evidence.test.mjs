import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  buildFingerprint,
  buildEvidence,
  ensureBuildManifest,
  designFingerprint,
  gitState,
  latestGitTimestamp,
  sha256EvidenceFile,
  sha256File,
  sourceFingerprint,
  directoryFingerprint,
  defaultEvidenceRoot,
  sharedFingerprint,
  tokenFingerprint,
  tokenSourceContent,
  validateEvidenceManifest,
  validateBuildSession,
  validateBuildStart,
  validateGateCheckpoint,
  validateTargetEvidence,
  verifyEvidenceFiles,
} from './design-evidence.mjs';

const NOW = new Date().toISOString();
const at = (minutes) => new Date(Date.parse(NOW) + minutes * 60 * 1000).toISOString();
const BUILD_STARTED_AT = at(-2);
const BUILD_COMPLETED_AT = at(-1);
const HASH = 'a'.repeat(64);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const POLICY_HASH = sha256File(path.join(repoRoot, 'docs/design-evidence/semantic-policy.json'));

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const name = Buffer.from(type);
  const body = Buffer.concat([name, data]);
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), data.length + 8);
  return out;
}

function pngBuffer(width = 390, height = 844, tamper = false, alphaTamper = false, opaqueRgba = false, seed = 0, pattern = false) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = alphaTamper || opaqueRgba ? 6 : 2;
  const channels = alphaTamper || opaqueRgba ? 4 : 3;
  const raw = Buffer.alloc((width * channels + 1) * height);
  for (let y = 0; y < height; y += 1) raw[y * (width * channels + 1)] = 0;
  if (channels === 4) {
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) raw[y * (width * channels + 1) + 1 + x * channels + 3] = 255;
    }
  }
  if (raw.length > channels + 1) {
    raw[1] = seed & 0xff;
    raw[2] = (seed * 31) & 0xff;
    raw[3] = (seed * 17) & 0xff;
  }
  if (pattern) {
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const base = y * (width * channels + 1) + 1 + x * channels;
        raw[base] = (x * 7 + y * 13) & 0xff;
        raw[base + 1] = (x * 3 + y * 5) & 0xff;
        raw[base + 2] = (x * 11 + y * 17) & 0xff;
      }
    }
  }
  if (tamper && raw.length > 3) {
    for (let pixel = 0; pixel < 5000; pixel += 1) {
      const y = Math.floor(pixel / width);
      const x = pixel % width;
      const base = y * (width * channels + 1) + 1 + x * channels;
      raw[base] = 255;
      raw[base + 1] = 255;
      raw[base + 2] = 255;
      if (alphaTamper) raw[base + 3] = 0;
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function adam7PngBuffer(width = 390, height = 844, truncate = false) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  header[12] = 1;
  const passes = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
  const rows = [];
  for (const [x0, y0, dx, dy] of passes) {
    const passWidth = width > x0 ? Math.ceil((width - x0) / dx) : 0;
    const passHeight = height > y0 ? Math.ceil((height - y0) / dy) : 0;
    if (!passWidth || !passHeight) continue;
    const rowBytes = passWidth * 3;
    for (let y = 0; y < passHeight; y += 1) rows.push(Buffer.alloc(1 + rowBytes));
  }
  const raw = Buffer.concat(rows);
  const encoded = truncate && raw.length ? raw.subarray(0, raw.length - 1) : raw;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', zlib.deflateSync(encoded)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function createEvidenceFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'design-evidence-'));
  const screenshot = pngBuffer();
  const reference = pngBuffer(390, 844, false, false, false, 1);
  const review = Buffer.from(`{"verdict":"PASS","screenshotSha256":"${sha256(screenshot)}","findings":[],"consoleErrors":0,"overflow":false,"reviewedAt":"${at(-30)}"}\n`);
  const vision = Buffer.from(`{"verdict":"PASS","screenshotSha256":"${sha256(screenshot)}","generatedAt":"${at(-20)}","model":"fixture-vision"}\n`);
  const semanticElements = [{ selector: '.fixture', component: 'DnaButton', variant: 'secondary', computed: { color: 'rgb(23, 50, 32)', backgroundColor: 'rgb(255, 255, 255)', backgroundImage: 'none', boxShadow: 'none', fontSize: '15px', borderRadius: '8px' }, source: { origin: 'stylesheet', dynamic: false, byProperty: { color: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--color-identity-dna-pine'], tokenPaths: ['shared.color.identity.dna.pine'] }, backgroundColor: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--color-identity-dna-card'], tokenPaths: ['shared.color.identity.dna.card'] }, fontSize: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--typography-font-size-base'], tokenPaths: ['shared.typography.fontSize.base'] }, borderRadius: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--border-radius-lg'], tokenPaths: ['shared.borderRadius.lg'] } } } }];
  const referenceImage = { designRef: 'docs/design-previews/parent/fixture-page', designSha256: HASH, screenshotSha256: sha256(screenshot), uri: 'reference.png', sha256: sha256(reference), width: 390, height: 844 };
  const semantic = Buffer.from(`{"verdict":"PASS","ok":true,"findings":[],"policySha256":"${POLICY_HASH}","measuredAt":"${at(-10)}","elements":${JSON.stringify(semanticElements)},"referenceImage":${JSON.stringify(referenceImage)}}\n`);
  const interactionValue = { ok: true, action: 'open-home', targetId: 'fixture-page', route: 'pages/index/index', buildSha256: HASH, screenshotSha256: sha256(screenshot), timestamp: at(-5) };
  const interaction = Buffer.from(`${JSON.stringify(interactionValue)}\n`);
  for (const [name, content] of Object.entries({ 'shot.png': screenshot, 'reference.png': reference, 'review.json': review, 'vision.json': vision, 'semantic.json': semantic, 'interaction.json': interaction })) {
    fs.writeFileSync(path.join(root, name), content);
  }
  const target = {
    targetType: 'page',
    targetId: 'fixture-page',
    surface: 'parent',
    tier: 'v1',
    route: 'pages/index/index',
    source: 'parent/src/pages/index/index.vue',
    query: null,
    designRef: 'docs/design-previews/parent/fixture-page',
    designSha256: HASH,
    codeSha256: HASH,
    depsSha: HASH,
    supportSha256: HASH,
    sharedSha256: HASH,
    tokenSha256: HASH,
    build: { commit: 'fixture', tree: 'fixture-tree', dirty: false, sourceSha256: HASH, designSourceSha256: HASH, sha256: HASH, createdAt: at(-120) },
    screenshots: [{ state: 'default', uri: 'shot.png', sha256: sha256(screenshot), width: 390, height: 844, capturedAt: at(-60) }],
    reviewer: { verdict: 'PASS', uri: 'review.json', sha256: sha256(review), screenshotSha256: sha256(screenshot), findings: [], consoleErrors: 0, overflow: false, reviewedAt: at(-30) },
    mcpVision: { uri: 'vision.json', sha256: sha256(vision), model: 'fixture-vision', verdict: 'PASS', generatedAt: at(-20), screenshotSha256: sha256(screenshot) },
    semanticGate: { policySha256: POLICY_HASH, verdict: 'PASS', measuredAt: at(-10), uri: 'semantic.json', sha256: sha256(semantic), elements: semanticElements, referenceImage },
    interactions: [{ action: 'open-home', ok: true, evidenceUri: 'interaction.json', sha256: sha256(interaction), ...interactionValue }],
    generatedAt: at(-5),
  };
  const manifest = {
    schemaVersion: 1,
    generatedAt: at(-5),
    checkpoint: { uri: 'docs/design-evidence/gate-checkpoint.json', sha256: HASH },
    targets: [target],
  };
  const context = {
    now: NOW,
    evidenceRoot: root,
    checkpoint: manifest.checkpoint,
    current: {
      designSha256: HASH,
      codeSha256: HASH,
      depsSha: HASH,
      supportSha256: HASH,
      sharedSha256: HASH,
      tokenSha256: HASH,
      buildSha256: HASH,
      buildCommit: 'fixture',
      buildTree: 'fixture-tree',
      buildDirty: false,
      buildSourceSha256: HASH,
      buildDesignSourceSha256: HASH,
      buildCreatedAt: at(-120),
      surface: 'parent',
      policySha256: POLICY_HASH,
    },
  };
  return { root, manifest, target, context };
}

test('evidence manifest accepts a complete page target and verifies bound files', () => {
  const fixture = createEvidenceFixture();
  try {
    assert.deepEqual(validateEvidenceManifest(fixture.manifest, fixture.context), []);
    assert.deepEqual(verifyEvidenceFiles(fixture.target, fixture.root), []);
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('evidence validator rejects missing fingerprints, stale evidence and PASS with P1 findings', () => {
  const fixture = createEvidenceFixture();
  try {
    const missing = structuredClone(fixture.manifest);
    delete missing.targets[0].tokenSha256;
    assert.ok(validateEvidenceManifest(missing, fixture.context).some((error) => /tokenSha256/.test(error)));

    const stale = structuredClone(fixture.manifest);
    stale.targets[0].generatedAt = at(-31 * 24 * 60);
    assert.ok(validateEvidenceManifest(stale, { ...fixture.context, maxAgeDays: 30 }).some((error) => /陈旧|过期/.test(error)));

    const p1 = structuredClone(fixture.manifest);
    p1.targets[0].reviewer.findings = [{ severity: 'P1', message: 'blocking defect' }];
    assert.ok(validateEvidenceManifest(p1, fixture.context).some((error) => /P1|P0/.test(error)));
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('evidence timestamps cannot be refreshed independently of the current build and sources', () => {
  const fixture = createEvidenceFixture();
  try {
    const context = {
      ...fixture.context,
      current: {
        ...fixture.context.current,
        buildCreatedAt: at(-120),
        sourceChangedAt: at(-90),
        designChangedAt: at(-75),
        notBefore: at(-15),
      },
    };
    const errors = validateTargetEvidence(fixture.target, context);
    assert.ok(errors.some((error) => /screenshots\[0\].*notBefore|早于|陈旧/.test(error)), JSON.stringify(errors));
    assert.ok(errors.some((error) => /reviewer|mcpVision|semanticGate/.test(error)), JSON.stringify(errors));

    const oldBuild = structuredClone(fixture.target);
    oldBuild.build.createdAt = at(-180);
    assert.ok(validateTargetEvidence(oldBuild, context).some((error) => /build.*当前|buildCreatedAt|不匹配/.test(error)));
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('interaction evidence binds target, route, build, screenshot and ordered timestamps', () => {
  const fixture = createEvidenceFixture();
  try {
    assert.deepEqual(validateTargetEvidence(fixture.target, fixture.context), []);
    for (const [field, value] of [['targetId', 'other'], ['route', 'pages/other/index'], ['buildSha256', 'b'.repeat(64)], ['screenshotSha256', 'b'.repeat(64)], ['timestamp', at(-61)]]) {
      const changed = structuredClone(fixture.target);
      changed.interactions[0][field] = value;
      assert.ok(validateTargetEvidence(changed, fixture.context).some((error) => /interactions\[0\]/.test(error)), field);
    }
    const future = structuredClone(fixture.target);
    future.interactions[0].timestamp = at(1);
    assert.ok(validateTargetEvidence(future, fixture.context).some((error) => /interactions\[0\].*晚于 evidence/.test(error)));

    const rawMismatch = Buffer.from(`${JSON.stringify({ ...fixture.target.interactions[0], route: 'pages/other/index' })}\n`);
    fs.writeFileSync(path.join(fixture.root, 'interaction.json'), rawMismatch);
    fixture.target.interactions[0].sha256 = sha256(rawMismatch);
    assert.ok(verifyEvidenceFiles(fixture.target, fixture.root).some((error) => /interactions\[0\].*route/.test(error)));

    const stale = structuredClone(fixture.target);
    stale.interactions[0].timestamp = at(-31 * 24 * 60);
    assert.ok(validateTargetEvidence(stale, fixture.context).some((error) => /interactions\[0\].*陈旧|过期/.test(error)));
    const beforeBaseline = structuredClone(fixture.target);
    beforeBaseline.interactions[0].timestamp = at(-15);
    assert.ok(validateTargetEvidence(beforeBaseline, {
      ...fixture.context,
      current: { ...fixture.context.current, notBefore: at(-10) },
    }).some((error) => /interactions\[0\].*基线/.test(error)));
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('manifest, target and checkpoint timestamps have a fail-closed order', () => {
  const fixture = createEvidenceFixture();
  try {
    const checkpointDocument = { verifiedAt: at(-30) };
    assert.deepEqual(validateEvidenceManifest(fixture.manifest, { ...fixture.context, checkpointDocument }), []);
    const targetAfterManifest = structuredClone(fixture.manifest);
    targetAfterManifest.generatedAt = at(-6);
    assert.ok(validateEvidenceManifest(targetAfterManifest, { ...fixture.context, checkpointDocument }).some((error) => /manifest\.generatedAt|targets\[0\].*generatedAt/.test(error)));
    const targetBeforeCheckpoint = structuredClone(fixture.manifest);
    targetBeforeCheckpoint.targets[0].generatedAt = at(-31);
    assert.ok(validateEvidenceManifest(targetBeforeCheckpoint, { ...fixture.context, checkpointDocument }).some((error) => /checkpoint|verifiedAt/.test(error)));
    const manifestBeforeCheckpoint = structuredClone(fixture.manifest);
    manifestBeforeCheckpoint.generatedAt = at(-31);
    assert.ok(validateEvidenceManifest(manifestBeforeCheckpoint, { ...fixture.context, checkpointDocument }).some((error) => /checkpoint|verifiedAt/.test(error)));
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('every bound evidence component expires after maxAge even when generatedAt is today', () => {
  const fixture = createEvidenceFixture();
  try {
    const old = structuredClone(fixture.target);
    const oldTime = at(-31 * 24 * 60);
    old.build.createdAt = oldTime;
    old.screenshots[0].capturedAt = oldTime;
    old.reviewer.reviewedAt = oldTime;
    old.mcpVision.generatedAt = oldTime;
    old.semanticGate.measuredAt = oldTime;
    const errors = validateTargetEvidence(old, { now: NOW, maxAgeDays: 30 });
    for (const label of ['build.createdAt', 'screenshots[0].capturedAt', 'reviewer.reviewedAt', 'mcpVision.generatedAt', 'semanticGate.measuredAt']) {
      assert.ok(errors.some((error) => error.includes(label) && /陈旧|过期/.test(error)), `${label}: ${JSON.stringify(errors)}`);
    }
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('evidence must match the current semantic policy hash and surface', () => {
  const fixture = createEvidenceFixture();
  try {
    assert.ok(validateTargetEvidence(fixture.target, fixture.context).some((error) => /policySha256/.test(error)) === false);
    const wrongPolicy = structuredClone(fixture.target);
    wrongPolicy.semanticGate.policySha256 = 'b'.repeat(64);
    assert.ok(validateTargetEvidence(wrongPolicy, fixture.context).some((error) => /policySha256/.test(error)));
    const wrongSurface = structuredClone(fixture.target);
    wrongSurface.surface = 'teacher';
    assert.ok(validateTargetEvidence(wrongSurface, fixture.context).some((error) => /surface/.test(error)));
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('evidence file verification rejects hash mismatch, wrong dimensions and path escape', () => {
  const fixture = createEvidenceFixture();
  try {
    fs.writeFileSync(path.join(fixture.root, 'shot.png'), pngBuffer(390, 843));
    const errors = verifyEvidenceFiles(fixture.target, fixture.root);
    assert.ok(errors.some((error) => /hash|尺寸/.test(error)));

    const escaped = structuredClone(fixture.target);
    escaped.screenshots[0].uri = '../outside.png';
    assert.ok(verifyEvidenceFiles(escaped, fixture.root).some((error) => /路径|逃逸|root/i.test(error)));
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('evidence file verification rejects truncated PNG chunks even when the IHDR header is valid', () => {
  const fixture = createEvidenceFixture();
  try {
    const shotFile = path.join(fixture.root, 'shot.png');
    const truncated = fs.readFileSync(shotFile).subarray(0, 24);
    fs.writeFileSync(shotFile, truncated);
    fixture.target.screenshots[0].sha256 = sha256(truncated);
    const errors = verifyEvidenceFiles(fixture.target, fixture.root);
    assert.ok(errors.some((error) => /PNG|IEND|CRC|chunk|结构/.test(error)), JSON.stringify(errors));
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('evidence file verification validates every Adam7 pass length', () => {
  const fixture = createEvidenceFixture();
  try {
    const shotFile = path.join(fixture.root, 'shot.png');
    const valid = adam7PngBuffer();
    fs.writeFileSync(shotFile, valid);
    fixture.target.screenshots[0].sha256 = sha256(valid);
    assert.ok(!verifyEvidenceFiles(fixture.target, fixture.root).some((error) => /PNG/.test(error)));
    const truncated = adam7PngBuffer(390, 844, true);
    fs.writeFileSync(shotFile, truncated);
    fixture.target.screenshots[0].sha256 = sha256(truncated);
    assert.ok(verifyEvidenceFiles(fixture.target, fixture.root).some((error) => /PNG|Adam7|pass/.test(error)));
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('evidence schema covers page, state, design-surface and both guard target types', () => {
  const schema = JSON.parse(fs.readFileSync(new URL('./design-evidence-schema.json', import.meta.url), 'utf8'));
  assert.deepEqual(schema.$defs.target.properties.targetType.enum, ['page', 'state', 'design-surface', 'hidden-guard', 'signup-guard']);
  const reviewSchema = schema.$defs.target.properties.reviews.items;
  assert.ok(!reviewSchema.required.includes('semanticGate'), 'per-state semanticGate must be conditional on target type/tier');
  const reviewSemanticConditional = schema.$defs.target.allOf[0];
  assert.ok(!reviewSemanticConditional.then.properties.reviews.items.required.includes('semanticGate'));
  assert.ok(reviewSemanticConditional.else.properties.reviews.items.required.includes('semanticGate'));
  assert.ok(reviewSchema.properties.reviewer.required.includes('screenshotSha256'), 'per-state reviewer must bind a screenshot hash');
  assert.ok(reviewSchema.properties.mcpVision.required.includes('state'), 'per-state vision must bind a state');
  assert.ok(schema.$defs.target.properties.reviewer.required.includes('screenshotSha256'), 'reviewer must bind a screenshot hash');
  assert.equal(reviewSchema.properties.semanticGate.$ref, '#/$defs/semanticGate');
  assert.equal(schema.$defs.target.properties.semanticGate.$ref, '#/$defs/semanticGate');
  const fixture = createEvidenceFixture();
  try {
    for (const [targetType, tier, query] of [['state', 'v1', 'state=empty'], ['design-surface', 'v1', null], ['hidden-guard', 'guard', null], ['signup-guard', 'guard', 'variant=signup']]) {
      const isState = targetType === 'state';
      const isGuard = targetType === 'hidden-guard' || targetType === 'signup-guard';
      const target = { ...structuredClone(fixture.target), targetType, tier, query, targetId: isState ? 'synthetic-page:empty' : `synthetic-${targetType}` };
      if (isState) target.screenshots[0].state = 'empty';
      if (isGuard) target.interactions[0].action = 'redirect';
      target.interactions[0].targetId = target.targetId;
      assert.deepEqual(validateTargetEvidence(target, fixture.context), [], targetType);
    }
    assert.ok(validateTargetEvidence({ ...fixture.target, targetType: 'state', query: null }, fixture.context).some((error) => /query/.test(error)));
    const noDefault = structuredClone(fixture.target);
    noDefault.screenshots[0].state = 'error';
    assert.ok(validateTargetEvidence(noDefault, fixture.context).some((error) => /default/.test(error)));
    const noStateSuffix = { ...structuredClone(fixture.target), targetType: 'state', query: 'state=empty', targetId: 'synthetic-state' };
    noStateSuffix.interactions[0].targetId = noStateSuffix.targetId;
    assert.ok(validateTargetEvidence(noStateSuffix, fixture.context).some((error) => /targetId|state/.test(error)));
    const missingStateShot = { ...structuredClone(fixture.target), targetType: 'state', query: 'state=empty', targetId: 'synthetic-page:empty' };
    missingStateShot.interactions[0].targetId = missingStateShot.targetId;
    assert.ok(validateTargetEvidence(missingStateShot, fixture.context).some((error) => /缺少对应状态截图/.test(error)));
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('evidence verification rejects missing files, failed vision and symlink escape', (t) => {
  const fixture = createEvidenceFixture();
  try {
    const missingFile = structuredClone(fixture.target);
    missingFile.screenshots[0].uri = 'missing.png';
    assert.ok(verifyEvidenceFiles(missingFile, fixture.root).some((error) => /不存在/.test(error)));
    const failedVision = structuredClone(fixture.target);
    failedVision.mcpVision.verdict = 'FAIL';
    assert.ok(validateTargetEvidence(failedVision, fixture.context).some((error) => /mcpVision/.test(error)));

    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'design-evidence-link-'));
    try {
      const root = path.join(temp, 'root');
      fs.mkdirSync(root);
      const outside = path.join(temp, 'outside.png');
      fs.writeFileSync(outside, pngBuffer());
      try {
        fs.symlinkSync(outside, path.join(root, 'link.png'));
      } catch (error) {
        if (['EPERM', 'EACCES'].includes(error.code)) {
          t.skip('symlink creation is not permitted on this host');
          return;
        }
        throw error;
      }
      const linked = structuredClone(fixture.target);
      linked.screenshots[0].uri = 'link.png';
      assert.ok(verifyEvidenceFiles(linked, root).some((error) => /symlink|逃逸/.test(error)));

      fs.copyFileSync(path.join(fixture.root, 'shot.png'), path.join(root, 'shot.png'));
      fs.symlinkSync(path.join(root, 'shot.png'), path.join(root, 'reference-link.png'));
      const sameFile = structuredClone(fixture.target);
      sameFile.semanticGate.referenceImage.uri = 'reference-link.png';
      sameFile.semanticGate.referenceImage.sha256 = sameFile.screenshots[0].sha256;
      assert.ok(!verifyEvidenceFiles(sameFile, root).some((error) => /复制|同一文件|独立来源/.test(error)));
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('committed gate checkpoint is complete and internally valid', () => {
  const checkpoint = JSON.parse(fs.readFileSync(new URL('../docs/design-evidence/gate-checkpoint.json', import.meta.url), 'utf8'));
  assert.deepEqual(validateGateCheckpoint(checkpoint, { now: new Date().toISOString() }), []);
});

test('default evidence artifacts are isolated under each repository cache', () => {
  const first = fs.mkdtempSync(path.join(os.tmpdir(), 'design-artifact-root-a-'));
  const second = fs.mkdtempSync(path.join(os.tmpdir(), 'design-artifact-root-b-'));
  try {
    assert.equal(defaultEvidenceRoot(first), path.join(first, 'node_modules/.cache/design-evidence'));
    assert.equal(defaultEvidenceRoot(second), path.join(second, 'node_modules/.cache/design-evidence'));
    assert.notEqual(defaultEvidenceRoot(first), defaultEvidenceRoot(second));
  } finally {
    fs.rmSync(first, { recursive: true, force: true });
    fs.rmSync(second, { recursive: true, force: true });
  }
});

test('production build sessions reject synthetic record-only attestation', () => {
  const script = path.join(repoRoot, 'scripts/design-build-session.mjs');
  const result = spawnSync(process.execPath, [script, '--surface', 'parent', '--record-only', '--started-at', new Date().toISOString()], { cwd: repoRoot, encoding: 'utf8' });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stderr, /record-only|synthetic|夹具/);
});

test('required evidence bases fail closed when files or directories are missing or empty', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'design-evidence-base-'));
  try {
    assert.throws(() => sharedFingerprint(root, 'parent'), /shared-ui|目录|缺失/);
    assert.throws(() => tokenFingerprint(root, 'parent'), /tokens\.json|缺失/);
    assert.throws(() => buildFingerprint(root, 'parent'), /构建|dist|缺失/);
    assert.throws(() => directoryFingerprint(root, path.join(root, 'missing-design')), /设计|目录|缺失/);
    fs.mkdirSync(path.join(root, 'parent/dist/dev/mp-weixin'), { recursive: true });
    assert.throws(() => buildFingerprint(root, 'parent'), /空|构建/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('parent token fingerprint ignores teacher-only DNA identity overrides', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'design-token-surface-'));
  try {
    for (const dir of ['shared-design-tokens/build/css', 'shared-design-tokens/build/scss']) {
      fs.mkdirSync(path.join(root, dir), { recursive: true });
    }
    const base = `{
  "shared": { "color": { "primary": { "value": "#111111" } } },
  "teacher": {
    "color": {
      "brand": { "value": "#222222" },
      "preview": { "value": "#333333" }
    }
  },
  "parent": { "color": { "primary": { "value": "#444444" } } }
}
`;
    const withTeacherIdentity = base.replace(
      '      "brand": { "value": "#222222" },\n',
      '      "brand": { "value": "#222222" },\n      "identity": {\n        "dna": {\n          "canvasLight": { "value": "#F4F0E7" }\n        }\n      },\n'
    );
    fs.writeFileSync(path.join(root, 'shared-design-tokens/tokens.json'), base);
    fs.writeFileSync(path.join(root, 'shared-design-tokens/build/css/themes.css'), ':root {}\n');
    fs.writeFileSync(path.join(root, 'shared-design-tokens/build/css/tokens-parent.css'), ':root {}\n');
    fs.writeFileSync(path.join(root, 'shared-design-tokens/build/css/tokens-teacher.css'), ':root {}\n');
    fs.writeFileSync(path.join(root, 'shared-design-tokens/build/scss/tokens-parent.scss'), '$color: #111;\n');
    fs.writeFileSync(path.join(root, 'shared-design-tokens/build/scss/tokens-teacher.scss'), '$color: #222;\n');

    const parentBefore = tokenFingerprint(root, 'parent');
    const teacherBefore = tokenFingerprint(root, 'teacher');
    fs.writeFileSync(path.join(root, 'shared-design-tokens/tokens.json'), withTeacherIdentity);

    assert.equal(tokenSourceContent(root, 'parent'), base);
    assert.equal(tokenFingerprint(root, 'parent'), parentBefore);
    assert.notEqual(tokenFingerprint(root, 'teacher'), teacherBefore);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('build evidence rejects an old dist manifest after source content changes', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'design-build-binding-'));
  try {
    for (const dir of ['parent/src/pages', 'shared-ui', 'shared-design-tokens/build/css', 'shared-design-tokens/build/scss', 'parent/dist/dev/mp-weixin', 'docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/01-home', 'docs/design-previews/2026-11-13-parent-dna-opendesign/_shared']) {
      fs.mkdirSync(path.join(root, dir), { recursive: true });
    }
    fs.writeFileSync(path.join(root, 'docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/01-home/index.html'), '<html></html>\n');
    fs.mkdirSync(path.join(root, 'docs/design-evidence'), { recursive: true });
    fs.writeFileSync(path.join(root, 'docs/design-evidence/semantic-policy.json'), '{"surface":"parent"}\n');
    fs.writeFileSync(path.join(root, 'docs/design-evidence/guard-policy.json'), '{"surface":"parent"}\n');
    for (const file of ['fonts.css', 'demo-fixtures.js', 'demo-state.js', 'nav.js']) fs.writeFileSync(path.join(root, 'docs/design-previews/2026-11-13-parent-dna-opendesign/_shared', file), '/* fixture */\n');
    fs.writeFileSync(path.join(root, 'parent/src/pages/index.vue'), '<template><view>current source</view></template>\n');
    fs.writeFileSync(path.join(root, 'parent/package.json'), '{"scripts":{"build":"fixture"}}\n');
    fs.writeFileSync(path.join(root, 'parent/.env.production'), 'NUXT_PUBLIC_API_BASE=https://before.example\n');
    fs.writeFileSync(path.join(root, 'parent/vite.config.js'), 'export default {};\n');
    fs.writeFileSync(path.join(root, 'shared-ui/AppButton.vue'), '<template><button>current</button></template>\n');
    fs.writeFileSync(path.join(root, 'shared-design-tokens/tokens.json'), '{}\n');
    fs.writeFileSync(path.join(root, 'shared-design-tokens/build/css/themes.css'), ':root {}\n');
    fs.writeFileSync(path.join(root, 'shared-design-tokens/build/css/tokens-parent.css'), ':root {}\n');
    fs.writeFileSync(path.join(root, 'shared-design-tokens/build/scss/tokens-parent.scss'), '$color: #000;\n');
    fs.writeFileSync(path.join(root, 'parent/dist/dev/mp-weixin/app.js'), '// old dist\n');
    fs.writeFileSync(path.join(root, 'parent/dist/dev/mp-weixin/design-build.json'), `${JSON.stringify({ sha256: buildFingerprint(root, 'parent'), commit: 'old', tree: 'old-tree', dirty: false, sourceSha256: 'a'.repeat(64), designSourceSha256: designFingerprint(root, 'parent'), createdAt: BUILD_COMPLETED_AT, targets: {} }, null, 2)}\n`);
    fs.writeFileSync(path.join(root, 'parent/dist/dev/mp-weixin/design-build-session.json'), `${JSON.stringify({ schemaVersion: 1, surface: 'parent', attestation: 'synthetic-fixture', command: 'synthetic-fixture', startedAt: BUILD_STARTED_AT, completedAt: BUILD_COMPLETED_AT, commit: 'old', tree: 'old-tree', dirty: false, sourceSha256: sourceFingerprint(root, 'parent'), designSha256: designFingerprint(root, 'parent'), distSha256: buildFingerprint(root, 'parent') }, null, 2)}\n`);
    fs.writeFileSync(path.join(root, '.design-synthetic-fixture'), 'inert marker must not enable production evidence\n');
    assert.throws(() => buildEvidence(root, 'parent'), /synthetic/);
    assert.throws(() => buildEvidence(root, 'parent', { allowSyntheticFixture: true }), /source|内容/);
    const distFile = path.join(root, 'parent/dist/dev/mp-weixin/app.js');
    const originalDist = fs.readFileSync(distFile);
    fs.writeFileSync(distFile, '// changed dist without a new build session\n');
    assert.throws(() => buildEvidence(root, 'parent', { allowSyntheticFixture: true }), /dist|产物/);
    fs.writeFileSync(distFile, originalDist);
    fs.writeFileSync(path.join(root, 'parent/dist/dev/mp-weixin/design-build.json'), `${JSON.stringify({ sha256: buildFingerprint(root, 'parent'), commit: 'old', tree: 'old-tree', dirty: false, sourceSha256: sourceFingerprint(root, 'parent'), designSourceSha256: 'b'.repeat(64), createdAt: BUILD_COMPLETED_AT, targets: {} }, null, 2)}\n`);
    assert.throws(() => buildEvidence(root, 'parent', { allowSyntheticFixture: true }), /design|内容/);
    fs.writeFileSync(path.join(root, 'parent/dist/dev/mp-weixin/design-build.json'), `${JSON.stringify({ sha256: buildFingerprint(root, 'parent'), commit: 'old', tree: 'old-tree', dirty: false, sourceSha256: sourceFingerprint(root, 'parent'), designSourceSha256: designFingerprint(root, 'parent'), createdAt: BUILD_COMPLETED_AT, targets: {} }, null, 2)}\n`);
    fs.writeFileSync(path.join(root, 'parent/package.json'), '{"scripts":{"build":"changed"}}\n');
    assert.throws(() => buildEvidence(root, 'parent', { allowSyntheticFixture: true }), /source|内容/);
    fs.writeFileSync(path.join(root, 'parent/package-lock.json'), '{"lockfileVersion":3}\n');
    fs.writeFileSync(path.join(root, 'parent/dist/dev/mp-weixin/design-build.json'), `${JSON.stringify({ sha256: buildFingerprint(root, 'parent'), commit: 'old', tree: 'old-tree', dirty: false, sourceSha256: sourceFingerprint(root, 'parent'), designSourceSha256: designFingerprint(root, 'parent'), createdAt: BUILD_COMPLETED_AT, targets: {} }, null, 2)}\n`);
    fs.writeFileSync(path.join(root, 'parent/package-lock.json'), '{"lockfileVersion":3,"packages":{"changed":{}}}\n');
    assert.throws(() => buildEvidence(root, 'parent', { allowSyntheticFixture: true }), /source|内容/);
    const beforeEnvChange = sourceFingerprint(root, 'parent');
    fs.writeFileSync(path.join(root, 'parent/.env.production'), 'NUXT_PUBLIC_API_BASE=https://after.example\n');
    assert.notEqual(sourceFingerprint(root, 'parent'), beforeEnvChange);
    assert.throws(() => buildEvidence(root, 'parent', { allowSyntheticFixture: true }), /source|内容/);
    fs.writeFileSync(path.join(root, 'parent/dist/dev/mp-weixin/design-build.json'), `${JSON.stringify({ sha256: buildFingerprint(root, 'parent'), commit: 'old', tree: 'old-tree', dirty: false, sourceSha256: sourceFingerprint(root, 'parent'), designSourceSha256: designFingerprint(root, 'parent'), createdAt: BUILD_COMPLETED_AT, targets: {} }, null, 2)}\n`);
    fs.writeFileSync(path.join(root, 'docs/design-evidence/semantic-policy.json'), '{"surface":"parent","changed":true}\n');
    assert.throws(() => buildEvidence(root, 'parent', { allowSyntheticFixture: true }), /design|内容/);
    const buildCommandSession = {
      schemaVersion: 1,
      surface: 'parent',
      attestation: 'build-command',
      command: 'npm run build:mp-weixin',
      startedAt: BUILD_STARTED_AT,
      completedAt: BUILD_COMPLETED_AT,
      commit: 'old',
      tree: 'old-tree',
      dirty: true,
      sourceSha256: sourceFingerprint(root, 'parent'),
      designSha256: designFingerprint(root, 'parent'),
      distSha256: buildFingerprint(root, 'parent'),
      preSourceSha256: sourceFingerprint(root, 'parent'),
      postSourceSha256: sourceFingerprint(root, 'parent'),
      preDesignSha256: designFingerprint(root, 'parent'),
      postDesignSha256: designFingerprint(root, 'parent'),
      preCommit: 'old',
      preTree: 'old-tree',
      preDirty: true,
    };
    const sessionFile = path.join(root, 'parent/dist/dev/mp-weixin/design-build-session.json');
    fs.writeFileSync(sessionFile, `${JSON.stringify(buildCommandSession, null, 2)}\n`);
    assert.doesNotThrow(() => validateBuildSession(root, 'parent', { allowSyntheticFixture: true }));
    const manifestFile = path.join(root, 'parent/dist/dev/mp-weixin/design-build.json');
    const trustedManifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    trustedManifest.dirty = true;
    trustedManifest.designSourceSha256 = designFingerprint(root, 'parent');
    fs.writeFileSync(manifestFile, `${JSON.stringify(trustedManifest, null, 2)}\n`);
    assert.doesNotThrow(() => buildEvidence(root, 'parent', { allowSyntheticFixture: true }));
    for (const [field, value] of [['commit', 'forged-commit'], ['tree', 'forged-tree'], ['dirty', false]]) {
      fs.writeFileSync(manifestFile, `${JSON.stringify({ ...trustedManifest, [field]: value }, null, 2)}\n`);
      assert.throws(() => buildEvidence(root, 'parent', { allowSyntheticFixture: true }), /provenance|session|commit|tree|dirty/i, field);
      assert.throws(() => ensureBuildManifest(root, 'parent', { allowSyntheticFixture: true }), /provenance|session|commit|tree|dirty/i, field);
    }
    fs.writeFileSync(manifestFile, `${JSON.stringify(trustedManifest, null, 2)}\n`);
    buildCommandSession.preSourceSha256 = 'b'.repeat(64);
    fs.writeFileSync(sessionFile, `${JSON.stringify(buildCommandSession, null, 2)}\n`);
    assert.throws(() => validateBuildSession(root, 'parent', { allowSyntheticFixture: true }), /构建前后/);
    fs.rmSync(path.join(root, 'docs/design-evidence/guard-policy.json'));
    assert.throws(() => designFingerprint(root, 'parent'), /guard-policy|缺失/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('build design fingerprint follows shared assets referenced by approved entries', () => {
  for (const surface of ['parent', 'teacher']) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), `design-build-assets-${surface}-`));
    try {
      const designRel = surface === 'parent'
        ? 'docs/design-previews/2026-11-13-parent-dna-opendesign'
        : 'docs/design-previews/2026-11-19-teacher-dna-validation';
      const pageRel = surface === 'parent' ? 'parent-chosen/01-home' : 'teacher/08-notice-index';
      const pageRoot = path.join(root, designRel, pageRel);
      const sharedRoot = path.join(root, designRel, '_shared');
      fs.mkdirSync(pageRoot, { recursive: true });
      fs.mkdirSync(sharedRoot, { recursive: true });
      fs.mkdirSync(path.join(root, 'docs/design-evidence'), { recursive: true });
      const asset = surface === 'parent' ? 'logo-dna.svg' : 'notice-cover.svg';
      const reference = surface === 'parent'
        ? `<img src="../../_shared/${asset}">`
        : `<img data-share-image="../../_shared/${asset}" src="../../_shared/${asset}">`;
      fs.writeFileSync(path.join(pageRoot, 'index.html'), reference);
      fs.writeFileSync(path.join(sharedRoot, asset), '<svg><!-- original --></svg>\n');
      for (const file of surface === 'parent'
        ? ['fonts.css', 'demo-fixtures.js', 'demo-state.js', 'nav.js']
        : ['fonts.css', 'teacher-dna.css', 'teacher-dna.js']) fs.writeFileSync(path.join(sharedRoot, file), '/* fixture */\n');
      if (surface === 'parent') {
        fs.writeFileSync(path.join(root, 'docs/design-evidence/semantic-policy.json'), '{"surface":"parent"}\n');
        fs.writeFileSync(path.join(root, 'docs/design-evidence/guard-policy.json'), '{"surface":"parent"}\n');
      }
      const before = designFingerprint(root, surface);
      fs.appendFileSync(path.join(sharedRoot, asset), '<!-- drift -->\n');
      assert.notEqual(designFingerprint(root, surface), before, surface);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});

test('git dirty state ignores only canonical generated timestamp changes', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'design-canonical-git-'));
  try {
    execFileSync('git', ['init'], { cwd: root, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'fixture@example.com'], { cwd: root });
    execFileSync('git', ['config', 'user.name', 'fixture'], { cwd: root });
    const file = path.join(root, 'tokens.scss');
    fs.writeFileSync(file, '// Generated on Mon, 01 Jan 2026 00:00:00 GMT\n$color: #173220;\n');
    execFileSync('git', ['add', '.'], { cwd: root });
    execFileSync('git', ['commit', '-m', 'fixture'], { cwd: root, stdio: 'ignore' });
    const committedAt = execFileSync('git', ['log', '-1', '--format=%cI'], { cwd: root, encoding: 'utf8' }).trim();
    assert.equal(gitState(root).dirty, false);

    fs.writeFileSync(file, '// Generated on Tue, 02 Jan 2026 00:00:00 GMT\n$color: #173220;\n');
    assert.notEqual(execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim(), '');
    assert.equal(gitState(root).dirty, false);
    const future = new Date(Date.now() + 60 * 1000);
    fs.utimesSync(file, future, future);
    assert.equal(latestGitTimestamp(root, [file]), committedAt);

    fs.writeFileSync(file, '// Generated on Wed, 03 Jan 2026 00:00:00 GMT\n$color: #ffffff;\n');
    fs.utimesSync(file, future, future);
    assert.equal(gitState(root).dirty, true);
    assert.ok(Date.parse(latestGitTimestamp(root, [file])) >= future.getTime() - 1000);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('dirty timestamp baseline ignores canonical generated rewrites after build start', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'design-dirty-canonical-'));
  try {
    execFileSync('git', ['init'], { cwd: root, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'fixture@example.com'], { cwd: root });
    execFileSync('git', ['config', 'user.name', 'fixture'], { cwd: root });
    const lockfile = path.join(root, 'package-lock.json');
    const scss = path.join(root, 'tokens.scss');
    fs.writeFileSync(lockfile, '{"resolved":"https://mirrors.cloud.tencent.com/npm/pkg/-/pkg-1.0.0.tgz"}\n');
    fs.writeFileSync(scss, '// Generated on Thu, 01 Jan 2026 00:00:00 GMT\n$color: #173220;\n');
    execFileSync('git', ['add', '.'], { cwd: root });
    const committedAt = new Date('2026-01-01T00:00:00.000Z');
    execFileSync('git', ['commit', '-m', 'fixture'], {
      cwd: root,
      stdio: 'ignore',
      env: { ...process.env, GIT_AUTHOR_DATE: committedAt.toISOString(), GIT_COMMITTER_DATE: committedAt.toISOString() },
    });

    const normalizedAt = new Date('2026-01-02T00:00:00.000Z');
    fs.writeFileSync(lockfile, '{"resolved":"https://registry.npmjs.org/pkg/-/pkg-1.0.0.tgz"}\n');
    fs.utimesSync(lockfile, normalizedAt, normalizedAt);
    const generatedAt = new Date('2026-01-04T00:00:00.000Z');
    fs.writeFileSync(scss, '// Generated on Sun, 04 Jan 2026 00:00:00 GMT\n$color: #173220;\n');
    fs.utimesSync(scss, generatedAt, generatedAt);

    assert.equal(gitState(root).dirty, true);
    assert.equal(latestGitTimestamp(root, [lockfile, scss]), normalizedAt.toISOString());

    const semanticAt = new Date('2026-01-05T00:00:00.000Z');
    fs.writeFileSync(scss, '// Generated on Mon, 05 Jan 2026 00:00:00 GMT\n$color: #ffffff;\n');
    fs.utimesSync(scss, semanticAt, semanticAt);
    assert.equal(latestGitTimestamp(root, [lockfile, scss]), semanticAt.toISOString());
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('real prebuild timestamp rewrites preserve canonical build attestation', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'design-real-prebuild-'));
  try {
    const copy = (relative) => {
      const target = path.join(root, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(repoRoot, relative), target);
    };
    for (const relative of [
      'scripts/sync-ui.js',
      'shared-ui/AppButton.vue',
      'parent/package.json',
      'teacher/package.json',
      'shared-design-tokens/package.json',
      'shared-design-tokens/sd.config.js',
      'shared-design-tokens/tokens.json',
    ]) copy(relative);
    fs.cpSync(path.join(repoRoot, 'shared-design-tokens/build'), path.join(root, 'shared-design-tokens/build'), { recursive: true });
    const component = fs.readFileSync(path.join(repoRoot, 'shared-ui/AppButton.vue'));
    for (const surface of ['parent', 'teacher']) {
      const target = path.join(root, surface, 'src/components/AppButton.vue');
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, component);
    }
    const designRoot = path.join(root, 'docs/design-previews/2026-11-13-parent-dna-opendesign');
    fs.mkdirSync(path.join(designRoot, 'parent-chosen/01-home'), { recursive: true });
    fs.writeFileSync(path.join(designRoot, 'parent-chosen/01-home/index.html'), '<html></html>\n');
    fs.mkdirSync(path.join(designRoot, '_shared'), { recursive: true });
    for (const file of ['fonts.css', 'demo-fixtures.js', 'demo-state.js', 'nav.js']) fs.writeFileSync(path.join(designRoot, '_shared', file), '/* fixture */\n');
    fs.mkdirSync(path.join(root, 'docs/design-evidence'), { recursive: true });
    fs.writeFileSync(path.join(root, 'docs/design-evidence/semantic-policy.json'), '{"surface":"parent"}\n');
    fs.writeFileSync(path.join(root, 'docs/design-evidence/guard-policy.json'), '{"surface":"parent"}\n');

    execFileSync('git', ['init'], { cwd: root, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'fixture@example.com'], { cwd: root });
    execFileSync('git', ['config', 'user.name', 'fixture'], { cwd: root });
    execFileSync('git', ['add', '.'], { cwd: root });
    execFileSync('git', ['commit', '-m', 'fixture'], { cwd: root, stdio: 'ignore' });
    const before = sourceFingerprint(root, 'parent');
    const startedAt = new Date().toISOString();
    const env = {
      ...process.env,
      NODE_PATH: [path.join(repoRoot, 'shared-design-tokens/node_modules'), process.env.NODE_PATH].filter(Boolean).join(path.delimiter),
    };
    const prebuild = process.platform === 'win32'
      ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm run prebuild:mp-weixin'], { cwd: path.join(root, 'parent'), encoding: 'utf8', env })
      : spawnSync('npm', ['run', 'prebuild:mp-weixin'], { cwd: path.join(root, 'parent'), encoding: 'utf8', env });
    assert.equal(prebuild.status, 0, prebuild.stdout + prebuild.stderr);
    const scss = 'shared-design-tokens/build/scss/tokens-parent.scss';
    const committedScss = execFileSync('git', ['show', `HEAD:${scss}`], { cwd: root });
    assert.ok(!fs.readFileSync(path.join(root, scss)).equals(committedScss), 'real prebuild must rewrite the generated timestamp');
    assert.equal(gitState(root).dirty, false);
    assert.equal(sourceFingerprint(root, 'parent'), before);
    const dist = path.join(root, 'parent/dist/build/mp-weixin');
    fs.mkdirSync(dist, { recursive: true });
    fs.writeFileSync(path.join(dist, 'app.js'), '// prebuild regression artifact\n');
    assert.doesNotThrow(() => validateBuildStart(root, 'parent', startedAt, new Date().toISOString()));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('real static assets may retain source mtime while stale and modified artifacts fail closed', () => {
  for (const surface of ['parent', 'teacher']) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), `design-static-copy-${surface}-`));
    try {
      const source = path.join(root, surface, 'src/static/logo.png');
      const dist = path.join(root, surface, 'dist/build/mp-weixin');
      const copied = path.join(dist, 'static/logo.png');
      fs.mkdirSync(path.dirname(source), { recursive: true });
      fs.mkdirSync(path.dirname(copied), { recursive: true });
      fs.copyFileSync(path.join(repoRoot, surface, 'src/static/logo.png'), source);
      fs.copyFileSync(source, copied);
      const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
      fs.utimesSync(source, old, old);
      fs.utimesSync(copied, old, old);
      const app = path.join(dist, 'app.js');
      fs.writeFileSync(app, '// fresh build output\n');
      const startedAt = new Date(Date.now() - 30 * 60 * 1000).toISOString();
      const completedAt = new Date(Date.now() - 29 * 60 * 1000).toISOString();
      fs.utimesSync(app, new Date(completedAt), new Date(completedAt));
      assert.doesNotThrow(() => validateBuildStart(root, surface, startedAt, completedAt, { allowSyntheticFixture: true }), surface);

      fs.appendFileSync(copied, 'modified');
      fs.utimesSync(copied, old, old);
      assert.throws(() => validateBuildStart(root, surface, startedAt, completedAt, { allowSyntheticFixture: true }), /dist|静态|static|旧产物/, `${surface}: modified static copy`);

      fs.copyFileSync(source, copied);
      fs.utimesSync(copied, old, old);
      const stale = path.join(dist, 'stale.js');
      fs.writeFileSync(stale, '// stale non-static output\n');
      fs.utimesSync(stale, old, old);
      assert.throws(() => validateBuildStart(root, surface, startedAt, completedAt, { allowSyntheticFixture: true }), /dist|旧产物/, `${surface}: stale non-static output`);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});

test('custom tab bar copies may retain source mtime only while byte-identical', () => {
  for (const surface of ['parent', 'teacher']) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), `design-tabbar-copy-${surface}-`));
    try {
      const source = path.join(root, surface, 'src/custom-tab-bar/index.js');
      const dist = path.join(root, surface, 'dist/build/mp-weixin');
      const copied = path.join(dist, 'custom-tab-bar/index.js');
      fs.mkdirSync(path.dirname(source), { recursive: true });
      fs.mkdirSync(path.dirname(copied), { recursive: true });
      fs.writeFileSync(source, '// custom tab bar\n');
      fs.copyFileSync(source, copied);
      const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
      fs.utimesSync(source, old, old);
      fs.utimesSync(copied, old, old);
      const app = path.join(dist, 'app.js');
      fs.writeFileSync(app, '// fresh build output\n');
      const startedAt = new Date(Date.now() - 30 * 60 * 1000).toISOString();
      const completedAt = new Date(Date.now() - 29 * 60 * 1000).toISOString();
      fs.utimesSync(app, new Date(completedAt), new Date(completedAt));
      assert.doesNotThrow(() => validateBuildStart(root, surface, startedAt, completedAt, { allowSyntheticFixture: true }), surface);

      fs.appendFileSync(copied, 'modified');
      fs.utimesSync(copied, old, old);
      assert.throws(() => validateBuildStart(root, surface, startedAt, completedAt, { allowSyntheticFixture: true }), /dist|旧产物/, `${surface}: modified custom tab bar copy`);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});

test('git state and timestamp failures are blocked instead of returning a null baseline', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'design-git-failure-'));
  try {
    fs.mkdirSync(path.join(root, '.git'));
    fs.writeFileSync(path.join(root, 'source.vue'), '<template><view>x</view></template>\n');
    assert.throws(() => gitState(root), /git/i);
    assert.throws(() => latestGitTimestamp(root, [path.join(root, 'source.vue')]), /git/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('dirty design timestamp uses file mtimes even when directory mtime is unchanged', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'design-dirty-mtime-'));
  try {
    execFileSync('git', ['init'], { cwd: root, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'fixture@example.com'], { cwd: root });
    execFileSync('git', ['config', 'user.name', 'fixture'], { cwd: root });
    const dir = path.join(root, 'design');
    fs.mkdirSync(dir);
    const file = path.join(dir, 'index.html');
    fs.writeFileSync(file, 'before\n');
    execFileSync('git', ['add', '.'], { cwd: root });
    execFileSync('git', ['commit', '-m', 'fixture'], { cwd: root, stdio: 'ignore' });
    const old = new Date('2026-01-01T00:00:00.000Z');
    fs.utimesSync(dir, old, old);
    fs.writeFileSync(file, 'after\n');
    try {
      fs.utimesSync(dir, old, old);
    } catch (error) {
      if (['EPERM', 'EACCES'].includes(error.code)) {
        t.skip('directory mtime cannot be restored on this host');
        return;
      }
      throw error;
    }
    const timestamp = Date.parse(latestGitTimestamp(root, [dir]));
    assert.ok(timestamp >= fs.statSync(file).mtimeMs - 1000);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('empty source or shared directories cannot produce a valid source hash', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'design-empty-source-'));
  try {
    for (const dir of ['parent/src', 'shared-ui', 'shared-design-tokens/build/css', 'shared-design-tokens/build/scss']) fs.mkdirSync(path.join(root, dir), { recursive: true });
    fs.writeFileSync(path.join(root, 'shared-design-tokens/tokens.json'), '{}\n');
    fs.writeFileSync(path.join(root, 'shared-design-tokens/build/css/themes.css'), ':root {}\n');
    fs.writeFileSync(path.join(root, 'shared-design-tokens/build/css/tokens-parent.css'), ':root {}\n');
    fs.writeFileSync(path.join(root, 'shared-design-tokens/build/scss/tokens-parent.scss'), '$color: #000;\n');
    assert.throws(() => sourceFingerprint(root, 'parent'), /源码|共享|为空/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('JSON evidence hashes are stable across CRLF normalization', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'design-json-hash-'));
  try {
    const file = path.join(root, 'review.json');
    fs.writeFileSync(file, '{"verdict":"PASS","findings":[]}\n');
    const lf = sha256EvidenceFile(file);
    fs.writeFileSync(file, '{"verdict":"PASS","findings":[]}\r\n');
    assert.equal(sha256EvidenceFile(file), lf);
    assert.equal(sha256File(file), lf);
    const source = path.join(root, 'source.vue');
    fs.writeFileSync(source, '<template><view>x</view></template>\n');
    const sourceLf = sha256File(source);
    fs.writeFileSync(source, '<template><view>x</view></template>\r\n');
    assert.equal(sha256File(source), sourceLf);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('evidence file content verdict must match metadata even when hash is updated', () => {
  const fixture = createEvidenceFixture();
  try {
    const review = Buffer.from('{"verdict":"FAIL","findings":[]}\n');
    fs.writeFileSync(path.join(fixture.root, 'review.json'), review);
    fixture.target.reviewer.sha256 = sha256(review);
    assert.ok(verifyEvidenceFiles(fixture.target, fixture.root).some((error) => /reviewer.*verdict/.test(error)));
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('raw reviewer, vision and semantic conclusions must match evidence metadata', () => {
  const fixture = createEvidenceFixture();
  try {
    const review = Buffer.from('{"verdict":"PASS","findings":[],"consoleErrors":3,"overflow":true}\n');
    fs.writeFileSync(path.join(fixture.root, 'review.json'), review);
    fixture.target.reviewer.sha256 = sha256(review);
    assert.ok(verifyEvidenceFiles(fixture.target, fixture.root).some((error) => /reviewer.*consoleErrors|reviewer.*overflow/.test(error)));

    const findings = Buffer.from(`{"verdict":"PASS","findings":[{"severity":"P2","message":"raw-only"}],"consoleErrors":0,"overflow":false,"reviewedAt":"${at(-30)}"}\n`);
    fs.writeFileSync(path.join(fixture.root, 'review.json'), findings);
    fixture.target.reviewer.sha256 = sha256(findings);
    assert.ok(verifyEvidenceFiles(fixture.target, fixture.root).some((error) => /reviewer.*findings.*不一致/.test(error)));

    const vision = Buffer.from('{"verdict":"PASS","screenshotSha256":"' + 'b'.repeat(64) + '"}\n');
    fs.writeFileSync(path.join(fixture.root, 'vision.json'), vision);
    fixture.target.mcpVision.sha256 = sha256(vision);
    assert.ok(verifyEvidenceFiles(fixture.target, fixture.root).some((error) => /mcpVision.*screenshot/.test(error)));

    const semantic = Buffer.from('{"verdict":"PASS","ok":false,"findings":[{"severity":"blocking"}]}\n');
    fs.writeFileSync(path.join(fixture.root, 'semantic.json'), semantic);
    fixture.target.semanticGate.sha256 = sha256(semantic);
    assert.ok(verifyEvidenceFiles(fixture.target, fixture.root).some((error) => /semanticGate.*ok|semanticGate.*结论|blocking/.test(error)));

    const semanticMismatch = Buffer.from(JSON.stringify({ verdict: 'PASS', ok: true, findings: [], policySha256: HASH, measuredAt: at(-10), elements: [], referenceImage: {} }) + '\n');
    fs.writeFileSync(path.join(fixture.root, 'semantic.json'), semanticMismatch);
    fixture.target.semanticGate.sha256 = sha256(semanticMismatch);
    assert.ok(verifyEvidenceFiles(fixture.target, fixture.root).some((error) => /semanticGate.*elements|semanticGate.*referenceImage/.test(error)));

    fixture.target.semanticGate.elements = [{}];
    const emptyElementReport = Buffer.from(JSON.stringify({ verdict: 'PASS', ok: true, findings: [], policySha256: HASH, measuredAt: at(-10), elements: [{}], referenceImage: fixture.target.semanticGate.referenceImage }) + '\n');
    fs.writeFileSync(path.join(fixture.root, 'semantic.json'), emptyElementReport);
    fixture.target.semanticGate.sha256 = sha256(emptyElementReport);
    assert.ok(verifyEvidenceFiles(fixture.target, fixture.root).some((error) => /evaluator.*失败/.test(error)));
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('reference image accepts legitimate design and screenshot pixel differences', () => {
  const fixture = createEvidenceFixture();
  try {
    const reference = pngBuffer(390, 844, true);
    fs.writeFileSync(path.join(fixture.root, 'reference.png'), reference);
    fixture.target.semanticGate.referenceImage.sha256 = sha256(reference);
    const raw = JSON.parse(fs.readFileSync(path.join(fixture.root, 'semantic.json'), 'utf8'));
    raw.referenceImage = fixture.target.semanticGate.referenceImage;
    const rawContent = Buffer.from(`${JSON.stringify(raw, null, 2)}\n`);
    fs.writeFileSync(path.join(fixture.root, 'semantic.json'), rawContent);
    fixture.target.semanticGate.sha256 = sha256(rawContent);
    const errors = verifyEvidenceFiles(fixture.target, fixture.root);
    assert.ok(!errors.some((error) => /像素|容差|同一文件|复制/.test(error)), JSON.stringify(errors));
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('reference image alpha differences do not replace design and screenshot hash binding', () => {
  const fixture = createEvidenceFixture();
  try {
    const reference = pngBuffer(390, 844, true, true);
    fs.writeFileSync(path.join(fixture.root, 'reference.png'), reference);
    fixture.target.semanticGate.referenceImage.sha256 = sha256(reference);
    const raw = JSON.parse(fs.readFileSync(path.join(fixture.root, 'semantic.json'), 'utf8'));
    raw.referenceImage = fixture.target.semanticGate.referenceImage;
    const rawContent = Buffer.from(`${JSON.stringify(raw, null, 2)}\n`);
    fs.writeFileSync(path.join(fixture.root, 'semantic.json'), rawContent);
    fixture.target.semanticGate.sha256 = sha256(rawContent);
    assert.ok(!verifyEvidenceFiles(fixture.target, fixture.root).some((error) => /像素|容差|同一文件|复制/.test(error)));
    const wrongBinding = structuredClone(fixture.target);
    wrongBinding.semanticGate.referenceImage.screenshotSha256 = 'c'.repeat(64);
    assert.ok(validateTargetEvidence(wrongBinding, fixture.context).some((error) => /screenshotSha256|对应状态截图/.test(error)));
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('RGB screenshot and RGBA reference are valid without pixel identity', () => {
  const fixture = createEvidenceFixture();
  try {
    const screenshot = pngBuffer(390, 844, false, false, false, 0, true);
    const reference = pngBuffer(390, 844, false, false, true, 0, true);
    fs.writeFileSync(path.join(fixture.root, 'shot.png'), screenshot);
    fs.writeFileSync(path.join(fixture.root, 'reference.png'), reference);
    const target = {
      screenshots: [{ uri: 'shot.png', sha256: sha256(screenshot) }],
      semanticGate: { referenceImage: { uri: 'reference.png', sha256: sha256(reference), screenshotSha256: sha256(screenshot) } },
    };
    assert.ok(!verifyEvidenceFiles(target, fixture.root).some((error) => /像素|容差|同一文件/.test(error)));
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('reference image requires a distinct artifact URI and approved design binding', () => {
  const fixture = createEvidenceFixture();
  try {
    const sameUri = structuredClone(fixture.target);
    sameUri.semanticGate.referenceImage.uri = 'shot.png';
    assert.ok(validateTargetEvidence(sameUri, fixture.context).some((error) => /referenceImage.*uri|不同源/.test(error)));
    const wrongDesign = structuredClone(fixture.target);
    wrongDesign.semanticGate.referenceImage.designRef = 'docs/design-previews/wrong';
    assert.ok(validateTargetEvidence(wrongDesign, fixture.context).some((error) => /designRef/.test(error)));
    const copiedBytes = structuredClone(fixture.target);
    copiedBytes.semanticGate.referenceImage.sha256 = copiedBytes.screenshots[0].sha256;
    assert.deepEqual(validateTargetEvidence(copiedBytes, fixture.context), []);
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('synthetic raw evidence is rejected outside explicit mechanism fixtures', () => {
  const fixture = createEvidenceFixture();
  try {
    const review = Buffer.from(`{"verdict":"PASS","findings":[],"consoleErrors":0,"overflow":false,"reviewedAt":"${at(-30)}","synthetic":true}\n`);
    fs.writeFileSync(path.join(fixture.root, 'review.json'), review);
    fixture.target.reviewer.sha256 = sha256(review);
    assert.ok(verifyEvidenceFiles(fixture.target, fixture.root).some((error) => /synthetic.*生产/.test(error)));
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('synthetic fixture marker cannot bypass production evidence protections', () => {
  const fixture = createEvidenceFixture();
  try {
    const marker = path.join(repoRoot, '.design-synthetic-fixture');
    fs.writeFileSync(marker, 'synthetic fixture only\n');
    const review = Buffer.from(`{"verdict":"PASS","screenshotSha256":"${sha256(fs.readFileSync(path.join(fixture.root, 'shot.png')))}","findings":[],"consoleErrors":0,"overflow":false,"reviewedAt":"${at(-30)}","synthetic":true}\n`);
    fs.writeFileSync(path.join(fixture.root, 'review.json'), review);
    fixture.target.reviewer.sha256 = sha256(review);
    assert.ok(verifyEvidenceFiles(fixture.target, fixture.root).some((error) => /synthetic.*生产/.test(error)));
    assert.ok(!verifyEvidenceFiles(fixture.target, fixture.root, { allowSyntheticFixture: true }).some((error) => /synthetic.*生产/.test(error)));
  } finally {
    fs.rmSync(path.join(repoRoot, '.design-synthetic-fixture'), { force: true });
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('gate checkpoint requires all twelve closed gates with approval evidence', () => {
  const checkpoint = {
    schemaVersion: 1,
    integrationBranch: 'feat/spec-290-production-closeout',
    verifiedAt: NOW,
    decisionSnapshot: { uri: 'https://github.com/yuanhaisu/kindergarten/issues/290', sha256: sha256('synthetic approved spec'), issueBodySha256: sha256('synthetic approved spec'), content: 'synthetic approved spec' },
    gates: Array.from({ length: 12 }, (_, index) => {
      const issue = 291 + index;
      const content = `## Decision\nsynthetic decision ${index + 1}\n\n## Approval\n- [x] 用户于 2026-12-10 明确选择本决策。\n`;
      return {
        gate: `G${index + 1}`,
        ticket: `H${String(index + 1).padStart(2, '0')}`,
        issue,
        url: `https://github.com/yuanhaisu/kindergarten/issues/${issue}`,
        state: 'CLOSED',
        closedAt: NOW,
        approvalEvidence: [{ uri: `https://github.com/yuanhaisu/kindergarten/issues/${issue}`, sha256: sha256(content), content }],
      };
    }),
  };
  assert.deepEqual(validateGateCheckpoint(checkpoint, { now: NOW }), []);
  const wrongIssueBody = structuredClone(checkpoint);
  wrongIssueBody.decisionSnapshot.issueBodySha256 = HASH;
  assert.ok(validateGateCheckpoint(wrongIssueBody, { now: NOW }).some((error) => /issueBodySha256|issue body|批准内容/.test(error)));
  assert.ok(validateGateCheckpoint(checkpoint, { now: NOW, liveIssueBody: 'different live body' }).some((error) => /live|批准内容|issueBodySha256/.test(error)));
  const arbitrary = structuredClone(checkpoint);
  arbitrary.gates[0].approvalEvidence[0].sha256 = HASH;
  assert.ok(validateGateCheckpoint(arbitrary, { now: NOW }).some((error) => /批准|approval|内容|hash/i.test(error)));
  const open = structuredClone(checkpoint);
  open.gates[0].state = 'OPEN';
  assert.ok(validateGateCheckpoint(open, { now: NOW }).some((error) => /H01|CLOSED/.test(error)));
  const duplicateIssue = structuredClone(checkpoint);
  duplicateIssue.gates[1].issue = duplicateIssue.gates[0].issue;
  duplicateIssue.gates[1].url = duplicateIssue.gates[0].url;
  duplicateIssue.gates[1].approvalEvidence[0].uri = duplicateIssue.gates[0].url;
  assert.ok(validateGateCheckpoint(duplicateIssue, { now: NOW }).some((error) => /issue|重复|映射/i.test(error)));
  const wrongMapping = structuredClone(checkpoint);
  wrongMapping.gates[0].issue = 292;
  wrongMapping.gates[0].url = 'https://github.com/yuanhaisu/kindergarten/issues/292';
  wrongMapping.gates[0].approvalEvidence[0].uri = wrongMapping.gates[0].url;
  assert.ok(validateGateCheckpoint(wrongMapping, { now: NOW }).some((error) => /issue|映射/i.test(error)));
  const futureClosed = structuredClone(checkpoint);
  futureClosed.gates[0].closedAt = at(1);
  assert.ok(validateGateCheckpoint(futureClosed, { now: NOW }).some((error) => /closedAt|verifiedAt/.test(error)));
  const futureVerified = structuredClone(checkpoint);
  futureVerified.verifiedAt = at(1);
  assert.ok(validateGateCheckpoint(futureVerified, { now: NOW }).some((error) => /verifiedAt|当前时间/.test(error)));
});
