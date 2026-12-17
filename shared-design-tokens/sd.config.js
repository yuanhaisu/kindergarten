const StyleDictionary = require('style-dictionary');
const tokens = require('./tokens.json');

// ============================================================
// Deep merge helper — merge shared tokens with platform-specific ones
// ============================================================
function deepMerge(target, source) {
  const result = { ...target };
  for (const key in source) {
    if (
      source[key] &&
      typeof source[key] === 'object' &&
      !Array.isArray(source[key]) &&
      !source[key].hasOwnProperty('value')
    ) {
      result[key] = deepMerge(result[key] || {}, source[key]);
    } else {
      result[key] = source[key];
    }
  }
  return result;
}

// ============================================================
// Custom Transforms
// ============================================================

// rpx unit conversion (teacher/parent mini-program)
const miniProgramSize = {
  type: 'value',
  matcher: (token) => {
    return token.attributes && token.attributes.unit && typeof token.value === 'number';
  },
  transformer: (token) => {
    return `${token.value * 2}rpx`;
  },
};
StyleDictionary.registerTransform({ ...miniProgramSize, name: 'size/rpx' });

// Parent H1 and pill radii are specified in CSS pixels, independent of viewport width.
const parentFixedSizes = new Set(['typography.fontSize.h1', 'borderRadius.full', 'component.badge.radius']);
StyleDictionary.registerTransform({
  ...miniProgramSize,
  name: 'size/parent',
  transformer: (token) => parentFixedSizes.has(token.path.join('.'))
    ? `${token.value}px`
    : miniProgramSize.transformer(token),
});

// px unit conversion (admin web)
StyleDictionary.registerTransform({
  name: 'size/px',
  type: 'value',
  matcher: (token) => {
    return token.attributes && token.attributes.unit && typeof token.value === 'number';
  },
  transformer: (token) => {
    return `${token.value}px`;
  },
});

// fontFamily array → CSS string (for SCSS output)
StyleDictionary.registerTransform({
  name: 'fontFamily/css',
  type: 'value',
  matcher: (token) => {
    return token.attributes && token.attributes.category === 'typography' &&
           token.attributes.type === 'fontFamily';
  },
  transformer: (token) => {
    if (Array.isArray(token.value)) {
      return token.value.map(f => `'${f}'`).join(', ');
    }
    return token.value;
  },
});

// ============================================================
// Custom Format — CSS Custom Properties (runtime theming)
// ============================================================
StyleDictionary.registerFormat({
  name: 'css/custom-properties',
  formatter: function ({ dictionary }) {
    const lines = [
      '/* Auto-generated from tokens.json — DO NOT EDIT MANUALLY */',
      '/* CSS Custom Properties for runtime theme switching */',
      ':root {',
    ];

    // Output all tokens as --category-type-item: value;
    dictionary.allTokens.forEach(token => {
      // Skip non-themeable tokens (spacing, animation don't need runtime override)
      const name = token.name.replace(/\s+/g, '-'); // kebab-case
      lines.push(`  --${name}: ${token.value};`);
    });

    lines.push('}');
    lines.push(''); // trailing newline
    return lines.join('\n');
  },
});

// ============================================================
// Custom Format — Tailwind ESM export
// ============================================================
StyleDictionary.registerFormat({
  name: 'tailwind/esm',
  formatter: function ({ dictionary }) {
    const p = dictionary.properties;

    const fontFamilyBase = p.typography && p.typography.fontFamily && p.typography.fontFamily.base
      ? p.typography.fontFamily.base.value
      : [];

    const output = {
      colors: {},
      borderRadius: {},
      boxShadow: {},
      fontFamily: {
        sans: Array.isArray(fontFamilyBase) ? fontFamilyBase : [fontFamilyBase],
      },
      fontSize: {},
      fontWeight: {},
      spacing: {},
    };

    // Flatten color hierarchy for Tailwind
    if (p.color) {
      for (const [category, typeMap] of Object.entries(p.color)) {
        for (const [name, token] of Object.entries(typeMap)) {
          if (!output.colors[category]) {
            output.colors[category] = {};
          }
          output.colors[category][name] = token.value;
        }
      }
    }

    // borderRadius
    if (p.borderRadius) {
      for (const [name, token] of Object.entries(p.borderRadius)) {
        output.borderRadius[name] = token.value;
      }
    }

    // boxShadow
    if (p.shadow) {
      for (const [name, token] of Object.entries(p.shadow)) {
        output.boxShadow[name] = token.value;
      }
    }

    // fontSize
    if (p.typography && p.typography.fontSize) {
      for (const [name, token] of Object.entries(p.typography.fontSize)) {
        output.fontSize[name] = token.value;
      }
    }

    // fontWeight
    if (p.typography && p.typography.fontWeight) {
      for (const [name, token] of Object.entries(p.typography.fontWeight)) {
        output.fontWeight[name] = token.value;
      }
    }

    // spacing
    if (p.spacing) {
      for (const [name, token] of Object.entries(p.spacing)) {
        output.spacing[name] = token.value;
      }
    }

    return `// Auto-generated from tokens.json — DO NOT EDIT MANUALLY\nexport default ${JSON.stringify(output, null, 2)} as const;\n`;
  },
});

// ============================================================
// Platform-specific builds
// ============================================================

const platforms = {
  teacher: {
    transforms: ['attribute/cti', 'name/cti/kebab', 'size/rpx', 'fontFamily/css'],
    files: [
      { destination: 'scss/tokens-teacher.scss', format: 'scss/variables' },
      { destination: 'css/tokens-teacher.css',   format: 'css/custom-properties' },
    ],
  },
  parent: {
    transforms: ['attribute/cti', 'name/cti/kebab', 'size/parent', 'fontFamily/css'],
    files: [
      { destination: 'scss/tokens-parent.scss', format: 'scss/variables' },
      { destination: 'css/tokens-parent.css',   format: 'css/custom-properties' },
    ],
  },
  admin: {
    transforms: ['attribute/cti', 'name/cti/camel', 'size/px'],
    files: [
      { destination: 'ts/tokens-admin.ts', format: 'tailwind/esm' },
    ],
  },
  // 同一份 admin token 再产出一套 CSS 自定义属性（kebab 命名，与小程序端一致），
  // 供管理端在 SCSS 里用 var(--color-*) 引用，避免覆盖 Element Plus 时硬编码色值。
  adminCss: {
    tokenSet: 'admin',
    transforms: ['attribute/cti', 'name/cti/kebab', 'size/px', 'fontFamily/css'],
    files: [
      { destination: 'css/tokens-admin.css', format: 'css/custom-properties' },
    ],
  },
};

Object.entries(platforms).forEach(([platform, config]) => {
  // adminCss 复用 admin 的 token 集，而不是按平台名去找
  const tokenSet = config.tokenSet || platform;
  const mergedTokens = deepMerge(tokens.shared, tokens[tokenSet] || {});

  const sd = StyleDictionary.extend({
    tokens: mergedTokens,
    platforms: {
      [platform]: {
        transforms: config.transforms,
        buildPath: 'build/',
        files: config.files,
      },
    },
  });

  sd.buildAllPlatforms();
});
