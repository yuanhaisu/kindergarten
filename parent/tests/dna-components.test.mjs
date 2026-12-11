import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileScript, compileTemplate, parse } from '@vue/compiler-sfc';
import * as vue from 'vue';
import { renderToString } from '@vue/server-renderer';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dnaRoot = path.join(repoRoot, 'parent/src/dna');
const read = (name) => fs.readFileSync(path.join(dnaRoot, name), 'utf8');
const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
);
const buttonFile = path.join(dnaRoot, 'DnaButton.vue');
const { descriptor: buttonDescriptor } = parse(read('DnaButton.vue'), { filename: buttonFile });
const compiledButtonScript = compileScript(buttonDescriptor, { id: 'parent-dna-button-test' });
const buttonOptions = new Function(
  compiledButtonScript.content.replace('export default', 'return')
)();
const compiledButtonTemplateSource = compileTemplate({
  source: buttonDescriptor.template.content,
  filename: buttonFile,
  id: 'parent-dna-button-test',
  compilerOptions: { bindingMetadata: compiledButtonScript.bindings }
}).code;
const buttonTemplateBindings = { ...vueBindings };
const buttonTemplateImport = compiledButtonTemplateSource.match(/^import\s*\{([^}]*)\}\s*from\s+["']vue["']/m);
for (const specifier of buttonTemplateImport?.[1].split(',') || []) {
  const [imported, local] = specifier.trim().split(/\s+as\s+/);
  if (imported) buttonTemplateBindings[local || imported] = vueBindings[imported];
}
const compiledButtonTemplate = compiledButtonTemplateSource
  .replace(/^import\s+[\s\S]*?\s+from\s+["']vue["'];?\s*$/gm, '')
  .replace('export function render', 'return function render');
const renderButtonTemplate = new Function(
  ...Object.keys(buttonTemplateBindings),
  compiledButtonTemplate
)(...Object.values(buttonTemplateBindings));
const DnaButton = { ...buttonOptions, render: renderButtonTemplate };
const renderButton = async (props = {}) => {
  const app = vue.createSSRApp({ render: () => vue.h(DnaButton, props) });
  return renderToString(app);
};

const stateBlockFile = path.join(dnaRoot, 'DnaStateBlock.vue');
const { descriptor: stateBlockDescriptor } = parse(read('DnaStateBlock.vue'), { filename: stateBlockFile });
const compiledStateBlockScript = compileScript(stateBlockDescriptor, { id: 'parent-dna-state-block-test' });
const StateButtonStub = {
  props: ['size'],
  emits: ['click'],
  render() { return vue.h('button', { 'data-size': this.size }, this.$slots.default?.()); }
};
const stateBlockOptions = new Function(
  'computed',
  'DnaButton',
  compiledStateBlockScript.content
    .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, '')
    .replace('export default', 'return')
)(vue.computed, StateButtonStub);
const compiledStateBlockTemplateSource = compileTemplate({
  source: stateBlockDescriptor.template.content,
  filename: stateBlockFile,
  id: 'parent-dna-state-block-test',
  compilerOptions: {
    bindingMetadata: compiledStateBlockScript.bindings,
    isCustomElement: (tag) => tag === 'image'
  }
}).code;
const stateBlockTemplateBindings = { ...vueBindings };
const stateBlockTemplateImport = compiledStateBlockTemplateSource.match(/^import\s*\{([^}]*)\}\s+from\s+["']vue["']/m);
for (const specifier of stateBlockTemplateImport?.[1]?.split(',') || []) {
  const [imported, local] = specifier.trim().split(/\s+as\s+/);
  if (imported) stateBlockTemplateBindings[local || imported] = vueBindings[imported];
}
const compiledStateBlockTemplate = compiledStateBlockTemplateSource
  .replace(/^import\s+[\s\S]*?\s+from\s+["']vue["'];?\s*$/gm, '')
  .replace('export function render', 'return function render');
const DnaStateBlock = {
  ...stateBlockOptions,
  render: new Function(...Object.keys(stateBlockTemplateBindings), compiledStateBlockTemplate)(...Object.values(stateBlockTemplateBindings))
};
const renderStateBlock = async (props = {}) => {
  const app = vue.createSSRApp({ render: () => vue.h(DnaStateBlock, props) });
  return renderToString(app);
};

test('parent-private DNA components exist and stay out of shared-ui', () => {
  for (const name of ['DnaPage.vue', 'DnaCard.vue', 'DnaButton.vue', 'DnaStateBlock.vue']) {
    assert.ok(fs.existsSync(path.join(dnaRoot, name)), `missing ${name}`);
  }
  assert.equal(fs.existsSync(path.join(repoRoot, 'shared-ui/DnaPage.vue')), false);
  assert.equal(fs.existsSync(path.join(repoRoot, 'parent/src/components/DnaPage.vue')), false);
});

test('DnaPage owns bone canvas, 40rpx gutter, hairline and bottom safe area', () => {
  const source = read('DnaPage.vue');
  assert.match(source, /\$color-identity-dna-bone/);
  assert.match(source, /40rpx/);
  assert.match(source, /\$color-identity-dna-hair-soft/);
  assert.match(source, /env\(safe-area-inset-bottom\)/);
  assert.match(source, /slot name="bottom"/);
});

test('DNA surfaces avoid legacy gradients and card shadows', () => {
  const card = read('DnaCard.vue');
  const button = read('DnaButton.vue');
  assert.match(card, /\$border-radius-dna-card/);
  assert.match(card, /\$color-identity-dna-hair\b/);
  assert.doesNotMatch(card, /box-shadow\s*:/);
  assert.doesNotMatch(button, /\$gradient-brand|box-shadow\s*:/);
  assert.match(button, /\$color-identity-dna-pine/);
});

test('DnaButton pill radius is opt-in and login selects it', async () => {
  const defaultHtml = await renderButton();
  assert.match(defaultHtml, /class="dna-button is-primary is-md is-block"/);
  assert.doesNotMatch(defaultHtml, /aria-label=/);
  assert.doesNotMatch(defaultHtml, /\bis-pill\b/);

  const pillHtml = await renderButton({ pill: true });
  assert.match(pillHtml, /class="[^"]*\bis-pill\b[^"]*"/);
  assert.match(read('DnaButton.vue'), /\.dna-button\.is-pill\s*\{[^}]*border-radius:\s*\$border-radius-full/);

  const loginSource = fs.readFileSync(path.join(repoRoot, 'parent/src/pages/auth/login.vue'), 'utf8');
  assert.match(loginSource, /<DnaButton\b[^>]*\bpill\b[^>]*>/);
});

test('DnaButton forwards accessibility attributes to the native button', async () => {
  assert.match(read('DnaButton.vue'), /:aria-label="ariaLabel"/);
  assert.match(read('DnaButton.vue'), /:aria-haspopup="ariaHaspopup"/);
  assert.match(read('DnaButton.vue'), /:aria-expanded="ariaExpanded"/);
  const html = await renderButton({
    'aria-label': '关闭',
    'aria-haspopup': 'dialog',
    'aria-expanded': 'false'
  });
  assert.match(html, /aria-label="关闭"/);
  assert.match(html, /aria-haspopup="dialog"/);
  assert.match(html, /aria-expanded="false"/);
});

test('DnaStateBlock 操作按钮可切换为 88rpx，默认保持既有紧凑尺寸', async () => {
  const defaultHtml = await renderStateBlock({ state: 'error', actionText: '重试' });
  assert.match(defaultHtml, /data-size="sm"/);

  const accessibleHtml = await renderStateBlock({ state: 'error', actionText: '重试', actionSize: 'md' });
  assert.match(accessibleHtml, /data-size="md"/);
  assert.doesNotMatch(accessibleHtml, /data-size="sm"/);

  const buttonMd = read('DnaButton.vue').match(/\.dna-button\.is-md\s*\{([\s\S]*?)\}/)?.[1] || '';
  assert.match(buttonMd, /height:\s*88rpx/);
});

test('DnaStateBlock uses static PNG state assets and ordered states', () => {
  const source = read('DnaStateBlock.vue');
  assert.match(source, /state-loading\.png/);
  assert.match(source, /state-error\.png/);
  assert.match(source, /state-empty\.png/);
  assert.doesNotMatch(source, /<svg\b|@keyframes|animation\s*:/);
  assert.match(source, /v-if="state === 'loading'"/);
  assert.match(source, /v-else-if="state === 'error'"/);
});
