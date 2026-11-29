(function () {
  'use strict';

  var params = new URLSearchParams(window.location.search);
  var app = document.querySelector('.mp-app');
  var defaultView = document.getElementById('default-view');
  var emptyView = document.getElementById('empty-view');

  if (params.get('state') === 'empty') {
    app.classList.add('is-empty');
    defaultView.hidden = true;
    emptyView.hidden = false;
  }

  var chips = Array.prototype.slice.call(document.querySelectorAll('.filter-chip'));
  var cards = Array.prototype.slice.call(document.querySelectorAll('.record-card'));
  var list = document.querySelector('.record-list');
  var filterEmpty = document.getElementById('filter-empty');
  var filterEmptyText = document.getElementById('filter-empty-text');
  var filterReset = document.getElementById('filter-reset');
  var footer = document.getElementById('list-footer');

  // 10 撤回后把 leave.<record>.status 带回列表；只回写被撤回的那张卡。
  var STATUS_LABELS = {
    pending: '待审批',
    approved: '已同意',
    rejected: '已拒绝',
    cancelled: '已取消'
  };

  cards.forEach(function (card) {
    var demo = window.DemoState;
    if (!demo) return;
    var recordId = (card.getAttribute('data-od-id') || '').replace('leave-record-', '');
    if (!recordId || recordId === card.getAttribute('data-od-id')) return;
    var status = demo.get('leave.' + recordId + '.status');
    if (!status || status === card.dataset.status || !STATUS_LABELS[status]) return;

    card.dataset.status = status;
    card.setAttribute('data-status-label', STATUS_LABELS[status]);
    // 键盘 Enter 走的是 data-href 本身，不带 demo_state；同步 status 参数，
    // 让这条路径也和点击一样落到撤回后的状态。
    var href = card.getAttribute('data-href');
    if (href) {
      card.setAttribute('data-href', href.replace(/([?&]status=)[^&]*/, '$1' + status));
    }
    var tag = card.querySelector('.tag');
    if (tag) {
      tag.textContent = STATUS_LABELS[status];
      tag.className = 'tag tag--' + status;
    }
  });

  function applyFilter(value) {
    var visibleCount = 0;
    var activeLabel = '全部';

    cards.forEach(function (card) {
      var matches = value === 'all' || card.dataset.status === value;
      card.hidden = !matches;
      if (matches) {
        visibleCount += 1;
      }
    });

    chips.forEach(function (chip) {
      var isActive = chip.dataset.filter === value;
      chip.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      if (isActive) {
        activeLabel = chip.textContent.trim();
      }
    });

    var hasNoResults = visibleCount === 0;
    list.hidden = hasNoResults;
    filterEmpty.hidden = !hasNoResults;
    footer.textContent = '共 ' + visibleCount + ' 条请假记录';

    if (hasNoResults) {
      filterEmptyText.textContent =
        value === 'all' ? '还没有请假记录' : '没有' + activeLabel + '的请假记录';
    }
  }

  chips.forEach(function (chip) {
    chip.addEventListener('click', function () {
      applyFilter(chip.dataset.filter);
    });
  });

  filterReset.addEventListener('click', function () {
    applyFilter('all');
    var allChip = chips.filter(function (chip) {
      return chip.dataset.filter === 'all';
    })[0];
    if (allChip) {
      allChip.focus();
    }
  });

  cards.forEach(function (card) {
    card.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        var href = card.getAttribute('data-href');
        if (href) {
          window.location.href = href;
        }
      }
    });
  });
})();
