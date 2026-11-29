/* A5a (#192) + A5b (#193) · 家长 22 记录型任务：提交闭环 + 已结束 / 未绑定 / 不存在终态。
 *
 * A0 (#186) 的 record marker 是唯一入口：只有 ?fixture=record 才渲染记录态，
 * 且整块记录面只有这一个 data-task-type="record" 容器（A0 check 以此计数）。
 * light / 观看任务保持 app.js 的既有分支；A5b 只补终态，不改 A5a 的提交闭环。
 *
 * 22 的任务身份跟 21 记录列表的入口行对齐。child=duoduo 来自 21 的多孩入口：
 * 22 只消费当前孩子，不提供本地切换器（CHOSEN.md #90：31 是唯一孩子切换器）；
 * 记录态下 light 页的孩子抽屉始终隐藏。
 */
(function () {
  'use strict';

  var params = new URLSearchParams(window.location.search);
  if (params.get('fixture') !== 'record' || !window.TaskFixtures) return;
  if (!window.DemoFixtures) {
    console.error('[22-tasks] 缺少 demo-fixtures.js，记录型任务无法渲染');
    return;
  }
  var Demo = window.DemoFixtures;

  var template = document.getElementById('record-template');
  var main = document.querySelector('.mp-main');
  if (!template || !main) return;

  var lightCard = document.getElementById('state-card');
  var resourceCard = document.getElementById('resource-card');
  var footnote = document.getElementById('light-footnote');
  var viewerLayer = document.getElementById('viewer-layer');
  var childSheet = document.getElementById('child-sheet');

  // T03：孩子姓名与班级由 demo-fixtures 提供，31 / 22 / 30 不各写一份。
  var leleChild = Demo.child('lele');
  var duoduoChild = Demo.child('duoduo');
  var CHILDREN = {
    lele: {
      name: leleChild.name,
      label: leleChild.label,
      tasks: { pending: 'daily', waiting: 'chore', responded: 'leaves' }
    },
    duoduo: {
      name: duoduoChild.name,
      label: duoduoChild.label,
      tasks: { pending: 'shoes', waiting: 'reading', responded: 'reading' }
    }
  };

  var TASKS = {
    daily: {
      title: '今天最开心的事',
      lead: '晚饭后问问乐乐今天在幼儿园最开心的事，听他讲完，再请他说说当时的心情。',
      teacher: '王老师',
      deadline: '截止今天 20:00',
      deadlineLine: '截止今天 20:00',
      period: '每天',
      requirements: [
        '问问孩子今天在幼儿园最开心的一件事',
        '听孩子讲完，不打断，也不急着评价',
        '写一句他讲的事，或拍一张当时的照片'
      ],
      submittedText: '今天他主动讲了在幼儿园最开心的事，还说了当时的心情。',
      submittedAt: '今天 08:40 · 乐乐'
    },
    chore: {
      title: '帮忙做一件家务',
      lead: '请乐乐帮忙做一件力所能及的家务，比如摆碗筷或整理玩具。',
      teacher: '王老师',
      deadline: '截止今天 20:00',
      deadlineLine: '截止今天 20:00',
      period: '每天',
      requirements: [
        '和孩子约定一件力所能及的家务',
        '让他自己做完，家长只在旁边看着',
        '写一句他做了什么，或拍一张照片'
      ],
      submittedText: '乐乐帮忙摆了碗筷，还把桌子擦了一遍。',
      submittedAt: '今天 08:40 · 乐乐'
    },
    leaves: Demo.task('leaf-collage'),
    collectLeavesPending: Demo.task('collect-leaves'),
    shoes: Demo.task('shoes'),
    reading: Demo.task('reading'),
    leavesCollect: Object.assign({}, Demo.task('collect-leaves'), {
      deadline: '已结束 · 可补交至 11 月 23 日',
      deadlineLine: '截止 11 月 11 日 · 可补交至 11 月 23 日',
      // late-waiting 深链要能看到补交内容；late 本身只渲染表单，不渲染这段。
      submittedText: '补交了十片叶子，有银杏叶、枫叶和梧桐叶，他自己按颜色排成了一排。',
      submittedAt: '今天 20:05 · {child}'
    }),
    yesterday: {
      title: '今天最开心的事',
      lead: '晚饭后问问乐乐今天在幼儿园最开心的事，听他讲完，再请他说说当时的心情。',
      teacher: '王老师',
      deadline: '截止 11 月 11 日 20:00',
      deadlineLine: '截止 11 月 11 日 20:00',
      period: '每天',
      requirements: [
        '问问孩子今天在幼儿园最开心的一件事',
        '听孩子讲完，不打断，也不急着评价',
        '写一句他讲的事，或拍一张当时的照片'
      ]
    },
    observe: {
      title: '树叶观察记录',
      lead: '和{child}一起观察一片叶子，看看它的形状、颜色和纹路，再写一句或拍一张。',
      teacher: '王老师',
      deadline: '截止 11 月 11 日',
      deadlineLine: '截止 11 月 11 日',
      period: '一次性',
      requirements: [
        '和孩子一起捡一片完整的叶子',
        '看看形状、颜色和叶脉',
        '写一句他观察到的，或拍一张照片'
      ],
      submittedText: '在小区捡了几片叶子，回来画了叶脉。',
      submittedAt: '11 月 11 日 19:10 · {child}'
    },
    breakfast: {
      title: '一起做早餐',
      lead: '周末和{child}一起做一顿简单的早餐，让他参与摆盘或搅拌。',
      teacher: '王老师',
      deadline: '截止 11 月 8 日',
      deadlineLine: '本周截止 11 月 8 日',
      period: '每周',
      requirements: [
        '和孩子约定一顿简单的早餐',
        '让他参与摆盘或搅拌',
        '写一句他做了什么，或拍一张照片'
      ],
      submittedText: '周末和{child}一起做了早餐，他负责摆盘。',
      submittedAt: '11 月 8 日 18:30 · {child}',
      responseText: '早餐做得有模有样，{child}自己摆了盘。下次可以让他说说先做什么、后做什么。',
      responseTime: '今天 08:50',
      supplementText: '下次可以让他试试打鸡蛋，你在旁边看着就好。'
    },
    duoduoAutumn: {
      title: '周末找一找秋天',
      lead: '周末带朵朵在小区里找一找秋天，捡几片落叶，说说颜色和形状。',
      teacher: '李老师',
      deadline: '截止 11 月 8 日',
      deadlineLine: '本周截止 11 月 8 日',
      period: '每周',
      requirements: [
        '带朵朵在小区里找一找秋天',
        '捡几片落叶，说说颜色和形状',
        '写一句她找到的，或拍一张照片'
      ],
      submittedText: '周末带朵朵在小区捡了落叶，她把黄色和红色的叶子分成了两堆。',
      submittedAt: '11 月 8 日 17:20 · 朵朵',
      responseText: '朵朵把叶子按颜色分开，很有自己的想法。下次可以让她讲讲为什么这样分。',
      responseTime: '今天 08:55',
      supplementText: '下次可以把叶子夹在书里做书签。'
    },
    unboundTask: Object.assign({}, Demo.task('leaf-collage'), {
      // 未绑定没有孩子上下文，导语不能落到某个具体孩子名上。
      lead: '和孩子一起用落叶做一幅拼贴画，提交一张照片，或写一句这次的过程。'
    })
  };

  var childKey = params.get('child') === 'duoduo' ? 'duoduo' : 'lele';
  var child = CHILDREN[childKey];
  var isDuoduo = childKey === 'duoduo';
  var initialState = params.get('state') || 'pending';
  var explicitState = params.get('state');
  // 30 / 21 用 taskId 明确要打开哪件事；没带 task 的旧深链继续按 state 映射。
  var TASK_PARAM_MAP = {
    'collect-leaves': 'collectLeavesPending',
    'leaf-collage': 'leaves',
    shoes: 'shoes',
    reading: 'reading'
  };
  var requestedTaskId = params.get('task');
  var demoTaskStatus =
    requestedTaskId && window.DemoState ? window.DemoState.get('task.' + requestedTaskId + '.status') : null;
  // 22 提交后 21 会把 task.<id>.status=waiting 带回来：只覆盖待提交，
  // responded / late-waiting 等终态仍以 URL 为准（30 的已回应态不能被盖回等待态）。
  if (demoTaskStatus === 'waiting' && (!explicitState || explicitState === 'pending')) {
    initialState = 'waiting';
  }

  // 终态不复用 A5a 的 pending/waiting/responded 任务组：已结束的任务必须保留
  // 当时那一件事的提交与回应，URL 才能独立深链评审。
  function resolveTaskKey(state) {
    if (state === 'late' || state === 'late-waiting') return 'leavesCollect';
    if (state === 'ended-missing') return isDuoduo ? 'shoes' : 'yesterday';
    if (state === 'ended-unanswered') return isDuoduo ? 'reading' : 'observe';
    if (state === 'ended-answered') return isDuoduo ? 'duoduoAutumn' : 'breakfast';
    if (state === 'unbound') return 'unboundTask';
    if (state === 'missing') return 'daily';
    if (state === 'waiting' || state === 'edit') return child.tasks.waiting;
    // 改后 / 撤回都要保留旧回应为历史，所以复用已回应任务。
    if (state === 'waiting-edited' || state === 'withdrawn') return child.tasks.responded;
    if (state === 'responded' || state === 'supplement-unread') return child.tasks.responded;
    return child.tasks.pending;
  }

  var task = TASKS[resolveTaskKey(initialState)];

  var requestedTaskKey = requestedTaskId ? TASK_PARAM_MAP[requestedTaskId] : null;
  if (requestedTaskId && !requestedTaskKey) {
    console.warn('[22-tasks] 未知 taskId：' + requestedTaskId);
  }
  if (requestedTaskKey) task = TASKS[requestedTaskKey];
  if (!task) return;
  var teacherName = isDuoduo ? '李老师' : task.teacher;

  function fill(text) {
    return String(text || '')
      .replace(/\{child\}/g, child.name)
      .replace(/\{Child\}/g, child.name);
  }

  var taskView = {
    title: task.title,
    lead: fill(task.lead),
    deadline: fill(task.deadline),
    deadlineLine: fill(task.deadlineLine),
    period: task.period,
    requirements: task.requirements.map(fill),
    submittedText: fill(task.submittedText),
    submittedAt: fill(task.submittedAt),
    responseText: fill(task.responseText),
    responseTime: task.responseTime,
    supplementText: fill(task.supplementText)
  };

  // 记录型任务夹具使用 21 列表里的同一件事；标题/截止/老师都换掉 light 文案。
  var pageChild = document.getElementById('page-child');
  var typeBadge = document.getElementById('task-type');
  var title = document.getElementById('task-title');
  var lead = document.getElementById('task-lead');
  var deadline = document.getElementById('task-deadline');
  var teacher = document.getElementById('task-teacher');
  var taskHead = document.querySelector('.task-head');
  var taskMeta = document.querySelector('.task-meta');
  if (pageChild) {
    pageChild.textContent = initialState === 'unbound' ? '未绑定孩子' : child.label;
  }
  if (typeBadge) typeBadge.textContent = '记录型';
  if (title) title.textContent = taskView.title;
  if (lead) lead.textContent = taskView.lead;
  if (deadline) deadline.textContent = taskView.deadline;
  if (teacher) teacher.textContent = teacherName;

  [lightCard, resourceCard, footnote, viewerLayer, childSheet].forEach(function (el) {
    if (el) el.hidden = true;
  });

  var fragment = template.content.cloneNode(true);
  main.insertBefore(fragment, lightCard || null);

  var record = document.getElementById('record-fixture');
  if (!record) return;
  TaskFixtures.markTask(record, TaskFixtures.FIXTURES.record, 'pending');

  var reqCard = document.getElementById('record-req-card');
  var period = document.getElementById('record-period');
  var deadlineLine = document.getElementById('record-deadline-line');
  var reqItems = [
    document.getElementById('record-req-1'),
    document.getElementById('record-req-2'),
    document.getElementById('record-req-3')
  ];
  if (period) period.textContent = taskView.period;
  if (deadlineLine) deadlineLine.textContent = taskView.deadlineLine;
  reqItems.forEach(function (item, index) {
    if (item) item.textContent = taskView.requirements[index];
  });

  var responseTime = document.getElementById('record-response-time');
  var responseBody = document.getElementById('record-response-text');
  var supplementBody = document.getElementById('record-supplement-text');
  var historyTime = document.getElementById('record-history-time');
  var historyText = document.getElementById('record-history-text');
  var historyHelper = document.getElementById('record-history-helper');
  var hasResponse = !!taskView.responseText;
  if (responseTime) responseTime.textContent = teacherName + ' · ' + (taskView.responseTime || '今天 20:40');
  if (responseBody) responseBody.textContent = taskView.responseText || '';
  if (supplementBody) supplementBody.textContent = taskView.supplementText || '';
  if (historyTime) historyTime.textContent = teacherName + ' · ' + (taskView.responseTime || '今天 20:40');
  if (historyText) historyText.textContent = taskView.responseText || '';

  var composeCard = document.getElementById('record-compose-card');
  var waitingCard = document.getElementById('record-waiting-card');
  var responseCard = document.getElementById('record-response-card');
  var historyCard = document.getElementById('record-history-card');
  var withdrawnNote = document.getElementById('record-withdrawn-note');
  var closedCard = document.getElementById('record-closed-card');
  var unboundCard = document.getElementById('record-unbound-card');
  var missingCard = document.getElementById('record-missing-card');
  var composeTitle = document.getElementById('record-compose-title');
  var statusTag = document.getElementById('record-status');
  var context = document.getElementById('record-context');
  var composeNote = document.getElementById('record-note');
  var waitingTag = document.getElementById('record-waiting-tag');
  var waitingHelper = document.getElementById('record-waiting-helper');
  var supplementTag = document.getElementById('record-supplement-tag');
  var supplementDot = document.getElementById('record-supplement-dot');
  var submitButton = document.getElementById('record-submit');
  var cancelEditButton = document.getElementById('record-cancel-edit');
  var actions = document.getElementById('record-actions');
  var input = document.getElementById('record-input');
  var count = document.getElementById('record-count');
  var errorBox = document.getElementById('record-error');
  var preview = document.getElementById('record-photo-preview');
  var mediaNote = document.getElementById('record-media-note');
  var addPhoto = document.getElementById('record-add-photo');
  var submittedText = document.getElementById('record-submitted-text');
  var submittedAt = document.getElementById('record-submitted-at');
  var submittedPhoto = document.getElementById('record-submitted-photo');
  var closedCopy = document.getElementById('record-closed-copy');
  var toast = document.getElementById('toast');
  var photoViewer = document.getElementById('record-photo-viewer');
  var withdrawSheet = document.getElementById('record-withdraw-sheet');
  var dock = document.getElementById('record-dock');

  // 已回应时把老师的回应放在页头下第一张卡，别让家长先读要求再找回应。
  if (reqCard && responseCard && responseCard.parentNode === record) {
    record.insertBefore(responseCard, reqCard);
  }

  var toastTimer = 0;
  var submitTimer = 0;
  // 从哪个状态进入修改：取消修改时回到原状态，改后保存时判断是否要显示历史回应。
  var editOrigin = 'waiting';
  var lastSubmission = {
    text: taskView.submittedText,
    photo: !!taskView.submittedText,
    at: taskView.submittedAt
  };

  function showToast(message) {
    if (!toast) return;
    window.clearTimeout(toastTimer);
    toast.textContent = message;
    toast.classList.add('is-visible');
    toastTimer = window.setTimeout(function () {
      toast.classList.remove('is-visible');
    }, 2200);
  }

  function hasPhoto() {
    return !!(preview && preview.querySelector('.photo'));
  }

  function canSubmit() {
    return !!((input && input.value.trim()) || hasPhoto());
  }

  function updateSubmitState() {
    if (!submitButton) return;
    var current = record.getAttribute('data-record-state');
    submitButton.disabled = current === 'submitting' || !canSubmit();
  }

  function updateCount() {
    if (count && input) count.textContent = input.value.length + ' / 200';
    updateSubmitState();
  }

  function openPhotoViewer() {
    if (photoViewer) photoViewer.hidden = false;
  }

  function closePhotoViewer() {
    if (photoViewer) photoViewer.hidden = true;
  }

  function setPhoto(present) {
    if (!preview) return;
    preview.innerHTML = present
      ? '<button class="record-photo-thumb" type="button" id="record-photo-thumb" aria-label="查看已添加的照片"><span class="photo photo--gold" role="img" aria-label="已添加的照片"></span><span class="record-photo-thumb__hint" aria-hidden="true">查看</span></button>'
      : '';
    if (addPhoto) addPhoto.hidden = present;
    if (mediaNote) mediaNote.textContent = present ? '已添加 1 张 · 点击照片可查看或删除' : '照片选填，最多 1 张';
    var thumb = document.getElementById('record-photo-thumb');
    if (thumb) thumb.addEventListener('click', openPhotoViewer);
    updateSubmitState();
  }

  function renderSubmission() {
    if (submittedText) submittedText.textContent = lastSubmission.text || '这次只交了照片。';
    if (submittedAt) submittedAt.textContent = lastSubmission.at || '';
    if (submittedPhoto) submittedPhoto.hidden = !lastSubmission.photo;
  }

  function openWithdraw() {
    if (withdrawSheet) withdrawSheet.hidden = false;
  }

  function closeWithdraw() {
    if (withdrawSheet) withdrawSheet.hidden = true;
  }

  function setState(next) {
    TaskFixtures.markTask(record, TaskFixtures.FIXTURES.record, next);
    var editing = next === 'edit';
    var late = next === 'late';
    var waitingEdited = next === 'waiting-edited';
    var withdrawn = next === 'withdrawn';
    var responded = next === 'responded' || next === 'supplement-unread' || next === 'ended-answered';
    var showCompose = next === 'pending' || next === 'submitting' || next === 'error' || editing || late || withdrawn;
    var showWaiting = next === 'waiting' || waitingEdited || responded || next === 'ended-unanswered' || next === 'late-waiting';
    var showClosed = next === 'ended-missing';
    var showUnbound = next === 'unbound';
    var showMissing = next === 'missing';
    var showHistory = (waitingEdited || withdrawn) && hasResponse;
    var actionsVisible = next === 'waiting' || waitingEdited || next === 'responded' || next === 'supplement-unread';

    if (reqCard) reqCard.hidden = showMissing;
    if (composeCard) composeCard.hidden = !showCompose;
    if (dock) dock.hidden = !showCompose;
    if (waitingCard) waitingCard.hidden = !showWaiting;
    if (responseCard) responseCard.hidden = !responded;
    if (historyCard) historyCard.hidden = !showHistory;
    if (withdrawnNote) withdrawnNote.hidden = !withdrawn;
    if (closedCard) closedCard.hidden = !showClosed;
    if (unboundCard) unboundCard.hidden = !showUnbound;
    if (missingCard) missingCard.hidden = !showMissing;
    if (actions) actions.hidden = !actionsVisible;
    if (cancelEditButton) cancelEditButton.hidden = !editing;
    // 任务不存在时只留错误卡，避免页头与卡片重复同一句错误文案。
    if (taskHead) taskHead.hidden = showMissing;
    if (taskMeta) taskMeta.hidden = showMissing;

    if (showMissing) {
      if (title) title.textContent = '任务不存在或已撤回';
      if (lead) lead.textContent = '这个任务可能已被老师撤回，或链接已失效。';
    }
    if (showClosed && closedCopy) {
      closedCopy.textContent = taskView.deadlineLine + '，未提交。';
    }

    if (composeTitle) composeTitle.textContent = late ? '补交记录' : editing ? '修改提交' : '提交记录';
    if (statusTag) {
      statusTag.textContent = late ? '可补交' : editing ? '修改中' : '待提交';
      statusTag.className = late ? 'tag tag--late' : 'tag tag--pending';
    }
    if (context) {
      context.textContent = late
        ? '任务已结束 · 老师允许补交'
        : editing
          ? '保存后仍显示等老师看到'
          : '提交后老师会看到';
    }
    if (composeNote) {
      composeNote.textContent = late
        ? '补交后老师会看到；任务已结束，提交后不能再修改或撤回。'
        : '提交后老师会看到；截止前可以修改或撤回。';
    }
    if (submitButton) {
      submitButton.textContent =
        next === 'submitting'
          ? '正在提交…'
          : editing
            ? '保存修改'
            : next === 'error'
              ? '重试'
              : late
                ? '提交补交'
                : '提交';
    }
    if (errorBox) errorBox.hidden = next !== 'error';
    updateSubmitState();

    if (waitingTag) {
      var tagText = '等老师看到';
      var tagClass = 'tag tag--pending';
      if (next === 'waiting-edited') {
        tagText = '已修改 · 等老师看到';
        tagClass = 'tag tag--pending';
      } else if (next === 'ended-unanswered') {
        tagText = '已结束 · 未回应';
        tagClass = 'tag tag--ended';
      } else if (next === 'ended-answered') {
        tagText = '已结束 · 已回应';
        tagClass = 'tag tag--ended';
      } else if (next === 'late-waiting') {
        tagText = '已补交 · 等老师看到';
        tagClass = 'tag tag--waiting';
      } else if (responded) {
        tagText = '老师已回应';
        tagClass = 'tag tag--sage';
      }
      waitingTag.textContent = tagText;
      waitingTag.className = tagClass;
    }
    if (waitingHelper) {
      if (next === 'waiting-edited') {
        waitingHelper.textContent = '修改已保存，老师会看到你的新内容；旧回应保留为历史。';
      } else if (next === 'ended-unanswered') {
        waitingHelper.textContent = '老师这次没有回应，你的提交已保留。任务已结束，不能再修改或撤回。';
      } else if (next === 'ended-answered') {
        waitingHelper.textContent = '任务已结束，你的提交和老师的回应都已保留。';
      } else if (next === 'late-waiting') {
        waitingHelper.textContent = '任务已结束，补交已保留；老师仍可回应。';
      } else {
        waitingHelper.textContent = responded
          ? '老师的回应在上面。截止前仍可以修改或撤回。'
          : '老师会看到你的提交，回应后会显示在这里。截止前可以修改或撤回。';
      }
    }
    if (historyHelper) {
      historyHelper.textContent = withdrawn
        ? '这是撤回前的回应，保留为历史；重新提交后老师会看到新内容。'
        : '这是修改前的回应，保留为历史；老师会以你最新的提交为准。';
    }
    if (supplementTag) {
      var unread = next === 'supplement-unread' || next === 'ended-answered';
      supplementTag.textContent = unread ? '补充未读' : '补充';
      supplementTag.className = unread ? 'tag tag--pending' : 'tag tag--sage';
    }
    if (supplementDot) supplementDot.hidden = next !== 'supplement-unread' && next !== 'ended-answered';
  }

  function beginSubmit() {
    if (submitTimer) return;
    var current = record.getAttribute('data-record-state');
    var editing = current === 'edit';
    var late = current === 'late';
    var editedAfterResponse =
      editing &&
      (editOrigin === 'responded' || editOrigin === 'supplement-unread' || editOrigin === 'waiting-edited');
    var text = input ? input.value.trim() : '';
    var photo = hasPhoto();
    if (!text && !photo) {
      showToast('写一句或加一张照片再提交');
      if (input) input.focus();
      return;
    }
    // 原型没有失败分支：点击提交即视为老师已收到，先写状态让返回 21 时能读到。
    if (requestedTaskId && window.DemoState) {
      var accepted = {};
      accepted['task.' + requestedTaskId + '.status'] = 'waiting';
      window.DemoState.commit(accepted);
    }
    setState('submitting');
    submitTimer = window.setTimeout(function () {
      submitTimer = 0;
      lastSubmission = {
        text: text,
        photo: photo,
        at: editing ? lastSubmission.at : '今天 20:05 · ' + child.name
      };
      renderSubmission();
      setState(editedAfterResponse ? 'waiting-edited' : late ? 'late-waiting' : 'waiting');
      showToast(late ? '已补交，等老师看到' : editing ? '已修改，等老师看到' : '已提交，等老师看到');
    }, 700);
  }

  function startEdit() {
    var current = record.getAttribute('data-record-state');
    if (current && current !== 'edit') editOrigin = current;
    if (input) input.value = lastSubmission.text;
    setPhoto(lastSubmission.photo);
    updateCount();
    setState('edit');
  }

  function cancelEdit() {
    setState(editOrigin === 'responded' || editOrigin === 'supplement-unread' || editOrigin === 'waiting-edited'
      ? editOrigin
      : 'waiting');
  }

  function confirmWithdraw() {
    closeWithdraw();
    if (input) input.value = '';
    setPhoto(false);
    updateCount();
    setState('withdrawn');
    showToast('已撤回，可以重新提交');
  }

  function deletePhoto() {
    closePhotoViewer();
    setPhoto(false);
    showToast('照片已删除');
  }

  if (submitButton) submitButton.addEventListener('click', beginSubmit);
  if (input && count) input.addEventListener('input', updateCount);
  if (addPhoto) addPhoto.addEventListener('click', function () { setPhoto(true); });

  var photoClose = document.getElementById('record-photo-close');
  var photoDone = document.getElementById('record-photo-done');
  var photoDelete = document.getElementById('record-photo-delete');
  if (photoClose) photoClose.addEventListener('click', closePhotoViewer);
  if (photoDone) photoDone.addEventListener('click', closePhotoViewer);
  if (photoDelete) photoDelete.addEventListener('click', deletePhoto);

  var editButton = document.getElementById('record-edit');
  var withdrawButton = document.getElementById('record-withdraw');
  if (editButton) editButton.addEventListener('click', startEdit);
  if (withdrawButton) withdrawButton.addEventListener('click', openWithdraw);
  if (cancelEditButton) cancelEditButton.addEventListener('click', cancelEdit);

  var withdrawClose = document.getElementById('record-withdraw-close');
  var withdrawKeep = document.getElementById('record-withdraw-keep');
  var withdrawConfirm = document.getElementById('record-withdraw-confirm');
  if (withdrawClose) withdrawClose.addEventListener('click', closeWithdraw);
  if (withdrawKeep) withdrawKeep.addEventListener('click', closeWithdraw);
  if (withdrawConfirm) withdrawConfirm.addEventListener('click', confirmWithdraw);

  var state = initialState;
  if (state === 'ready' || state === 'compose') {
    if (input) input.value = lastSubmission.text;
    setPhoto(true);
    updateCount();
    setState('pending');
  } else if (state === 'submitting') {
    if (input) input.value = lastSubmission.text;
    setPhoto(true);
    updateCount();
    setState('submitting');
  } else if (state === 'error') {
    if (input) input.value = lastSubmission.text;
    setPhoto(true);
    updateCount();
    setState('error');
  } else if (state === 'edit') {
    startEdit();
  } else if (state === 'waiting') {
    renderSubmission();
    setState('waiting');
  } else if (state === 'waiting-edited') {
    renderSubmission();
    setState('waiting-edited');
  } else if (state === 'withdrawn') {
    setState('withdrawn');
  } else if (state === 'responded' || state === 'supplement-unread' || state === 'ended-answered') {
    renderSubmission();
    setState(state);
  } else if (state === 'ended-unanswered' || state === 'late-waiting') {
    renderSubmission();
    setState(state);
  } else if (state === 'late' || state === 'ended-missing' || state === 'unbound' || state === 'missing') {
    setState(state);
  } else {
    setState('pending');
  }
})();
