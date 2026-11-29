/* T03 (#232) · 家长画廊跨页演示状态。
 *
 * 只走 query string，不碰 localStorage：无头 Chrome 打开 file:// 时跨文件
 * 存储不可靠。状态格式是人类可读的 `key=value,key=value`，例如
 * `demo_state=notice.flu-vaccine=confirmed,message.wanglaoshi-confirm-flu=read`。
 *
 * 页面加载时读取一次当前 URL；commit() 用 replaceState 写回当前页，
 * href() 给目标链接合并同一份状态，导航后由目标页重新读取。
 */
(function () {
  'use strict';

  var PARAM = 'demo_state';
  var current = parse(window.location.search);

  function parse(search) {
    var state = {};
    var raw = '';
    try {
      raw = new URLSearchParams(search || '').get(PARAM) || '';
    } catch (error) {
      console.error('[demo-state] 解析查询串失败', error);
      return state;
    }
    if (!raw) return state;

    raw.split(',').forEach(function (part) {
      var eq = part.indexOf('=');
      if (eq <= 0) return;
      try {
        state[decodeURIComponent(part.slice(0, eq))] = decodeURIComponent(part.slice(eq + 1));
      } catch (error) {
        console.error('[demo-state] 无法解码状态项：' + part, error);
      }
    });
    return state;
  }

  function encode(state) {
    return Object.keys(state)
      .sort()
      .map(function (key) {
        return encodeURIComponent(key) + '=' + encodeURIComponent(state[key]);
      })
      .join(',');
  }

  function merged(pairs) {
    var next = {};
    Object.keys(current).forEach(function (key) {
      next[key] = current[key];
    });
    if (pairs) {
      Object.keys(pairs).forEach(function (key) {
        var value = pairs[key];
        if (value === null || value === undefined || value === '') delete next[key];
        else next[key] = String(value);
      });
    }
    return next;
  }

  function href(url, pairs) {
    if (!url || /^(#|javascript:|mailto:|tel:)/i.test(url)) return url;

    var hashIndex = url.indexOf('#');
    var hash = hashIndex >= 0 ? url.slice(hashIndex) : '';
    var withoutHash = hashIndex >= 0 ? url.slice(0, hashIndex) : url;
    var queryIndex = withoutHash.indexOf('?');
    var base = queryIndex >= 0 ? withoutHash.slice(0, queryIndex) : withoutHash;
    var query = queryIndex >= 0 ? withoutHash.slice(queryIndex + 1) : '';

    // 只改页面跳转目标；图片、下载等非 HTML 链接保持原样。
    if (!/\.html$/i.test(base)) return url;

    var parts = query
      ? query.split('&').filter(function (part) {
          return part && part.split('=')[0] !== PARAM;
        })
      : [];
    var encoded = encode(merged(pairs));
    if (encoded) parts.push(PARAM + '=' + encoded);

    return base + (parts.length ? '?' + parts.join('&') : '') + hash;
  }

  function commit(pairs) {
    if (pairs) {
      Object.keys(pairs).forEach(function (key) {
        var value = pairs[key];
        if (value === null || value === undefined || value === '') delete current[key];
        else current[key] = String(value);
      });
    }

    var nextUrl = href(window.location.href);
    if (nextUrl === window.location.href) return;
    try {
      window.history.replaceState(null, '', nextUrl);
    } catch (error) {
      // file:// 下极少数环境会拒绝 replaceState；内存状态仍可用于后续链接。
      console.error('[demo-state] replaceState 失败', error);
    }
  }

  function get(key) {
    return Object.prototype.hasOwnProperty.call(current, key) ? current[key] : null;
  }

  function state() {
    var copy = {};
    Object.keys(current).forEach(function (key) {
      copy[key] = current[key];
    });
    return copy;
  }

  window.DemoState = {
    PARAM: PARAM,
    get: get,
    state: state,
    href: href,
    commit: commit
  };
})();
