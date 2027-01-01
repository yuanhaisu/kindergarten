// PR-only evidence. Never import this module from design-sync.mjs or the release gates.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BATCH, depsSha, sha256File, unboundModules } from './design-sync.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const record = path.join(root, 'docs/design/history/teacher-dmp-review-1229.json');
const historicalLockDigest = '37e7f7df2dfea25b4532899e0a5800f35fb92719c6eaf00b529ab704c9df1ec7';
const calendarPage = 'teacher/21-doctor-calendar';
const calendarLockRevision = path.join(root, 'docs/design/history/a12-1217/revisions-0101-doctor-calendar.json');
const calendarLockRevisionDigest = '9a116a7da545f05c814b97fa1e6aef9171fc41a4d0c09cf8cbd58cd63b6ea344';
const reviewDigest = 'e975d704c7828a7210cdb6f1ceca9df6437b7016449fd236b9386aefe9bfc04e';
const supplementFile = path.join(root, 'docs/design/history/teacher-dmp-review-supplement-1230.json');
const supplementDigest = '54e455fed6703af045bc2599b88a4f2a6172a42a92024174a58c3441e33c8cec';
const shareReviewFile = path.join(root, 'docs/design/history/teacher-dmp-share-review-1230.json');
const shareReviewDigest = '70bd799befa32da9f1a8f9cbe568cb5e8cec8663e4652c34303b465457846dde';
const upgradeFile = path.join(root, 'docs/design/history/teacher-dmp-upgrade-review-1230.json');
const upgradeDigest = 'f14b2955ddaa4f925f9dd4f649a567804e6f596b8fba369d539c9bc2acb5d2b1';
const upgradeFiles = ['cli', 'compiled-upgrade', 'issuance', 'rollback'].map(name => 'scripts/dedicated-miniapps/' + name + '.mjs');
const upgradeTest = 'scripts/dedicated-miniapps/issuance.test.mjs';
const previewFile = path.join(root, 'docs/design/history/teacher-dmp-preview-review-1231.json');
const previewDigest = '1af9bdb50b75c5017dcbcdef03ccdd1f55986a9ab8ed05c5cc93d58518211707';
const previewGuards = ['page-guard', 'page-session'].map(name => 'scripts/dedicated-miniapps/' + name + '.mjs');
const previewFiles = ['DmpImagePreview.vue', 'page-guard.test.mjs', 'page-session.test.mjs'].map(name => 'scripts/dedicated-miniapps/' + name);
const previewPages = ['teacher/10-tasks-detail', 'teacher/23-notice-index'];
const consentFile = path.join(root, 'docs/design/history/teacher-dmp-consent-review-1231.json');
const consentDigest = 'f02e7ab8bc398b01a7ec25e0fc53109f31768209202b6e6c49c387e347111058';
const consentPage = 'teacher/src/pages/auth/consent.vue';
const consentFiles = ['dedicated-consent-page.test.mjs', 'helpers/consent-page.mjs', 'shared-consent-page.test.mjs']
  .map(name => 'teacher/tests/' + name);
const noticeFile = path.join(root, 'docs/design/history/teacher-dmp-notice-review-1231.json');
const noticeDigest = '9eb6030035de53aea72136e8d2ab706d30c51793039e5ba29b27f96cae4b53b2';
const noticePage = 'teacher/23-notice-index';
const noticeSource = 'teacher/src/pages/notice/index.vue';
const noticeTest = 'teacher/tests/notice-lifecycle.test.mjs';
const noticeCreateFile = path.join(root, 'docs/design/history/teacher-dmp-notice-create-review-1231.json');
const noticeCreateDigest = '02a063530cc7a2cd22e4da1a7fe85a7fe1c9a9d83886e5edc4a267a41abb6897';
const noticeCreateCommit = '133068a2a0604c0d40155394032019903f5ece10';
const noticeCreateBaseline = 'cb72e9181a01338a7a38a5a2281adbcaf1fcf87a';
const noticeCreatePage = 'teacher/03-notice-create';
const noticeCreateSource = 'teacher/src/pages/notice/create.vue';
const noticeCreateTest = 'teacher/tests/dedicated-notice-return.test.mjs';
const noticePickerFile = path.join(root, 'docs/design/history/teacher-dmp-notice-picker-review-0101.json');
const noticePickerDigest = 'ec2e6fee6ead95211647e071bfe98a230723f930bff81e9ec04cdb92c5f43c4f';
const noticePickerCommit = 'ba503c1431f95ca635fbc0115832af72edb9f065';
const noticePickerBaseline = '05b7f34a229bee3faae54a4ce34747b87d524911';
const noticePickerTest = 'teacher/tests/dedicated-notice-attachments.test.mjs';
const noticePickerSnapshotFiles = {
  before: 'docs/design/history/teacher-dmp-notice-create-return-1231.json',
  current: 'docs/design/history/teacher-dmp-notice-picker-0101.json',
};
const noticeTargetsFile = 'docs/design/history/teacher-dmp-notice-targets-review-0102.json';
const noticeTargetsDigest = '025051feac4dd2341e94fb806ab7fffe0eec9f2ba79e08c7ad72a7b3c385662d';
const noticeTargetsSnapshotFile = 'docs/design/history/teacher-dmp-notice-targets-0102.json';
const noticeTargetsTests = [noticePickerTest, noticeTest];
const sharePages = ['teacher/10-tasks-detail', 'teacher/10a-tasks-create'];
const shareFiles = ['teacher/src/utils/dedicatedShare.mjs', 'teacher/src/utils/task-share.mjs'];
const loginReviewFile = "docs/design/history/teacher-dmp-login-recovery-review-0101.json";
const loginReviewDigest = '55a10b16ed3ea682e44f110ca2fada8feb4b6a408bf56c86773a8bc67b588610';
const loginBaselineSnapshotDigest = '9a1d9da27cc027ec749241fc9bcf8c76b5804d0b9537c10f720e4682d32e4081';
const loginSnapshotFile = "docs/design/history/teacher-dmp-login-recovery-0101.json";
const loginPage = "teacher/02-login";
const loginSource = "teacher/src/pages/auth/login.vue";
const loginAppSource = "teacher/src/App.vue";
const loginSupport = ["teacher/src/utils/dedicatedGate.mjs","teacher/src/utils/login.js"];
const loginTests = [
  'teacher/tests/dedicated-invite-conflict.test.mjs',
  'teacher/tests/dedicated-root.test.mjs',
  'teacher/tests/dedicated-shared.test.mjs',
];

// Only the three WeChat commands and the two direct compiler dependencies
// changed here. Unrelated scripts or package updates need no page re-review.
function compilerInputs(expected) {
  const read = file => JSON.parse(fs.readFileSync(path.join(root, 'teacher', file), 'utf8'));
  const manifest = read('package.json');
  const lock = read('package-lock.json').packages;
  const select = (names, get) => Object.fromEntries(keys(names).map(name => [name, get(name)]));
  return {
    guard: fingerprint('scripts/check-wechat-async.mjs'),
    commands: select(expected.commands, name => manifest.scripts[name]),
    declared: select(expected.babel, name => manifest.devDependencies[name]),
    locked: select(expected.babel, name => lock[''].devDependencies[name]),
    resolved: select(expected.babel, name => lock['node_modules/' + name]?.version),
  };
}

function verifySupplement({ supplement, compiler, review, supplementDigest: digest }) {
  assert.equal(digest, supplementDigest, '补充复核记录已改变');
  assert.equal(supplement.status, 'candidate');
  assert.equal(supplement.reviewDigest, reviewDigest);
  const { guard, commands, babel } = supplement.compiler;
  assert.equal(compiler.guard, guard, '微信编译检查已变化');
  assert.deepEqual(compiler.commands, commands, '微信构建命令已变化');
  for (const source of ['declared', 'locked', 'resolved']) {
    assert.deepEqual(compiler[source], babel, '微信编译依赖已变化 ' + source);
  }
  for (const [key, tests] of Object.entries(supplement.pages)) {
    assert.ok(Object.hasOwn(review.pages, key), key);
    assert.ok(tests.length > 0 && new Set(tests).size === tests.length, key);
    for (const test of tests) {
      assert.notEqual(test, review.pages[key].evidence, key);
      checkTestFile(test);
    }
  }
}

function verifyShareReview({ shareReview, shareReviewDigest: digest, review, shareConsumers }) {
  assert.equal(digest, shareReviewDigest, '任务转发复核记录已改变');
  assert.equal(shareReview.status, 'candidate', '任务转发复核仍是候选');
  assert.equal(shareReview.reviewDigest, reviewDigest, '任务转发复核的逐页记录摘要不符');
  assert.equal(shareReview.supplementDigest, supplementDigest, '任务转发复核的补充记录摘要不符');
  assert.match(shareReview.sourceCommit, /^[a-f0-9]{40}$/);
  assert.match(shareReview.baselineCommit, /^[a-f0-9]{40}$/);
  assert.deepEqual(keys(shareReview.pages), sharePages, '任务转发复核页面范围有变化');
  assert.deepEqual(keys(shareReview.support), shareFiles, '任务转发复核依赖范围有变化');
  assert.deepEqual(keys(shareConsumers), shareFiles, '任务转发依赖清单有变化');

  const expectedSupport = { ...review.support };
  for (const [file, row] of Object.entries(shareReview.support)) {
    assert.equal(row.before, review.support[file], `${file} 上次候选指纹不符`);
    assert.notEqual(row.current, row.before, `${file} 缺少本次指纹变化`);
    assert.deepEqual([...shareConsumers[file]].sort(), sharePages, `${file} 依赖页面范围有变化`);
    expectedSupport[file] = row.current;
  }

  for (const [key, row] of Object.entries(shareReview.pages)) {
    assert.ok(Object.hasOwn(review.pages, key), `${key} 缺少上次逐页复核`);
    assert.equal(row.source, review.pages[key].source, `${key} 页面来源不符`);
    assert.deepEqual(row.before, review.pages[key].current, `${key} 上次候选指纹不符`);
    assert.notDeepEqual(row.current, row.before, `${key} 缺少本次指纹变化`);
    assert.ok(row.reason?.trim(), key);
    assert.ok(Array.isArray(row.evidence) && row.evidence.length > 0 &&
      new Set(row.evidence).size === row.evidence.length, `${key} 缺少转发回归用例或有重复`);
    for (const test of row.evidence) checkTestFile(test);
  }
  return expectedSupport;
}

// Apply only the reviewed issuance-tool changes. The compiler and page fingerprints stay pinned.
function verifyUpgradeReview(data, expectedSupport) {
  const { upgradeReview: row, review } = data;
  assert.equal(data.upgradeDigest, upgradeDigest, '升级复核记录已改变');
  assert.equal(row.status, 'candidate', '升级复核仍是候选');
  assert.equal(row.reviewDigest, reviewDigest, '升级复核的逐页记录摘要不符');
  assert.equal(row.shareReviewDigest, shareReviewDigest, '升级复核的转发记录摘要不符');
  assert.equal(row.test.file, upgradeTest, '发行回归用例路径不符');
  assert.equal(row.test.sha256, data.upgradeTestDigest, '发行回归用例已改变');
  assert.deepEqual(keys(row.support), upgradeFiles, '发行工具范围有变化');
  for (const [file, change] of Object.entries(row.support)) {
    assert.equal(change.before, review.support[file], `${file} 上次候选指纹不符`);
    assert.equal(change.before, expectedSupport[file], `${file} 与其他复核重复`);
    assert.notEqual(change.current, change.before, `${file} 缺少本次指纹变化`);
    assert.ok(change.reason?.trim(), file);
    expectedSupport[file] = change.current;
  }
}

// These two build-time helpers apply to dedicated packages only. Keep the shared
// page hashes and the old review intact, and pin the injected UI separately.
function verifyPreviewReview(data, expectedSupport) {
  const { previewReview: row, review } = data;
  assert.equal(data.previewDigest, previewDigest, '图片复核记录已改变');
  assert.equal(row.status, 'candidate', '图片复核仍是候选');
  assert.equal(row.upgradeDigest, upgradeDigest, '发行复核摘要不符');
  assert.deepEqual(keys(row.pages), previewPages, '图片涉及的老师端页面有变化');
  for (const key of previewPages) assert.ok(Object.hasOwn(review.pages, key) && row.pages[key]?.trim(), key);
  assert.deepEqual(keys(row.inputs), previewFiles, '图片预览输入范围有变化');
  assert.deepEqual(data.previewInputs, row.inputs, '图片预览输入有变化');
  assert.deepEqual(keys(row.support), previewGuards, '页面保护范围有变化');
  for (const [file, change] of Object.entries(row.support)) {
    assert.equal(change.before, review.support[file], file + ' 原页面保护指纹不符');
    assert.equal(change.before, expectedSupport[file], file + ' 与先前复核重叠');
    assert.notEqual(change.current, change.before, file + ' 页面保护未变化');
    assert.ok(change.reason?.trim(), file);
    expectedSupport[file] = change.current;
  }
}

// Consent is excluded from the regular gallery and already tracked in support.
function verifyConsentReview(data, expectedSupport) {
  const { consentReview: row, review } = data;
  assert.equal(data.consentDigest, consentDigest, '协议页复核记录已改变');
  assert.equal(row.status, 'candidate', '协议页复核仍是候选');
  assert.equal(row.previewDigest, previewDigest, '图片复核摘要不符');
  assert.deepEqual(keys(row.inputs), consentFiles, '协议页测试输入范围有变化');
  assert.deepEqual(data.consentInputs, row.inputs, '协议页测试输入有变化');
  assert.deepEqual(keys(row.support), [consentPage], '协议页依赖范围有变化');
  const change = row.support[consentPage];
  assert.equal(change.before, review.support[consentPage], '原协议页指纹不符');
  assert.equal(change.before, expectedSupport[consentPage], '协议页与先前复核重叠');
  assert.notEqual(change.current, change.before, '协议页缺少本次指纹变化');
  assert.ok(change.reason?.trim(), consentPage);
  expectedSupport[consentPage] = change.current;
}

function verifyNoticeReview(data, historicalInputs) {
  const { noticeReview: row, review } = data;
  assert.equal(data.noticeDigest, noticeDigest, '通知详情复核记录已改变');
  assert.ok(row, '缺少通知详情复核记录');
  assert.equal(row.status, 'candidate', '通知详情复核仍是候选');
  assert.equal(row.sourceCommit, 'dae01d5ae862e1420320ad9920f262b90342a7b9', '通知详情修复提交不符');
  assert.equal(row.baselineCommit, '272acf9f0abe5ad8321f9fc9edaaa344cdfb0fb0', '通知详情基线提交不符');
  assert.equal(row.reviewDigest, reviewDigest, '通知详情逐页复核摘要不符');
  assert.equal(row.previewDigest, previewDigest, '通知详情图片复核摘要不符');
  assert.equal(row.consentDigest, consentDigest, '通知详情前序复核摘要不符');
  assert.deepEqual(keys(row.pages), [noticePage], '通知详情复核页面范围有变化');
  assert.ok(Object.hasOwn(review.pages, noticePage), '缺少通知详情的上次逐页复核');
  const change = row.pages[noticePage];
  assert.equal(change.source, noticeSource, '通知详情页面来源不符');
  assert.equal(change.source, review.pages[noticePage].source, '通知详情与上次页面来源不符');
  assert.deepEqual(change.before, review.pages[noticePage].current, '通知详情上次候选指纹不符');
  assert.notEqual(change.current.sha256, change.before.sha256, '通知详情缺少本次源码变化');
  assert.notEqual(change.current.depsSha, change.before.depsSha, '通知详情缺少本次依赖指纹变化');
  assert.ok(Array.isArray(change.modules) && change.modules.length > 0, '缺少通知详情额外依赖清单');
  assert.deepEqual(data.noticeModules, change.modules, '通知详情额外依赖清单有变化');
  for (const file of change.modules) assert.ok(Object.hasOwn(review.support, file), `通知详情额外依赖尚未复核 ${file}`);
  assert.ok(change.reason?.trim(), noticePage);
  assert.deepEqual(keys(row.inputs), [noticeTest], '通知详情测试输入范围有变化');
  assert.deepEqual(historicalInputs, row.inputs, '通知详情测试输入有变化');
  return change.current;
}

function verifyNoticeCreateReview(data) {
  const { noticeCreateReview: row, review } = data;
  assert.equal(data.noticeCreateDigest, noticeCreateDigest, '通知新建复核记录已改变');
  assert.ok(row, '缺少通知新建复核记录');
  assert.equal(row.status, 'candidate', '通知新建复核仍是候选');
  assert.equal(row.sourceCommit, noticeCreateCommit, '通知新建修复提交不符');
  assert.equal(row.baselineCommit, noticeCreateBaseline, '通知新建基线提交不符');
  assert.equal(row.reviewDigest, reviewDigest, '通知新建逐页复核摘要不符');
  assert.equal(row.noticeDigest, noticeDigest, '通知新建前序通知详情复核摘要不符');
  assert.deepEqual(keys(row.pages), [noticeCreatePage], '通知新建复核页面范围有变化');
  assert.ok(Object.hasOwn(review.pages, noticeCreatePage), '缺少通知新建的上次逐页复核');
  const change = row.pages[noticeCreatePage];
  assert.equal(change.source, noticeCreateSource, '通知新建页面来源不符');
  assert.equal(change.source, review.pages[noticeCreatePage].source, '通知新建与上次页面来源不符');
  assert.deepEqual(change.before, review.pages[noticeCreatePage].current, '通知新建上次候选指纹不符');
  assert.notEqual(change.current.sha256, change.before.sha256, '通知新建缺少本次源码变化');
  assert.notEqual(change.current.depsSha, change.before.depsSha, '通知新建缺少本次依赖指纹变化');
  assert.ok(Array.isArray(change.modules) && change.modules.length, '缺少通知新建额外依赖清单');
  assert.deepEqual(data.noticeCreateModules, change.modules, '通知新建额外依赖清单有变化');
  for (const file of change.modules) {
    assert.ok(Object.hasOwn(review.support, file), `通知新建额外依赖尚未复核 ${file}`);
  }
  assert.ok(change.reason?.trim(), noticeCreatePage);
  assert.deepEqual(keys(row.inputs), [noticeCreateTest], '通知新建测试输入范围有变化');
  assert.deepEqual(data.noticeCreateInputs, row.inputs, '通知新建测试输入有变化');
  return change.current;
}

function verifyNoticePickerReview(data, previous, history) {
  const { noticePickerReview: row } = data;
  assert.equal(data.noticePickerDigest, noticePickerDigest, '通知选图复核记录已改变');
  assert.ok(row, '缺少通知选图复核记录');
  assert.equal(row.status, 'candidate', '通知选图复核仍是候选');
  assert.equal(row.sourceCommit, noticePickerCommit, '通知选图修复提交不符');
  assert.equal(row.baselineCommit, noticePickerBaseline, '通知选图基线提交不符');
  assert.equal(row.noticeCreateDigest, data.noticeCreateDigest, '通知选图前序通知新建复核摘要不符');
  assert.deepEqual(row.snapshots, data.noticePickerSnapshots, '通知选图对比快照有变化');
  assert.deepEqual(keys(row.pages), [noticeCreatePage], '通知选图复核页面范围有变化');
  const change = row.pages[noticeCreatePage];
  assert.equal(change.source, noticeCreateSource, '通知选图页面来源不符');
  assert.deepEqual(change.before, previous, '通知选图上次候选指纹不符');
  assert.notEqual(change.current.sha256, previous.sha256, '通知选图缺少本次源码变化');
  assert.notEqual(change.current.depsSha, previous.depsSha, '通知选图缺少本次依赖指纹变化');
  assert.deepEqual(change.modules, data.noticeCreateModules, '通知选图额外依赖清单有变化');
  assert.ok(change.reason?.trim(), noticeCreatePage);
  assert.deepEqual(keys(row.inputs), [noticePickerTest], '通知选图测试输入范围有变化');
  assert.deepEqual(history.pickerInputs, row.inputs, '通知选图测试输入有变化');
  assert.equal(row.lifecycleTest.file, noticeTest, '通知选图关联的通知生命周期测试路径不符');
  assert.equal(row.lifecycleTest.before, data.noticeReview.inputs[noticeTest], '通知选图关联的历史通知生命周期测试指纹不符');
  assert.notEqual(row.lifecycleTest.current, row.lifecycleTest.before, '通知选图关联的通知生命周期测试缺少页面桩');
  assert.equal(history.pickerLifecycleDigest, row.lifecycleTest.current, '通知选图关联的通知生命周期测试有变化');
  return change.current;
}

const sha256Text = text => createHash('sha256').update(text).digest('hex');

function restoreTest(contents, edits, file) {
  assert.ok(Array.isArray(edits) && edits.length > 0, `${file} 缺少测试还原差异`);
  const lines = contents.split('\n');
  const restored = [];
  let cursor = 0;
  let lastStart = -1;
  // Offsets are zero-based and measured against the normalized current file.
  for (const edit of edits) {
    assert.ok(edit && typeof edit === 'object', `${file} 测试还原差异格式不符`);
    assert.deepEqual(keys(edit), ['oldLines', 'remove', 'start'], `${file} 测试还原差异格式不符`);
    const { start, remove, oldLines } = edit;
    assert.ok(Number.isSafeInteger(start) && start > lastStart && start >= cursor && start <= lines.length
      && Number.isSafeInteger(remove) && remove >= 0 && remove <= lines.length - start,
    `${file} 测试还原差异范围无效`);
    assert.ok(Array.isArray(oldLines) && oldLines.every(line => typeof line === 'string' && !/[\r\n]/.test(line)),
      `${file} 测试还原差异原行无效`);
    assert.ok(remove || oldLines.length, `${file} 测试还原差异为空`);
    restored.push(...lines.slice(cursor, start), ...oldLines);
    cursor = start + remove;
    lastStart = start;
  }
  restored.push(...lines.slice(cursor));
  return restored.join('\n');
}

function verifyNoticeTestHistory(data) {
  const { noticeTargetsReview: row, noticeTargetsInputs: contents } = data;
  assert.equal(data.noticeTargetsDigest, noticeTargetsDigest, '通知接收范围复核记录已改变');
  assert.ok(row, '缺少通知接收范围复核记录');
  assert.deepEqual(keys(row.inputs), noticeTargetsTests, '通知接收范围测试输入范围有变化');
  assert.deepEqual(keys(contents), noticeTargetsTests, '通知接收范围测试输入范围有变化');
  const pickerTexts = {};
  for (const [file, input] of Object.entries(row.inputs)) {
    assert.ok(typeof contents[file] === 'string' && sha256Text(contents[file]) === input.current,
      `${file} 通知接收范围测试输入有变化`);
    assert.notEqual(input.current, input.before, `${file} 通知接收范围测试缺少本次变化`);
    const prior = restoreTest(contents[file], input.reverse, file);
    assert.equal(sha256Text(prior), input.before, `${file} 通知接收范围还原测试指纹不符`);
    pickerTexts[file] = prior;
  }
  // Recover the detail review's lifecycle input by removing the two reviewed editor-page stubs.
  const detailLifecycle = pickerTexts[noticeTest].replace(/^( +)const editorPage = \{ route: "pages\/notice\/create" \}\n\1globalThis\.getCurrentPages = \(\) => \[editorPage\]\n/gm, '');
  return {
    detailInputs: { [noticeTest]: sha256Text(detailLifecycle) },
    pickerInputs: { [noticePickerTest]: sha256Text(pickerTexts[noticePickerTest]) },
    pickerLifecycleDigest: sha256Text(pickerTexts[noticeTest]),
  };
}

function verifyLoginReview(data, expectedSupport) {
  const { loginReview: row, review } = data;
  assert.equal(data.loginReviewDigest, loginReviewDigest, '老师登录复核记录已改变');
  assert.ok(row, '缺少老师登录复核记录');
  assert.equal(row.status, 'candidate', '老师登录复核仍是候选');
  assert.equal(row.baselineCommit, '35f1cf02c24d85607a07eea0552d3091e64410b5', '老师登录基线提交不符');
  assert.equal(row.sourceCommit, '6adb84b36564d5bf2db2149d81aceb714301d58c', '老师登录修复提交不符');
  assert.equal(row.reviewDigest, data.reviewDigest, '老师登录前序复核摘要不符');
  assert.deepEqual(row.snapshots.priorCandidate, data.noticePickerSnapshots.current, '老师登录历史比较点已改变');
  assert.equal(row.snapshots.baselineSha256, loginBaselineSnapshotDigest, '老师登录基线比较摘要不符');
  assert.deepEqual(row.snapshots.current, data.loginSnapshot, '老师登录当前比较点已改变');

  assert.deepEqual(keys(row.pages), [loginPage], '老师登录复核页面范围有变化');
  const page = row.pages[loginPage];
  assert.equal(page.source, loginSource, '老师登录页面来源不符');
  assert.equal(page.source, review.pages[loginPage]?.source, '老师登录原页面来源不符');
  assert.deepEqual(page.before, review.pages[loginPage].current, '老师登录上次候选指纹不符');
  assert.notEqual(page.current.sha256, page.before.sha256, '老师登录缺少本次源码变化');
  assert.notEqual(page.current.depsSha, page.before.depsSha, '老师登录缺少本次依赖指纹变化');
  assert.deepEqual(page.modules, data.loginModules, '老师登录额外依赖清单有变化');
  assert.ok(page.reason?.trim(), loginPage);

  assert.equal(row.app.source, loginAppSource, '老师登录入口来源不符');
  assert.notEqual(row.app.current, row.app.before, '老师登录入口缺少本次变化');
  assert.equal(data.loginApp, row.app.current, '登录入口公共代码有变化');
  assert.deepEqual(keys(row.support), loginSupport, '老师登录公共代码范围有变化');
  for (const [file, change] of Object.entries(row.support)) {
    assert.equal(change.before, review.support[file], file + ' 原登录指纹不符');
    assert.equal(change.before, expectedSupport[file], file + ' 与先前复核重叠');
    assert.notEqual(change.current, change.before, file + ' 缺少本次变化');
    expectedSupport[file] = change.current;
  }
  assert.deepEqual(keys(row.inputs), loginTests, '老师登录测试范围有变化');
  assert.deepEqual(data.loginInputs, row.inputs, '老师登录测试输入有变化');
  return page.current;
}

function verifyNoticeTargetsReview(data, previous) {
  const { noticeTargetsReview: row, noticePickerReview: picker } = data;
  assert.equal(row.status, 'candidate', '通知接收范围复核仍是候选');
  assert.equal(row.baselineCommit, '63cb47494255bcbae240974c31163a514b03648d', '通知接收范围基线提交不符');
  assert.equal(row.sourceCommit, 'f2ceeb74b9ebe74e688804db0f615b9eeed1532a', '通知接收范围修复提交不符');
  assert.equal(row.noticePickerDigest, data.noticePickerDigest, '通知接收范围前序通知选图复核摘要不符');
  assert.equal(row.loginReviewDigest, data.loginReviewDigest, '通知接收范围前序登录复核摘要不符');
  assert.deepEqual(row.snapshots.before, data.loginSnapshot, '通知接收范围前序比较点已改变');
  assert.deepEqual(row.snapshots.current, data.noticeTargetsSnapshot, '通知接收范围当前比较点已改变');

  assert.deepEqual(keys(row.pages), [noticeCreatePage], '通知接收范围复核页面范围有变化');
  const page = row.pages[noticeCreatePage];
  assert.equal(page.source, noticeCreateSource, '通知接收范围页面来源不符');
  assert.deepEqual(page.before, previous, '通知接收范围上次候选指纹不符');
  assert.notEqual(page.current.sha256, page.before.sha256, '通知接收范围缺少本次源码变化');
  assert.notEqual(page.current.depsSha, page.before.depsSha, '通知接收范围缺少本次依赖指纹变化');
  assert.deepEqual(page.modules, data.noticeCreateModules, '通知接收范围额外依赖清单有变化');
  assert.ok(page.reason?.trim(), noticeCreatePage);

  const { before, current } = data.noticeTargetsSnapshotContents;
  assert.equal(before.pages[noticeCreateSource], page.before.sha256, '通知接收范围前序快照页面指纹不符');
  assert.equal(current.pages[noticeCreateSource], page.current.sha256, '通知接收范围当前快照页面指纹不符');
  const restored = { ...current, pages: { ...current.pages, [noticeCreateSource]: page.before.sha256 } };
  assert.deepEqual(restored, before, '通知接收范围比较快照超出范围');

  const priorTests = { ...picker.inputs, [noticeTest]: picker.lifecycleTest.current };
  for (const [file, input] of Object.entries(row.inputs)) {
    assert.equal(input.before, priorTests[file], `${file} 通知接收范围历史测试指纹不符`);
  }
  return page.current;
}

function checkTestFile(file) {
  assert.match(file, /^teacher\/tests\/[a-z0-9-]+\.test\.mjs$/);
  assert.ok(fs.lstatSync(path.join(root, file)).isFile(), file);
}

function fingerprint(file) {
  const absolute = path.join(root, file);
  assert.ok(fs.lstatSync(absolute).isFile(), file);
  return sha256File(absolute);
}

function testContents(file) {
  const absolute = path.join(root, file);
  if (!fs.existsSync(absolute)) return null;
  assert.ok(fs.lstatSync(absolute).isFile(), file);
  return fs.readFileSync(absolute, 'utf8').replaceAll('\r\n', '\n');
}

function loadReviewLock() {
  const revisionText = fs.readFileSync(calendarLockRevision, 'utf8').replaceAll('\r\n', '\n');
  assert.equal(sha256Text(revisionText), calendarLockRevisionDigest, '园级事件常规锁复核记录已改变');
  const revision = JSON.parse(revisionText);
  const lockText = fs.readFileSync(path.join(BATCH, 'design.lock.json'), 'utf8').replaceAll('\r\n', '\n');
  assert.equal(sha256Text(lockText), revision.designLock, '当前常规锁与主线园级事件记录不一致');
  const lock = JSON.parse(lockText);
  // Replay the mainline calendar revision backwards in memory. Every other entry is identical to the candidate's original lock.
  const historical = { ...lock, pages: { ...lock.pages, [calendarPage]: revision.previousEntry } };
  return { lock, lockDigest: sha256Text(JSON.stringify(historical, null, 2) + '\n') };
}

export function loadReviewInputs(entries) {
  const lockInputs = loadReviewLock();
  const digest = sha256File(record);
  assert.equal(digest, reviewDigest, '本次逐页复核记录已改变');
  const review = JSON.parse(fs.readFileSync(record, 'utf8'));
  const extraDigest = sha256File(supplementFile);
  assert.equal(extraDigest, supplementDigest, '本次补充复核记录已改变');
  const supplement = JSON.parse(fs.readFileSync(supplementFile, 'utf8'));
  const forwardingDigest = sha256File(shareReviewFile);
  assert.equal(forwardingDigest, shareReviewDigest, '任务转发复核记录已改变');
  const shareReview = JSON.parse(fs.readFileSync(shareReviewFile, 'utf8'));
  const issuanceDigest = sha256File(upgradeFile);
  assert.equal(issuanceDigest, upgradeDigest, '升级复核记录已改变');
  const upgradeReview = JSON.parse(fs.readFileSync(upgradeFile, 'utf8'));
  const imageDigest = sha256File(previewFile);
  assert.equal(imageDigest, previewDigest, '图片复核记录已改变');
  const previewReview = JSON.parse(fs.readFileSync(previewFile, 'utf8'));
  const previewInputs = Object.fromEntries(previewFiles.map(name => [name, fingerprint(name)]));
  const agreementDigest = sha256File(consentFile);
  assert.equal(agreementDigest, consentDigest, '协议页复核记录已改变');
  const consentReview = JSON.parse(fs.readFileSync(consentFile, 'utf8'));
  const consentInputs = Object.fromEntries(consentFiles.map(name => [name, fingerprint(name)]));
  const noticeRecordDigest = sha256File(noticeFile);
  assert.equal(noticeRecordDigest, noticeDigest, '通知详情复核记录已改变');
  const noticeReview = JSON.parse(fs.readFileSync(noticeFile, 'utf8'));
  const creationDigest = sha256File(noticeCreateFile);
  assert.equal(creationDigest, noticeCreateDigest, '通知新建复核记录已改变');
  const noticeCreateReview = JSON.parse(fs.readFileSync(noticeCreateFile, 'utf8'));
  const noticeCreateInputs = { [noticeCreateTest]: fingerprint(noticeCreateTest) };
  const pickerDigest = sha256File(noticePickerFile);
  assert.equal(pickerDigest, noticePickerDigest, '通知选图复核记录已改变');
  const noticePickerReview = JSON.parse(fs.readFileSync(noticePickerFile, 'utf8'));
  const noticePickerSnapshots = Object.fromEntries(Object.entries(noticePickerSnapshotFiles).map(([when, file]) =>
    [when, { file, sha256: sha256File(path.join(root, file)) }]));
  const loginDigest = sha256File(path.join(root, loginReviewFile));
  assert.equal(loginDigest, loginReviewDigest, '老师登录复核记录已改变');
  const loginReview = JSON.parse(fs.readFileSync(path.join(root, loginReviewFile), 'utf8'));
  const loginSnapshot = { file: loginSnapshotFile, sha256: sha256File(path.join(root, loginSnapshotFile)) };
  assert.deepEqual(loginSnapshot, loginReview.snapshots.current, '老师登录当前比较点已改变');
  const loginInputs = Object.fromEntries(loginTests.map(file => [file, fingerprint(file)]));
  const loginApp = fingerprint(loginAppSource);
  const targetsDigest = sha256File(path.join(root, noticeTargetsFile));
  assert.equal(targetsDigest, noticeTargetsDigest, '通知接收范围复核记录已改变');
  const noticeTargetsReview = JSON.parse(fs.readFileSync(path.join(root, noticeTargetsFile), 'utf8'));
  const noticeTargetsSnapshot = { file: noticeTargetsSnapshotFile, sha256: sha256File(path.join(root, noticeTargetsSnapshotFile)) };
  assert.deepEqual(noticeTargetsSnapshot, noticeTargetsReview.snapshots.current, '通知接收范围当前比较点已改变');
  const noticeTargetsSnapshotContents = {
    before: JSON.parse(fs.readFileSync(path.join(root, loginSnapshotFile), 'utf8')),
    current: JSON.parse(fs.readFileSync(path.join(root, noticeTargetsSnapshotFile), 'utf8')),
  };
  const noticeTargetsInputs = Object.fromEntries(noticeTargetsTests.map(file => [file, testContents(file)]));
  const support = Object.fromEntries(Object.keys(review.support).map(name => [name, fingerprint(name)]));
  const shareConsumers = Object.fromEntries(shareFiles.map(file => [file, []]));
  const current = {};
  let noticeModules;
  let noticeCreateModules;
  let loginModules;
  for (const entry of entries) {
    const key = `${entry.surface}/${entry.slug}`;
    assert.ok(!Object.hasOwn(current, key), key);
    current[key] = { sha256: fingerprint(entry.path), depsSha: depsSha(entry) };
    const modules = unboundModules(entry);
    if (key === loginPage) {
      assert.equal(entry.path, loginSource, '老师登录清单来源不符');
      loginModules = modules;
    }
    if (key === noticePage) {
      assert.equal(entry.path, noticeSource, '通知详情清单来源不符');
      noticeModules = modules;
    }
    if (key === noticeCreatePage) {
      assert.equal(entry.path, noticeCreateSource, '通知新建清单来源不符');
      noticeCreateModules = modules;
    }
    if (Object.hasOwn(review.pages, key)) {
      for (const file of modules) {
        assert.ok(Object.hasOwn(support, file), `${key} 新增依赖尚未复核 ${file}`);
      }
    }
    for (const file of modules) shareConsumers[file]?.push(key);
  }
  return {
    ...lockInputs,
    review, reviewDigest: digest, current, support,
    supplement, supplementDigest: extraDigest, compiler: compilerInputs(supplement.compiler),
    shareReview, shareReviewDigest: forwardingDigest, shareConsumers,
    upgradeReview, upgradeDigest: issuanceDigest, upgradeTestDigest: fingerprint(upgradeTest),
    previewReview, previewDigest: imageDigest, previewInputs,
    consentReview, consentDigest: agreementDigest, consentInputs,
    noticeReview, noticeDigest: noticeRecordDigest, noticeModules,
    noticeCreateReview, noticeCreateDigest: creationDigest, noticeCreateInputs, noticeCreateModules,
    noticePickerReview, noticePickerDigest: pickerDigest, noticePickerSnapshots,
    loginReview, loginReviewDigest: loginDigest, loginApp, loginInputs, loginSnapshot, loginModules,
    noticeTargetsReview, noticeTargetsDigest: targetsDigest, noticeTargetsSnapshot, noticeTargetsSnapshotContents, noticeTargetsInputs,
  };
}

function keys(value) {
  return Object.keys(value).sort();
}

export function verifyReview(data) {
  const { lock, review, current, shareReview } = data;
  assert.equal(data.lockDigest, historicalLockDigest, '常规锁与留存版本不一致');
  assert.equal(data.reviewDigest, reviewDigest, '复核记录与已核对版本不一致');
  assert.equal(review.lock, historicalLockDigest);
  assert.equal(review.status, 'candidate');
  assert.ok(!Object.hasOwn(review.pages, calendarPage), '园级事件不属于专属逐页复核');
  verifySupplement(data);
  const expectedSupport = verifyShareReview(data);
  verifyUpgradeReview(data, expectedSupport);
  verifyPreviewReview(data, expectedSupport);
  verifyConsentReview(data, expectedSupport);
  const noticeTestHistory = verifyNoticeTestHistory(data);
  const expectedNotice = verifyNoticeReview(data, noticeTestHistory.detailInputs);
  const expectedNoticeCreate = verifyNoticeCreateReview(data);
  const expectedNoticePicker = verifyNoticePickerReview(data, expectedNoticeCreate, noticeTestHistory);
  const expectedLogin = verifyLoginReview(data, expectedSupport);
  const pageFollowUps = {
    [noticePage]: expectedNotice,
    [noticeCreatePage]: verifyNoticeTargetsReview(data, expectedNoticePicker),
    [loginPage]: expectedLogin,
  };
  assert.deepEqual(data.support, expectedSupport, '专属包公共代码有变化');
  assert.deepEqual(keys(current), keys(lock.pages), '常规页面清单有变化');
  const changed = [];
  for (const [key, saved] of Object.entries(lock.pages)) {
    const before = { sha256: saved.sha256, depsSha: saved.depsSha };
    const next = current[key];
    if (next.sha256 !== before.sha256 || next.depsSha !== before.depsSha) changed.push(key);
    if (!Object.hasOwn(review.pages, key)) {
      assert.deepEqual(next, before, `${key} 未登记的变更`);
      continue;
    }
    const row = review.pages[key];
    assert.match(key, /^teacher\//);
    assert.equal(saved.status, 'accepted', key);
    assert.equal(row.source, saved.source, key);
    assert.deepEqual(row.before, before, `${key} 原始指纹不符`);
    const expected = pageFollowUps[key] ?? shareReview.pages[key]?.current ?? row.current;
    assert.deepEqual(next, expected, `${key} 超出本次复核范围`);
    assert.ok(row.reason?.trim(), key);
    checkTestFile(row.evidence);
  }
  assert.deepEqual(changed.sort(), keys(review.pages), '实际差异与逐页复核清单不一致');
}
