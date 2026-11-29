(function () {
  'use strict';

  var ALBUMS = {
    'autumn-hike': {
      title: '秋日远足',
      meta: '32 张照片 · 10 月 24 日',
      count: 32,
      note: '秋游那天，孩子们在公园里捡了满满一袋<span class="hl">落叶</span>。<br>回园后，每个人挑出最喜欢的一片，<br>贴成了教室后墙上的秋天。'
    },
    craft: {
      title: '手工课',
      meta: '18 张照片 · 11 月 6 日',
      count: 18,
      note: '手工课上，孩子们用彩纸和毛根做了小风车。<br>有的孩子给风车画了笑脸，<br>举起来吹一口气，转得飞快。'
    },
    music: {
      title: '音乐课',
      meta: '12 张照片 · 11 月 1 日',
      count: 12,
      note: '音乐课上学了一首新的节奏儿歌。<br>孩子们围成一圈，跟着鼓点拍手，<br>轮到乐乐时，他敲得又稳又响。'
    },
    birthday: {
      title: '生日会',
      meta: '24 张照片 · 10 月 30 日',
      count: 24,
      note: '十月生日会，三位小寿星一起戴上了纸皇冠。<br>全班唱完生日歌，<br>把第一块蛋糕留给了当天的小值日生。'
    },
    sports: {
      title: '运动会',
      meta: '26 张照片 · 10 月 18 日',
      count: 26,
      note: '运动会那天，孩子们跑了接力、滚了轮胎。<br>小一班在接力赛里拿到了小组第二，<br>每个人都领到一枚小贴纸。'
    },
    garden: {
      title: '种植角',
      meta: '15 张照片 · 9 月 26 日',
      count: 15,
      note: '种植角的萝卜冒出了新叶。<br>孩子们轮流浇水、记录高度，<br>还在本子上画下了第一片真叶。'
    },
    lunch: {
      title: '午餐时光',
      meta: '20 张照片 · 9 月 18 日',
      count: 20,
      note: '午餐时光，今天的清蒸鲈鱼很受欢迎。<br>孩子们自己摆好餐具，<br>吃完后把碗勺轻轻放进回收筐。'
    }
  };

  var viewer = document.getElementById('photo-viewer');
  var viewerFrame = document.getElementById('photo-viewer-frame');
  var viewerCount = document.getElementById('photo-viewer-count');
  var viewerTitle = document.getElementById('photo-viewer-title');
  var viewerClose = document.getElementById('photo-viewer-close');
  var backButton = document.querySelector('[data-od-id="btn-back"]');
  var titleEl = document.querySelector('.album-title');
  var metaEl = document.querySelector('.album-meta');
  var noteEl = document.querySelector('.album-note');
  var grid = document.querySelector('.photo-grid');

  var params = new URLSearchParams(window.location.search);
  var album = ALBUMS[params.get('album')] || ALBUMS['autumn-hike'];

  var photos = Array.prototype.slice.call(document.querySelectorAll('.photo'));

  // Trim the placeholder grid to the album's stated count, so title, count and photos agree.
  photos.slice(album.count).forEach(function (photo) {
    photo.parentNode.removeChild(photo);
  });
  photos = photos.slice(0, album.count);

  if (titleEl) titleEl.textContent = album.title;
  if (metaEl) metaEl.textContent = album.meta;
  if (noteEl) noteEl.innerHTML = album.note;
  if (grid) grid.setAttribute('aria-label', album.title + '相册照片');
  document.title = album.title + ' · 班级相册';

  var lastPhoto = null;

  function openViewer(index) {
    var photo = photos[index];
    if (!photo || !viewer) return;

    var variant = (photo.className.match(/photo--[a-z]+/) || [])[0] || 'photo--sage';
    lastPhoto = photo;
    viewerFrame.className = 'photo-viewer__frame ' + variant;
    viewerFrame.setAttribute('aria-label', album.title + '照片 ' + (index + 1));
    viewerCount.textContent = '照片 ' + (index + 1) + ' / ' + photos.length;
    viewerTitle.textContent = album.title;
    viewer.hidden = false;
    if (viewerClose) viewerClose.focus({ preventScroll: true });
  }

  function closeViewer() {
    if (!viewer || viewer.hidden) return;
    viewer.hidden = true;
    if (lastPhoto && document.contains(lastPhoto)) {
      lastPhoto.focus({ preventScroll: true });
    }
  }

  photos.forEach(function (photo, index) {
    photo.setAttribute('tabindex', '0');
    photo.setAttribute('role', 'button');
    photo.setAttribute('aria-label', '查看照片 ' + (index + 1) + '，共 ' + photos.length + ' 张');
    photo.addEventListener('click', function () {
      openViewer(index);
    });
    photo.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openViewer(index);
      }
    });
  });

  if (viewer) {
    Array.prototype.forEach.call(viewer.querySelectorAll('[data-viewer-close]'), function (button) {
      button.addEventListener('click', closeViewer);
    });
  }

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') closeViewer();
  });

  if (backButton) {
    backButton.addEventListener('click', function () {
      window.location.href = '../15-album-index/index.html';
    });
  }
})();
