import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateResolvedStyles, validateReferenceImage } from './design-semantic-gate.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tokens = JSON.parse(fs.readFileSync(path.join(repoRoot, 'shared-design-tokens/tokens.json'), 'utf8'));
const policy = {
  schemaVersion: 1,
  surface: 'parent',
  tokenSource: 'shared-design-tokens/tokens.json',
  allowlist: {
    colors: ['shared.color.identity.dna.pine', 'shared.color.identity.dna.card', 'shared.color.identity.ink'],
    fontSizes: ['shared.typography.fontSize.base', 'shared.typography.fontSize.lg'],
    radii: ['shared.borderRadius.lg', 'shared.borderRadius.xl'],
    shadows: ['shared.shadow.float'],
  },
  variants: { DnaButton: ['primary', 'secondary', 'ghost'], AppButton: ['dna-primary', 'dna-secondary', 'dna-ghost'], StatusPill: ['attention'] },
  conditionalColors: [
    { tokenPath: 'shared.color.identity.dna.orange', cssVariables: ['--color-identity-dna-orange'] }
  ],
  conditionalColorRoles: {
    StatusPill: ['attention'],
    DnaButton: []
  },
  forbiddenBackgroundImage: ['gradient'],
  tolerance: { rgb: 1, alpha: 0.05, px: 0.5 },
};

function element(overrides = {}) {
  return {
    selector: '.synthetic-cta',
    component: 'DnaButton',
    variant: 'primary',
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
    ...overrides,
  };
}

test('resolved-style semantic gate accepts approved DNA token and component variant', () => {
  const result = evaluateResolvedStyles({ elements: [element()], policy, tokens });
  assert.equal(result.ok, true, JSON.stringify(result.findings));
});

test('token alias resolving to a legacy colour is rejected', () => {
  const result = evaluateResolvedStyles({
    elements: [element({ computed: { ...element().computed, backgroundColor: 'rgb(249, 115, 22)' }, source: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--legacy-cta-bg'] } })],
    policy,
    tokens,
  });
  assert.equal(result.ok, false);
  assert.ok(result.findings.some((finding) => /alias|color|背景/i.test(finding.message)));
});

test('dynamic inline style injecting a legacy colour is rejected', () => {
  const result = evaluateResolvedStyles({
    elements: [element({ computed: { ...element().computed, color: 'rgb(249, 115, 22)' }, source: { origin: 'inline', dynamic: true, tokenAliases: [] } })],
    policy,
    tokens,
  });
  assert.equal(result.ok, false);
  assert.ok(result.findings.some((finding) => /inline|dynamic|color/i.test(finding.message)));
});

test('shared component legacy default gradient and shadow are rejected', () => {
  const result = evaluateResolvedStyles({
    elements: [element({
      component: 'AppButton',
      variant: 'default',
      computed: {
        ...element().computed,
        backgroundImage: 'linear-gradient(rgb(255, 138, 61), rgb(249, 115, 22))',
        boxShadow: '0 2px 8px rgba(120, 53, 15, 0.18)',
      },
      source: { origin: 'component-default', dynamic: false, tokenAliases: [] },
    })],
    policy,
    tokens,
  });
  assert.equal(result.ok, false);
  assert.ok(result.findings.some((finding) => /variant|gradient|shadow/i.test(finding.message)));
});

test('semantic tolerance allows one RGB step but rejects two', () => {
  const near = evaluateResolvedStyles({ elements: [element({ computed: { ...element().computed, color: 'rgb(24, 50, 32)' } })], policy, tokens });
  assert.equal(near.ok, true, JSON.stringify(near.findings));
  const far = evaluateResolvedStyles({ elements: [element({ computed: { ...element().computed, color: 'rgb(25, 50, 32)' } })], policy, tokens });
  assert.equal(far.ok, false);
});

test('semantic gate rejects empty evidence and enforces required reference image binding', () => {
  const strictPolicy = { ...policy, referenceImageRequired: true };
  assert.equal(evaluateResolvedStyles({ elements: [], policy, tokens }).ok, false);
  assert.equal(evaluateResolvedStyles({ elements: [element()], policy: strictPolicy, tokens }).ok, false);
  const referenceImage = { designSha256: 'a'.repeat(64), screenshotSha256: 'b'.repeat(64) };
  const accepted = evaluateResolvedStyles({ elements: [element()], policy: strictPolicy, tokens, referenceImage, designSha256: referenceImage.designSha256, screenshotSha256: referenceImage.screenshotSha256 });
  assert.equal(accepted.ok, true, JSON.stringify(accepted.findings));
});

test('approved attention orange is allowed only through its approved token path or alias', () => {
  const attention = element({
    component: 'StatusPill',
    variant: 'attention',
    computed: { ...element().computed, color: 'rgb(249, 115, 22)' },
    source: {
      origin: 'stylesheet',
      dynamic: false,
      byProperty: {
        color: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--color-identity-dna-orange'], tokenPaths: ['shared.color.identity.dna.orange'] },
        backgroundColor: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--color-identity-dna-card'], tokenPaths: ['shared.color.identity.dna.card'] },
      },
    },
  });
  assert.equal(evaluateResolvedStyles({ elements: [attention], policy, tokens }).ok, true);
  const inline = structuredClone(attention);
  inline.source = { origin: 'inline', dynamic: true, tokenAliases: [], tokenPaths: [] };
  assert.equal(evaluateResolvedStyles({ elements: [inline], policy, tokens }).ok, false);
});

test('primary CTA cannot use attention orange even with an approved token path', () => {
  const cta = element({
    component: 'DnaButton',
    variant: 'primary',
    computed: { ...element().computed, backgroundColor: 'rgb(249, 115, 22)' },
    source: {
      origin: 'stylesheet',
      dynamic: false,
      byProperty: {
        color: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--color-identity-dna-pine'], tokenPaths: ['shared.color.identity.dna.pine'] },
        backgroundColor: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--color-identity-dna-orange'], tokenPaths: ['shared.color.identity.dna.orange'] },
      },
    },
  });
  const result = evaluateResolvedStyles({ elements: [cta], policy, tokens });
  assert.equal(result.ok, false);
  assert.ok(result.findings.some((finding) => /primary CTA|variant/.test(finding.message)));
});

test('reference image rejects empty objects and missing hashes', () => {
  assert.ok(validateReferenceImage({}, {}).length > 0);
  assert.ok(validateReferenceImage({ designSha256: 'a'.repeat(64) }, { designSha256: 'a'.repeat(64) }).length > 0);
  const strictPolicy = { ...policy, referenceImageRequired: true };
  const result = evaluateResolvedStyles({ elements: [element()], policy: strictPolicy, tokens, referenceImage: {} });
  assert.equal(result.ok, false);
});

test('empty or unparseable computed evidence fails closed', () => {
  assert.equal(evaluateResolvedStyles({ elements: [element({ computed: {} })], policy, tokens }).ok, false);
  assert.equal(evaluateResolvedStyles({ elements: [element({ computed: { ...element().computed, color: 'not-a-color' } })], policy, tokens }).ok, false);
});

test('inline token approval is scoped to each CSS property, not the whole element', () => {
  const mixed = element({
    component: 'StatusPill',
    variant: 'attention',
    computed: { ...element().computed, backgroundColor: 'rgb(249, 115, 22)' },
    source: {
      origin: 'inline',
      dynamic: true,
      tokenAliases: ['--color-identity-dna-orange'],
      tokenPaths: ['shared.color.identity.dna.orange'],
      byProperty: {
        color: { origin: 'inline', dynamic: true, tokenAliases: [], tokenPaths: [] },
      },
    },
  });
  const result = evaluateResolvedStyles({ elements: [mixed], policy, tokens });
  assert.equal(result.ok, false);
  assert.ok(result.findings.some((finding) => finding.property === 'backgroundColor' && /token path|alias|inline/i.test(finding.message)));
});

test('missing or unknown component and variant fail closed', () => {
  const missing = element({ component: undefined, variant: undefined });
  assert.equal(evaluateResolvedStyles({ elements: [missing], policy, tokens }).ok, false);
  const unknown = element({ component: 'UnknownButton', variant: 'primary' });
  assert.equal(evaluateResolvedStyles({ elements: [unknown], policy, tokens }).ok, false);
});

test('colour comparison includes alpha tolerance', () => {
  const alphaMismatch = element({
    computed: { ...element().computed, color: 'rgba(23, 50, 32, 0.5)' },
  });
  assert.equal(evaluateResolvedStyles({ elements: [alphaMismatch], policy, tokens }).ok, false);
});

test('reference image must bind both design and screenshot hashes', () => {
  const reference = { designSha256: 'a'.repeat(64), screenshotSha256: 'b'.repeat(64) };
  assert.deepEqual(validateReferenceImage(reference, { designSha256: 'a'.repeat(64), screenshotSha256: 'b'.repeat(64) }), []);
  assert.ok(validateReferenceImage(reference, { designSha256: 'c'.repeat(64), screenshotSha256: 'b'.repeat(64) }).length > 0);
});

test('committed semantic policy and fixture files encode the required positive and three negatives', () => {
  const committedPolicy = JSON.parse(fs.readFileSync(path.join(repoRoot, 'docs/design-evidence/semantic-policy.json'), 'utf8'));
  const policyOnly = { ...committedPolicy, referenceImageRequired: false };
  assert.equal(evaluateResolvedStyles({ elements: [element()], policy: policyOnly, tokens }).ok, true);
  const load = (name) => JSON.parse(fs.readFileSync(path.join(repoRoot, 'scripts/fixtures/design-semantic', name), 'utf8')).elements;
  assert.equal(evaluateResolvedStyles({ elements: load('dna-positive.json'), policy: policyOnly, tokens }).ok, true);
  assert.equal(evaluateResolvedStyles({ elements: load('attention-orange-positive.json'), policy: policyOnly, tokens }).ok, true);
  for (const name of ['token-alias-legacy.json', 'dynamic-inline-legacy.json', 'shared-default-legacy.json']) {
    assert.equal(evaluateResolvedStyles({ elements: load(name), policy: policyOnly, tokens }).ok, false, name);
  }
});
