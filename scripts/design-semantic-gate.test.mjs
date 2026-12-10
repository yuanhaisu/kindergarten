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
    colors: ['shared.color.identity.dna.pine', 'shared.color.identity.dna.card', 'shared.color.identity.dna.bone', 'shared.color.identity.ink'],
    fontSizes: ['shared.typography.fontSize.base', 'shared.typography.fontSize.lg'],
    radii: ['shared.borderRadius.lg', 'shared.borderRadius.xl'],
    shadows: ['shared.shadow.float'],
  },
  variants: { DnaButton: ['primary', 'secondary', 'ghost', 'danger'], DnaCard: ['default', 'soft', 'pine'], AppButton: ['dna-primary', 'dna-secondary', 'dna-ghost'], StatusPill: ['success', 'warning', 'danger', 'info'], AttentionBadge: ['badge', 'notice'] },
  conditionalColors: [
    { tokenPath: 'shared.color.identity.dna.orange', cssVariables: ['--color-identity-dna-orange'] }
  ],
  conditionalColorRoles: {
    AttentionBadge: ['badge', 'notice'],
    DnaButton: []
  },
  primaryCta: {
    components: { DnaButton: ['primary'], AppButton: ['dna-primary'] },
    backgroundTokens: ['shared.color.identity.dna.pine'],
    foregroundTokens: ['shared.color.identity.dna.bone'],
  },
  forbiddenBackgroundImage: ['gradient'],
  tolerance: { rgb: 1, alpha: 0.05, px: 0.5 },
};

function element(overrides = {}) {
  return {
    selector: '.synthetic-cta',
    component: 'DnaButton',
    variant: 'secondary',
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
        fontSize: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--typography-font-size-base'], tokenPaths: ['shared.typography.fontSize.base'] },
        borderRadius: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--border-radius-lg'], tokenPaths: ['shared.borderRadius.lg'] },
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
    component: 'AttentionBadge',
    variant: 'badge',
    computed: { ...element().computed, color: 'rgb(249, 115, 22)' },
    source: {
      origin: 'stylesheet',
      dynamic: false,
      byProperty: {
        color: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--color-identity-dna-orange'], tokenPaths: ['shared.color.identity.dna.orange'] },
        backgroundColor: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--color-identity-dna-card'], tokenPaths: ['shared.color.identity.dna.card'] },
        fontSize: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--typography-font-size-base'], tokenPaths: ['shared.typography.fontSize.base'] },
        borderRadius: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--border-radius-lg'], tokenPaths: ['shared.borderRadius.lg'] },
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
    computed: { ...element().computed, color: 'rgb(236, 230, 215)', backgroundColor: 'rgb(249, 115, 22)' },
    source: {
      origin: 'stylesheet',
      dynamic: false,
      byProperty: {
        color: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--color-identity-dna-bone'], tokenPaths: ['shared.color.identity.dna.bone'] },
        backgroundColor: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--color-identity-dna-orange'], tokenPaths: ['shared.color.identity.dna.orange'] },
      },
    },
  });
  const result = evaluateResolvedStyles({ elements: [cta], policy, tokens });
  assert.equal(result.ok, false);
  assert.ok(result.findings.some((finding) => /primary CTA|variant/.test(finding.message)));
});

test('primary CTA background is restricted to approved primary tokens', () => {
  for (const tokenPath of ['shared.color.identity.dna.terracotta', 'shared.color.semantic.warning']) {
    const value = tokenPath.includes('terracotta') ? 'rgb(195, 101, 64)' : 'rgb(202, 138, 4)';
    const cta = element({
      component: 'DnaButton',
      variant: 'primary',
      computed: { ...element().computed, color: 'rgb(236, 230, 215)', backgroundColor: value },
      source: {
        origin: 'stylesheet',
        dynamic: false,
        byProperty: {
          color: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--color-identity-dna-bone'], tokenPaths: ['shared.color.identity.dna.bone'] },
          backgroundColor: { origin: 'stylesheet', dynamic: false, tokenAliases: [], tokenPaths: [tokenPath] },
        },
      },
    });
    assert.equal(evaluateResolvedStyles({ elements: [cta], policy, tokens }).ok, false, tokenPath);
  }
});

test('primary CTA foreground is fixed to approved bone token', () => {
  const base = element();
  const cta = (color, tokenPath, alias) => element({
    variant: 'primary',
    computed: { ...base.computed, color, backgroundColor: 'rgb(23, 50, 32)' },
    source: {
      ...base.source,
      byProperty: {
        ...base.source.byProperty,
        color: { origin: 'stylesheet', dynamic: false, tokenAliases: [alias], tokenPaths: [tokenPath] },
        backgroundColor: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--color-identity-dna-pine'], tokenPaths: ['shared.color.identity.dna.pine'] },
      },
    },
  });
  assert.equal(evaluateResolvedStyles({ elements: [cta('rgb(236, 230, 215)', 'shared.color.identity.dna.bone', '--color-identity-dna-bone')], policy, tokens }).ok, true);
  for (const [color, tokenPath, alias] of [['rgb(255, 255, 255)', 'shared.color.identity.dna.card', '--color-identity-dna-card'], ['rgb(236, 230, 215)', 'shared.color.text.onBrand', '--color-text-on-brand']]) {
    assert.equal(evaluateResolvedStyles({ elements: [cta(color, tokenPath, alias)], policy, tokens }).ok, false, tokenPath);
  }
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
    component: 'AttentionBadge',
    variant: 'badge',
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

test('radius requires a complete canonical numeric value', () => {
  for (const borderRadius of ['8px 999px', '8rpx', '8pxfoo', '8']) {
    const malformed = element({ computed: { ...element().computed, borderRadius } });
    assert.equal(evaluateResolvedStyles({ elements: [malformed], policy, tokens }).ok, false, borderRadius);
  }
  const unitlessFont = element({ computed: { ...element().computed, fontSize: '13' } });
  assert.equal(evaluateResolvedStyles({ elements: [unitlessFont], policy, tokens }).ok, false);
});

test('reference image must bind both design and screenshot hashes', () => {
  const reference = { designSha256: 'a'.repeat(64), screenshotSha256: 'b'.repeat(64) };
  assert.deepEqual(validateReferenceImage(reference, { designSha256: 'a'.repeat(64), screenshotSha256: 'b'.repeat(64) }), []);
  assert.ok(validateReferenceImage(reference, { designSha256: 'c'.repeat(64), screenshotSha256: 'b'.repeat(64) }).length > 0);
});

test('committed policy accepts production DNA numeric literals only from non-dynamic styles', () => {
  const committedPolicy = { ...JSON.parse(fs.readFileSync(path.join(repoRoot, 'docs/design-evidence/semantic-policy.json'), 'utf8')), referenceImageRequired: false };
  const base = element();
  for (const [property, value] of [['fontSize', '17px'], ['fontSize', '26px'], ['borderRadius', '16px'], ['borderRadius', '0px']]) {
    const approved = element({ computed: { ...base.computed, [property]: value } });
    approved.source.byProperty[property] = { origin: 'stylesheet', dynamic: false, tokenAliases: [], tokenPaths: [] };
    assert.equal(evaluateResolvedStyles({ elements: [approved], policy: committedPolicy, tokens }).ok, true, `${property}=${value}`);
    const inline = structuredClone(approved);
    inline.source.byProperty[property] = { origin: 'inline', dynamic: true, tokenAliases: [], tokenPaths: [] };
    assert.equal(evaluateResolvedStyles({ elements: [inline], policy: committedPolicy, tokens }).ok, false, `inline ${property}=${value}`);
  }
  const unapproved = element({ computed: { ...base.computed, fontSize: '19px' } });
  unapproved.source.byProperty.fontSize = { origin: 'stylesheet', dynamic: false, tokenAliases: [], tokenPaths: [] };
  assert.equal(evaluateResolvedStyles({ elements: [unapproved], policy: committedPolicy, tokens }).ok, false);
});

test('committed policy accepts approved album and task-state gradients but rejects legacy gradient colours', () => {
  const committedPolicy = { ...JSON.parse(fs.readFileSync(path.join(repoRoot, 'docs/design-evidence/semantic-policy.json'), 'utf8')), referenceImageRequired: false };
  const load = (name) => JSON.parse(fs.readFileSync(path.join(repoRoot, 'scripts/fixtures/design-semantic', name), 'utf8')).elements;
  for (const name of ['album-feature-card-positive.json', 'task-state-gradient-positive.json']) {
    assert.equal(evaluateResolvedStyles({ elements: load(name), policy: committedPolicy, tokens }).ok, true, name);
  }
  for (const name of ['album-feature-card-legacy.json', 'dna-card-legacy.json']) {
    assert.equal(evaluateResolvedStyles({ elements: load(name), policy: committedPolicy, tokens }).ok, false, name);
  }
});

test('committed semantic policy and fixture files encode the required positive and three negatives', () => {
  const committedPolicy = JSON.parse(fs.readFileSync(path.join(repoRoot, 'docs/design-evidence/semantic-policy.json'), 'utf8'));
  const policyOnly = { ...committedPolicy, referenceImageRequired: false };
  assert.equal(evaluateResolvedStyles({ elements: [element()], policy: policyOnly, tokens }).ok, true);
  const base = element();
  const primary = element({
    variant: 'primary',
    computed: { ...base.computed, color: 'rgb(236, 230, 215)', backgroundColor: 'rgb(23, 50, 32)' },
    source: {
      ...base.source,
      byProperty: {
        ...base.source.byProperty,
        color: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--color-identity-dna-bone'], tokenPaths: ['shared.color.identity.dna.bone'] },
        backgroundColor: { origin: 'stylesheet', dynamic: false, tokenAliases: ['--color-identity-dna-pine'], tokenPaths: ['shared.color.identity.dna.pine'] },
      },
    },
  });
  assert.equal(evaluateResolvedStyles({ elements: [primary], policy: policyOnly, tokens }).ok, true);
  const whiteForeground = structuredClone(primary);
  whiteForeground.computed.color = 'rgb(255, 255, 255)';
  whiteForeground.source.byProperty.color = { origin: 'stylesheet', dynamic: false, tokenAliases: ['--color-identity-dna-card'], tokenPaths: ['shared.color.identity.dna.card'] };
  assert.equal(evaluateResolvedStyles({ elements: [whiteForeground], policy: policyOnly, tokens }).ok, false);
  const load = (name) => JSON.parse(fs.readFileSync(path.join(repoRoot, 'scripts/fixtures/design-semantic', name), 'utf8')).elements;
  assert.equal(evaluateResolvedStyles({ elements: load('dna-positive.json'), policy: policyOnly, tokens }).ok, true);
  assert.equal(evaluateResolvedStyles({ elements: load('dna-card-positive.json'), policy: policyOnly, tokens }).ok, true);
  assert.equal(evaluateResolvedStyles({ elements: load('attention-orange-positive.json'), policy: policyOnly, tokens }).ok, true);
  assert.equal(evaluateResolvedStyles({ elements: load('album-feature-card-positive.json'), policy: policyOnly, tokens }).ok, true);
  assert.equal(evaluateResolvedStyles({ elements: load('task-state-gradient-positive.json'), policy: policyOnly, tokens }).ok, true);
  for (const name of ['token-alias-legacy.json', 'dynamic-inline-legacy.json', 'shared-default-legacy.json', 'dna-card-legacy.json', 'album-feature-card-legacy.json']) {
    assert.equal(evaluateResolvedStyles({ elements: load(name), policy: policyOnly, tokens }).ok, false, name);
  }
});
