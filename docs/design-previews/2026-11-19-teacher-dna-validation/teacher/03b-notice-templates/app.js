/* 老师端 · 通知模板 — prototype behavior.
   Deep links: ?state=mine | create | edit&id=m1 | delete&id=m1
   Contract gap: GET /teacher/notices/templates does not return
   scope / owner_type, so the prototype carries `template_scope`
   ("school" | "personal") on each row to split the two groups. */
(function () {
  "use strict";

  const app = document.querySelector(".mp-app");
  const main = document.getElementById("main");
  const back = document.getElementById("back");
  const tabs = Array.from(document.querySelectorAll(".segment"));
  const schoolSection = document.getElementById("school-section");
  const mineSection = document.getElementById("mine-section");
  const schoolList = document.getElementById("school-list");
  const mineList = document.getElementById("mine-list");
  const schoolCount = document.getElementById("school-count");
  const mineCount = document.getElementById("mine-count");
  const mineEmpty = document.getElementById("mine-empty");
  const newTemplate = document.getElementById("new-template");

  const tplLayer = document.getElementById("tpl-layer");
  const tplScrim = document.getElementById("tpl-scrim");
  const tplClose = document.getElementById("tpl-close");
  const tplSheetTitle = document.getElementById("tpl-sheet-title");
  const tplTitleInput = document.getElementById("tpl-title-input");
  const tplBodyInput = document.getElementById("tpl-body-input");
  const tplError = document.getElementById("tpl-error");
  const tplCancel = document.getElementById("tpl-cancel");
  const tplSave = document.getElementById("tpl-save");
  const categoryChips = Array.from(
    document.querySelectorAll("#tpl-categories .chip")
  );

  const deleteLayer = document.getElementById("delete-layer");
  const deleteScrim = document.getElementById("delete-scrim");
  const deleteCopy = document.getElementById("delete-copy");
  const deleteCancel = document.getElementById("delete-cancel");
  const deleteConfirm = document.getElementById("delete-confirm");

  const toast = window.TeacherDNA.toast;

  const CATEGORY = {
    homework: "作业",
    bring: "带物",
    activity: "活动",
    health: "健康",
    other: "其他",
  };

  // 园所模板由园所维护，老师只读；使用次数只用于判断哪条最常用。
  let schoolTemplates = [
    {
      id: "s1",
      template_scope: "school",
      category: "bring",
      title: "明天请带水壶",
      content:
        "明天户外活动时间较长，请给孩子带一个装满温水的水壶，贴上名字。",
      uses: 23,
    },
    {
      id: "s2",
      template_scope: "school",
      category: "activity",
      title: "亲子运动会招募",
      content: "亲子运动会招募 8 组家庭，请愿意参加的家长在群里接龙。",
      uses: 8,
    },
    {
      id: "s3",
      template_scope: "school",
      category: "health",
      title: "流感季健康提醒",
      content:
        "近期流感多发，请家长每天给孩子测量体温，有发热咳嗽及时告知老师。",
      uses: 15,
    },
    {
      id: "s4",
      template_scope: "school",
      category: "bring",
      title: "周五带换洗衣物",
      content: "周五有玩水活动，请给孩子准备一套换洗衣物和一条干毛巾。",
      uses: 11,
    },
    {
      id: "s5",
      template_scope: "school",
      category: "other",
      title: "家长会通知",
      content: "本周五下午 16:30 召开家长会，请家长提前十分钟到园。",
      uses: 6,
    },
  ];

  let mineTemplates = [
    {
      id: "m1",
      template_scope: "personal",
      category: "activity",
      title: "秋游报名接龙",
      content:
        "下周三上午亲子秋游，请家长在 11 月 22 日前确认是否参加，并在班级群接龙。",
      uses: 4,
    },
    {
      id: "m2",
      template_scope: "personal",
      category: "homework",
      title: "亲子阅读打卡",
      content: "本周亲子阅读打卡 3 次，请家长拍下共读照片发到班级群。",
      uses: 9,
    },
  ];

  const state = {
    tab: "school",
    editingId: null,
    pendingDelete: null,
    category: "homework",
    lastTrigger: null,
  };

  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  function findTemplate(id) {
    return (
      schoolTemplates.find((item) => item.id === id) ||
      mineTemplates.find((item) => item.id === id) ||
      null
    );
  }

  function actionButtons(item, scope) {
    if (scope === "school") {
      return (
        `<button class="link-btn tpl-act" type="button" data-act="use" data-id="${item.id}">使用</button>` +
        `<button class="link-btn tpl-act" type="button" data-act="clone" data-id="${item.id}">另存为我的模板</button>`
      );
    }
    return (
      `<button class="link-btn tpl-act" type="button" data-act="use" data-id="${item.id}">使用</button>` +
      `<button class="link-btn tpl-act" type="button" data-act="edit" data-id="${item.id}">编辑</button>` +
      `<button class="link-btn tpl-act tpl-act--danger" type="button" data-act="delete" data-id="${item.id}">删除</button>`
    );
  }

  function card(item, scope) {
    return (
      `<article class="tpl-item card" data-id="${item.id}" data-scope="${scope}">` +
      `<div class="tpl-item-top">` +
      `<span class="tpl-cat">${esc(CATEGORY[item.category] || "通知")}</span>` +
      `<span class="tpl-badge tpl-badge--${scope}">${scope === "school" ? "园所" : "我的"}</span>` +
      `</div>` +
      `<h3 class="tpl-item-title">${esc(item.title)}</h3>` +
      `<p class="tpl-item-body">${esc(item.content)}</p>` +
      `<div class="tpl-item-foot">` +
      `<span class="tpl-uses">使用 ${item.uses} 次</span>` +
      `<div class="tpl-actions">${actionButtons(item, scope)}</div>` +
      `</div>` +
      `</article>`
    );
  }

  function render() {
    schoolList.innerHTML = schoolTemplates.map((item) => card(item, "school")).join("");
    mineList.innerHTML = mineTemplates.map((item) => card(item, "mine")).join("");
    schoolCount.textContent = schoolTemplates.length + " 个";
    mineCount.textContent = mineTemplates.length + " 个";
    mineEmpty.hidden = mineTemplates.length > 0;

    tabs.forEach((tab) => {
      const on = tab.dataset.tab === state.tab;
      tab.classList.toggle("is-on", on);
      tab.setAttribute("aria-selected", String(on));
    });
    schoolSection.hidden = state.tab !== "school";
    mineSection.hidden = state.tab !== "mine";

    if (main) main.scrollTop = 0;
    syncState();
  }

  function syncState() {
    if (!deleteLayer.hidden) app.dataset.state = "delete";
    else if (!tplLayer.hidden) app.dataset.state = state.editingId ? "edit" : "create";
    else app.dataset.state = state.tab;
  }

  function openLayer(layer, trigger) {
    state.lastTrigger = trigger || null;
    layer.hidden = false;
    app.classList.add("is-sheet-open");
    const focusTarget = layer.querySelector(".sheet-close") || layer.querySelector("button");
    if (focusTarget) focusTarget.focus({ preventScroll: true });
    syncState();
  }

  function closeLayer(layer) {
    if (layer.hidden) return;
    layer.hidden = true;
    if (tplLayer.hidden && deleteLayer.hidden) {
      app.classList.remove("is-sheet-open");
    }
    const trigger = state.lastTrigger;
    state.lastTrigger = null;
    if (trigger && document.contains(trigger)) trigger.focus({ preventScroll: true });
    syncState();
  }

  function setCategory(key) {
    state.category = key;
    categoryChips.forEach((chip) => {
      const on = chip.dataset.category === key;
      chip.classList.toggle("is-on", on);
      chip.setAttribute("aria-pressed", String(on));
    });
  }

  function openCreate(trigger) {
    state.editingId = null;
    tplSheetTitle.textContent = "新建模板";
    tplSave.textContent = "保存";
    tplTitleInput.value = "";
    tplBodyInput.value = "";
    setCategory("homework");
    tplError.hidden = true;
    openLayer(tplLayer, trigger);
    tplTitleInput.focus({ preventScroll: true });
  }

  function openEdit(id, trigger) {
    const item = mineTemplates.find((entry) => entry.id === id);
    if (!item) {
      toast("模板不存在，请刷新后重试");
      return;
    }
    state.editingId = item.id;
    tplSheetTitle.textContent = "编辑模板";
    tplSave.textContent = "保存修改";
    tplTitleInput.value = item.title;
    tplBodyInput.value = item.content;
    setCategory(item.category);
    tplError.hidden = true;
    openLayer(tplLayer, trigger);
    tplTitleInput.focus({ preventScroll: true });
  }

  function saveTemplate() {
    const title = tplTitleInput.value.trim();
    const content = tplBodyInput.value.trim();
    if (!title || !content) {
      tplError.hidden = false;
      (title ? tplBodyInput : tplTitleInput).focus({ preventScroll: true });
      return;
    }

    if (state.editingId) {
      const item = mineTemplates.find((entry) => entry.id === state.editingId);
      if (!item) {
        toast("模板不存在，请刷新后重试");
        return;
      }
      item.title = title;
      item.content = content;
      item.category = state.category;
      toast("已更新模板");
    } else {
      mineTemplates.unshift({
        id: "m" + Date.now(),
        template_scope: "personal",
        category: state.category,
        title,
        content,
        uses: 0,
      });
      toast("已存为我的模板");
    }

    state.editingId = null;
    state.tab = "mine";
    closeLayer(tplLayer);
    render();
  }

  function cloneTemplate(id) {
    const item = schoolTemplates.find((entry) => entry.id === id);
    if (!item) return;
    mineTemplates.unshift({
      id: "m" + Date.now(),
      template_scope: "personal",
      category: item.category,
      title: item.title,
      content: item.content,
      uses: 0,
    });
    state.tab = "mine";
    render();
    toast("已存为我的模板");
  }

  function openDelete(id, trigger) {
    const item = mineTemplates.find((entry) => entry.id === id);
    if (!item) {
      toast("模板不存在，请刷新后重试");
      return;
    }
    state.pendingDelete = item.id;
    deleteCopy.textContent =
      "确定删除「" + item.title + "」？删除后不能恢复；已经发布的通知不受影响。";
    openLayer(deleteLayer, trigger);
  }

  function confirmDelete() {
    const index = mineTemplates.findIndex((entry) => entry.id === state.pendingDelete);
    state.pendingDelete = null;
    closeLayer(deleteLayer);
    if (index >= 0) {
      mineTemplates.splice(index, 1);
      render();
      toast("已删除模板");
    }
  }

  function useTemplate(id) {
    const item = findTemplate(id);
    if (!item) return;
    // 03 的 restoreFromParams 读这些字段；范围 / 确认 / 时间由老师到 03 再设。
    const params = new URLSearchParams({
      state: "ready",
      title: item.title,
      content: item.content,
      category: item.category,
      classes: "1",
      need_confirm: "0",
      send: "now",
      attachments: "0",
    });
    window.location.href = "../03-notice-create/index.html?" + params.toString();
  }

  function onListClick(event) {
    const button = event.target.closest("[data-act]");
    if (!button) return;
    const id = button.dataset.id;
    switch (button.dataset.act) {
      case "use":
        useTemplate(id);
        break;
      case "clone":
        cloneTemplate(id);
        break;
      case "edit":
        openEdit(id, button);
        break;
      case "delete":
        openDelete(id, button);
        break;
    }
  }

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      state.tab = tab.dataset.tab;
      render();
    });
  });

  schoolList.addEventListener("click", onListClick);
  mineList.addEventListener("click", onListClick);

  categoryChips.forEach((chip) => {
    chip.addEventListener("click", () => setCategory(chip.dataset.category));
  });

  newTemplate.addEventListener("click", () => openCreate(newTemplate));
  tplClose.addEventListener("click", () => closeLayer(tplLayer));
  tplCancel.addEventListener("click", () => closeLayer(tplLayer));
  tplScrim.addEventListener("click", () => closeLayer(tplLayer));
  tplSave.addEventListener("click", saveTemplate);

  [tplTitleInput, tplBodyInput].forEach((input) => {
    input.addEventListener("input", () => {
      tplError.hidden = true;
    });
  });

  deleteScrim.addEventListener("click", () => closeLayer(deleteLayer));
  deleteCancel.addEventListener("click", () => closeLayer(deleteLayer));
  deleteConfirm.addEventListener("click", confirmDelete);

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!deleteLayer.hidden) {
      event.preventDefault();
      closeLayer(deleteLayer);
      return;
    }
    if (!tplLayer.hidden) {
      event.preventDefault();
      closeLayer(tplLayer);
    }
  });

  back.addEventListener("click", () => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("from") === "gallery") {
      window.location.href = "../../index.html";
      return;
    }
    const ref = document.referrer || "";
    if (ref.includes("03-notice-create")) history.back();
    else toast("返回上一页");
  });

  /* ---------- boot ---------- */

  const params = new URLSearchParams(window.location.search);
  const stateName = params.get("state") || "school";
  const deepId = params.get("id") || "m1";

  if (stateName === "mine" || stateName === "edit" || stateName === "delete") {
    state.tab = "mine";
  }
  render();

  if (stateName === "create") {
    openCreate(newTemplate);
  } else if (stateName === "edit") {
    openEdit(deepId, null);
  } else if (stateName === "delete") {
    openDelete(deepId, null);
  }
})();
