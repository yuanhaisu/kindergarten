/* 统一兜底页 · 暂未开放 — 只做返回，不承载任何业务。 */
(() => {
  "use strict";

  const backButton = document.querySelector('[data-od-id="back-button"]');

  backButton?.addEventListener("click", () => {
    if (window.history.length > 1) {
      window.history.back();
      return;
    }
    window.location.href = "../01-home/index.html";
  });
})();
