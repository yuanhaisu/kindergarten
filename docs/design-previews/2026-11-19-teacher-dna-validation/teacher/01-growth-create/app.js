(function () {
  "use strict";

  const app = document.querySelector(".mp-app");
  const main = document.getElementById("main");
  const photoGrid = document.getElementById("photo-grid");
  const addPhoto = document.getElementById("add-photo");
  const photoTile = document.getElementById("photo-tile");
  const removePhoto = document.getElementById("remove-photo");
  const photoCount = document.getElementById("photo-count");
  const aiRow = document.getElementById("ai-row");
  const note = document.getElementById("note");
  const charCount = document.getElementById("char-count");
  const promptChips = Array.from(document.querySelectorAll(".prompt-chip"));
  const scopeValue = document.getElementById("scope-value");
  const scopeLink = document.getElementById("scope-link");
  const dockScope = document.getElementById("dock-scope");
  const dockHint = document.getElementById("dock-hint");
  const publish = document.getElementById("publish");
  const viewRecord = document.getElementById("view-record");
  const successStrip = document.getElementById("success-strip");
  const successScope = document.getElementById("success-scope");
  const writeAnother = document.getElementById("write-another");
  const extraToggle = document.getElementById("extra-toggle");
  const extraBody = document.getElementById("extra-body");

  const state = {
    hasPhoto: false,
    scope: "class",
    published: false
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

  function updateCount() {
    charCount.textContent = String(note.value.length);
  }

  function renderScope() {
    const individual = state.hasPhoto && state.scope === "individual";
    scopeLink.hidden = !state.hasPhoto;
    if (individual) {
      scopeValue.textContent = "乐乐的家长 · 1 位";
      scopeLink.textContent = "改为全班";
      dockScope.textContent = "乐乐的家长可见";
      successScope.textContent = "乐乐的家长 · 1 位";
    } else {
      scopeValue.textContent = "小一班 · 28 位家长";
      scopeLink.textContent = "改为个人";
      dockScope.textContent = "小一班 · 28 位家长可见";
      successScope.textContent = "小一班 · 28 位家长";
    }
  }

  function renderPublish() {
    if (state.published) return;
    const ready = note.value.trim().length > 0;
    publish.disabled = !ready;
    dockHint.textContent = ready ? "发布后家长会收到通知" : "写一句即可发布";
  }

  function setPhoto(value) {
    const changed = state.hasPhoto !== value;
    state.hasPhoto = value;
    if (changed) state.scope = value ? "individual" : "class";
    photoTile.hidden = !value;
    aiRow.hidden = !value;
    photoGrid.classList.toggle("is-single", !value);
    photoCount.textContent = (value ? 1 : 0) + " / 9";
    renderScope();
    renderPublish();
  }

  function setState(name) {
    state.published = name === "published";
    app.dataset.state = name;
    successStrip.hidden = name !== "published";
    publish.hidden = name === "published";
    viewRecord.hidden = name !== "published";

    if (name === "empty") {
      note.value = "";
      setPhoto(false);
      extraToggle.setAttribute("aria-expanded", "false");
      extraBody.hidden = true;
      publish.disabled = true;
      updateCount();
      if (main) main.scrollTop = 0;
      return;
    }

    if (name === "ready") {
      note.value = "今天第一次自己系好了鞋带。";
      setPhoto(true);
      publish.disabled = false;
      updateCount();
      if (main) main.scrollTop = 0;
      return;
    }

    if (name === "published") {
      if (!note.value.trim()) note.value = "今天第一次自己系好了鞋带。";
      setPhoto(true);
      updateCount();
      dockHint.textContent = "已发布 · 刚刚";
      if (main) main.scrollTop = 0;
    }
  }

  addPhoto.addEventListener("click", () => {
    setPhoto(true);
    toast("已添加示例照片，AI 识别到 1 位孩子");
  });

  removePhoto.addEventListener("click", (event) => {
    event.stopPropagation();
    setPhoto(false);
    toast("已移除照片");
  });

  promptChips.forEach((chip) => {
    chip.addEventListener("click", () => {
      note.value = chip.dataset.text || "";
      updateCount();
      renderPublish();
      note.focus();
      const end = note.value.length;
      note.setSelectionRange(end, end);
    });
  });

  note.addEventListener("input", () => {
    updateCount();
    renderPublish();
  });

  scopeLink.addEventListener("click", () => {
    if (!state.hasPhoto) return;
    state.scope = state.scope === "individual" ? "class" : "individual";
    renderScope();
  });

  extraToggle.addEventListener("click", () => {
    const open = extraToggle.getAttribute("aria-expanded") === "true";
    extraToggle.setAttribute("aria-expanded", String(!open));
    extraBody.hidden = open;
  });

  document.querySelectorAll(".extra-body .chips").forEach((group) => {
    const single = group.dataset.single === "true";
    group.querySelectorAll(".chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        if (single) {
          const turningOn = !chip.classList.contains("is-on");
          group.querySelectorAll(".chip").forEach((other) => {
            other.classList.toggle("is-on", other === chip && turningOn);
          });
        } else {
          chip.classList.toggle("is-on");
        }
      });
    });
  });

  publish.addEventListener("click", () => {
    if (publish.disabled) return;
    setState("published");
    toast("已发布，家长会收到通知");
  });

  writeAnother.addEventListener("click", () => {
    setState("empty");
  });

  viewRecord.addEventListener("click", () => {
    toast("查看记录（原型不跳转）");
  });

  document.querySelector(".back").addEventListener("click", () => {
    toast("返回上一页（原型不跳转）");
  });

  document.querySelector(".date-row").addEventListener("click", () => {
    toast("日期选择（原型未展开）");
  });

  document.querySelector(".page-head .icon-btn:last-child").addEventListener("click", () => {
    toast("更多操作（原型未展开）");
  });

  document.getElementById("ai-edit").addEventListener("click", () => {
    toast("点名面板（原型未展开）");
  });

  const params = new URLSearchParams(window.location.search);
  const initial = params.get("state");
  setState(initial === "ready" || initial === "published" ? initial : "empty");
})();
