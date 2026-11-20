(function () {
  "use strict";

  const app = document.querySelector(".mp-app");
  const main = document.getElementById("main");
  const titleInput = document.getElementById("title");
  const contentInput = document.getElementById("content");
  const charCount = document.getElementById("char-count");
  const templateCards = Array.from(document.querySelectorAll(".tpl-card"));
  const categoryChips = Array.from(document.querySelectorAll("#category-chips .chip"));
  const scopeBtn = document.getElementById("scope-btn");
  const attachAdd = document.getElementById("attach-add");
  const publish = document.getElementById("publish");
  const viewNotice = document.getElementById("view-notice");
  const writeAnother = document.getElementById("write-another");
  const dockScope = document.getElementById("dock-scope");
  const dockHint = document.getElementById("dock-hint");
  const successStrip = document.getElementById("success-strip");

  const DOCK_SCOPE_TEXT = "小一班 · 28 位家长可见";
  const EMPTY_HINT = "写标题和内容即可发布";
  const READY_HINT = "发布后家长会收到通知";

  const state = {
    template: null,
    custom: false,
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

  function setCategory(key) {
    categoryChips.forEach((chip) => {
      const on = chip.dataset.category === key;
      chip.classList.toggle("is-on", on);
      chip.setAttribute("aria-pressed", String(on));
    });
  }

  function selectTemplate(card) {
    templateCards.forEach((item) => {
      const on = item === card;
      item.classList.toggle("is-on", on);
      item.setAttribute("aria-pressed", String(on));
    });
    state.template = card ? card.dataset.tpl : null;
    state.custom = card ? card.dataset.custom === "true" : false;
  }

  function updateCount() {
    charCount.textContent = String(contentInput.value.length);
  }

  function renderPublish() {
    if (state.published) {
      app.dataset.state = "published";
      return;
    }
    const ready =
      titleInput.value.trim().length > 0 && contentInput.value.trim().length > 0;
    app.dataset.state = ready ? "ready" : "empty";
    publish.disabled = !ready;
    dockHint.textContent = ready ? READY_HINT : EMPTY_HINT;
  }

  function applyTemplate(card) {
    if (!card) return;
    if (card.dataset.custom === "true") {
      titleInput.value = "";
      contentInput.value = "";
      setCategory("homework");
      titleInput.focus();
    } else {
      titleInput.value = card.dataset.title || "";
      contentInput.value = card.dataset.content || "";
      setCategory(card.dataset.category || "homework");
    }
    selectTemplate(card);
    updateCount();
    renderPublish();
  }

  function setPublished(value) {
    state.published = value;
    app.dataset.state = value ? "published" : "empty";
    successStrip.hidden = !value;
    publish.hidden = value;
    viewNotice.hidden = !value;
    writeAnother.hidden = !value;
    dockHint.hidden = value;
    // 已发布的内容不再可改：否则条上写着「已发布」，下面的正文还能变。
    titleInput.readOnly = value;
    contentInput.readOnly = value;
    if (value) {
      dockScope.textContent = DOCK_SCOPE_TEXT;
      if (main) main.scrollTop = 0;
    }
  }

  function reset(focusTitle) {
    state.published = false;
    app.dataset.state = "empty";
    successStrip.hidden = true;
    publish.hidden = false;
    publish.disabled = true;
    viewNotice.hidden = true;
    writeAnother.hidden = true;
    dockHint.hidden = false;
    dockScope.textContent = DOCK_SCOPE_TEXT;
    dockHint.textContent = EMPTY_HINT;
    titleInput.readOnly = false;
    contentInput.readOnly = false;
    titleInput.value = "";
    contentInput.value = "";
    setCategory("homework");
    selectTemplate(null);
    updateCount();
    if (main) main.scrollTop = 0;
    if (focusTitle) titleInput.focus();
  }

  function onEdit() {
    updateCount();
    // 手改之后就不再是「这条模板」了；自定义卡本来就是空白起点，保持选中。
    if (state.template && !state.custom) selectTemplate(null);
    renderPublish();
  }

  templateCards.forEach((card) => {
    card.addEventListener("click", () => {
      if (state.published) return;
      applyTemplate(card);
    });
  });

  categoryChips.forEach((chip) => {
    chip.addEventListener("click", () => {
      if (state.published) return;
      // 改类型也算改了模板内容；自定义卡没有固定类型，保持选中。
      if (state.template && !state.custom) selectTemplate(null);
      setCategory(chip.dataset.category);
    });
  });

  titleInput.addEventListener("input", onEdit);
  contentInput.addEventListener("input", onEdit);

  publish.addEventListener("click", () => {
    if (publish.disabled || state.published) return;
    setPublished(true);
  });

  writeAnother.addEventListener("click", () => reset(true));

  viewNotice.addEventListener("click", () => toast("查看通知（原型不跳转）"));

  document.getElementById("back").addEventListener("click", () => {
    toast("返回上一页（原型不跳转）");
  });

  document.getElementById("more").addEventListener("click", () => {
    toast("更多操作（原型未展开）");
  });

  scopeBtn.addEventListener("click", () => {
    toast("选择接收班级（原型未展开）");
  });

  attachAdd.addEventListener("click", () => {
    toast("添加图片（原型未展开）");
  });

  const params = new URLSearchParams(window.location.search);
  const initial = params.get("state");
  reset(false);
  if (initial === "ready" || initial === "published") {
    applyTemplate(templateCards[0]);
    if (initial === "published") setPublished(true);
  }
})();
