import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {
  validateEvidenceManifest,
  validateGateCheckpoint,
  validateTargetEvidence,
  verifyEvidenceFiles,
} from './design-evidence.mjs';

const NOW = '2026-12-10T12:00:00.000Z';
const HASH = 'a'.repeat(64);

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

function pngBuffer(width = 390, height = 844) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) raw[y * (width * 3 + 1)] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function createEvidenceFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'design-evidence-'));
  const screenshot = pngBuffer();
  const review = Buffer.from('{"verdict":"PASS","findings":[]}\n');
  const vision = Buffer.from('{"verdict":"PASS"}\n');
  const semantic = Buffer.from('{"verdict":"PASS"}\n');
  const interaction = Buffer.from('{"ok":true}\n');
  for (const [name, content] of Object.entries({ 'shot.png': screenshot, 'review.json': review, 'vision.json': vision, 'semantic.json': semantic, 'interaction.json': interaction })) {
    fs.writeFileSync(path.join(root, name), content);
  }
  const target = {
    targetType: 'page',
    targetId: '01-home',
    surface: 'parent',
    tier: 'v1',
    route: 'pages/index/index',
    source: 'parent/src/pages/index/index.vue',
    query: null,
    designRef: 'docs/design-previews/parent/01-home',
    designSha256: HASH,
    codeSha256: HASH,
    depsSha: HASH,
    supportSha256: HASH,
    sharedSha256: HASH,
    tokenSha256: HASH,
    build: { commit: 'fixture', sha256: HASH, createdAt: '2026-12-10T10:00:00.000Z' },
    screenshots: [{ state: 'default', uri: 'shot.png', sha256: sha256(screenshot), width: 390, height: 844, capturedAt: '2026-12-10T11:00:00.000Z' }],
    reviewer: { verdict: 'PASS', uri: 'review.json', sha256: sha256(review), findings: [], consoleErrors: 0, overflow: false, reviewedAt: '2026-12-10T11:30:00.000Z' },
    mcpVision: { uri: 'vision.json', sha256: sha256(vision), model: 'fixture-vision', verdict: 'PASS', generatedAt: '2026-12-10T11:40:00.000Z', screenshotSha256: sha256(screenshot) },
    semanticGate: { policySha256: HASH, verdict: 'PASS', measuredAt: '2026-12-10T11:50:00.000Z', uri: 'semantic.json', sha256: sha256(semantic) },
    interactions: [{ action: 'open-home', ok: true, evidenceUri: 'interaction.json', sha256: sha256(interaction) }],
    generatedAt: '2026-12-10T11:55:00.000Z',
  };
  const manifest = {
    schemaVersion: 1,
    generatedAt: '2026-12-10T11:55:00.000Z',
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
    stale.targets[0].generatedAt = '2026-10-01T00:00:00.000Z';
    assert.ok(validateEvidenceManifest(stale, { ...fixture.context, maxAgeDays: 30 }).some((error) => /陈旧|过期/.test(error)));

    const p1 = structuredClone(fixture.manifest);
    p1.targets[0].reviewer.findings = [{ severity: 'P1', message: 'blocking defect' }];
    assert.ok(validateEvidenceManifest(p1, fixture.context).some((error) => /P1|P0/.test(error)));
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

test('evidence schema covers page, state, design-surface and both guard target types', () => {
  const schema = JSON.parse(fs.readFileSync(new URL('./design-evidence-schema.json', import.meta.url), 'utf8'));
  assert.deepEqual(schema.$defs.target.properties.targetType.enum, ['page', 'state', 'design-surface', 'hidden-guard', 'signup-guard']);
  const fixture = createEvidenceFixture();
  try {
    for (const [targetType, tier, query] of [['state', 'v1', 'state=empty'], ['design-surface', 'v1', null], ['hidden-guard', 'guard', null], ['signup-guard', 'guard', null]]) {
      const target = { ...structuredClone(fixture.target), targetType, tier, query, targetId: `synthetic-${targetType}` };
      assert.deepEqual(validateTargetEvidence(target, fixture.context), [], targetType);
    }
    assert.ok(validateTargetEvidence({ ...fixture.target, targetType: 'state', query: null }, fixture.context).some((error) => /query/.test(error)));
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('evidence verification rejects missing files, failed vision and symlink escape', (t) => {
  const fixture = createEvidenceFixture();
  try {
    fs.rmSync(path.join(fixture.root, 'shot.png'));
    assert.ok(verifyEvidenceFiles(fixture.target, fixture.root).some((error) => /不存在/.test(error)));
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

test('gate checkpoint requires all twelve closed gates with approval evidence', () => {
  const checkpoint = {
    schemaVersion: 1,
    integrationBranch: 'feat/spec-290-production-closeout',
    verifiedAt: NOW,
    decisionSnapshot: { uri: 'https://github.com/yuanhaisu/kindergarten/issues/290', sha256: HASH },
    gates: Array.from({ length: 12 }, (_, index) => ({
      gate: `G${index + 1}`,
      ticket: `H${String(index + 1).padStart(2, '0')}`,
      issue: 291 + index,
      url: `https://github.com/yuanhaisu/kindergarten/issues/${291 + index}`,
      state: 'CLOSED',
      closedAt: NOW,
      approvalEvidence: [{ uri: `https://github.com/yuanhaisu/kindergarten/issues/${291 + index}`, sha256: HASH }],
    })),
  };
  assert.deepEqual(validateGateCheckpoint(checkpoint, { now: NOW }), []);
  const open = structuredClone(checkpoint);
  open.gates[0].state = 'OPEN';
  assert.ok(validateGateCheckpoint(open, { now: NOW }).some((error) => /H01|CLOSED/.test(error)));
});
