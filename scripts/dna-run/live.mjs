import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { root, dimensions, hash } from './core.mjs';

const require = createRequire(import.meta.url);
const wait = ms => new Promise(resolve => setTimeout(resolve,ms));
const ports = {parent:9460, teacher:9432};

// WeChat returns null for the border-radius shorthand. Preserve each computed
// corner and reject mixed radii until the evidence format can express them.
export async function measuredStyle(element) {
  const keys = ['color', 'background-color', 'background-image', 'box-shadow', 'font-size',
    'border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius'];
  const values = await Promise.all(keys.map(key => element.style(key)));
  const computed = {};
  for (const [i, value] of values.entries()) {
    if (typeof value !== 'string' || !value.trim()) throw Error('缺少计算样式 ' + keys[i]);
    computed[keys[i].replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = value;
  }
  if (new Set(values.slice(-4)).size !== 1) throw Error('四角半径不一致，不能合并为单值');
  computed.borderRadius = computed.borderTopLeftRadius;
  return computed;
}

export async function screenshot(mp, pause = wait) {
  for (let i = 0; ; i++) {
    try {
      const png = Buffer.from(await mp.screenshot(), 'base64');
      dimensions(png);
      return png;
    } catch (e) {
      if (i >= 3 || !/timeout waiting for automator response/i.test(e.message)) throw e;
      await pause(1500 * (i+1));
    }
  }
}

async function retryRead(label, read) {
  for (let i=0; ; i++) {
    try { return await read(); }
    catch (e) {
      if (i >= 2 || !/timeout waiting for automator response/i.test(e.message)) {
        throw Error(label + ' ' + e.message);
      }
      await wait(1500);
    }
  }
}

async function login(mp, app) {
  // Only the status leaves the simulator. Never persist credentials or response bodies.
  return mp.evaluate(app => new Promise(resolve => {
    const token = wx.getStorageSync(app + '_token');
    if (!token) return resolve('未登录');
    const url = 'https://test-api.nurtureplanet.cn/api/v1/' +
      (app === 'teacher' ? 'teacher/class/info' : 'parent/students');
    wx.request({url, method:'GET', timeout:8000,
      header:{platform:'mp-weixin', terminal_from:app, Authorization:'Bearer '+token},
      success:r => resolve(r.statusCode === 200 && r.data.code === 0 ? 'ok' : 'HTTP '+r.statusCode+' / '+r.data.code),
      fail:() => resolve('测试服务器请求失败，请检查网络和域名')
    });
  }),app);
}

export async function checkLogin(mp, app, refresh, pause = wait) {
  let status = await retryRead('登录检查', () => login(mp, app));
  // Let the app's normal session handling refresh an expired access token once.
  if (refresh && status.startsWith('HTTP 401 ')) {
    await mp.callWxMethod('reLaunch',{url:'/pages/index/index'});
    await pause(7500);
    status = await retryRead('登录刷新检查', () => login(mp, app));
  }
  if (status !== 'ok') throw Error('登录预检失败 ' + status);
}

export async function connect(session, refresh = false) {
  const {app, appid} = session;
  const config = readFileSync(path.join(root, app, 'dist/build/mp-weixin/config/env.js'), 'utf8');
  if (!config.includes('https://test-api.nurtureplanet.cn/api/v1') || config.includes('xxx.com')) {
    throw Error(app + ' 未使用测试环境，不能连接验收。请运行 node scripts/dna-run/test-build.mjs ' + app);
  }
  const auto = require(require.resolve('miniprogram-automator', {paths:[
    path.join(root,'_verify/dna-tools'), path.join(root,'_verify/accept-325-326'), root
  ]}));
  const mp = await auto.connect({wsEndpoint:'ws://127.0.0.1:'+ports[app]});
  try {
    const id = await retryRead('AppID', () => mp.evaluate(() => wx.getAccountInfoSync().miniProgram.appId));
    if (id !== appid) throw Error('端口与项目 AppID 不符');
    const info = await retryRead('屏幕尺寸', () => mp.systemInfo());
    if (info.screenWidth !== 390 || info.screenHeight !== 844) throw Error('请切换到 iPhone 12/13 (Pro)');
    await screenshot(mp);
    await checkLogin(mp, app, refresh);
    return {mp, model:info.model};
  } catch (e) {
    await mp.disconnect();
    throw e;
  }
}

async function find(page, selector) {
  for (let i=0;i<12;i++) {
    const el = await page.$(selector);
    if (el) return el;
    await wait(400);
  }
  throw Error('未进入预期状态 ' + selector);
}

export async function capture(client, item, session) {
  const {mp, model} = client;
  const meta = {app:item.app, slug:item.slug, url:item.route, model, errors:0, exceptions:0,
    source:session.source, session:session.session, design:item.design};
  const onError = () => meta.exceptions++;
  const onLog = event => { if (event.type === 'error') meta.errors++; };
  mp.on('exception',onError);
  mp.on('console',onLog);
  try {
    const detail = item.key === 'teacher:07';
    const entryRoute = detail ? 'pages/growth/index' : item.route;
    await mp.callWxMethod('reLaunch',{url:'/'+entryRoute});
    await wait(3200);
    let page = await mp.currentPage();
    if (detail) {
      if (page.path !== entryRoute) throw Error('成长列表路由不符');
      await find(page,'.record-card');
      const cards = await page.$$('.record-card');
      let selected;
      for (const card of cards) {
        if (await card.$('.media-img')) { selected = card; break; }
      }
      if (!selected) throw Error('未找到带照片的成长记录');
      await selected.tap();
      await wait(2800);
      page = await mp.currentPage();
    }
    if (page.path !== item.route) throw Error('路由不符 ' + page.path);
    const preview = item.key === 'teacher:03a';
    const templates = item.key === 'teacher:03b';
    if (templates) await (await find(page,'.cell-tap')).tap();
    if (preview) {
      const entry = await find(page,'.publish-btn');
      if ((await entry.text()).trim() !== '预览通知') throw Error('未找到预览入口');
      await (await find(page,'.field-input')).input('【预览验收】共读安排');
      await wait(500);
      await (await find(page,'.field-textarea')).input('仅预览，不发布。');
      await wait(650);
      await entry.tap();
    }
    const marker = await find(page,item.marker);
    if (detail) await find(page,'.photo-open');
    if (preview && await marker.text() !== '【预览验收】共读安排') throw Error('预览内容不符');
    await wait(750);
    const png = await screenshot(mp);
    meta.actual = (await mp.currentPage()).path;
    if (detail) {
      await (await find(page,'.photo-open')).tap();
      await find(page,'.preview-img');
      await (await find(page,'.preview-close')).tap();
      await wait(650);
      if (await page.$('.preview-img')) throw Error('照片预览未关闭');
      await mp.callWxMethod('navigateBack',{delta:1});
      await wait(1100);
      if ((await mp.currentPage()).path !== entryRoute) throw Error('未返回成长列表');
      meta.photoRoundTrip = true;
    }
    if (preview || templates) {
      const back = await find(page,preview ? '.dialog-btn' : '.sheet-btn');
      if ((await back.text()).trim() !== (preview ? '返回修改' : '取消')) throw Error('取消入口不符');
      await back.tap();
      await wait(750);
      if (await page.$(item.marker)) throw Error('弹层未关闭');
    }
    return {png,meta:{...meta,...dimensions(png),sha256:hash(png),capturedAt:new Date().toISOString()}};
  } finally {
    mp.removeListener('exception',onError);
    mp.removeListener('console',onLog);
  }
}
