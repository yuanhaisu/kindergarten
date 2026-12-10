#!/usr/bin/env node
/**
 * Unified design acceptance evidence.
 *
 * Metadata may be committed; screenshots, reviewer output, raw vision output and
 * interaction logs stay under DESIGN_EVIDENCE_ROOT. Validation is deliberately
 * conservative: a target is acceptable only when every declared fingerprint and
 * every referenced artifact still matches the current repository/build.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const EVIDENCE_SCHEMA_VERSION = 1;
export const TARGET_TYPES = new Set(['page', 'state', 'design-surface', 'hidden-guard', 'signup-guard']);
export const SURFACES = new Set(['parent', 'teacher']);
export const TIERS = new Set(['v1', 'baseline', 'no-dna', 'legacy-exception', 'guard']);
const HASH_RE = /^[a-f0-9]{64}$/;
const DEFAULT_MAX_AGE_DAYS = 30;

function sha256Buffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function sha256Text(value) {
  return sha256Buffer(Buffer.from(String(value).replace(/\r\n/g, '\n')));
}

export function sha256File(file) {
  return sha256Buffer(fs.readFileSync(file));
}

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walkFiles(full));
    else if (entry.isFile()) files.push(full);
  }
  return files.sort();
}

function hashFiles(repoRoot, files) {
  const hash = crypto.createHash('sha256');
  for (const file of [...new Set(files)].sort()) {
    const relative = path.relative(repoRoot, file).split(path.sep).join('/');
    if (!fs.existsSync(file)) throw new Error(`必需文件缺失: ${relative}`);
    let content = fs.readFileSync(file);
    if (file.endsWith('.scss')) {
      content = Buffer.from(content.toString('utf8').replace(/^\/\/ Generated on .*$/m, '// Generated on <stable>'));
    }
    hash.update(relative);
    hash.update('\0');
    hash.update(content);
    hash.update('\n');
  }
  return hash.digest('hex');
}

export function sharedFingerprint(repoRoot, surface) {
  const sharedRoot = path.join(repoRoot, 'shared-ui');
  const componentsRoot = path.join(repoRoot, surface, 'src/components');
  for (const [label, dir] of [['shared-ui', sharedRoot], [`${surface}/src/components`, componentsRoot]]) {
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory() || walkFiles(dir).length === 0) throw new Error(`必需共享目录缺失或为空: ${label}`);
  }
  const files = [
    ...walkFiles(sharedRoot),
    ...walkFiles(componentsRoot),
  ];
  return hashFiles(repoRoot, files);
}

export function tokenFingerprint(repoRoot, surface) {
  const files = [
    path.join(repoRoot, 'shared-design-tokens/tokens.json'),
    path.join(repoRoot, 'shared-design-tokens/build/css/themes.css'),
    path.join(repoRoot, `shared-design-tokens/build/css/tokens-${surface}.css`),
    path.join(repoRoot, `shared-design-tokens/build/scss/tokens-${surface}.scss`),
  ];
  return hashFiles(repoRoot, files);
}

function buildRoot(repoRoot, surface) {
  return process.env.DESIGN_BUILD_ROOT
    ? path.resolve(repoRoot, process.env.DESIGN_BUILD_ROOT)
    : path.join(repoRoot, surface, 'dist/dev/mp-weixin');
}

export function buildFingerprint(repoRoot, surface) {
  const root = buildRoot(repoRoot, surface);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error(`构建产物目录缺失: ${surface}/dist/dev/mp-weixin`);
  const files = walkFiles(root).filter((file) => path.basename(file) !== 'design-build.json');
  if (files.length === 0) throw new Error(`构建产物目录为空: ${surface}/dist/dev/mp-weixin`);
  return hashFiles(root, files);
}

export function buildEvidence(repoRoot, surface) {
  const root = buildRoot(repoRoot, surface);
  const sha256 = buildFingerprint(repoRoot, surface);
  const manifestFile = path.join(root, 'design-build.json');
  if (!fs.existsSync(manifestFile)) throw new Error(`缺少构建证据 manifest: ${surface}/dist/dev/mp-weixin/design-build.json`);
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  if (manifest.sha256 !== sha256) throw new Error(`构建证据 manifest hash 不匹配: ${surface}`);
  if (typeof manifest.commit !== 'string' || !manifest.commit.trim()) throw new Error(`构建证据 manifest commit 无效: ${surface}`);
  const buildCreated = parseTime(manifest.createdAt);
  if (buildCreated === null) throw new Error(`构建证据 manifest createdAt 无效: ${surface}`);
  return { sha256, commit: manifest.commit, createdAt: manifest.createdAt };
}

export function semanticPolicyFingerprint(repoRoot, surface) {
  const file = path.join(repoRoot, `docs/design-evidence/semantic-policy${surface === 'teacher' ? '-teacher' : ''}.json`);
  if (!fs.existsSync(file)) throw new Error(`缺少 ${surface} semantic policy: ${path.relative(repoRoot, file)}`);
  const policy = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (policy.surface !== surface) throw new Error(`${surface} semantic policy surface 不匹配`);
  return sha256File(file);
}

export function latestGitTimestamp(repoRoot, files) {
  const existing = files.filter((file) => fs.existsSync(file));
  if (!existing.length) return null;
  const relative = existing.map((file) => path.relative(repoRoot, file).split(path.sep).join('/'));
  try {
    const value = execFileSync('git', ['log', '-1', '--format=%cI', '--', ...relative], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    return parseTime(value) === null ? null : value;
  } catch {
    return null;
  }
}

export function directoryFingerprint(repoRoot, dir) {
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error(`设计目录缺失: ${path.relative(repoRoot, dir)}`);
  const files = walkFiles(dir);
  if (files.length === 0) throw new Error(`设计目录为空: ${path.relative(repoRoot, dir)}`);
  return hashFiles(repoRoot, files);
}

function isHash(value) {
  return typeof value === 'string' && HASH_RE.test(value);
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parseTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(value)) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

function timeErrors(value, label, errors) {
  const time = parseTime(value);
  if (time === null) errors.push(`${label} 不是有效 ISO 时间`);
  return time;
}

function requireString(value, label, errors) {
  if (typeof value !== 'string' || !value.trim()) errors.push(`${label} 必须是非空字符串`);
}

function requireHash(value, label, errors) {
  if (!isHash(value)) errors.push(`${label} 必须是 SHA256`);
}

function compareCurrent(evidenceValue, currentValue, label, errors) {
  if (currentValue !== undefined && evidenceValue !== currentValue) {
    errors.push(`${label} 与当前值不匹配`);
  }
}

function expectedTargetErrors(target, expected, errors) {
  if (!expected) return;
  for (const field of ['targetType', 'targetId', 'surface', 'tier', 'route', 'source', 'query']) {
    if (expected[field] !== undefined && target[field] !== expected[field]) {
      errors.push(`目标 ${field} 与验收目标不匹配`);
    }
  }
}

export function validateTargetEvidence(target, context = {}) {
  const errors = [];
  if (!isObject(target)) return ['evidence target 必须是对象'];
  expectedTargetErrors(target, context.expected, errors);

  if (!TARGET_TYPES.has(target.targetType)) errors.push(`非法 targetType: ${target.targetType}`);
  if (!SURFACES.has(target.surface)) errors.push(`非法 surface: ${target.surface}`);
  if (!TIERS.has(target.tier)) errors.push(`非法 tier: ${target.tier}`);
  requireString(target.targetId, 'targetId', errors);
  requireString(target.route, 'route', errors);
  requireString(target.source, 'source', errors);
  requireString(target.designRef, 'designRef', errors);
  if (target.targetType === 'state') requireString(target.query, 'state query', errors);
  else if (target.query != null && typeof target.query !== 'string') errors.push('query 必须是字符串或 null');

  for (const field of ['designSha256', 'codeSha256', 'depsSha', 'supportSha256', 'sharedSha256', 'tokenSha256']) {
    requireHash(target[field], field, errors);
  }

  if (!isObject(target.build)) {
    errors.push('build 必须是对象');
  } else {
    requireString(target.build.commit, 'build.commit', errors);
    requireHash(target.build.sha256, 'build.sha256', errors);
    timeErrors(target.build.createdAt, 'build.createdAt', errors);
  }

  if (!Array.isArray(target.screenshots) || target.screenshots.length === 0) {
    errors.push('screenshots 至少需要一项');
  } else {
    for (const [index, shot] of target.screenshots.entries()) {
      const label = `screenshots[${index}]`;
      if (!isObject(shot)) {
        errors.push(`${label} 必须是对象`);
        continue;
      }
      requireString(shot.state, `${label}.state`, errors);
      requireString(shot.uri, `${label}.uri`, errors);
      requireHash(shot.sha256, `${label}.sha256`, errors);
      if (shot.width !== 390 || shot.height !== 844) errors.push(`${label} 尺寸必须为 390×844`);
      timeErrors(shot.capturedAt, `${label}.capturedAt`, errors);
    }
  }

  if (!isObject(target.reviewer)) {
    errors.push('reviewer 必须是对象');
  } else {
    if (target.reviewer.verdict !== 'PASS') errors.push('reviewer verdict 必须为 PASS');
    requireString(target.reviewer.uri, 'reviewer.uri', errors);
    requireHash(target.reviewer.sha256, 'reviewer.sha256', errors);
    timeErrors(target.reviewer.reviewedAt, 'reviewer.reviewedAt', errors);
    if (target.reviewer.consoleErrors !== 0) errors.push('reviewer consoleErrors 必须为 0');
    if (target.reviewer.overflow !== false) errors.push('reviewer overflow 必须为 false');
    if (!Array.isArray(target.reviewer.findings)) errors.push('reviewer.findings 必须是数组');
    else if (target.reviewer.findings.some((finding) => ['P0', 'P1'].includes(String(finding?.severity || '').toUpperCase()))) {
      errors.push('reviewer PASS 不得携带 P0/P1 finding');
    }
  }

  if (!isObject(target.mcpVision)) {
    errors.push('mcpVision 必须是对象');
  } else {
    if (target.mcpVision.verdict !== 'PASS') errors.push('mcpVision verdict 必须为 PASS');
    requireString(target.mcpVision.uri, 'mcpVision.uri', errors);
    requireHash(target.mcpVision.sha256, 'mcpVision.sha256', errors);
    requireString(target.mcpVision.model, 'mcpVision.model', errors);
    timeErrors(target.mcpVision.generatedAt, 'mcpVision.generatedAt', errors);
    requireHash(target.mcpVision.screenshotSha256, 'mcpVision.screenshotSha256', errors);
    if (Array.isArray(target.screenshots) && !target.screenshots.some((shot) => shot.sha256 === target.mcpVision.screenshotSha256)) {
      errors.push('mcpVision 未绑定任一截图 hash');
    }
  }

  if (!isObject(target.semanticGate)) {
    errors.push('semanticGate 必须是对象');
  } else {
    if (target.semanticGate.verdict !== 'PASS') errors.push('semanticGate verdict 必须为 PASS');
    requireHash(target.semanticGate.policySha256, 'semanticGate.policySha256', errors);
    requireString(target.semanticGate.uri, 'semanticGate.uri', errors);
    requireHash(target.semanticGate.sha256, 'semanticGate.sha256', errors);
    timeErrors(target.semanticGate.measuredAt, 'semanticGate.measuredAt', errors);
  }

  if (!Array.isArray(target.interactions) || target.interactions.length === 0) {
    errors.push('interactions 至少需要一项真实交互证据');
  } else {
    for (const [index, interaction] of target.interactions.entries()) {
      if (!isObject(interaction)) {
        errors.push(`interactions[${index}] 必须是对象`);
        continue;
      }
      requireString(interaction.action, `interactions[${index}].action`, errors);
      requireString(interaction.evidenceUri, `interactions[${index}].evidenceUri`, errors);
      requireHash(interaction.sha256, `interactions[${index}].sha256`, errors);
      if (interaction.ok !== true) errors.push(`interactions[${index}] 必须 ok=true`);
    }
  }

  const generated = timeErrors(target.generatedAt, 'generatedAt', errors);
  const now = parseTime(context.now || new Date().toISOString());
  if (generated !== null && now !== null) {
    if (generated > now + 5 * 60 * 1000) errors.push('generatedAt 不得晚于当前时间');
    const maxAgeDays = Number.isFinite(context.maxAgeDays) ? context.maxAgeDays : DEFAULT_MAX_AGE_DAYS;
    if (generated < now - maxAgeDays * 24 * 60 * 60 * 1000) errors.push('evidence 已陈旧过期');
    const buildCreated = parseTime(target.build?.createdAt);
    if (buildCreated !== null && generated < buildCreated) errors.push('evidence 不得早于其绑定 build');
    for (const [index, shot] of (Array.isArray(target.screenshots) ? target.screenshots : []).entries()) {
      const captured = parseTime(shot.capturedAt);
      if (buildCreated !== null && captured !== null && captured < buildCreated) errors.push(`screenshots[${index}] 早于 build`);
      if (generated !== null && captured !== null && generated < captured) errors.push(`screenshots[${index}] 晚于 evidence`);
    }
    for (const [label, value] of [
      ['reviewer', target.reviewer?.reviewedAt],
      ['mcpVision', target.mcpVision?.generatedAt],
      ['semanticGate', target.semanticGate?.measuredAt],
    ]) {
      const measured = parseTime(value);
      if (generated !== null && measured !== null && generated < measured) errors.push(`${label} 晚于 evidence`);
    }
  }

  if (context.current) {
    compareCurrent(target.surface, context.current.surface, 'surface', errors);
    for (const field of ['designSha256', 'codeSha256', 'depsSha', 'supportSha256', 'sharedSha256', 'tokenSha256']) {
      compareCurrent(target[field], context.current[field], field, errors);
    }
    compareCurrent(target.build?.sha256, context.current.buildSha256, 'build.sha256', errors);
    compareCurrent(target.build?.commit, context.current.buildCommit, 'build.commit', errors);
    compareCurrent(target.build?.createdAt, context.current.buildCreatedAt, 'build.createdAt', errors);
    compareCurrent(target.semanticGate?.policySha256, context.current.policySha256, 'semanticGate.policySha256', errors);
  }

  if (context.current) {
    const boundTimes = [
      context.current.sourceChangedAt,
      context.current.designChangedAt,
      context.current.buildCreatedAt,
      context.current.notBefore,
    ].map(parseTime).filter((time) => time !== null);
    const notBefore = boundTimes.length ? Math.max(...boundTimes) : null;
    if (notBefore !== null) {
      const checks = [
        ['build.createdAt', target.build?.createdAt],
        ...(Array.isArray(target.screenshots) ? target.screenshots : []).map((shot, index) => [`screenshots[${index}].capturedAt`, shot.capturedAt]),
        ['reviewer.reviewedAt', target.reviewer?.reviewedAt],
        ['mcpVision.generatedAt', target.mcpVision?.generatedAt],
        ['semanticGate.measuredAt', target.semanticGate?.measuredAt],
        ['generatedAt', target.generatedAt],
      ];
      for (const [label, value] of checks) {
        const time = parseTime(value);
        if (time !== null && time < notBefore) errors.push(`${label} 早于当前 build/design/source 绑定基线`);
      }
    }
  }
  return errors;
}

export function validateManifestHeader(manifest, checkpoint) {
  const errors = [];
  if (!isObject(manifest)) return ['evidence manifest 必须是对象'];
  if (manifest.schemaVersion !== EVIDENCE_SCHEMA_VERSION) errors.push(`不支持的 evidence schemaVersion: ${manifest.schemaVersion}`);
  timeErrors(manifest.generatedAt, 'manifest.generatedAt', errors);
  if (!isObject(manifest.checkpoint)) errors.push('manifest.checkpoint 必须是对象');
  else {
    requireString(manifest.checkpoint.uri, 'manifest.checkpoint.uri', errors);
    requireHash(manifest.checkpoint.sha256, 'manifest.checkpoint.sha256', errors);
    if (checkpoint && (manifest.checkpoint.uri !== checkpoint.uri || manifest.checkpoint.sha256 !== checkpoint.sha256)) {
      errors.push('manifest checkpoint 与当前 Gate checkpoint 不匹配');
    }
  }
  return errors;
}

export function validateEvidenceManifest(manifest, context = {}) {
  if (!isObject(manifest)) return ['evidence manifest 必须是对象'];
  const errors = validateManifestHeader(manifest, context.checkpoint);
  if (!Array.isArray(manifest.targets) || manifest.targets.length === 0) errors.push('manifest.targets 至少需要一项');
  else {
    const seen = new Set();
    for (const [index, target] of manifest.targets.entries()) {
      const key = `${target?.targetType || '?'}:${target?.targetId || '?'}`;
      if (seen.has(key)) errors.push(`重复 evidence target: ${key}`);
      seen.add(key);
      errors.push(...validateTargetEvidence(target, context).map((error) => `targets[${index}] ${error}`));
    }
  }
  return errors;
}

function evidencePath(root, uri) {
  if (typeof uri !== 'string' || !uri.trim()) throw new Error('证据 URI 为空');
  if (uri.includes('\0')) throw new Error('证据 URI 含 NUL');
  const normalized = uri.replace(/\\/g, '/');
  if (path.isAbsolute(uri) || path.win32.isAbsolute(uri) || normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error('证据 URI 不得为绝对路径');
  }
  if (normalized.split('/').includes('..')) throw new Error('证据 URI 不得包含 .. 逃逸');
  const realRoot = fs.realpathSync(root);
  const full = path.resolve(root, ...normalized.split('/'));
  const relative = path.relative(realRoot, full);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('证据路径逃逸 evidence root');
  let cursor = realRoot;
  for (const segment of normalized.split('/')) {
    cursor = path.join(cursor, segment);
    if (!fs.existsSync(cursor)) break;
    const stat = fs.lstatSync(cursor);
    if (stat.isSymbolicLink()) {
      const real = fs.realpathSync(cursor);
      const linkRelative = path.relative(realRoot, real);
      if (linkRelative.startsWith('..') || path.isAbsolute(linkRelative)) throw new Error('证据 symlink 逃逸 evidence root');
    }
  }
  if (!fs.existsSync(full)) throw new Error('证据文件不存在');
  const realFile = fs.realpathSync(full);
  const fileRelative = path.relative(realRoot, realFile);
  if (fileRelative.startsWith('..') || path.isAbsolute(fileRelative)) throw new Error('证据 symlink 逃逸 evidence root');
  return realFile;
}

function verifyFile(root, uri, expectedHash, label, errors) {
  try {
    const file = evidencePath(root, uri);
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size === 0) errors.push(`${label} 文件为空或不是普通文件`);
    const actual = sha256File(file);
    if (actual !== expectedHash) errors.push(`${label} hash 不匹配`);
    return file;
  } catch (error) {
    errors.push(`${label} ${error.message}`);
    return null;
  }
}

function pngDimensions(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const header = Buffer.alloc(24);
    fs.readSync(fd, header, 0, header.length, 0);
    const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    if (!header.subarray(0, 8).equals(signature) || header.toString('ascii', 12, 16) !== 'IHDR') return null;
    return { width: header.readUInt32BE(16), height: header.readUInt32BE(20) };
  } finally {
    fs.closeSync(fd);
  }
}

function verifyJsonVerdict(file, label, errors) {
  if (!file) return;
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (value.verdict !== 'PASS') errors.push(`${label} 文件内 verdict 必须为 PASS`);
    if (label === 'reviewer') {
      if (!Array.isArray(value.findings)) errors.push('reviewer 文件缺少 findings 数组');
      else if (value.findings.some((finding) => ['P0', 'P1'].includes(String(finding?.severity || '').toUpperCase()))) errors.push('reviewer 文件包含 P0/P1 finding');
    }
  } catch (error) {
    errors.push(`${label} 文件不是有效 JSON: ${error.message}`);
  }
}

export function verifyEvidenceFiles(target, evidenceRoot) {
  const errors = [];
  if (!target || typeof target !== 'object') return ['evidence target 必须是对象'];
  if (!evidenceRoot || !fs.existsSync(evidenceRoot)) return ['DESIGN_EVIDENCE_ROOT 不存在'];
  for (const [index, shot] of (Array.isArray(target.screenshots) ? target.screenshots : []).entries()) {
    const file = verifyFile(evidenceRoot, shot.uri, shot.sha256, `screenshots[${index}]`, errors);
    if (file) {
      const dimensions = pngDimensions(file);
      if (!dimensions || dimensions.width !== 390 || dimensions.height !== 844) errors.push(`screenshots[${index}] PNG 尺寸必须为 390×844`);
    }
  }
  const reviewerFile = verifyFile(evidenceRoot, target.reviewer?.uri, target.reviewer?.sha256, 'reviewer', errors);
  const visionFile = verifyFile(evidenceRoot, target.mcpVision?.uri, target.mcpVision?.sha256, 'mcpVision', errors);
  const semanticFile = verifyFile(evidenceRoot, target.semanticGate?.uri, target.semanticGate?.sha256, 'semanticGate', errors);
  verifyJsonVerdict(reviewerFile, 'reviewer', errors);
  verifyJsonVerdict(visionFile, 'mcpVision', errors);
  verifyJsonVerdict(semanticFile, 'semanticGate', errors);
  for (const [index, interaction] of (Array.isArray(target.interactions) ? target.interactions : []).entries()) {
    verifyFile(evidenceRoot, interaction.evidenceUri, interaction.sha256, `interactions[${index}]`, errors);
  }
  return errors;
}

export function validateGateCheckpoint(checkpoint, context = {}) {
  const errors = [];
  if (!isObject(checkpoint)) return ['gate checkpoint 必须是对象'];
  if (checkpoint.schemaVersion !== EVIDENCE_SCHEMA_VERSION) errors.push(`不支持的 checkpoint schemaVersion: ${checkpoint.schemaVersion}`);
  requireString(checkpoint.integrationBranch, 'integrationBranch', errors);
  const verified = timeErrors(checkpoint.verifiedAt, 'verifiedAt', errors);
  if (!isObject(checkpoint.decisionSnapshot)) errors.push('decisionSnapshot 必须是对象');
  else {
    requireString(checkpoint.decisionSnapshot.uri, 'decisionSnapshot.uri', errors);
    requireHash(checkpoint.decisionSnapshot.sha256, 'decisionSnapshot.sha256', errors);
  }
  if (!Array.isArray(checkpoint.gates) || checkpoint.gates.length !== 12) errors.push('checkpoint 必须包含 H01–H12 共 12 项');
  else {
    const seen = new Set();
    for (const [index, gate] of checkpoint.gates.entries()) {
      const expectedTicket = `H${String(index + 1).padStart(2, '0')}`;
      if (!isObject(gate)) {
        errors.push(`gates[${index}] 必须是对象`);
        continue;
      }
      if (gate.ticket !== expectedTicket || gate.gate !== `G${index + 1}`) errors.push(`gates[${index}] 必须为 ${expectedTicket}/G${index + 1}`);
      if (seen.has(gate.ticket)) errors.push(`重复 gate ticket: ${gate.ticket}`);
      seen.add(gate.ticket);
      if (gate.state !== 'CLOSED') errors.push(`${gate.ticket || expectedTicket} 必须为 CLOSED`);
      if (!Number.isInteger(gate.issue) || gate.issue <= 0) errors.push(`${gate.ticket || expectedTicket} 缺少 issue 编号`);
      requireString(gate.url, `${gate.ticket || expectedTicket}.url`, errors);
      if (gate.url !== `https://github.com/yuanhaisu/kindergarten/issues/${gate.issue}`) errors.push(`${gate.ticket || expectedTicket} issue URL 与编号不匹配`);
      timeErrors(gate.closedAt, `${gate.ticket || expectedTicket}.closedAt`, errors);
      if (!Array.isArray(gate.approvalEvidence) || gate.approvalEvidence.length === 0) {
        errors.push(`${gate.ticket || expectedTicket} 缺少 approvalEvidence`);
      } else {
        for (const evidence of gate.approvalEvidence) {
          if (!isObject(evidence)) errors.push(`${gate.ticket || expectedTicket} approvalEvidence 必须是对象`);
          else {
            requireString(evidence.uri, `${gate.ticket || expectedTicket} approval uri`, errors);
            if (evidence.uri !== gate.url) errors.push(`${gate.ticket || expectedTicket} approval URI 与 gate issue 不匹配`);
            requireHash(evidence.sha256, `${gate.ticket || expectedTicket} approval sha256`, errors);
            requireString(evidence.content, `${gate.ticket || expectedTicket} approval content`, errors);
            if (typeof evidence.content === 'string') {
              if (sha256Text(evidence.content) !== evidence.sha256) errors.push(`${gate.ticket || expectedTicket} approval 内容 hash 不匹配`);
              if (!/^## Decision/m.test(evidence.content) || !/^## Approval/m.test(evidence.content)) errors.push(`${gate.ticket || expectedTicket} approval 缺少 Decision/Approval 内容`);
              if (!/- \[x\]\s*用户于\s+\d{4}-\d{2}-\d{2}\s+明确选择本决策/.test(evidence.content)) errors.push(`${gate.ticket || expectedTicket} approval 缺少用户批准标记`);
            }
          }
        }
      }
    }
  }
  const now = parseTime(context.now || new Date().toISOString());
  if (verified !== null && now !== null && verified > now + 5 * 60 * 1000) errors.push('checkpoint verifiedAt 不得晚于当前时间');
  return errors;
}

export function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function validateManifestFiles(manifest, context = {}) {
  const errors = validateEvidenceManifest(manifest, context);
  for (const target of manifest?.targets || []) errors.push(...verifyEvidenceFiles(target, context.evidenceRoot));
  return errors;
}

function main() {
  const argv = process.argv.slice(2);
  const valueFlag = (name, fallback) => {
    const index = argv.indexOf(name);
    return index >= 0 ? argv[index + 1] : fallback;
  };
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const checkpointFile = path.resolve(repoRoot, valueFlag('--checkpoint', 'docs/design-evidence/gate-checkpoint.json'));
  const manifestFile = path.resolve(repoRoot, valueFlag('--manifest', 'docs/design-evidence/manifest.json'));
  const evidenceRoot = path.resolve(repoRoot, process.env.DESIGN_EVIDENCE_ROOT || 'docs/design-evidence/artifacts');
  try {
    const checkpoint = readJson(checkpointFile);
    const checkpointErrors = validateGateCheckpoint(checkpoint);
    if (checkpointErrors.length) throw new Error(`Gate checkpoint 无效:\n- ${checkpointErrors.join('\n- ')}`);
    const manifest = readJson(manifestFile);
    const errors = validateManifestFiles(manifest, {
      evidenceRoot,
      checkpoint: { uri: path.relative(repoRoot, checkpointFile).split(path.sep).join('/'), sha256: sha256File(checkpointFile) },
    });
    if (errors.length) throw new Error(`Evidence 校验失败:\n- ${errors.join('\n- ')}`);
    console.log(`[design-evidence] 通过：${manifest.targets.length} 个 target`);
  } catch (error) {
    console.error(`[design-evidence] ${error.message}`);
    process.exitCode = 1;
  }
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (invokedDirectly) main();
