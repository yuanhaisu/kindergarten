/* A4 (#191) · 家长 21 记录型任务列表：状态 / 周期 / 未读回应与补充 / 多孩隔离 / 未绑定。
 *
 * A0 (#186) 的 record marker 是唯一入口：只有 ?fixture=record 才渲染记录面，
 * 且整块记录面只有这一个 data-task-type="record" 容器（A0 check 以此计数）。
 * ?state=unbound 与 ?state=duoduo 是同一记录面的两个深链状态；默认仍是 #41
 * 的 light 页面，A4 不删除也不移植 light / V2 points / streak。
 */
(function () {
  'use strict';

  var params = new URLSearchParams(window.location.search);
  if (params.get('fixture') !== 'record' || !window.TaskFixtures) return;
  if (!window.DemoFixtures) {
    console.error('[21-tasks] 缺少 demo-fixtures.js，记录型任务无法渲染');
    return;
  }
  var Demo = window.DemoFixtures;
  var pendingTask = Demo.task('collect-leaves');
  var respondedTask = Demo.task('leaf-collage');
  var duoduoPending = Demo.task('shoes');
  var duoduoWaiting = Demo.task('reading');
  if (!pendingTask || !respondedTask || !duoduoPending || !duoduoWaiting) return;

  var variant = params.get('state') || '';
  // #224：默认列表就带一条「已修改」轻量标记（等待行 → 22 的修改后状态）；
  // ?state=edited 保留为同义深链，多孩 / 未绑定不冒充。
  var editedHint = variant !== 'duoduo' && variant !== 'unbound';

  var ICONS = {
    pencil:
      '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/></svg>',
    eye:
      '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6Z"/><circle cx="12" cy="12" r="2.6"/></svg>',
    chat:
      '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-5 4V6Z"/><path d="M8 9h8M8 12.5h5"/></svg>',
    clock:
      '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
    link:
      '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 14.5 14.5 9.5"/><path d="M8 17a4 4 0 0 1 0-5.7l2-2"/><path d="M16 7a4 4 0 0 1 0 5.7l-2 2"/></svg>'
  };

  var DETAIL = '../22-tasks-detail/index.html?fixture=record&';
  // 21 → 22 必须带上当前孩子和 taskId；A5/A6 的 22/30 负责消费这个上下文。
  var DUODUO_DETAIL = DETAIL;

  var LELE_CURRENT = [
    {
      id: 'pending',
      icon: 'pencil',
      title: pendingTask.title,
      tag: '待提交',
      tagClass: 'tag--pending',
      meta: pendingTask.listMeta,
      aside: pendingTask.teacher,
      href: DETAIL + 'task=' + pendingTask.id + '&state=pending'
    },
    {
      id: 'waiting',
      icon: 'eye',
      title: '帮忙做一件家务',
      tag: '等老师看到',
      tagClass: 'tag--waiting',
      meta: '今天 · 每天 · 08:40 已提交',
      aside: pendingTask.teacher,
      href: DETAIL + 'state=waiting'
    },
    {
      id: 'responded',
      icon: 'chat',
      title: respondedTask.title,
      tag: '老师已回应',
      tagClass: 'tag--answered',
      meta: respondedTask.listMeta,
      asideHtml: '<span class="unread-marker">' + respondedTask.unreadResponse + '</span>',
      href: DETAIL + 'task=' + respondedTask.id + '&state=responded'
    }
  ];

  var LELE_HISTORY = [
    {
      id: 'ended-missing',
      icon: 'clock',
      title: '今天最开心的事',
      tag: '已结束·未提交',
      tagClass: 'tag--ended',
      meta: '昨天 · 11 月 11 日 · 每天',
      aside: '未提交',
      href: DETAIL + 'state=ended-missing',
      ended: true
    },
    {
      id: 'ended-unanswered',
      icon: 'clock',
      title: '树叶观察记录',
      tag: '已结束·未回应',
      tagClass: 'tag--ended',
      meta: '11 月 11 日 · 一次性',
      aside: '未回应',
      href: DETAIL + 'state=ended-unanswered',
      ended: true
    },
    {
      id: 'ended-answered',
      icon: 'chat',
      title: '一起做早餐',
      tag: '已结束·已回应',
      tagClass: 'tag--ended',
      meta: '11 月 2–8 日 · 每周',
      asideHtml: '<span class="unread-marker">补充 1 条未读</span>',
      href: DETAIL + 'state=ended-answered',
      ended: true
    }
  ];

  var DUODUO_CURRENT = [
    {
      id: 'pending',
      icon: 'pencil',
      title: duoduoPending.title,
      tag: '待提交',
      tagClass: 'tag--pending',
      meta: duoduoPending.listMeta,
      aside: duoduoPending.teacher,
      href: DUODUO_DETAIL + 'task=' + duoduoPending.id + '&state=pending&child=duoduo'
    },
    {
      id: 'waiting',
      icon: 'eye',
      title: duoduoWaiting.title,
      tag: '等老师看到',
      tagClass: 'tag--waiting',
      meta: duoduoWaiting.listMeta,
      aside: duoduoWaiting.teacher,
      href: DUODUO_DETAIL + 'task=' + duoduoWaiting.id + '&state=waiting&child=duoduo'
    }
  ];

  var DUODUO_HISTORY = [
    {
      id: 'ended-answered',
      icon: 'chat',
      title: '周末找一找秋天',
      tag: '已结束·已回应',
      tagClass: 'tag--ended',
      meta: '11 月 2–8 日 · 每周',
      asideHtml: '<span class="unread-marker">补充 1 条未读</span>',
      href: DUODUO_DETAIL + 'state=ended-answered&child=duoduo',
      ended: true
    }
  ];

  function taskIdOf(href) {
    var match = String(href || '').match(/[?&]task=([^&]+)/);
    return match ? decodeURIComponent(match[1]) : '';
  }

  function buildRow(row) {
    var link = document.createElement('a');
    var editedWaiting = editedHint && row.id === 'waiting';
    // 22 提交后带回 task.<id>.status=waiting；只改那一行，其他卡保持原样。
    var taskId = taskIdOf(row.href);
    var demoStatus = taskId && window.DemoState ? window.DemoState.get('task.' + taskId + '.status') : null;
    var waitingForTeacher = demoStatus === 'waiting';
    link.className = 'record-link' + (row.ended ? ' record-link--ended' : '');
    // 把 task.<id>.status=waiting 一起带给 22；否则再点回来会丢掉刚提交的状态。
    var href = editedWaiting ? row.href.replace('state=waiting', 'state=waiting-edited') : row.href;
    link.href = window.DemoState ? window.DemoState.href(href) : href;
    link.setAttribute('data-od-id', 'task-record-' + row.id);
    var aside = row.asideHtml || '<span class="task-aside">' + row.aside + '</span>';
    // #224：「已修改」是轻量文本标记，跟在提交时间后，不与状态 pill 抢标题行。
    var editedTag = editedWaiting ? '<span class="edited-mark" data-edited-marker>已修改</span>' : '';
    link.innerHTML =
      '<span class="task-icon" aria-hidden="true">' + (ICONS[row.icon] || ICONS.pencil) + '</span>' +
      '<span class="task-body">' +
      '<span class="task-line">' +
      '<span class="task-title">' + row.title + '</span>' +
      '<span class="tag ' + (waitingForTeacher ? 'tag--waiting' : row.tagClass) + '">' + (waitingForTeacher ? '等老师看到' : row.tag) + '</span>' +
      '</span>' +
      '<span class="task-meta">' +
      '<span>' + row.meta + editedTag + '</span>' +
      aside +
      '</span>' +
      '</span>' +
      '<svg class="task-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
    return link;
  }

  function buildSection(od, title, rows) {
    var section = document.createElement('section');
    section.className = 'task-section record-section';
    section.setAttribute('data-od-id', od);
    section.innerHTML =
      '<div class="section-head">' +
      '<h2 class="section-title">' + title + '</h2>' +
      '<span class="section-count">' + rows.length + ' 项</span>' +
      '</div>';
    var card = document.createElement('div');
    card.className = 'task-card';
    rows.forEach(function (row) {
      card.appendChild(buildRow(row));
    });
    section.appendChild(card);
    return section;
  }

  function buildUnbound() {
    var wrap = document.createElement('section');
    wrap.className = 'record-unbound';
    wrap.setAttribute('data-od-id', 'record-unbound');
    wrap.innerHTML =
      '<div class="section-head">' +
      '<h2 class="section-title">任务</h2>' +
      '<span class="section-count">1 项</span>' +
      '</div>' +
      '<div class="task-card">' +
      '<div class="record-link record-link--plain" data-od-id="task-record-unbound">' +
      '<span class="task-icon" aria-hidden="true">' + ICONS.link + '</span>' +
      '<span class="task-body">' +
      '<span class="task-line">' +
      '<span class="task-title">' + respondedTask.title + '</span>' +
      '<span class="tag tag--pending">未绑定</span>' +
      '</span>' +
      '<span class="task-meta"><span>' + respondedTask.teacher + ' · ' + respondedTask.deadline + '</span><span class="task-aside">待绑定</span></span>' +
      '</span>' +
      '</div>' +
      '</div>' +
      '<p class="unbound-note">绑定后才能提交内容，并看到老师的回应。</p>' +
      '<a class="empty-cta unbound-cta" id="record-bind" href="../03-bind/index.html">绑定孩子</a>';
    return wrap;
  }

  var main = document.querySelector('.mp-main');
  if (!main) return;

  var lightToday = document.querySelector('[data-od-id="today-card"]');
  var lightSection = document.querySelector('[data-od-id="task-section"]');
  var lightNote = document.querySelector('.light-note');
  var lightEmpty = document.getElementById('view-empty');
  var headSub = document.querySelector('.head-sub');
  var pageChild = document.getElementById('page-child');

  var record = document.createElement('section');
  record.id = 'record-fixture';
  record.className = 'record-view';
  record.setAttribute('aria-label', '记录型任务');

  if (variant === 'empty' && lightEmpty) {
    TaskFixtures.markTask(record, TaskFixtures.FIXTURES.record, 'empty');
    lightEmpty.hidden = false;
    record.appendChild(lightEmpty);
    if (headSub) headSub.textContent = '记录型任务 · 提交后等老师看到';
  } else if (variant === 'unbound') {
    TaskFixtures.markTask(record, TaskFixtures.FIXTURES.record, 'unbound');
    record.appendChild(buildUnbound());
    if (pageChild) pageChild.textContent = '未绑定孩子';
    if (headSub) headSub.textContent = '记录型任务 · 绑定孩子后可提交';
  } else if (variant === 'duoduo') {
    TaskFixtures.markTask(record, TaskFixtures.FIXTURES.record, 'list');
    record.appendChild(buildSection('record-current', '进行中', DUODUO_CURRENT));
    record.appendChild(buildSection('record-history', '已结束', DUODUO_HISTORY));
    if (pageChild) pageChild.textContent = '朵朵 · 小二班';
    if (headSub) headSub.textContent = '记录型任务 · 提交后等老师看到';
  } else {
    TaskFixtures.markTask(record, TaskFixtures.FIXTURES.record, 'list');
    record.appendChild(buildSection('record-current', '进行中', LELE_CURRENT));
    record.appendChild(buildSection('record-history', '已结束', LELE_HISTORY));
    if (headSub) headSub.textContent = '记录型任务 · 提交后等老师看到';
  }

  [lightToday, lightSection, lightNote, variant === 'empty' ? null : lightEmpty].forEach(function (el) {
    if (el) el.hidden = true;
  });

  main.insertBefore(record, lightSection || null);
})();
