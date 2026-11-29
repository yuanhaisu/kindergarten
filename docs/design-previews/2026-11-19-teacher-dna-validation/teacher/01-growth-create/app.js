(function () {
  "use strict";

  const app = document.querySelector(".mp-app");
  const main = document.getElementById("main");

  /* 演示时钟与 02/08/09/10/10a 共用 _shared/teacher-fixtures.js。 */
  const TeacherFixtures = window.TeacherFixtures;
  if (!TeacherFixtures) {
    console.error("01-growth-create: 缺少 _shared/teacher-fixtures.js，日期回落到 11 月 20 日");
  } else {
    TeacherFixtures.applyClock(app);
  }
  const TODAY_LABEL = TeacherFixtures
    ? TeacherFixtures.DEMO_CLOCK.todayLabel
    : "今天 · 11 月 20 日 周五";

  const pageTitle = document.getElementById("page-title");
  const dateRow = document.getElementById("date-row");
  const dateLabel = document.getElementById("date-label");
  const scopeRow = document.getElementById("scope-row");
  const extra = document.getElementById("extra");
  const extraMeta = document.getElementById("extra-meta");
  const photoGrid = document.getElementById("photo-grid");
  const addPhoto = document.getElementById("add-photo");
  const photoTile = document.getElementById("photo-tile");
  const photoName = document.getElementById("photo-name");
  const removePhoto = document.getElementById("remove-photo");
  const photoCount = document.getElementById("photo-count");
  const aiRow = document.getElementById("ai-row");
  const note = document.getElementById("note");
  const charCount = document.getElementById("char-count");
  const noteMic = document.getElementById("note-mic");
  const noteMicLabel = document.getElementById("note-mic-label");
  const noteRecord = document.getElementById("note-record");
  const noteRecordTime = document.getElementById("note-record-time");
  const noteRecordHint = document.getElementById("note-record-hint");
  const noteRecordCancel = document.getElementById("note-record-cancel");
  const transcribeNote = document.getElementById("transcribe-note");
  const scopeValue = document.getElementById("scope-value");
  const scopeLink = document.getElementById("scope-link");
  const scopeClass = document.getElementById("scope-class");
  const dockScope = document.getElementById("dock-scope");
  const dockHint = document.getElementById("dock-hint");
  const publish = document.getElementById("publish");
  const viewRecord = document.getElementById("view-record");
  const successStrip = document.getElementById("success-strip");
  const successScope = document.getElementById("success-scope");
  const writeAnother = document.getElementById("write-another");
  const extraToggle = document.getElementById("extra-toggle");
  const extraBody = document.getElementById("extra-body");
  const parentScrim = document.getElementById("parent-scrim");
  const parentSheet = document.getElementById("parent-sheet");
  const parentList = document.getElementById("parent-list");
  const parentCount = document.getElementById("parent-count");
  const parentConfirm = document.getElementById("parent-confirm");
  const parentClose = document.getElementById("parent-close");

  // 与 _shared/mock-data.json → class.students 对齐（id 1–28）。
  const STUDENTS = [
    "乐乐", "朵朵", "果果", "糖糖", "淘淘", "安安", "小宇", "辰辰",
    "悦悦", "米粒", "小满", "多多", "悠悠", "暖暖", "小北", "皮皮",
    "笑笑", "一诺", "子墨", "依米", "可乐", "小禾", "阿宝", "圆圆",
    "可心", "小鹿", "凡凡", "小雅"
  ];

  const state = {
    mode: "create",
    recordId: "101",
    hasPhoto: false,
    scope: "class",
    selected: new Set(),
    published: false
  };

  // 07 RECORDS 的投影，供编辑态预填使用。
  const SOURCE_RECORDS = {
    "101": { date: "11 月 20 日 周五 · 10:20", shortDate: "今天 · 11 月 20 日 周五", child: "乐乐", content: "今天第一次自己系好了鞋带。", tags: ["自理", "专注"], media: 1 },
    "102": { date: "11 月 20 日 周五 · 10:05", shortDate: "今天 · 11 月 20 日 周五", child: "朵朵", content: "户外活动时，她主动拉着新同学一起玩。", tags: ["交往", "户外"], media: 1 },
    "103": { date: "11 月 20 日 周五 · 09:30", shortDate: "今天 · 11 月 20 日 周五", child: null, content: "晨间活动，孩子们在自然角发现了第一片变红的叶子。", tags: ["观察", "自然"], media: 3 },
    "104": { date: "11 月 19 日 周四 · 15:40", shortDate: "昨天 · 11 月 19 日 周四", child: "果果", content: "午睡起来自己叠好了小被子。", tags: ["自理"], media: 1 },
    "105": { date: "11 月 18 日 周三 · 11:00", shortDate: "11 月 18 日 周三", child: null, content: "今天的音乐课，孩子们跟着节奏拍手。", tags: ["音乐", "节奏"], media: 0 },
    "106": { date: "11 月 17 日 周二 · 12:10", shortDate: "11 月 17 日 周二", child: "安安", content: "安安今天主动帮老师分发餐具。", tags: ["助人"], media: 2 },
    "107": { date: "11 月 14 日 周六 · 10:30", shortDate: "11 月 14 日 周六", child: null, content: "第一次尝试用树叶做拼贴画。", tags: ["艺术", "动手"], media: 4 },
    "108": { date: "11 月 13 日 周五 · 16:20", shortDate: "11 月 13 日 周五", child: "悦悦", content: "悦悦在阅读角给小朋友讲了一页绘本。", tags: ["语言", "表达"], media: 1 }
  };

  let draftSelected = new Set();
  let parentTrigger = null;
  let micPhase = "idle";
  let micSeconds = 0;
  let recordTimer = null;
  let tickTimer = null;
  let transcribeTimer = null;

  const TRANSCRIPT = "今天户外活动时，乐乐主动帮小朋友捡起了掉落的玩具。";
  const toast = window.TeacherDNA.toast;

  // 生产口径：企业主体小程序接 WechatSI 插件（startRecord / onStop / translate）。
  // 本页只模拟按钮状态和转写结果，不伪造插件调用。
  function clearMicTimers() {
    window.clearTimeout(recordTimer);
    window.clearTimeout(transcribeTimer);
    window.clearInterval(tickTimer);
    recordTimer = null;
    transcribeTimer = null;
    tickTimer = null;
  }

  function renderMicPhase() {
    const recording = micPhase === "recording";
    const transcribing = micPhase === "transcribing";
    noteMic.setAttribute("aria-pressed", String(recording));
    noteMic.disabled = transcribing;
    noteMicLabel.textContent = recording ? "停止" : transcribing ? "转写中" : "语音转文字";
    noteRecord.hidden = micPhase === "idle";
    noteRecord.dataset.phase = transcribing ? "transcribing" : "recording";
    noteRecordHint.textContent = transcribing ? "正在转成文字…" : "正在听…";
  }

  function tickRecord() {
    micSeconds += 1;
    noteRecordTime.textContent = Math.floor(micSeconds / 60) + ":" + String(micSeconds % 60).padStart(2, "0");
  }

  function startRecording() {
    clearMicTimers();
    micSeconds = 0;
    noteRecordTime.textContent = "0:00";
    transcribeNote.hidden = true;
    micPhase = "recording";
    renderMicPhase();
    tickTimer = window.setInterval(tickRecord, 1000);
    recordTimer = window.setTimeout(stopRecording, 2200);
  }

  function stopRecording() {
    if (micPhase !== "recording") return;
    clearMicTimers();
    micPhase = "transcribing";
    renderMicPhase();
    transcribeTimer = window.setTimeout(() => applyTranscription(TRANSCRIPT), 900);
  }

  function cancelRecording(restoreFocus) {
    clearMicTimers();
    const wasActive = micPhase !== "idle";
    micPhase = "idle";
    renderMicPhase();
    if (restoreFocus && wasActive) noteMic.focus({ preventScroll: true });
  }

  function applyTranscription(text) {
    micPhase = "idle";
    renderMicPhase();
    const existing = note.value.trim();
    note.value = (existing ? existing + " " : "") + text;
    if (note.value.length > note.maxLength) note.value = note.value.slice(0, note.maxLength);
    updateCount();
    renderPublish();
    transcribeNote.hidden = false;
    note.focus();
    const end = note.value.length;
    note.setSelectionRange(end, end);
  }

  function updateCount() {
    charCount.textContent = String(note.value.length);
  }

  function selectedNames() {
    return Array.from(state.selected)
      .sort((a, b) => Number(a) - Number(b))
      .map((id) => STUDENTS[Number(id) - 1])
      .filter(Boolean);
  }

  function renderScope() {
    const names = selectedNames();
    if (state.scope === "individual" && names.length === 0) state.scope = "class";
    const individual = state.scope === "individual" && names.length > 0;
    scopeLink.textContent = individual ? "修改" : "改为个人";
    scopeClass.hidden = !individual;
    const label = individual ? names.join("、") + "的家长" : "小一班 · 28 位家长";
    const detail = individual ? label + " · " + names.length + " 位" : label;
    scopeValue.textContent = detail;
    dockScope.textContent = label + "可见";
    successScope.textContent = detail;
  }

  function renderPublish() {
    if (state.published) return;
    const ready = note.value.trim().length > 0;
    publish.disabled = !ready;
    if (state.mode === "edit") {
      dockHint.textContent = "保存后家长端同步更新";
    } else {
      dockHint.textContent = ready ? "发布后家长会收到通知" : "写一句即可发布";
    }
  }

  function setPhoto(value) {
    const changed = state.hasPhoto !== value;
    state.hasPhoto = value;
    if (changed) {
      state.scope = value ? "individual" : "class";
      state.selected = value ? new Set(["1"]) : new Set();
    }
    photoTile.hidden = !value;
    aiRow.hidden = !value;
    photoGrid.classList.toggle("is-single", !value);
    photoCount.textContent = (value ? 1 : 0) + " / 9";
    renderScope();
    renderPublish();
  }

  function setState(name) {
    cancelRecording(false);
    closeParentSheet(false);
    transcribeNote.hidden = true;
    state.mode = "create";
    app.dataset.mode = "create";
    pageTitle.textContent = "写成长记录";
    dateLabel.textContent = TODAY_LABEL;
    scopeRow.hidden = false;
    extra.hidden = false;
    note.placeholder = "今天有什么值得记住的？";
    extraMeta.textContent = "餐点 · 午睡 · 情绪 · 标签";
    publish.textContent = "发布";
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

  function renderParents() {
    parentList.innerHTML = STUDENTS.map((name, index) => {
      const id = String(index + 1);
      const checked = draftSelected.has(id);
      return (
        '<button class="parent-item" type="button" role="checkbox" aria-checked="' + checked + '" data-id="' + id + '">' +
          '<span class="parent-box' + (checked ? " is-checked" : "") + '" aria-hidden="true">' +
            (checked ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.2 4.2L19 7"/></svg>' : "") +
          '</span>' +
          '<span class="parent-avatar" aria-hidden="true">' + name.charAt(0) + '</span>' +
          '<span class="parent-name">' + name + '</span>' +
          '<span class="parent-rel">的家长</span>' +
        '</button>'
      );
    }).join("");
  }

  function renderParentFoot() {
    parentCount.textContent = "已选 " + draftSelected.size + " 位家长";
    parentConfirm.disabled = draftSelected.size === 0;
  }

  function openParentSheet(trigger) {
    if (!parentSheet.hidden) return;
    parentTrigger = trigger || scopeLink;
    const current = state.scope === "individual" && state.selected.size ? state.selected : null;
    draftSelected = new Set(current || (state.hasPhoto ? ["1"] : []));
    renderParents();
    renderParentFoot();
    parentScrim.hidden = false;
    parentSheet.hidden = false;
    app.classList.add("is-sheet-open");
    document.addEventListener("keydown", onParentKeydown);
    const initial = parentList.querySelector('[aria-checked="true"]') || parentList.querySelector(".parent-item") || parentClose;
    requestAnimationFrame(() => {
      initial.focus({ preventScroll: true });
      initial.scrollIntoView({ block: "nearest" });
    });
  }

  function closeParentSheet(returnFocus) {
    if (parentSheet.hidden) return;
    const trigger = parentTrigger;
    parentSheet.hidden = true;
    parentScrim.hidden = true;
    parentTrigger = null;
    app.classList.remove("is-sheet-open");
    document.removeEventListener("keydown", onParentKeydown);
    if (returnFocus && trigger) trigger.focus({ preventScroll: true });
  }

  function onParentKeydown(event) {
    if (parentSheet.hidden) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closeParentSheet(true);
      return;
    }
    if (event.key !== "Tab") return;
    const focusables = Array.from(parentSheet.querySelectorAll("button:not([disabled])"))
      .filter((element) => element.offsetParent !== null);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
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

  noteMic.addEventListener("click", () => {
    if (micPhase === "recording") {
      stopRecording();
      return;
    }
    if (micPhase === "transcribing") return;
    startRecording();
  });

  noteRecordCancel.addEventListener("click", () => cancelRecording(true));

  note.addEventListener("input", () => {
    transcribeNote.hidden = true;
    updateCount();
    renderPublish();
  });

  scopeLink.addEventListener("click", () => openParentSheet(scopeLink));
  scopeClass.addEventListener("click", () => {
    state.scope = "class";
    state.selected = new Set();
    renderScope();
    scopeLink.focus({ preventScroll: true });
  });

  parentScrim.addEventListener("click", () => closeParentSheet(true));
  parentClose.addEventListener("click", () => closeParentSheet(true));

  parentList.addEventListener("click", (event) => {
    const item = event.target.closest(".parent-item");
    if (!item) return;
    const id = item.dataset.id;
    if (draftSelected.has(id)) draftSelected.delete(id);
    else draftSelected.add(id);
    renderParents();
    renderParentFoot();
    const next = parentList.querySelector('[data-id="' + id + '"]');
    if (next) next.focus({ preventScroll: true });
  });

  parentConfirm.addEventListener("click", () => {
    if (!draftSelected.size) return;
    state.scope = "individual";
    state.selected = new Set(draftSelected);
    closeParentSheet(true);
    renderScope();
  });

  extraToggle.addEventListener("click", () => {
    const open = extraToggle.getAttribute("aria-expanded") === "true";
    extraToggle.setAttribute("aria-expanded", String(!open));
    extraBody.hidden = open;
  });

  function bindChip(chip, group) {
    const single = group.dataset.single === "true";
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
  }

  document.querySelectorAll(".extra-body .chips").forEach((group) => {
    group.querySelectorAll(".chip").forEach((chip) => bindChip(chip, group));
  });

  function tagGroup() {
    return document.querySelector('.extra-body .chips[data-group="tags"]');
  }

  // 编辑态要还原原记录的真实标签；常用标签之外的按需补进同一组，不另开表单。
  function ensureTagChips(tags) {
    const group = tagGroup();
    if (!group) return;
    const existing = new Set(Array.from(group.querySelectorAll(".chip"), (chip) => chip.textContent.trim()));
    tags.forEach((tag) => {
      if (existing.has(tag)) return;
      existing.add(tag);
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "chip";
      chip.textContent = tag;
      group.appendChild(chip);
      bindChip(chip, group);
    });
  }

  function selectTags(tags) {
    const group = tagGroup();
    if (!group) return;
    group.querySelectorAll(".chip").forEach((chip) => {
      chip.classList.toggle("is-on", tags.includes(chip.textContent.trim()));
    });
  }

  function detailHref() {
    return "../07-growth-detail/index.html?id=" + state.recordId + "&from=06";
  }

  function applyMode(mode) {
    const record = SOURCE_RECORDS[state.recordId] || SOURCE_RECORDS["101"];
    state.mode = mode;
    app.dataset.mode = mode;

    pageTitle.textContent = "编辑成长记录";
    dateLabel.textContent = record.shortDate;
    note.value = record.content;
    note.placeholder = "修改这条记录…";
    setPhoto(record.media > 0);
    if (record.child) {
      state.scope = "individual";
      state.selected = new Set([String(STUDENTS.indexOf(record.child) + 1)]);
    } else {
      state.scope = "class";
      state.selected = new Set();
    }
    renderScope();
    photoCount.textContent = (record.media || 0) + " / 9";
    photoName.textContent = record.child || "未标记";
    photoName.hidden = !record.child;
    ensureTagChips(record.tags);
    selectTags(record.tags);
    extraToggle.setAttribute("aria-expanded", "true");
    extraBody.hidden = false;
    extraMeta.textContent = record.tags.join(" · ");
    publish.textContent = "保存修改";
    updateCount();
    renderPublish();
    if (main) main.scrollTop = 0;
  }

  publish.addEventListener("click", () => {
    if (publish.disabled) return;
    cancelRecording(false);
    if (state.mode === "edit") {
      window.location.href = detailHref();
      return;
    }
    setState("published");
    toast("已发布，家长会收到通知");
  });

  writeAnother.addEventListener("click", () => {
    setState("empty");
  });

  viewRecord.addEventListener("click", () => {
    // 查看记录落在基线详情页（只读），与编辑保存后的去向保持一致。
    window.location.href = detailHref();
  });

  document.querySelector(".back").addEventListener("click", () => {
    if (params.get("from") === "gallery") {
      window.location.href = "../../index.html";
      return;
    }
    if (state.mode === "edit") {
      window.location.href = detailHref();
      return;
    }
    if (params.get("from") === "02") {
      // 发布后回到 02 要告诉它成长记录待办已完成，首页据此更新待处理数。
      const query = state.published ? "?growth_done=1" : "";
      window.location.href = "../02-home-feed/index.html" + query;
      return;
    }
    // 06 的「写记录」FAB 直开本页，地址里不带 from。HTTP 下看 referrer；
    // file:// 预览的 referrer 恒为空（实测），所以再用 history.back() 兜底。
    if (/06-growth-index/.test(document.referrer)) {
      window.location.href = "../06-growth-index/index.html";
      return;
    }
    if (window.history.length > 1) {
      window.history.back();
      return;
    }
    toast("返回上一页");
  });

  dateRow.addEventListener("click", () => {
    if (state.mode !== "create") {
      toast("已发布记录不能改日期");
      return;
    }
    toast("日期选择");
  });

  document.querySelector(".page-head .icon-btn:last-child").addEventListener("click", () => {
    toast("更多操作");
  });

  document.getElementById("ai-edit").addEventListener("click", (event) => {
    openParentSheet(event.currentTarget);
  });

  window.addEventListener("pagehide", () => cancelRecording(false));

  const params = new URLSearchParams(window.location.search);
  const initial = params.get("state");
  state.recordId = params.get("id") || "101";
  const mode = initial === "edit" ? "edit" : "create";
  setState(mode === "create" && (initial === "ready" || initial === "published") ? initial : "empty");
  if (mode !== "create") {
    applyMode(mode);
    app.dataset.state = mode;
  }
})();
