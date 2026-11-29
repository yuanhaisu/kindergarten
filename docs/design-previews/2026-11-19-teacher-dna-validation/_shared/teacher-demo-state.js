/* 老师端设计稿跨页状态（08a 撤回/删除 → 08、10 回应 → 09）。
   状态只走地址栏 teacher_state：file:// 预览下 document.referrer 为空，
   localStorage 又会在截图与 T15 复跑之间串页，query 是唯一不落盘的通道。
   只改写 .html 链接；其他值原样返回，避免把状态带进无关跳转。 */
(function () {
  "use strict";

  const PARAM = "teacher_state";
  // replaceState 被宿主拒绝时的兜底：本页 commit 过的键优先于地址栏。
  let overrides = {};

  function parse(raw) {
    if (!raw) return {};
    try {
      const value = JSON.parse(raw);
      return value && typeof value === "object" && !Array.isArray(value) ? value : {};
    } catch (err) {
      console.warn("[TeacherState] 忽略无法解析的 teacher_state", err);
      return {};
    }
  }

  function read() {
    const fromUrl = parse(new URLSearchParams(window.location.search).get(PARAM));
    return { ...fromUrl, ...overrides };
  }

  function get(key) {
    return read()[key];
  }

  function state() {
    return read();
  }

  function href(path) {
    if (!/\.html(?:[?#]|$)/.test(path)) return path;
    const merged = read();
    if (!Object.keys(merged).length) return path;
    const hashAt = path.indexOf("#");
    const hash = hashAt >= 0 ? path.slice(hashAt) : "";
    const base = hashAt >= 0 ? path.slice(0, hashAt) : path;
    const queryAt = base.indexOf("?");
    const file = queryAt >= 0 ? base.slice(0, queryAt) : base;
    const query = new URLSearchParams(queryAt >= 0 ? base.slice(queryAt + 1) : "");
    query.set(PARAM, JSON.stringify(merged));
    return `${file}?${query.toString()}${hash}`;
  }

  function commit(patch) {
    overrides = { ...overrides, ...patch };
    const merged = read();
    const target = new URL(window.location.href);
    if (Object.keys(merged).length) {
      target.searchParams.set(PARAM, JSON.stringify(merged));
    } else {
      target.searchParams.delete(PARAM);
    }
    try {
      window.history.replaceState(window.history.state, "", target.toString());
    } catch (err) {
      console.warn("[TeacherState] 当前环境无法改写地址栏", err);
    }
    return merged;
  }

  window.TeacherState = { PARAM, get, state, href, commit };
})();
