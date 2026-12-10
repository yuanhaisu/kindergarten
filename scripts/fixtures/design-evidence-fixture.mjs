import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';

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

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), data.length + 8);
  return out;
}

export function syntheticPng(width = 390, height = 844) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export function createSyntheticTarget({ artifactRoot, target, current, checkpoint, generatedAt = new Date().toISOString() }) {
  fs.mkdirSync(artifactRoot, { recursive: true });
  const safeId = target.targetId.replace(/[^a-zA-Z0-9_.-]+/g, '-');
  const generated = Date.parse(generatedAt);
  const buildCreatedAt = current.buildCreatedAt || new Date(generated - 2 * 60 * 60 * 1000).toISOString();
  const capturedAt = new Date(generated - 60 * 60 * 1000).toISOString();
  const reviewedAt = new Date(generated - 30 * 60 * 1000).toISOString();
  const visionAt = new Date(generated - 20 * 60 * 1000).toISOString();
  const semanticAt = new Date(generated - 10 * 60 * 1000).toISOString();
  const screenshotStates = target.screenshotStates?.length ? target.screenshotStates : ['default'];
  const screenshots = screenshotStates.map((state) => {
    const uri = `synthetic-${safeId}-${state}.png`;
    const content = syntheticPng();
    fs.writeFileSync(path.join(artifactRoot, uri), content);
    return { state, uri, sha256: sha256(content), width: 390, height: 844, capturedAt };
  });
  const writeJson = (suffix, value) => {
    const uri = `synthetic-${safeId}-${suffix}.json`;
    const content = Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
    fs.writeFileSync(path.join(artifactRoot, uri), content);
    return { uri, sha256: sha256(content) };
  };
  const reviewer = {
    verdict: 'PASS',
    ...writeJson('reviewer', { verdict: 'PASS', findings: [], consoleErrors: 0, overflow: false, reviewedAt, synthetic: true }),
    findings: [],
    consoleErrors: 0,
    overflow: false,
    reviewedAt,
  };
  const mcpVision = {
    ...writeJson('vision', { verdict: 'PASS', screenshotSha256: screenshots[0].sha256, generatedAt: visionAt, model: 'synthetic-fixture-only', synthetic: true }),
    model: 'synthetic-fixture-only',
    verdict: 'PASS',
    generatedAt: visionAt,
    screenshotSha256: screenshots[0].sha256,
  };
  const semanticRequired = !(target.surface === 'teacher' && target.tier === 'baseline');
  const semanticElements = [{
    selector: `.synthetic-${safeId}`,
    component: target.component || 'DnaButton',
    variant: target.variant || 'primary',
    computed: {
      color: 'rgb(23, 50, 32)',
      backgroundColor: 'rgb(255, 255, 255)',
      backgroundImage: 'none',
      boxShadow: 'none',
      fontSize: '13px',
      borderRadius: '8px',
    },
    source: {
      origin: 'stylesheet',
      dynamic: false,
      byProperty: {
        color: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--color-identity-dna-pine'], tokenPaths: ['shared.color.identity.dna.pine'] },
        backgroundColor: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--color-identity-dna-card'], tokenPaths: ['shared.color.identity.dna.card'] },
      },
    },
  }];
  const referenceUri = `synthetic-${safeId}-reference.png`;
  const referenceContent = screenshots.length ? fs.readFileSync(path.join(artifactRoot, screenshots[0].uri)) : syntheticPng();
  fs.writeFileSync(path.join(artifactRoot, referenceUri), referenceContent);
  const referenceImage = { designSha256: current.designSha256, screenshotSha256: screenshots[0].sha256, uri: referenceUri, sha256: sha256(referenceContent), width: 390, height: 844 };
  const semanticGate = semanticRequired ? {
    ...writeJson('semantic', { verdict: 'PASS', ok: true, findings: [], policySha256: current.policySha256 || current.tokenSha256, measuredAt: semanticAt, elements: semanticElements, referenceImage, synthetic: true }),
    policySha256: current.policySha256 || current.tokenSha256,
    verdict: 'PASS',
    measuredAt: semanticAt,
    elements: semanticElements,
    referenceImage,
  } : null;
  const interactionFile = writeJson('interaction', { ok: true, action: `synthetic-${target.targetType}-interaction`, synthetic: true });
  const interaction = {
    action: `synthetic-${target.targetType}-interaction`,
    ok: true,
    evidenceUri: interactionFile.uri,
    sha256: interactionFile.sha256,
  };
  return {
    targetType: target.targetType,
    targetId: target.targetId,
    surface: target.surface,
    tier: target.tier,
    route: target.route,
    source: target.source,
    query: target.query ?? null,
    designRef: target.designRef,
    designSha256: current.designSha256,
    codeSha256: current.codeSha256,
    depsSha: current.depsSha,
    supportSha256: current.supportSha256,
    sharedSha256: current.sharedSha256,
    tokenSha256: current.tokenSha256,
    build: {
      commit: current.commit || current.buildCommit || 'synthetic-fixture',
      tree: current.buildTree || 'synthetic-tree',
      dirty: current.buildDirty ?? false,
      sourceSha256: current.buildSourceSha256 || current.tokenSha256,
      designSourceSha256: current.buildDesignSourceSha256 || current.tokenSha256,
      sha256: current.buildSha256,
      createdAt: buildCreatedAt,
    },
    screenshots,
    reviewer,
    mcpVision,
    ...(semanticGate ? { semanticGate } : {}),
    interactions: [interaction],
    generatedAt,
  };
}

export function createSyntheticManifest(targets, checkpoint, generatedAt = new Date().toISOString()) {
  return {
    schemaVersion: 1,
    generatedAt,
    checkpoint,
    targets,
  };
}
