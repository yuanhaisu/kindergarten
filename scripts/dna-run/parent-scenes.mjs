// Simulator only. Callers provide an isolated test session and a local capture callback.
import assert from 'node:assert/strict';
const wait = ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function get(page,selector) {
  const el=await page.$(selector);
  assert.ok(el,selector);
  return el;
}

export async function checkBound(page,capture) {
  // Start at the simulated 40900 response. This helper never submits the form.
  assert.match(await (await get(page,'.alert-title')).text(),/已经绑定/);
  await get(page,'.switch-button');
  assert.ok(!await page.$('.submit-button'));
  await capture(['.alert-title','.alert-body','.alert-action']);
  await (await get(page,'.alert-action')).tap();
  await wait(1100);
  assert.ok(!await page.$('.alert-title'));
  await get(page,'.submit-button');
  assert.match(await (await get(page,'.field-count')).text(),/^0/);
}

export async function checkAlbumRecovery(page,state,respond,capture,buttonScope) {
  assert.match(buttonScope,/^\.data-v-[a-z0-9]+$/);
  assert.ok(['media-error','signature-refresh'].includes(state));
  await (await get(page,'.photo-tile')).tap();
  await wait(1100);
  const image=await get(page,'.viewer-image');
  await respond('error');
  await image.trigger('error',{errMsg:'mock photo error'});
  await wait(1550);
  await get(page,'.viewer-error-title');
  assert.ok(!await page.$('.viewer-actions'));
  assert.ok(!await page.$('.viewer-nav'));
  const selectors=['.viewer-title','.viewer-error-title','.viewer-count'];
  if (state==='media-error') await capture(selectors);
  await respond(state==='signature-refresh'?'refresh':'default');
  const buttons=await page.$$(buttonScope);
  let tapped=false;
  for (const component of buttons) {
    if (component.tagName!=='component') continue;
    const button=await component.$('.dna-button');
    if (button && (await button.text()).trim()==='刷新图片') {
      await button.tap();
      tapped=true;
      break;
    }
  }
  assert.ok(tapped,'刷新图片');
  await wait(1500);
  if (state==='signature-refresh') {
    assert.ok(!await page.$('.viewer-actions'));
    assert.ok(!await page.$('.viewer-image'));
    assert.match(await (await get(page,'.viewer-error-title')).text(),/正在刷新图片/);
    await capture(selectors);
    await wait(14000);
  }
  await get(page,'.viewer-image');
  await get(page,'.viewer-actions');
  assert.ok(!await page.$('.viewer-error-title'));
  await (await get(page,'.viewer-close')).tap();
  await wait(1100);
  assert.ok(!await page.$('.viewer'));
}
