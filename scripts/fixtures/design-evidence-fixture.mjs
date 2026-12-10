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

export function syntheticPng(width = 390, height = 844, seed = 0) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  if (raw.length > 3) {
    raw[1] = seed & 0xff;
    raw[2] = (seed * 31) & 0xff;
    raw[3] = (seed * 17) & 0xff;
  }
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
  const screenshotStates = target.targetId === '32-unavailable' ? ['default', 'return-home'] : target.screenshotStates?.length ? target.screenshotStates : ['default'];
  const screenshots = screenshotStates.map((state, index) => {
    const uri = `synthetic-${safeId}-${state}.png`;
    const content = syntheticPng(390, 844, index + 1);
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
    ...writeJson('reviewer', { verdict: 'PASS', screenshotSha256: screenshots[0].sha256, findings: [], consoleErrors: 0, overflow: false, reviewedAt, synthetic: true }),
    screenshotSha256: screenshots[0].sha256,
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
  const guardTarget = target.targetType === 'hidden-guard' || target.targetType === 'signup-guard';
  const semanticRequired = !(target.surface === 'teacher' && target.tier === 'baseline') && !guardTarget;
  const semanticElements = [{
    selector: `.synthetic-${safeId}`,
    component: target.component || 'DnaButton',
    variant: target.variant || 'secondary',
    computed: {
      color: 'rgb(23, 50, 32)',
      backgroundColor: 'rgb(255, 255, 255)',
      backgroundImage: 'none',
      boxShadow: 'none',
      fontSize: target.surface === 'parent' ? '15px' : '13px',
      borderRadius: '8px',
    },
    source: {
      origin: 'stylesheet',
      dynamic: false,
      byProperty: {
        color: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--color-identity-dna-pine'], tokenPaths: ['shared.color.identity.dna.pine'] },
        backgroundColor: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--color-identity-dna-card'], tokenPaths: ['shared.color.identity.dna.card'] },
        fontSize: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--typography-font-size-base'], tokenPaths: ['shared.typography.fontSize.base'] },
        borderRadius: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--border-radius-lg'], tokenPaths: ['shared.borderRadius.lg'] },
      },
    },
  }];
  const referenceUri = `synthetic-${safeId}-reference.png`;
  const referenceContent = syntheticPng(390, 844, 101);
  fs.writeFileSync(path.join(artifactRoot, referenceUri), referenceContent);
  const referenceImage = { designRef: target.designRef, designSha256: current.designSha256, screenshotSha256: screenshots[0].sha256, uri: referenceUri, sha256: sha256(referenceContent), width: 390, height: 844 };
  const semanticGate = semanticRequired ? {
    ...writeJson('semantic', { verdict: 'PASS', ok: true, findings: [], policySha256: current.policySha256 || current.tokenSha256, measuredAt: semanticAt, elements: semanticElements, referenceImage, synthetic: true }),
    policySha256: current.policySha256 || current.tokenSha256,
    verdict: 'PASS',
    measuredAt: semanticAt,
    elements: semanticElements,
    referenceImage,
  } : null;
  const reviewSemanticRequired = semanticRequired || target.targetId === '32-unavailable';
  const reviews = screenshots.length > 1 ? screenshots.map((shot, index) => {
    const state = shot.state;
    const reviewer = {
      verdict: 'PASS',
      ...writeJson(`reviewer-${state}`, { verdict: 'PASS', state, screenshotSha256: shot.sha256, findings: [], consoleErrors: 0, overflow: false, reviewedAt, synthetic: true }),
      state,
      screenshotSha256: shot.sha256,
      findings: [],
      consoleErrors: 0,
      overflow: false,
      reviewedAt,
    };
    const vision = {
      ...writeJson(`vision-${state}`, { verdict: 'PASS', state, screenshotSha256: shot.sha256, generatedAt: visionAt, model: 'synthetic-fixture-only', synthetic: true }),
      state,
      model: 'synthetic-fixture-only',
      verdict: 'PASS',
      generatedAt: visionAt,
      screenshotSha256: shot.sha256,
    };
    const referenceUri = `synthetic-${safeId}-reference-${state}.png`;
    const referenceContent = syntheticPng(390, 844, index + 101);
    fs.writeFileSync(path.join(artifactRoot, referenceUri), referenceContent);
    const stateReference = { designRef: target.designRef, designSha256: current.designSha256, screenshotSha256: shot.sha256, uri: referenceUri, sha256: sha256(referenceContent), width: 390, height: 844 };
    const stateSemantic = reviewSemanticRequired ? {
      ...writeJson(`semantic-${state}`, { verdict: 'PASS', ok: true, findings: [], policySha256: current.policySha256 || current.tokenSha256, measuredAt: semanticAt, elements: semanticElements, referenceImage: stateReference, synthetic: true }),
      policySha256: current.policySha256 || current.tokenSha256,
      verdict: 'PASS',
      measuredAt: semanticAt,
      elements: semanticElements,
      referenceImage: stateReference,
    } : null;
    return { state, screenshotSha256: shot.sha256, reviewer, mcpVision: vision, ...(stateSemantic ? { semanticGate: stateSemantic } : {}) };
  }) : undefined;
  const interactionValue = {
    ok: true,
    action: guardTarget ? 'redirect' : `synthetic-${target.targetType}-interaction`,
    targetId: target.targetId,
    route: target.route,
    buildSha256: current.buildSha256,
    screenshotSha256: screenshots[0].sha256,
    timestamp: new Date(generated - 5 * 60 * 1000).toISOString(),
    synthetic: true,
  };
  const interactionFile = writeJson('interaction', interactionValue);
  const interaction = {
    action: interactionValue.action,
    ok: true,
    evidenceUri: interactionFile.uri,
    sha256: interactionFile.sha256,
    targetId: interactionValue.targetId,
    route: interactionValue.route,
    buildSha256: interactionValue.buildSha256,
    screenshotSha256: interactionValue.screenshotSha256,
    timestamp: interactionValue.timestamp,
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
    ...(reviews ? { reviews } : {}),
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
