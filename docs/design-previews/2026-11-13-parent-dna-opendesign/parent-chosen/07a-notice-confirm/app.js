(() => {
  "use strict";

  // 07a 只负责「确认收到」。07 是活动报名，两个动作不共用状态。
  const STATES = new Set(["default", "confirmed", "submitting", "error", "revoked"]);
  const params = new URLSearchParams(window.location.search);
  const requested = params.get("state");
  const Demo = window.DemoState;
  // T03：确认状态跨页走 demo_state；旧的 ?state=confirmed 深链仍然可用。
  const confirmedByState = Demo && Demo.get("notice.flu-vaccine") === "confirmed";
  const state = STATES.has(requested) ? requested : confirmedByState ? "confirmed" : "default";

  const app = document.getElementById("app");
  const banner = document.getElementById("confirm-banner");
  const actionBar = document.getElementById("action-bar");
  const cta = document.getElementById("confirm-cta");
  const ctaLabel = document.getElementById("confirm-label");
  const actionHint = document.getElementById("action-hint");
  const actionError = document.getElementById("action-error");
  const revokedNote = document.getElementById("revoked-note");
  const backButton = document.getElementById("back-button");

  if (!app || !actionBar || !cta || !ctaLabel) return;

  const show = (el, visible) => {
    if (el) el.hidden = !visible;
  };

  app.dataset.state = state;

  if (state === "confirmed") {
    show(banner, true);
    show(actionBar, false);
    // 直接打开 confirmed 深链时也把状态写进 URL，返回 06/01/30 才能回写。
    if (Demo) {
      Demo.commit({
        "notice.flu-vaccine": "confirmed",
        "message.wanglaoshi-confirm-flu": "read",
      });
    }
  } else if (state === "submitting") {
    cta.disabled = true;
    cta.setAttribute("aria-busy", "true");
    ctaLabel.textContent = "确认中…";
  } else if (state === "error") {
    show(actionError, true);
  } else if (state === "revoked") {
    show(actionBar, false);
    show(revokedNote, true);
    show(actionHint, false);
  }

  let busy = false;

  const finishConfirm = () => {
    app.dataset.state = "confirmed";
    cta.removeAttribute("aria-busy");
    show(actionError, false);
    show(banner, true);
    show(actionBar, false);
    show(actionHint, true);
    if (Demo) {
      Demo.commit({
        "notice.flu-vaccine": "confirmed",
        "message.wanglaoshi-confirm-flu": "read",
      });
    }
  };

  const confirmReceipt = () => {
    if (busy) return;

    busy = true;
    show(actionError, false);
    cta.disabled = true;
    cta.setAttribute("aria-busy", "true");
    ctaLabel.textContent = "确认中…";

    window.setTimeout(() => {
      busy = false;
      finishConfirm();
    }, 900);
  };

  cta.addEventListener("click", confirmReceipt);

  backButton?.addEventListener("click", () => {
    const back = "../06-notice-index/index.html";
    window.location.href = Demo ? Demo.href(back) : back;
  });
})();
