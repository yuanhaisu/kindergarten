#!/usr/bin/env node
/**
 * Resolved-style semantic gate.
 *
 * This module never infers compliance from source colours. It evaluates the
 * computed-style snapshot produced by a browser/CDP adapter against token paths
 * and approved component variants. The three legacy bypasses covered here are
 * token aliases, dynamic inline styles and shared-component default variants.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HASH_RE = /^[a-f0-9]{64}$/;

function hasTokenPath(tokens, tokenPath) {
  let node = tokens;
  for (const segment of tokenPath.split('.')) node = node?.[segment];
  return Boolean(node && Object.prototype.hasOwnProperty.call(node, 'value'));
}

function resolveToken(tokens, tokenPath, surface, seen = new Set()) {
  if (seen.has(tokenPath)) throw new Error(`token alias 循环: ${tokenPath}`);
  seen.add(tokenPath);
  const overridePath = surface && tokenPath.startsWith('shared.') ? `${surface}.${tokenPath.slice('shared.'.length)}` : null;
  const resolvedPath = overridePath && hasTokenPath(tokens, overridePath) ? overridePath : tokenPath;
  let node = tokens;
  for (const segment of resolvedPath.split('.')) node = node?.[segment];
  if (!node || !Object.prototype.hasOwnProperty.call(node, 'value')) throw new Error(`token 路径不存在: ${tokenPath}`);
  const value = node.value;
  if (typeof value === 'string') {
    const alias = value.match(/^\{([^}]+)\}$/);
    if (alias) {
      const aliasPath = /^(?:shared|parent|teacher|admin)\./.test(alias[1])
        ? alias[1]
        : `${resolvedPath.split('.')[0]}.${alias[1]}`;
      return resolveToken(tokens, aliasPath, surface, seen);
    }
  }
  return value;
}

function parseColor(value) {
  const text = String(value || '').trim().toLowerCase();
  if (text === 'transparent') return { rgb: [0, 0, 0], alpha: 0 };
  const hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (hex) {
    const digits = hex[1].length === 3 ? hex[1].split('').map((digit) => digit + digit).join('') : hex[1];
    return { rgb: [parseInt(digits.slice(0, 2), 16), parseInt(digits.slice(2, 4), 16), parseInt(digits.slice(4, 6), 16)], alpha: 1 };
  }
  const rgb = text.match(/^rgba?\(([^)]+)\)$/);
  if (!rgb) {
    const srgb = text.match(/^color\(srgb\s+([^)]+)\)$/);
    if (!srgb) return null;
    const parts = srgb[1].split(/[\s/]+/).filter(Boolean).map(Number);
    if (parts.length < 3 || !parts.slice(0, 3).every(Number.isFinite)) return null;
    return { rgb: parts.slice(0, 3).map((channel) => channel * 255), alpha: parts.length >= 4 ? parts[3] : 1 };
  }
  const parts = rgb[1].split(/[,\s/]+/).filter(Boolean).map(Number);
  if (parts.length < 3 || !parts.slice(0, 3).every(Number.isFinite)) return null;
  return { rgb: parts.slice(0, 3), alpha: parts.length >= 4 ? parts[3] : 1 };
}

function normalize(value) {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function nearColor(color, allowed, tolerance, alphaTolerance = 0.05) {
  return allowed.some((candidate) => candidate.rgb.every((channel, index) => Math.abs(channel - color.rgb[index]) <= tolerance) && Math.abs(candidate.alpha - color.alpha) <= alphaTolerance);
}

function parseCssNumber(value) {
  const match = String(value || '').trim().match(/^(-?\d+(?:\.\d+)?)(px)$/);
  return match ? Number(match[1]) : null;
}

function nearNumber(value, allowed, tolerance) {
  const number = parseCssNumber(value);
  return number !== null && allowed.some((candidate) => Math.abs(candidate - number) <= tolerance);
}

function resolveList(tokens, paths, label, findings, surface) {
  const values = [];
  for (const tokenPath of paths || []) {
    try {
      values.push(resolveToken(tokens, tokenPath, surface));
    } catch (error) {
      findings.push({ rule: 'semantic-policy', severity: 'blocking', message: `${label}: ${error.message}` });
    }
  }
  return values;
}

export function evaluateResolvedStyles({ elements, policy, tokens, referenceImage, designSha256, screenshotSha256 }) {
  const findings = [];
  if (!policy || policy.schemaVersion !== 1) findings.push({ rule: 'semantic-policy', severity: 'blocking', message: '不支持的 semantic policy schemaVersion' });
  if (!Array.isArray(elements)) return { ok: false, findings: [...findings, { rule: 'semantic-snapshot', severity: 'blocking', message: 'elements 必须是数组' }] };
  if (elements.length === 0) findings.push({ rule: 'semantic-snapshot', severity: 'blocking', message: 'resolved-style evidence 不得为空' });
  if (policy?.referenceImageRequired) {
    for (const error of validateReferenceImage(referenceImage, { designSha256, screenshotSha256 })) {
      findings.push({ rule: 'semantic-reference', severity: 'blocking', message: error });
    }
  }
  const rgbTolerance = Number.isFinite(policy?.tolerance?.rgb) ? policy.tolerance.rgb : 1;
  const alphaTolerance = Number.isFinite(policy?.tolerance?.alpha) ? policy.tolerance.alpha : 0.05;
  const pxTolerance = Number.isFinite(policy?.tolerance?.px) ? policy.tolerance.px : 0.5;
  const surface = ['parent', 'teacher'].includes(policy?.surface) ? policy.surface : null;
  const colors = resolveList(tokens, policy?.allowlist?.colors, 'colors', findings, surface).map(parseColor).filter((color) => color && color.alpha > 0);
  const fontSizes = resolveList(tokens, policy?.allowlist?.fontSizes, 'fontSizes', findings, surface).map(Number).filter(Number.isFinite);
  const radii = resolveList(tokens, policy?.allowlist?.radii, 'radii', findings, surface).map(Number).filter(Number.isFinite);
  const shadows = resolveList(tokens, policy?.allowlist?.shadows, 'shadows', findings, surface).map(normalize);
  const conditionalColors = (policy?.conditionalColors || []).map((entry) => {
    try {
      const value = resolveToken(tokens, entry.tokenPath, surface);
      return { ...entry, color: parseColor(value) };
    } catch (error) {
      findings.push({ rule: 'semantic-policy', severity: 'blocking', message: `conditionalColors: ${error.message}` });
      return null;
    }
  }).filter((entry) => entry?.color);
  const conditionalFor = (color, comparisonAlphaTolerance = alphaTolerance) => conditionalColors.find((entry) => nearColor(color, [entry.color], rgbTolerance, comparisonAlphaTolerance));
  const approvedConditionalSource = (source, entry) => {
    const paths = Array.isArray(source?.tokenPaths) ? source.tokenPaths : [];
    const aliases = Array.isArray(source?.tokenAliases) ? source.tokenAliases : [];
    return paths.includes(entry.tokenPath) || (entry.cssVariables || []).some((variable) => aliases.includes(variable));
  };
  const sourceForProperty = (element, property) => element?.source?.byProperty?.[property] || { origin: 'unknown', dynamic: false, tokenAliases: [], tokenPaths: [] };
  const tokenSourceTypeErrors = (source, label) => {
    if (source === undefined) return [];
    if (!source || typeof source !== 'object' || Array.isArray(source)) return [`${label} 必须是对象`];
    const errors = [];
    for (const field of ['tokenAliases', 'tokenPaths']) {
      if (source[field] === undefined) continue;
      if (!Array.isArray(source[field])) errors.push(`${label}.${field} 必须是数组`);
      else if (source[field].some((value) => typeof value !== 'string' || !value.trim())) errors.push(`${label}.${field} 必须是非空字符串数组`);
    }
    return errors;
  };
  const cssVariableForTokenPath = (tokenPath) => `--${tokenPath.replace(/^shared\./, '').replace(/\./g, '-')}`;
  const sourceMatchesColor = (source, color, allowedPaths, comparisonAlphaTolerance = alphaTolerance) => (source?.tokenPaths || []).some((tokenPath) => {
    if (!allowedPaths.includes(tokenPath)) return false;
    try {
      const candidate = parseColor(resolveToken(tokens, tokenPath, surface));
      return candidate && nearColor(color, [candidate], rgbTolerance, comparisonAlphaTolerance);
    } catch {
      return false;
    }
  }) || (source?.tokenAliases || []).some((alias) => {
    const tokenPath = allowedPaths.find((candidate) => cssVariableForTokenPath(candidate) === alias)
      || (allowedPaths.includes(policy?.colorAliases?.[alias]) ? policy.colorAliases[alias] : null);
    if (!tokenPath) return false;
    try {
      const candidate = parseColor(resolveToken(tokens, tokenPath, surface));
      return candidate && nearColor(color, [candidate], rgbTolerance, comparisonAlphaTolerance);
    } catch {
      return false;
    }
  });

  const numericAliasTokenPath = (alias, allowedPaths) => allowedPaths.find((candidate) => cssVariableForTokenPath(candidate) === alias)
    || (allowedPaths.includes(policy?.numericAliases?.[alias]) ? policy.numericAliases[alias] : null);
  const sourceMatchesNumber = (source, value, allowedPaths, tolerance) => {
    const number = parseCssNumber(value);
    if (number === null) return false;
    return (source?.tokenPaths || []).some((tokenPath) => {
      if (!allowedPaths.includes(tokenPath)) return false;
      try { return Math.abs(Number(resolveToken(tokens, tokenPath, surface)) - number) <= tolerance; } catch { return false; }
    }) || (source?.tokenAliases || []).some((alias) => {
      const tokenPath = numericAliasTokenPath(alias, allowedPaths);
      if (!tokenPath) return false;
      try { return Math.abs(Number(resolveToken(tokens, tokenPath, surface)) - number) <= tolerance; } catch { return false; }
    });
  };
  const sourceMatchesShadow = (source, value, allowedPaths) => (source?.tokenPaths || []).some((tokenPath) => allowedPaths.includes(tokenPath) && normalize(resolveToken(tokens, tokenPath, surface)) === normalize(value)) || (source?.tokenAliases || []).some((alias) => {
    const tokenPath = allowedPaths.find((candidate) => cssVariableForTokenPath(candidate) === alias);
    return tokenPath && normalize(resolveToken(tokens, tokenPath, surface)) === normalize(value);
  });
  const approvedNumbersFor = (property) => (policy?.approvedNumericValues?.[property] || []).filter(Number.isFinite);
  const numberAllowed = (property, value, tokenValues) => nearNumber(value, tokenValues, pxTolerance)
    || nearNumber(value, approvedNumbersFor(property), pxTolerance);
  const sourceMatchesNumberEvidence = (source, property, value, allowedPaths) => {
    const tokenPaths = Array.isArray(source?.tokenPaths) ? source.tokenPaths : [];
    const tokenAliases = Array.isArray(source?.tokenAliases) ? source.tokenAliases : [];
    const hasTokenEvidence = tokenPaths.length > 0 || tokenAliases.length > 0;
    if (hasTokenEvidence) return sourceMatchesNumber(source, value, allowedPaths, pxTolerance);
    return ['stylesheet', 'component-default'].includes(source?.origin) && source?.dynamic !== true && nearNumber(value, approvedNumbersFor(property), pxTolerance);
  };

  for (const [index, element] of elements.entries()) {
    const label = `${element?.selector || `elements[${index}]`}`;
    const add = (property, value, message) => findings.push({
      rule: 'semantic-resolved-style',
      severity: 'blocking',
      element: label,
      property,
      value,
      message: `${label}: ${message}`,
      source: element?.source,
    });
    const sourceTypeErrors = tokenSourceTypeErrors(element?.source, 'source');
    if (element?.source?.byProperty !== undefined) {
      if (!element.source.byProperty || typeof element.source.byProperty !== 'object' || Array.isArray(element.source.byProperty)) sourceTypeErrors.push('source.byProperty 必须是对象');
      else for (const [property, source] of Object.entries(element.source.byProperty)) sourceTypeErrors.push(...tokenSourceTypeErrors(source, `source.byProperty.${property}`));
    }
    for (const message of sourceTypeErrors) add('source', element?.source, message);
    if (sourceTypeErrors.length) continue;
    if (!element?.component || !element?.variant) {
      add('component', element?.component, 'resolved-style element 缺少 component/variant');
    } else if (!Object.prototype.hasOwnProperty.call(policy?.variants || {}, element.component)) {
      add('variant', element.variant, `未知组件 ${element.component}，拒绝 default-allow`);
    } else if (!(policy.variants[element.component] || []).includes(element.variant)) {
      add('variant', element.variant, `组件 ${element.component} 的 variant ${element.variant} 不在批准清单`);
    }
    const computed = element?.computed;
    if (!computed || typeof computed !== 'object' || Array.isArray(computed) || Object.keys(computed).length === 0) {
      add('computed', computed, 'computed 证据为空或不是对象');
      continue;
    }
    let computedValid = true;
    for (const property of ['color', 'backgroundColor', 'backgroundImage', 'boxShadow', 'fontSize', 'borderRadius']) {
      if (computed[property] === undefined || computed[property] === null || computed[property] === '') {
        add(property, computed[property], `computed 缺少 ${property}`);
        computedValid = false;
      }
    }
    for (const property of ['color', 'backgroundColor', 'borderColor']) {
      if (computed[property] !== undefined && !parseColor(computed[property])) {
        add(property, computed[property], `computed ${property} 不可解析`);
        computedValid = false;
      }
    }
    for (const property of ['fontSize', 'borderRadius']) {
      if (computed[property] !== undefined && parseCssNumber(computed[property]) === null) {
        add(property, computed[property], `computed ${property} 不可解析`);
        computedValid = false;
      }
    }
    if (!computedValid) continue;
    const primaryVariants = policy?.primaryCta?.components?.[element?.component] || [];
    if (primaryVariants.includes(element?.variant)) {
      const background = parseColor(computed.backgroundColor);
      const foreground = parseColor(computed.color);
      const backgroundTokens = policy.primaryCta.backgroundTokens || [];
      const foregroundTokens = policy.primaryCta.foregroundTokens || [];
      if (!background || !backgroundTokens.some((tokenPath) => {
        try { const candidate = parseColor(resolveToken(tokens, tokenPath, surface)); return candidate && nearColor(background, [candidate], rgbTolerance, alphaTolerance); } catch { return false; }
      })) add('backgroundColor', computed.backgroundColor, 'primary CTA 背景必须使用批准主色 token');
      else if (!sourceMatchesColor(sourceForProperty(element, 'backgroundColor'), background, backgroundTokens)) add('backgroundColor', computed.backgroundColor, 'primary CTA 背景缺少批准主色来源');
      if (!foreground || !foregroundTokens.some((tokenPath) => {
        try { const candidate = parseColor(resolveToken(tokens, tokenPath, surface)); return candidate && nearColor(foreground, [candidate], rgbTolerance, alphaTolerance); } catch { return false; }
      })) add('color', computed.color, 'primary CTA 前景必须使用批准前景 token');
      else if (!sourceMatchesColor(sourceForProperty(element, 'color'), foreground, foregroundTokens)) add('color', computed.color, 'primary CTA 前景缺少批准来源');
    }
    for (const property of ['color', 'backgroundColor', 'borderColor']) {
      const parsed = parseColor(computed[property]);
      if (!parsed || parsed.alpha === 0) continue;
      const propertySource = sourceForProperty(element, property);
      const conditional = conditionalFor(parsed);
      if (conditional) {
        const roles = policy?.conditionalColorRoles || {};
        const roleAllowed = Boolean(element?.component && element?.variant && Object.prototype.hasOwnProperty.call(roles, element.component) && (roles[element.component] || []).includes(element.variant));
        if (!roleAllowed) add(property, computed[property], `条件色 ${conditional.tokenPath} 缺少批准的组件 role/variant，或该 variant 禁止条件色`);
        else if (!approvedConditionalSource(propertySource, conditional)) add(property, computed[property], `条件色 ${conditional.tokenPath} 必须来自该属性批准 token path/alias，不能由 legacy inline/default 注入`);
        continue;
      }
      if (!nearColor(parsed, colors, rgbTolerance, alphaTolerance)) {
        const alias = propertySource?.tokenAliases?.length ? `（token alias: ${propertySource.tokenAliases.join(', ')}）` : '';
        const inline = propertySource?.origin === 'inline' && propertySource?.dynamic ? '（dynamic inline style）' : '';
        add(property, computed[property], `计算样式 ${property} 不在批准 token allowlist${alias}${inline}`);
      } else if (!sourceMatchesColor(propertySource, parsed, policy?.allowlist?.colors || [])) {
        add(property, computed[property], `计算样式 ${property} 缺少逐属性批准 token 来源`);
      }
    }
    const backgroundImage = normalize(computed.backgroundImage);
    if (backgroundImage && backgroundImage !== 'none') {
      const gradientColors = [...backgroundImage.matchAll(/(?:rgba?\([^)]+\)|color\(srgb[^)]+\))/gi)].map((match) => match[0]);
      if (gradientColors.length === 0) {
        add('backgroundImage', computed.backgroundImage, 'backgroundImage 格式不可解析');
      } else {
        for (const pattern of policy?.forbiddenBackgroundImage || []) {
          if (backgroundImage.includes(String(pattern).toLowerCase())) add('backgroundImage', computed.backgroundImage, `禁止的 background-image 模式: ${pattern}`);
        }
        const gradientAlphaTolerance = policy?.gradientColorsIgnoreAlpha === true ? 1 : alphaTolerance;
        for (const gradientColor of gradientColors) {
          const parsed = parseColor(gradientColor);
          if (!parsed || parsed.alpha === 0) continue;
          const conditional = conditionalFor(parsed, gradientAlphaTolerance);
          if (conditional) {
            const roles = policy?.conditionalColorRoles || {};
            const roleAllowed = Boolean(element?.component && element?.variant && Object.prototype.hasOwnProperty.call(roles, element.component) && (roles[element.component] || []).includes(element.variant));
            if (!roleAllowed) add('backgroundImage', gradientColor, `背景图条件色 ${conditional.tokenPath} 缺少批准的组件 role/variant`);
            else if (!approvedConditionalSource(sourceForProperty(element, 'backgroundImage'), conditional)) add('backgroundImage', gradientColor, `背景图条件色 ${conditional.tokenPath} 缺少该属性批准 token path/alias`);
            continue;
          }
          if (!nearColor(parsed, colors, rgbTolerance, gradientAlphaTolerance)) add('backgroundImage', gradientColor, '背景图包含未批准颜色');
          else if (!sourceMatchesColor(sourceForProperty(element, 'backgroundImage'), parsed, policy?.allowlist?.colors || [], gradientAlphaTolerance)) add('backgroundImage', gradientColor, '背景图颜色缺少逐属性批准 token 来源');
        }
      }
    }
    const boxShadow = normalize(computed.boxShadow);
    if (boxShadow && boxShadow !== 'none' && !shadows.includes(boxShadow)) add('boxShadow', computed.boxShadow, '阴影不在批准 token allowlist');
    else if (boxShadow && boxShadow !== 'none' && !sourceMatchesShadow(sourceForProperty(element, 'boxShadow'), computed.boxShadow, policy?.allowlist?.shadows || [])) add('boxShadow', computed.boxShadow, '阴影缺少逐属性批准 token 来源');
    if (computed.fontSize && !numberAllowed('fontSize', computed.fontSize, fontSizes)) add('fontSize', computed.fontSize, '字号不在批准 token allowlist');
    else if (computed.fontSize && !sourceMatchesNumberEvidence(sourceForProperty(element, 'fontSize'), 'fontSize', computed.fontSize, policy?.allowlist?.fontSizes || [])) add('fontSize', computed.fontSize, '字号缺少逐属性批准 token 来源');
    if (computed.borderRadius && !numberAllowed('borderRadius', computed.borderRadius, radii)) add('borderRadius', computed.borderRadius, '圆角不在批准 token allowlist');
    else if (computed.borderRadius && !sourceMatchesNumberEvidence(sourceForProperty(element, 'borderRadius'), 'borderRadius', computed.borderRadius, policy?.allowlist?.radii || [])) add('borderRadius', computed.borderRadius, '圆角缺少逐属性批准 token 来源');
  }
  return { ok: findings.length === 0, findings };
}

export function validateReferenceImage(reference, actual) {
  const errors = [];
  if (!reference || typeof reference !== 'object' || Array.isArray(reference)) return ['缺少 reference image'];
  for (const field of ['designSha256', 'screenshotSha256']) {
    if (!HASH_RE.test(reference[field] || '')) errors.push(`reference image ${field} 必须是 SHA256`);
    if (!HASH_RE.test(actual?.[field] || '')) errors.push(`当前 snapshot ${field} 必须是 SHA256`);
  }
  if (HASH_RE.test(reference.designSha256 || '') && HASH_RE.test(actual?.designSha256 || '') && reference.designSha256 !== actual.designSha256) errors.push('reference image designSha256 不匹配');
  if (HASH_RE.test(reference.screenshotSha256 || '') && HASH_RE.test(actual?.screenshotSha256 || '') && reference.screenshotSha256 !== actual.screenshotSha256) errors.push('reference image screenshotSha256 不匹配');
  return errors;
}

function main() {
  const argv = process.argv.slice(2);
  const valueFlag = (name, fallback) => {
    const index = argv.indexOf(name);
    return index >= 0 ? argv[index + 1] : fallback;
  };
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  try {
    const policy = JSON.parse(fs.readFileSync(path.resolve(repoRoot, valueFlag('--policy', 'docs/design-evidence/semantic-policy.json')), 'utf8'));
    const tokens = JSON.parse(fs.readFileSync(path.resolve(repoRoot, valueFlag('--tokens', 'shared-design-tokens/tokens.json')), 'utf8'));
    const snapshot = JSON.parse(fs.readFileSync(path.resolve(repoRoot, valueFlag('--snapshot', 'docs/design-evidence/semantic-snapshot.json')), 'utf8'));
    const result = evaluateResolvedStyles({
      elements: snapshot.elements || snapshot,
      policy,
      tokens,
      referenceImage: snapshot.referenceImage,
      designSha256: snapshot.designSha256,
      screenshotSha256: snapshot.screenshotSha256,
    });
    if (!result.ok) {
      for (const finding of result.findings) console.error(`[design-semantic] ${finding.message}`);
      process.exitCode = 1;
      return;
    }
    console.log(`[design-semantic] 通过：${(snapshot.elements || snapshot).length} 个 resolved-style 元素`);
  } catch (error) {
    console.error(`[design-semantic] ${error.message}`);
    process.exitCode = 1;
  }
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (invokedDirectly) main();
