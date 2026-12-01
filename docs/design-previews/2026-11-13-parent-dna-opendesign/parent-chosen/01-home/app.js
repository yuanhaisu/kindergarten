(() => {
  "use strict";

  const main = document.querySelector(".mp-main");

  // G-01：手机号未绑定 / 已绑定但还没有孩子时，首页只展示对应引导卡。
  const pageParams = new URLSearchParams(window.location.search);
  const phoneState = pageParams.get("state");
  const phoneGate = document.querySelector('[data-od-id="phone-gate"]');
  const guideStates = ["phone-required", "phone-error", "child-required"];
  if (phoneGate && guideStates.includes(phoneState)) {
    document.querySelector(".mp-app").classList.add("is-phone-required");
    phoneGate.hidden = false;
    const title = document.getElementById("greeting-title");
    if (title) title.textContent = "你好，家长";
    const gateTitle = phoneGate.querySelector(".phone-gate-title");
    const gateDesc = phoneGate.querySelector(".phone-gate-desc");
    const gateNote = phoneGate.querySelector(".phone-gate-note");
    const gateCta = phoneGate.querySelector('[data-action="bind-phone"]');
    const gateHelp = phoneGate.querySelector(".phone-gate-help");
    if (phoneState === "child-required") {
      if (gateTitle) gateTitle.textContent = "绑定孩子以查看在园信息";
      if (gateDesc) gateDesc.textContent = "手机号已验证。请用班级老师提供的学号绑定孩子，绑定后即可查看通知、成长与接送。";
      if (gateNote) gateNote.hidden = true;
      if (gateCta) gateCta.textContent = "去绑定孩子";
      if (gateHelp) gateHelp.textContent = "学号由班级老师提供；遇到问题请联系老师";
    } else if (phoneState === "phone-error") {
      const error = phoneGate.querySelector('[data-od-id="phone-gate-error"]');
      if (error) {
        error.hidden = false;
        error.textContent = "未找到匹配的家长信息，请联系管理员先创建家长账号";
      }
    }
    if (gateCta && phoneState !== "child-required") {
      gateCta.addEventListener("click", () => {
        gateCta.disabled = true;
        gateCta.textContent = "正在打开微信授权…";
      });
    }
  }

  /* Placeholder links stay put; without this they would jump the scroll
   * container or change the URL hash. */
  document.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) {
      return;
    }

    const link = event.target.closest('a[href="#"]');
    if (!link) {
      return;
    }

    event.preventDefault();
    if (link.classList.contains("tab") && link.dataset.tab === "home" && main) {
      main.scrollTop = 0;
    }
  });

  // T03：演示时钟固定 2026-11-12，日期文案从夹具取，不在页面里另写一份。
  const overline = document.querySelector(".page-overline");
  if (overline && window.DemoFixtures) {
    const clock = window.DemoFixtures.CLOCK;
    overline.textContent = `${clock.label} · ${clock.weekday} · 晴`;
  }

  // T03：通知角标按同一份通知夹具计算；07a 确认后 demo_state 回写为 0。
  const noticeLink = document.querySelector('[data-od-id="quick-notifications"]');
  if (noticeLink && window.DemoFixtures && window.DemoState) {
    const pending = window.DemoFixtures.pendingNoticeCount(window.DemoState.state());
    const badge = noticeLink.querySelector(".pending-badge");
    const sr = noticeLink.querySelector(".sr-only");

    if (badge) {
      badge.textContent = String(pending);
      badge.hidden = pending === 0;
    }
    if (sr) {
      sr.textContent = pending
        ? `${pending} 条待我确认`
        : "没有待我确认的通知";
    }
    noticeLink.classList.toggle("has-pending", pending > 0);
  }

  // T06b：今晚一件事与 21/22 共用 collect-leaves 夹具；?tonight= 切换展示状态。
  const tonight = document.querySelector('[data-od-id="tonight-task"]');
  if (tonight && window.DemoFixtures && window.DemoState) {
    const task = window.DemoFixtures.task("collect-leaves");
    const child = window.DemoFixtures.child("lele");
    const params = new URLSearchParams(window.location.search);
    const requested = params.get("tonight");
    const variant = ["pending", "submitted", "waiting"].includes(requested) ? requested : "pending";
    const views = {
      pending: { status: "待提交", detail: task.deadline, cta: "去提交", state: "pending" },
      submitted: {
        status: "已提交",
        detail: task.submittedAt.replace("{child}", child.name),
        cta: "看看详情",
        state: "waiting",
      },
      waiting: { status: "等老师看到", detail: "仅本班老师可见", cta: "看看详情", state: "waiting" },
    };
    const view = views[variant];
    const title = tonight.querySelector("#task-title");
    const copy = tonight.querySelector(".task-copy");
    const meta = tonight.querySelector('[data-od-id="task-meta"]');
    const cta = tonight.querySelector('[data-od-id="task-cta"]');

    tonight.dataset.tonight = variant;
    if (title) title.textContent = task.title;
    if (copy) copy.textContent = task.lead.replace("{child}", child.name);
    if (meta) meta.textContent = `${view.status} · ${view.detail}`;
    if (cta) {
      cta.href = window.DemoState.href(
        `../22-tasks-detail/index.html?fixture=record&task=${task.id}&state=${view.state}`
      );
      cta.childNodes[0].textContent = view.cta + " ";
    }
  }
})();
