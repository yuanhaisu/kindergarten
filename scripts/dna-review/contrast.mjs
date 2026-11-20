// WCAG contrast measurement for text in the prototype pages.
//
// Spec #133 treats body/meta text below 4.5:1 (large text below 3:1) as a
// blocking defect. The measurement must come from computed colours, not from a
// vision model's impression, so vision claims can be adjudicated with numbers.
const WHITE = [255, 255, 255];

function channel(value) {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(rgb) {
  return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
}

export function contrastRatio(a, b) {
  const [light, dark] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

export function isLargeText(fontSizePx, fontWeight) {
  return fontSizePx >= 24 || (fontSizePx >= 18.66 && Number(fontWeight) >= 700);
}

const MEASURE_EXPRESSION = `(() => {
  const parse = (value) => {
    if (!value || value === 'transparent') return null;
    const m = String(value).match(/rgba?\\(([^)]+)\\)/);
    if (!m) return null;
    const parts = m[1].split(/[,\\s\\/]+/).filter(Boolean).map(Number);
    if (parts.length < 3 || !parts.slice(0, 3).every(Number.isFinite)) return null;
    return { rgb: parts.slice(0, 3), alpha: parts.length >= 4 ? parts[3] : 1 };
  };
  const blend = (fg, bg) => fg.rgb.map((v, i) => Math.round(v * fg.alpha + bg[i] * (1 - fg.alpha)));
  const channel = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const lum = (rgb) => 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
  const ratio = (a, b) => { const l = [lum(a), lum(b)].sort((x, y) => y - x); return (l[0] + 0.05) / (l[1] + 0.05); };

  const background = (el) => {
    // Composite root -> element: a parent paints first, the child sits on top.
    // Stop at the nearest opaque colour; a gradient below an opaque card cannot
    // change the text backdrop, but a gradient above one makes it unknown.
    const layers = [];
    let sawGradient = false;
    let opaque = false;
    let node = el;
    while (node && node instanceof Element) {
      const cs = getComputedStyle(node);
      if (!opaque && cs.backgroundImage && cs.backgroundImage !== 'none') sawGradient = true;
      const bg = parse(cs.backgroundColor);
      if (bg && bg.alpha > 0) {
        layers.push(bg);
        if (bg.alpha >= 1) {
          opaque = true;
          break;
        }
      }
      node = node.parentElement;
    }
    let under = [255, 255, 255];
    for (let i = layers.length - 1; i >= 0; i -= 1) under = blend(layers[i], under);
    return { rgb: under, sawGradient };
  };

  const violations = [];
  const lowest = [];
  const placeholders = [];
  let checked = 0;
  let skippedGradient = 0;
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('script, style, noscript, svg, template, .mp-statusbar, .sr-only, [aria-hidden="true"]')) continue;
    const hasText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!hasText) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    const fg = parse(cs.color);
    if (!fg) continue;
    const bg = background(el);
    if (bg.sawGradient) { skippedGradient += 1; continue; }
    const fgOnBg = blend(fg, bg.rgb);
    const value = ratio(fgOnBg, bg.rgb);
    const size = parseFloat(cs.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700);
    const threshold = large ? 3 : 4.5;
    const entry = {
      tag: el.tagName.toLowerCase(),
      cls: el.className && typeof el.className === 'string' ? el.className.split(/\\s+/).filter(Boolean).slice(0, 2).join('.') : '',
      text: (el.textContent || '').trim().slice(0, 20),
      color: 'rgb(' + fg.rgb.join(', ') + ')',
      background: 'rgb(' + bg.rgb.join(', ') + ')',
      size,
      ratio: Math.round(value * 100) / 100,
      threshold,
    };
    checked += 1;
    if (value < threshold) {
      // The labeled photo placeholder is intentional; it stays a note, not a gate.
      const placeholder = el.closest('.photo-img, .photo-sample, .photo-tile');
      const disabled = el.closest('[disabled], [aria-disabled="true"], .is-disabled');
      entry.severity = placeholder || disabled ? 'warning' : 'blocking';
      entry.exempt = placeholder ? 'labeled-placeholder' : disabled ? 'disabled-control' : null;
      violations.push(entry);
    }
    if (lowest.length < 8 || value < lowest[lowest.length - 1].ratio) {
      lowest.push(entry);
      lowest.sort((a, b) => a.ratio - b.ratio);
      if (lowest.length > 8) lowest.pop();
    }
  }
  // Placeholders live on a pseudo-element, so the text scan above cannot see
  // them; they are a common source of "low contrast" claims.
  for (const el of document.querySelectorAll('input[placeholder], textarea[placeholder]')) {
    if (el.closest('.mp-statusbar, .sr-only, [aria-hidden="true"]')) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    const fg = parse(getComputedStyle(el, '::placeholder').color);
    if (!fg) continue;
    const bg = background(el);
    if (bg.sawGradient) { skippedGradient += 1; continue; }
    const value = ratio(blend(fg, bg.rgb), bg.rgb);
    const entry = {
      tag: el.tagName.toLowerCase(),
      cls: el.className && typeof el.className === 'string' ? el.className.split(/\\s+/).filter(Boolean).slice(0, 2).join('.') : '',
      text: el.getAttribute('placeholder') || '',
      kind: 'placeholder',
      color: 'rgb(' + fg.rgb.join(', ') + ')',
      background: 'rgb(' + bg.rgb.join(', ') + ')',
      size: parseFloat(getComputedStyle(el).fontSize),
      ratio: Math.round(value * 100) / 100,
      threshold: 4.5,
    };
    checked += 1;
    placeholders.push(entry);
    if (value < 4.5) {
      entry.severity = 'blocking';
      violations.push(entry);
    }
    lowest.push(entry);
    lowest.sort((a, b) => a.ratio - b.ratio);
    if (lowest.length > 8) lowest.pop();
  }
  return { checked, violations, lowest, placeholders, skipped_gradient: skippedGradient };
})()`;

export async function measureContrast(session) {
  return session.evaluate(MEASURE_EXPRESSION);
}
