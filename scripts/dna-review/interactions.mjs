// Interaction probes for the five baseline pages.
// Each probe receives the harness session after a fresh navigate and returns
// behavioural checks only (DOM outcome, state link, navigation target).
// The probes never inspect source files or implementation details.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function makeCheck() {
  const checks = [];
  const check = (action, ok, detail = '') => {
    checks.push({ action, ok: Boolean(ok), detail: String(detail) });
  };
  return { checks, check };
}

async function text(session, selector) {
  return session.evaluate(
    `(() => { const el = document.querySelector(${JSON.stringify(selector)}); return el ? el.textContent.trim().replace(/\\s+/g, ' ') : null; })()`,
  );
}

async function visible(session, selector) {
  return session.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el || el.hidden) return false;
    const cs = getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden';
  })()`);
}

async function toast(session) {
  return (await text(session, '#demo-toast')) || '';
}

export const INTERACTIONS = {
  async '01-growth-create'(session) {
    const { checks, check } = makeCheck();
    await session.navigate('default');

    check('empty state', (await session.evaluate(`document.querySelector('.mp-app').dataset.state`)) === 'empty');
    check('publish disabled when empty', (await session.evaluate(`document.getElementById('publish').disabled`)) === true);
    check('note empty', (await session.evaluate(`document.getElementById('note').value`)) === '');

    await session.click('.prompt-chip');
    const note = await session.evaluate(`document.getElementById('note').value`);
    check('prompt chip fills note', note.length > 0, note);
    check(
      'prompt chip enables publish',
      (await session.evaluate(`document.getElementById('publish').disabled`)) === false,
    );

    await session.click('#add-photo');
    check('photo tile visible after add', (await visible(session, '#photo-tile')) === true);
    check('ai row visible after add', (await visible(session, '#ai-row')) === true);
    check('scope switches to individual', (await text(session, '#scope-value')) === '乐乐的家长 · 1 位');

    await session.click('#scope-link');
    check('scope toggles back to class', (await text(session, '#scope-value')) === '小一班 · 28 位家长');
    await session.click('#scope-link');

    await session.click('#publish');
    check('publish moves to published', (await session.evaluate(`document.querySelector('.mp-app').dataset.state`)) === 'published');
    check('success strip visible', (await visible(session, '#success-strip')) === true);
    check('publish button hidden', (await visible(session, '#publish')) === false);
    check('view record visible', (await visible(session, '#view-record')) === true);
    check('published hint', (await text(session, '#dock-hint')) === '已发布 · 刚刚');

    await session.click('#write-another');
    check('write another resets state', (await session.evaluate(`document.querySelector('.mp-app').dataset.state`)) === 'empty');
    check('write another clears note', (await session.evaluate(`document.getElementById('note').value`)) === '');
    check('write another hides photo', (await visible(session, '#photo-tile')) === false);
    check('write another disables publish', (await session.evaluate(`document.getElementById('publish').disabled`)) === true);

    await session.navigate('ready');
    check('?state=ready applied', (await session.evaluate(`document.querySelector('.mp-app').dataset.state`)) === 'ready');
    check('?state=ready publish enabled', (await session.evaluate(`document.getElementById('publish').disabled`)) === false);
    await session.navigate('published');
    check('?state=published applied', (await session.evaluate(`document.querySelector('.mp-app').dataset.state`)) === 'published');
    check('?state=published strip visible', (await visible(session, '#success-strip')) === true);

    await session.navigate('default');
    await session.click('.back');
    check('back toast', (await toast(session)) === '返回上一页（原型不跳转）');
    return checks;
  },

  async '02-home-feed'(session) {
    const { checks, check } = makeCheck();
    await session.navigate('default');

    check('page title', (await text(session, '.page-title')) === '早上好，王老师');
    check('three feed posts', (await session.evaluate(`document.querySelectorAll('.post').length`)) === 3);
    check('today card stats', (await session.evaluate(`document.querySelectorAll('.today-stat').length`)) === 2);

    await session.click('.feed-filter .chip:last-child');
    check(
      'week filter selected',
      (await session.evaluate(`document.querySelector('.feed-filter .chip:last-child').getAttribute('aria-selected')`)) === 'true',
    );
    check('week filter toast', (await toast(session)) === '本周作品（原型未展开）');
    await session.click('.feed-filter .chip:first-child');
    check(
      'today filter reselected',
      (await session.evaluate(`document.querySelector('.feed-filter .chip:first-child').getAttribute('aria-selected')`)) === 'true',
    );

    await session.click('.post');
    check('post toast', (await toast(session)) === '打开这条记录（原型不跳转）');
    await session.click('.quick');
    check('quick action toast', (await toast(session)) === '发通知（原型未展开）');
    await session.click('.mp-nav a[data-nav="班级"]');
    check('nav toast', (await toast(session)) === '班级（原型未展开）');

    const before = session.fileUrl;
    await session.click('#record-fab');
    await sleep(300);
    const href = await session.evaluate('location.href');
    check('record fab opens 01', href.includes('/01-growth-create/index.html'), href);
    check('fab target differs from home', href !== before);
    return checks;
  },

  async '03-notice-create'(session) {
    const { checks, check } = makeCheck();
    await session.navigate('default');

    check('empty state', (await session.evaluate(`document.querySelector('.mp-app').dataset.state`)) === 'empty');
    check('publish disabled when empty', (await session.evaluate(`document.getElementById('publish').disabled`)) === true);

    await session.click('[data-tpl="0"]');
    check('template fills title', (await session.evaluate(`document.getElementById('title').value`)).length > 0);
    check('template moves to ready', (await session.evaluate(`document.querySelector('.mp-app').dataset.state`)) === 'ready');
    check('publish enabled after template', (await session.evaluate(`document.getElementById('publish').disabled`)) === false);

    await session.click('#publish');
    check('publish moves to published', (await session.evaluate(`document.querySelector('.mp-app').dataset.state`)) === 'published');
    check('success strip visible', (await visible(session, '#success-strip')) === true);
    check('publish hidden after publish', (await visible(session, '#publish')) === false);

    await session.navigate('ready');
    check('?state=ready applied', (await session.evaluate(`document.querySelector('.mp-app').dataset.state`)) === 'ready');
    await session.navigate('published');
    check('?state=published applied', (await session.evaluate(`document.querySelector('.mp-app').dataset.state`)) === 'published');
    return checks;
  },

  async '04-checkin'(session) {
    const { checks, check } = makeCheck();
    await session.navigate('default');

    check('default unchecked count', (await session.evaluate(`document.querySelectorAll('.child-cell.is-unchecked').length`)) === 8);
    check('submit disabled initially', (await session.evaluate(`document.getElementById('submit').disabled`)) === true);
    check('roster size', (await session.evaluate(`document.querySelectorAll('.child-cell').length`)) === 28);

    await session.click('#mark-all');
    check(
      'mark all fills pending only',
      (await session.evaluate(`document.querySelectorAll('.child-cell.is-unchecked').length`)) === 0,
    );
    check(
      'mark all keeps abnormal children',
      (await session.evaluate(`document.querySelectorAll('.child-cell.is-abnormal').length`)) === 2,
    );
    check('submit enabled after mark all', (await session.evaluate(`document.getElementById('submit').disabled`)) === false);

    await session.click('#submit');
    check('submit shows success strip', (await visible(session, '#success-strip')) === true);
    check('submit hides submit button', (await visible(session, '#submit')) === false);
    check('submit shows dock actions', (await visible(session, '#dock-actions')) === true);

    await session.click('#again');
    check('again resets roster', (await session.evaluate(`document.querySelectorAll('.child-cell.is-unchecked').length`)) === 28);
    check('again shows submit', (await visible(session, '#submit')) === true);
    check('again hides success', (await visible(session, '#success-strip')) === false);

    await session.navigate('exceptions');
    check('?state=exceptions applied', (await session.evaluate(`document.querySelector('.mp-app').dataset.state`)) === 'exceptions');
    check('exceptions has two abnormal', (await session.evaluate(`document.querySelectorAll('.child-cell.is-abnormal').length`)) === 2);
    await session.navigate('submitted');
    check('?state=submitted applied', (await session.evaluate(`document.querySelector('.mp-app').dataset.state`)) === 'submitted');
    check('submitted shows success', (await visible(session, '#success-strip')) === true);
    return checks;
  },

  async '05-pickup'(session) {
    const { checks, check } = makeCheck();
    await session.navigate('scan');

    check('scan state', (await session.evaluate(`document.querySelector('.mp-app').dataset.state`)) === 'scan');
    check('result hidden on scan', (await visible(session, '#result-panel')) === false);
    check('scan CTA visible', (await visible(session, '#scan-btn')) === true);

    await session.click('#scan-btn');
    check('scan moves to verified', (await session.evaluate(`document.querySelector('.mp-app').dataset.state`)) === 'verified');
    check('result visible on verified', (await visible(session, '#result-panel')) === true);
    check('confirm dock visible', (await visible(session, '#dock-confirm')) === true);

    await session.click('#dock-confirm');
    check('confirm moves to confirmed', (await session.evaluate(`document.querySelector('.mp-app').dataset.state`)) === 'confirmed');
    check('success strip visible', (await visible(session, '#success-strip')) === true);
    check('records dock visible', (await visible(session, '#dock-records')) === true);

    await session.click('#next-one');
    check('next returns to scan', (await session.evaluate(`document.querySelector('.mp-app').dataset.state`)) === 'scan');
    check('success strip hidden after next', (await visible(session, '#success-strip')) === false);

    await session.navigate('unauthorized');
    check('unauthorized state', (await session.evaluate(`document.querySelector('.mp-app').dataset.state`)) === 'unauthorized');
    check('warn panel visible', (await visible(session, '#warn-panel')) === true);
    check('unauthorized dock visible', (await visible(session, '#dock-unauth')) === true);
    await session.click('#dock-call');
    check('call toast', (await toast(session)) === '联系家长（原型不发起通话）');
    await session.click('#dock-cancel');
    check('cancel toast', (await toast(session)) === '已取消核验（原型不返回扫码）');
    return checks;
  },
};
