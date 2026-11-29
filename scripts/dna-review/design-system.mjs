// Design-system conformance against the page's declared DNA document.
//
// Two passes:
//  1. In the page, compare computed colours / font sizes / radii with the DNA
//     palette and scales, and mark only the elements that violate a rule.
//  2. Over CDP (DOM + CSS domains), resolve the author rule that set the
//     offending value so every finding names the real stylesheet and line
//     instead of the prototype's index.html.
//
// Severity: a colour outside the DNA palette is a new hue and blocks (spec
// #133); an off-scale size or radius is evidence for the reviewer, not a gate.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const PROPERTY_ALIASES = {
  color: ['color'],
  'font-size': ['font-size'],
  'background-color': ['background-color', 'background'],
  'background-image': ['background-image', 'background'],
  'border-color': ['border-color', 'border'],
  'border-top-color': ['border-top-color', 'border-top', 'border-color', 'border'],
  'border-right-color': ['border-right-color', 'border-right', 'border-color', 'border'],
  'border-bottom-color': ['border-bottom-color', 'border-bottom', 'border-color', 'border'],
  'border-left-color': ['border-left-color', 'border-left', 'border-color', 'border'],
  'border-radius': [
    'border-radius',
    'border-top-left-radius',
    'border-top-right-radius',
    'border-bottom-right-radius',
    'border-bottom-left-radius',
  ],
};

const RULE_SEVERITY = {
  'design-system-color': 'blocking',
  'design-system-font-size': 'warning',
  'design-system-radius': 'warning',
};

function parseCssColor(value) {
  const text = String(value || '').trim().toLowerCase();
  const hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (hex) {
    const digits = hex[1];
    const full = digits.length === 3 ? digits.split('').map((d) => d + d).join('') : digits;
    return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
  }
  const rgb = text.match(/rgba?\(([^)]+)\)/);
  if (rgb) {
    const parts = rgb[1].split(/[,\s/]+/).filter(Boolean).map(Number);
    if (parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite)) {
      if (parts.length >= 4 && parts[3] === 0) return null;
      return [parts[0], parts[1], parts[2]];
    }
  }
  return null;
}

const BUILD_EXPRESSION = (opts) => `(() => {
  const opts = ${JSON.stringify(opts)};
  const allowed = opts.colors || [];
  const allowedSizes = opts.fontSizes || [];
  const allowedRadii = opts.radii || [];
  const ignoreSelectors = opts.ignoreSelectors || [];
  const nearColor = (rgb) => allowed.some((c) => Math.abs(c[0] - rgb[0]) <= 1 && Math.abs(c[1] - rgb[1]) <= 1 && Math.abs(c[2] - rgb[2]) <= 1);
  const parseColor = (value) => {
    const m = String(value || '').match(/rgba?\\(([^)]+)\\)/);
    if (!m) return null;
    const parts = m[1].split(/[,\\s\\/]+/).filter(Boolean).map(Number);
    if (parts.length < 3 || !parts.slice(0, 3).every(Number.isFinite)) return null;
    if (parts.length >= 4 && parts[3] === 0) return null;
    return [parts[0], parts[1], parts[2]];
  };
  const nearSize = (value) => {
    const n = parseFloat(value);
    return Number.isFinite(n) && allowedSizes.some((s) => Math.abs(s - n) <= 0.5);
  };
  const nearRadius = (value) => {
    if (String(value).includes('%')) return true;
    const n = parseFloat(value);
    return !Number.isFinite(n) || n === 0 || allowedRadii.some((r) => Math.abs(r - n) <= 0.5);
  };
  const directText = (el) => Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim());
  const label = (el) => (el.className && typeof el.className === 'string' ? el.className.split(/\\s+/).filter(Boolean).slice(0, 2).join('.') : '');
  const isVisible = (el) => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };

  const candidates = [];
  const byElement = new Map();
  const add = (el, property, value) => {
    if (!el || !(el instanceof Element)) return;
    let record = byElement.get(el);
    if (!record) {
      record = {
        probe: String(byElement.size + 1),
        tag: el.tagName.toLowerCase(),
        cls: label(el),
        text: (el.textContent || '').trim().slice(0, 24),
        ignored: ignoreSelectors.some((sel) => {
          try { return el.matches(sel); } catch { return false; }
        }),
        props: [],
      };
      byElement.set(el, record);
      candidates.push(record);
      el.setAttribute('data-dna-probe', record.probe);
    }
    if (!record.props.some((p) => p.property === property && p.value === value)) {
      record.props.push({ property, value });
    }
  };

  // The element that actually declares an inherited value: climb while the
  // computed value is unchanged, so the finding points at the rule that set it.
  const inheritedOrigin = (el, read) => {
    let node = el;
    const value = read(node);
    while (node.parentElement && read(node.parentElement) === value) node = node.parentElement;
    return { element: node, value };
  };

  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('script, style, noscript, svg, template')) continue;
    if (el.closest('.mp-statusbar, .sr-only, [aria-hidden="true"], [data-dna-ignore]')) continue;
    if (!isVisible(el)) continue;
    const cs = getComputedStyle(el);

    if (directText(el)) {
      const color = inheritedOrigin(el, (node) => getComputedStyle(node).color);
      const colorRgb = parseColor(color.value);
      if (colorRgb && !nearColor(colorRgb)) add(color.element, 'color', color.value);

      const size = inheritedOrigin(el, (node) => getComputedStyle(node).fontSize);
      if (!nearSize(size.value)) add(size.element, 'font-size', size.value);
    }

    const bg = parseColor(cs.backgroundColor);
    if (bg && !nearColor(bg)) add(el, 'background-color', cs.backgroundColor);

    if (cs.backgroundImage && cs.backgroundImage !== 'none') {
      const colors = Array.from(cs.backgroundImage.matchAll(/rgba?\\([^)]+\\)/g))
        .map((m) => parseColor(m[0]))
        .filter(Boolean);
      const bad = colors.filter((rgb) => !nearColor(rgb));
      if (bad.length) add(el, 'background-image', bad.map((rgb) => 'rgb(' + rgb.join(', ') + ')').join(' '));
    }

    const sides = [
      ['border-top-color', cs.borderTopWidth, cs.borderTopColor],
      ['border-right-color', cs.borderRightWidth, cs.borderRightColor],
      ['border-bottom-color', cs.borderBottomWidth, cs.borderBottomColor],
      ['border-left-color', cs.borderLeftWidth, cs.borderLeftColor],
    ];
    for (const [property, width, value] of sides) {
      if (!(parseFloat(width) > 0)) continue;
      const rgb = parseColor(value);
      if (rgb && !nearColor(rgb)) add(el, property, value);
    }

    // Radius is skipped on the phone shell so its 44px frame is not a finding,
    // while the shell's colours and type still get checked.
    const skipRadius = ignoreSelectors.some((sel) => {
      try { return el.matches(sel); } catch { return false; }
    });
    if (!skipRadius) {
      const corners = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius];
      if (corners.some((radius) => !nearRadius(radius))) {
        add(el, 'border-radius', corners.join(' '));
      }
    }
  }

  return {
    candidates,
    stats: { candidates: candidates.length, allowedColors: allowed.length, allowedSizes: allowedSizes.length, allowedRadii: allowedRadii.length },
  };
})()`;

function declaredValue(style, property) {
  const aliases = PROPERTY_ALIASES[property] || [property];
  const properties = style?.cssProperties || [];
  for (let i = properties.length - 1; i >= 0; i -= 1) {
    const entry = properties[i];
    if (!entry.name || entry.value == null || entry.value === '') continue;
    if (aliases.includes(entry.name)) return entry.value;
  }
  return null;
}

function sheetSource(header, pageDir, pageBase) {
  const url = header?.sourceURL || header?.sourceURLs?.[0] || null;
  if (!url) return { file: pageBase, line: 0, origin: 'unknown' };
  let file = url;
  try {
    if (url.startsWith('file://')) file = fileURLToPath(url);
  } catch {
    // keep the raw URL when it cannot be converted to a path
  }
  const relative = path.relative(pageDir, file);
  return {
    file: relative && !relative.startsWith('..') ? relative : file,
    line: 0,
    origin: 'stylesheet',
  };
}

function ruleSource(rule, sheets, pageDir, pageBase) {
  const base = sheetSource(sheets.get(rule.styleSheetId), pageDir, pageBase);
  const startLine = rule.style?.range?.startLine;
  return {
    ...base,
    line: Number.isFinite(startLine) ? startLine + 1 : 0,
  };
}

function resolveSource(matched, property, sheets, pageDir, pageBase) {
  if (matched.inlineStyle && declaredValue(matched.inlineStyle, property) != null) {
    return { file: pageBase, line: 0, origin: 'inline' };
  }
  const rules = (matched.matchedCSSRules || [])
    .map((entry) => entry.rule)
    .filter((rule) => rule && rule.origin !== 'user-agent');
  for (let i = rules.length - 1; i >= 0; i -= 1) {
    if (declaredValue(rules[i].style, property) != null) {
      return ruleSource(rules[i], sheets, pageDir, pageBase);
    }
  }
  return null;
}

function findingSeverity(rule) {
  return RULE_SEVERITY[rule] || 'warning';
}

export async function checkDesignSystem(session, design) {
  const pageFile = path.resolve(session.file);
  const pageDir = path.dirname(pageFile);
  const pageBase = path.basename(pageFile);
  const colors = (design.colors || []).map(parseCssColor).filter(Boolean);

  const sheets = new Map();
  const off = session.on('CSS.styleSheetAdded', ({ header }) => {
    if (header?.styleSheetId) sheets.set(header.styleSheetId, header);
  });
  const offRemoved = session.on('CSS.styleSheetRemoved', ({ styleSheetId }) => {
    if (styleSheetId) sheets.delete(styleSheetId);
  });

  const findings = [];
  const unresolved = [];
  let built;
  try {
    // Re-enable per call: an already-enabled CSS agent does not replay
    // styleSheetAdded, so a second state would lose every source URL.
    // DOM must be enabled before CSS, or getMatchedStylesForNode refuses.
    await session.send('DOM.enable');
    try {
      await session.send('CSS.disable');
    } catch {
      // not enabled yet
    }
    await session.send('CSS.enable');
    await sleep(150);
    built = await session.evaluate(
      BUILD_EXPRESSION({
        colors,
        fontSizes: design.fontSizes || [],
        radii: design.radii || [],
        ignoreSelectors: design.ignoreSelectors || [],
      }),
    );

    if (built.candidates.length) {
      const { root } = await session.send('DOM.getDocument', { depth: 0 });
      for (const candidate of built.candidates) {
        const { nodeId } = await session.send('DOM.querySelector', {
          nodeId: root.nodeId,
          selector: `[data-dna-probe="${candidate.probe}"]`,
        });
        if (!nodeId) {
          for (const prop of candidate.props) unresolved.push({ ...candidate, property: prop.property });
          continue;
        }
        const matched = await session.send('CSS.getMatchedStylesForNode', { nodeId });
        for (const prop of candidate.props) {
          const source = resolveSource(matched, prop.property, sheets, pageDir, pageBase);
          if (!source) {
            // No author rule set the value: it is a user-agent default (black
            // text, 16px body), not a hue the page introduced.
            unresolved.push({ ...candidate, property: prop.property, value: prop.value });
            continue;
          }
          const rule = prop.property === 'color'
            ? 'design-system-color'
            : prop.property === 'font-size'
              ? 'design-system-font-size'
              : prop.property === 'border-radius'
                ? 'design-system-radius'
                : 'design-system-color';
          findings.push({
            rule,
            severity: findingSeverity(rule),
            property: prop.property,
            value: prop.value,
            element: { tag: candidate.tag, cls: candidate.cls, text: candidate.text },
            source,
            source_resolved: true,
          });
        }
      }
    }
  } finally {
    off();
    offRemoved();
  }

  const blocking = findings.filter((finding) => finding.severity === 'blocking');
  const warnings = findings.filter((finding) => finding.severity === 'warning');
  return {
    findings,
    blocking,
    warnings,
    advisory: [],
    unresolved,
    stats: {
      ...built.stats,
      styleSheets: sheets.size,
      findings: findings.length,
      blocking: blocking.length,
      warnings: warnings.length,
    },
  };
}
