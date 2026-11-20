(function () {
  "use strict";

  const app = document.querySelector(".mp-app");
  const main = document.getElementById("main");
  const scanPanel = document.getElementById("scan-panel");
  const resultPanel = document.getElementById("result-panel");
  const warnPanel = document.getElementById("warn-panel");
  const successStrip = document.getElementById("success-strip");
  const todayCount = document.getElementById("today-count");
  const todaySub = document.getElementById("today-sub");
  const leleRow = document.getElementById("row-lele");
  const leleTime = leleRow.querySelector(".row-side--time");
  const lelePill = leleRow.querySelector(".row-pill");
  const dockScope = document.getElementById("dock-scope");
  const dockHint = document.getElementById("dock-hint");
  const dockScan = document.getElementById("dock-scan");
  const dockConfirm = document.getElementById("dock-confirm");
  const dockUnauth = document.getElementById("dock-unauth");
  const dockRecords = document.getElementById("dock-records");
  const nextOne = document.getElementById("next-one");

  // 数字口径取 GET /teacher/pickup/overview：total 18 / arrived 16 /
  // not_picked_up 12 / picked_up 4 / not_arrived 2；接走一人后 pending 11、picked 5。
  const COPY = {
    scan: {
      scope: "小一班 · 待接走 12 人",
      hint: "家长出示接送码后核验",
      count: "12",
      sub: "今日已接走 4 人 · 未到园 2 人"
    },
    verified: {
      scope: "乐乐 · 小一班",
      hint: "接送码已核验 · 一次有效",
      count: "12",
      sub: "今日已接走 4 人 · 未到园 2 人"
    },
    confirmed: {
      scope: "小一班 · 今日已接走 5 人",
      hint: "同日再次接走需填理由",
      count: "11",
      sub: "今日已接走 5 人 · 未到园 2 人"
    },
    unauthorized: {
      scope: "核验未通过 · 15:42",
      hint: "本次未登记接走",
      count: "12",
      sub: "今日已接走 4 人 · 未到园 2 人"
    }
  };

  let toastTimer = null;

  function toast(message) {
    let el = document.getElementById("demo-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "demo-toast";
      el.className = "demo-toast";
      el.setAttribute("role", "status");
      app.appendChild(el);
    }
    el.textContent = message;
    el.classList.add("is-on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("is-on"), 1800);
  }

  function setState(name, manageFocus) {
    const copy = COPY[name] || COPY.scan;
    app.dataset.state = name;

    scanPanel.hidden = name !== "scan";
    resultPanel.hidden = name !== "verified";
    warnPanel.hidden = name !== "unauthorized";
    successStrip.hidden = name !== "confirmed";

    dockScan.hidden = name !== "scan";
    dockConfirm.hidden = name !== "verified";
    dockUnauth.hidden = name !== "unauthorized";
    dockRecords.hidden = name !== "confirmed";

    dockScope.textContent = copy.scope;
    dockHint.textContent = copy.hint;
    todayCount.textContent = copy.count;
    todaySub.textContent = copy.sub;

    const done = name === "confirmed";
    leleRow.classList.toggle("is-done", done);
    leleTime.hidden = done;
    lelePill.hidden = !done;

    if (main) main.scrollTop = 0;

    // 点击的主按钮会随状态隐藏，焦点不要掉回 body。
    if (manageFocus) {
      const primary =
        name === "verified" ? dockConfirm
          : name === "confirmed" ? nextOne
            : name === "scan" ? dockScan
              : document.getElementById("dock-call");
      if (primary && !primary.hidden) primary.focus({ preventScroll: true });
    }
  }

  document.getElementById("scan-btn").addEventListener("click", () => setState("verified", true));
  dockScan.addEventListener("click", () => setState("verified", true));
  document.getElementById("rescan").addEventListener("click", () => setState("scan", true));
  dockConfirm.addEventListener("click", () => setState("confirmed", true));
  nextOne.addEventListener("click", () => setState("scan", true));

  document.getElementById("manual-name").addEventListener("click", () => {
    toast("输入孩子姓名（原型未展开）");
  });

  document.getElementById("today-all").addEventListener("click", () => {
    toast("查看全部待接走（原型未展开）");
  });

  document.querySelectorAll(".today-row").forEach((row) => {
    row.addEventListener("click", () => {
      const name = row.dataset.name || "孩子";
      if (row.classList.contains("is-done")) {
        toast(`${name} 已由张桂芳（奶奶）接走 · 15:42`);
        return;
      }
      toast(`查看 ${name} 的接送信息（原型不展开）`);
    });
  });

  document.getElementById("dock-call").addEventListener("click", () => {
    toast("联系家长（原型不发起通话）");
  });

  document.getElementById("dock-cancel").addEventListener("click", () => {
    toast("已取消核验（原型不返回扫码）");
  });

  dockRecords.addEventListener("click", () => {
    toast("查看接送记录（原型不跳转）");
  });

  document.getElementById("back").addEventListener("click", () => {
    toast("返回上一页（原型不跳转）");
  });

  document.getElementById("more").addEventListener("click", () => {
    toast("更多操作（原型未展开）");
  });

  const params = new URLSearchParams(window.location.search);
  const initial = params.get("state");
  const known = Object.prototype.hasOwnProperty.call(COPY, initial || "");
  setState(known ? initial : "scan", false);
})();
