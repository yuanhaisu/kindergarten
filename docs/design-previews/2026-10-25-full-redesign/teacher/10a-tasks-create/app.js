(function () {
  "use strict";

  const app = document.querySelector(".mp-app");
  const main = document.getElementById("main");
  const dock = document.querySelector(".dock");
  const toast = window.TeacherDNA.toast;
  const $ = (id) => document.getElementById(id);

  // The share sheet is modal; background content must leave the tab order and
  // the accessibility tree until it closes.
  function setBackgroundInert(on) {
    [main, dock].forEach((el) => {
      if (!el) return;
      if (on) {
        el.setAttribute("inert", "");
        el.setAttribute("aria-hidden", "true");
      } else {
        el.removeAttribute("inert");
        el.removeAttribute("aria-hidden");
      }
    });
  }

  // A0 design fixture (#186): this batch only creates record tasks. The
  // marker is not a production payload field; see TASK-RECORD-PRODUCT.md.
  const TaskFixtures = window.TaskFixtures;

  // 班级与家长账号数与 02/08/09/10 共用 _shared/teacher-fixtures.js。
  const TeacherFixtures = window.TeacherFixtures;
  if (!TeacherFixtures) {
    console.error("10a-tasks-create: 缺少 _shared/teacher-fixtures.js，班级数字回落到静态值");
  } else {
    TeacherFixtures.applyClock(document.querySelector(".mp-app"));
  }
  const CLASS = {
    name: TeacherFixtures ? TeacherFixtures.CLASS.name : "小一班",
    parentCount: TeacherFixtures ? TeacherFixtures.PARENT_ACCOUNTS.total : 28
  };
  // P0 编辑身份：10 的编辑入口带 id；这里按同一个 id 取任务，
  // 未知 id 回落 301，新建流程（无 id）不受影响。
  const pageParams = new URLSearchParams(window.location.search);
  const requestedTaskId = Number(pageParams.get("id")) || 301;
  const EDIT_TASK =
    TaskFixtures && TaskFixtures.TASKS_BY_ID
      ? TaskFixtures.TASKS_BY_ID[requestedTaskId] || TaskFixtures.TASK_301
      : TaskFixtures && TaskFixtures.TASK_301;
  // T14：编辑锁的提交数与 10 详情同源；没有共享夹具时退回笼统文案。
  const LOCK_SUBMISSION_COUNT = EDIT_TASK ? EDIT_TASK.submissionCount : 0;
  const FREQ_LABELS = { once: "一次性", daily: "每日", weekly: "每周" };
  const FREQ_KEYS = { 一次性: "once", 每日: "daily", 每周: "weekly" };
  const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

  // 本页取 _shared/mock-data.json 的前 6 位幼儿做样例；生产由
  // GET /teacher/class/students 提供搜索/分页。
  const STUDENTS = [
    { student_id: 1, name: "乐乐", guardian: "妈妈" },
    { student_id: 2, name: "朵朵", guardian: "妈妈" },
    { student_id: 3, name: "果果", guardian: "爸爸" },
    { student_id: 5, name: "淘淘", guardian: "爷爷" },
    { student_id: 6, name: "安安", guardian: "妈妈" },
    { student_id: 7, name: "小宇", guardian: "妈妈" },
  ];

  // A record task has no public / star / voice choice: the family submits
  // text or photos and the teacher responds with a sticker plus text.
  const BASE = {
    title: "",
    description: "",
    requirements: "记录一句话，或传一张阅读照片",
    learning_link: "",
    scope: "class",
    target_student_id: null,
    frequency: "once",
    start_date: "2026-11-20",
    end_date: "2026-11-27",
    allow_late_submission: false,
  };

  const FILLED = Object.assign({}, BASE, {
    title: "每日阅读10分钟",
    description: "每天陪孩子阅读10分钟绘本",
    learning_link: "延续本周班级的「秋天的叶子」主题",
    frequency: "daily",
  });

  const INDIVIDUAL = Object.assign({}, FILLED, { scope: "individual" });

  // Edit mode prefills the task named by ?id= (301 when absent): its own
  // scope / frequency / dates, matching the 09 card and the 10 detail.
  // `edit` has no submissions yet, so every field stays open; `edit-locked`
  // already has family submissions, so only description / requirements /
  // allow-late may change.
  const EDIT = EDIT_TASK
    ? Object.assign({}, FILLED, {
        title: EDIT_TASK.title,
        description: EDIT_TASK.description,
        learning_link: EDIT_TASK.id === 301 ? "延续本周班级的「秋天的叶子」主题" : "",
        scope: EDIT_TASK.targetStudentId > 0 ? "individual" : "class",
        target_student_id: EDIT_TASK.targetStudentId > 0 ? EDIT_TASK.targetStudentId : null,
        frequency: FREQ_KEYS[EDIT_TASK.frequencyLabel] || "once",
        start_date: EDIT_TASK.startDate,
        end_date: EDIT_TASK.endDate,
        allow_late_submission: Boolean(EDIT_TASK.allowLate),
      })
    : Object.assign({}, FILLED, {
        start_date: "2026-11-17",
        end_date: "2026-11-23",
      });
  const EDIT_LOCKED = Object.assign({}, EDIT);

  const PRESETS = {
    default: BASE,
    filled: FILLED,
    late: Object.assign({}, FILLED, { allow_late_submission: true }),
    picker: Object.assign({}, INDIVIDUAL, { target_student_id: null }),
    created: FILLED,
    "share-card": FILLED,
    error: FILLED,
    "created-individual": Object.assign({}, INDIVIDUAL, { target_student_id: 1 }),
    "share-card-individual": Object.assign({}, INDIVIDUAL, { target_student_id: 1 }),
    edit: EDIT,
    "edit-locked": EDIT_LOCKED,
    updated: EDIT,
  };

  const STATES = Object.keys(PRESETS);
  const CREATED_STATES = ["created", "share-card", "created-individual", "share-card-individual", "updated"];
  const EDIT_STATES = ["edit", "edit-locked"];
  const isCreatedMode = (value) => CREATED_STATES.includes(value);
  const isEditMode = (value) => EDIT_STATES.includes(value);
  const requestedState = pageParams.get("state") || "default";
  const initialState = STATES.includes(requestedState) ? requestedState : "default";

  let mode = initialState;
  let form = Object.assign({}, PRESETS[initialState]);
  let created = null;
  // After a locked save, 「继续编辑」 must come back to the locked form.
  let editLockState = initialState === "edit-locked" ? "edit-locked" : "edit";
  let shareReturnMode = initialState === "share-card"
    ? "created"
    : initialState === "share-card-individual"
      ? "created-individual"
      : null;
  let shareOpener = null;
  let pickerOpener = null;
  let pickerReturnMode = "default";

  function isLocked() {
    return mode === "edit-locked";
  }

  const els = {
    pageTitle: $("page-title"),
    headSub: $("head-sub"),
    form: $("task-form"),
    title: $("task-title"),
    desc: $("task-desc"),
    requirements: $("task-requirements"),
    learning: $("learning-link"),
    titleCount: $("title-count"),
    descCount: $("desc-count"),
    requirementsCount: $("requirements-count"),
    learningCount: $("learning-count"),
    fieldTitle: $("field-title"),
    fieldDesc: $("field-desc"),
    fieldRequirements: $("field-requirements"),
    fieldLearning: $("field-learning"),
    fieldScope: $("field-scope"),
    fieldFrequency: $("field-frequency"),
    fieldDates: $("field-dates"),
    titleLock: $("title-lock"),
    learningLock: $("learning-lock"),
    scopeLock: $("scope-lock"),
    frequencyLock: $("frequency-lock"),
    datesLock: $("dates-lock"),
    restrictionStrip: $("restriction-strip"),
    restrictionTitle: $("restriction-title"),
    restrictionCopy: $("restriction-copy"),
    scopeHint: $("scope-hint"),
    childField: $("child-field"),
    childPicker: $("child-picker"),
    childAvatar: $("child-avatar"),
    childName: $("child-name"),
    childNote: $("child-note"),
    childPickerAction: $("child-picker-action"),
    lateHint: $("late-hint"),
    startDate: $("start-date"),
    endDate: $("end-date"),
    startLabel: $("start-label"),
    endLabel: $("end-label"),
    successStrip: $("success-strip"),
    successTitle: $("success-title"),
    successSub: $("success-sub"),
    failStrip: $("fail-strip"),
    retry: $("retry"),
    createdPanel: $("created-panel"),
    createdTitle: $("created-title"),
    createdDesc: $("created-desc"),
    createdMeta: $("created-meta"),
    createdLink: $("created-link"),
    createdType: $("created-type"),
    notifyLineText: $("notify-line-text"),
    createdShare: $("created-share"),
    createdShareText: $("created-share-text"),
    createdView: $("created-view"),
    dockScope: $("dock-scope"),
    dockHint: $("dock-hint"),
    create: $("create"),
    createAnother: $("create-another"),
    shareLayer: $("share-layer"),
    shareBackdrop: $("share-backdrop"),
    shareSheet: document.querySelector(".share-sheet"),
    shareClose: $("share-close"),
    shareNative: $("share-native"),
    shareSave: $("share-save"),
    shareCard: $("share-card"),
    shareSub: $("share-sub"),
    shareTitle: $("share-task-title"),
    shareClass: $("share-task-class"),
    shareScope: $("share-task-scope"),
    shareRequirement: $("share-task-requirement"),
    shareDeadline: $("share-task-deadline"),
    pickerLayer: $("picker-layer"),
    pickerSheet: document.querySelector(".picker-sheet"),
    pickerBackdrop: $("picker-backdrop"),
    pickerClose: $("picker-close"),
    pickerSearch: $("picker-search"),
    pickerList: $("picker-list"),
  };

  function dateParts(iso) {
    return iso.split("-").map(Number);
  }

  function formatLong(iso) {
    const [y, m, d] = dateParts(iso);
    const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return m + "月" + d + "日 " + WEEKDAYS[weekday];
  }

  function formatShort(iso) {
    const [, m, d] = dateParts(iso);
    return m + "月" + d + "日";
  }

  function formatRange(start, end) {
    return formatShort(start) + "–" + formatShort(end);
  }

  function studentById(id) {
    return STUDENTS.find((student) => student.student_id === Number(id)) || null;
  }

  function selectedStudent() {
    return studentById(form.target_student_id);
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    }[ch]));
  }

  function canSubmit() {
    const filled = form.title.trim() !== "" && form.learning_link.trim() !== "";
    if (form.scope === "class") return filled;
    return filled && Boolean(selectedStudent());
  }

  function snapshotTask() {
    return {
      title: form.title.trim(),
      description: form.description.trim(),
      // Contract takes an array; the form exposes one requirement line for now.
      requirements: form.requirements.trim() ? [form.requirements.trim()] : [],
      learning_link: form.learning_link.trim(),
      scope: form.scope,
      target_student_id: form.scope === "individual" ? form.target_student_id : null,
      frequency: form.frequency,
      start_date: form.start_date,
      end_date: form.end_date,
      allow_late_submission: Boolean(form.allow_late_submission),
    };
  }

  function formFromTask(task) {
    return {
      title: task.title,
      description: task.description,
      requirements: task.requirements && task.requirements[0] ? task.requirements[0] : "",
      learning_link: task.learning_link,
      scope: task.scope,
      target_student_id: task.target_student_id,
      frequency: task.frequency,
      start_date: task.start_date,
      end_date: task.end_date,
      allow_late_submission: Boolean(task.allow_late_submission),
    };
  }

  function syncSegments() {
    document.querySelectorAll("[data-scope]").forEach((btn) => {
      const on = btn.dataset.scope === form.scope;
      btn.classList.toggle("is-on", on);
      btn.setAttribute("aria-pressed", String(on));
    });
    document.querySelectorAll("[data-frequency]").forEach((btn) => {
      const on = btn.dataset.frequency === form.frequency;
      btn.classList.toggle("is-on", on);
      btn.setAttribute("aria-pressed", String(on));
    });
    document.querySelectorAll("[data-late]").forEach((btn) => {
      const on = (btn.dataset.late === "on") === form.allow_late_submission;
      btn.classList.toggle("is-on", on);
      btn.setAttribute("aria-pressed", String(on));
    });
  }

  function syncLockedControls() {
    const locked = isLocked();
    [els.title, els.learning, els.startDate, els.endDate, els.childPicker].forEach((el) => {
      if (el) el.disabled = locked;
    });
    document.querySelectorAll("[data-scope], [data-frequency]").forEach((btn) => {
      btn.disabled = locked;
    });
    const fields = [
      [els.fieldTitle, els.titleLock],
      [els.fieldLearning, els.learningLock],
      [els.fieldScope, els.scopeLock],
      [els.fieldFrequency, els.frequencyLock],
      [els.fieldDates, els.datesLock],
    ];
    fields.forEach(([field, note]) => {
      if (field) {
        field.classList.toggle("is-locked", locked);
        if (locked) field.setAttribute("data-locked", "true");
        else field.removeAttribute("data-locked");
      }
      if (note) note.hidden = !locked;
    });
    (els.restrictionStrip ? [els.restrictionStrip] : []).forEach((el) => {
      el.hidden = !locked;
    });
    if (els.restrictionTitle) {
      els.restrictionTitle.textContent =
        LOCK_SUBMISSION_COUNT > 0
          ? "已有 " + LOCK_SUBMISSION_COUNT + " 份家长提交"
          : "已有家长提交";
    }
  }

  function updateDateLabels() {
    els.startLabel.textContent = formatLong(form.start_date);
    els.endLabel.textContent = formatLong(form.end_date);
  }

  function shareCopyFor(task, updated) {
    const child = task.scope === "individual" ? studentById(task.target_student_id) : null;
    if (updated) {
      return child
        ? "已更新到家长端，转发给" + child.name + "家长后家长会看到"
        : "已更新到家长端，转发后家长会看到";
    }
    return child
      ? "已发布到家长端，转发给" + child.name + "家长后家长会看到"
      : "已发布到家长端，转发到班级群后家长会看到";
  }

  function renderCreated() {
    const task = created || snapshotTask();
    const child = task.scope === "individual" ? studentById(task.target_student_id) : null;
    const updated = mode === "updated";
    const copy = shareCopyFor(task, updated);

    els.successTitle.textContent = updated ? "任务已更新" : "任务已创建";
    els.successSub.textContent = copy;
    els.createdTitle.textContent = task.title;
    els.createdDesc.textContent = task.description;
    els.createdDesc.hidden = task.description === "";
    els.createdMeta.textContent =
      formatRange(task.start_date, task.end_date) +
      " · " + FREQ_LABELS[task.frequency] +
      " · " + (child ? child.name + " · 1 位家长" : task.scope === "class" ? "全班 " + CLASS.parentCount + " 人" : "个别幼儿") +
      " · " + (task.allow_late_submission ? "允许补交" : "截止后不可补交");
    els.createdLink.textContent = task.learning_link;
    els.createdType.textContent = "记录型";
    els.notifyLineText.textContent = copy;
    // The created page itself must name the single recipient; the share sheet
    // repeats it, but the teacher should not have to open the sheet to see it.
    els.createdShareText.textContent = child ? "分享给" + child.name + "家长" : "分享卡片";

    // A0 marker: the created summary is a record-task surface. The state name
    // replaces A0's placeholder with the real A state.
    TaskFixtures.markTask(
      document.querySelector("#created-panel .task-card"),
      TaskFixtures.FIXTURES.record,
      updated ? "updated" : "created"
    );
  }

  function renderDerived() {
    els.titleCount.textContent = form.title.length + "/40";
    els.descCount.textContent = form.description.length + "/200";
    els.requirementsCount.textContent = form.requirements.length + "/60";
    els.learningCount.textContent = form.learning_link.length + "/80";

    const classScope = form.scope === "class";
    const child = selectedStudent();
    const locked = isLocked();
    els.scopeHint.textContent = classScope
      ? "全班 " + CLASS.parentCount + " 位家长可见"
      : "仅该幼儿的家长可见，分享只发给这位家长";

    els.childField.hidden = classScope;
    els.childPicker.classList.toggle("is-empty", !child);
    els.childAvatar.textContent = child ? child.name.slice(0, 1) : "?";
    els.childName.textContent = child ? child.name : "请选择幼儿";
    els.childNote.textContent = child
      ? locked ? "仅该家长可见 · 不能更换" : "仅该家长可见"
      : "选择后只通知这位家长";
    els.childPickerAction.textContent = locked ? "已锁定" : child ? "更换" : "选择";
    els.childPicker.setAttribute("aria-label", locked ? "已锁定，当前 " + (child ? child.name : "未选择") : child ? "更换幼儿，当前 " + child.name : "选择幼儿");
    els.lateHint.textContent = form.allow_late_submission
      ? "截止后家长仍可补交"
      : "截止后任务自动结束，家长不能再提交；未提交名单保留「未提交」";

    syncLockedControls();

    const enabled = canSubmit();
    els.create.disabled = !enabled;
    els.create.textContent = isEditMode(mode) ? "保存修改" : "创建任务";

    if (isCreatedMode(mode)) {
      const updated = mode === "updated";
      els.dockScope.textContent = CLASS.name + " · " + (updated ? "已更新" : "已创建");
      els.dockHint.textContent = updated ? "修改已保存" : "分享卡片已生成";
      els.create.hidden = true;
      els.createAnother.hidden = false;
      els.createAnother.textContent = updated ? "继续编辑" : "再建一个";
      // 新建流程还没有任务 id：入口指向任务列表，避免打开别人的演示任务；
      // 编辑保存后任务已存在，入口改为打开正在编辑的那一条。
      els.createdView.hidden = false;
      els.createdView.textContent = updated ? "查看任务" : "去任务列表";
      return;
    }

    els.create.hidden = false;
    els.createAnother.hidden = true;

    if (isEditMode(mode)) {
      els.dockScope.textContent = classScope
        ? CLASS.name + " · 编辑任务"
        : child
          ? child.name + " · 编辑任务"
          : "个别幼儿 · 请选择幼儿";
      els.dockHint.textContent = locked
        ? "已有提交，只保存说明和要求"
        : enabled
          ? "保存后转发，家长会看到修改"
          : "填写标题和学习关系后可保存";
      return;
    }

    const scopeText = classScope
      ? "全班 " + CLASS.parentCount + " 人"
      : child
        ? child.name + " · 仅该家长可见"
        : "个别幼儿 · 请选择幼儿";
    els.dockScope.textContent = scopeText + " · " + FREQ_LABELS[form.frequency];
    els.dockHint.textContent = !classScope && !child
      ? "请选择幼儿后可创建"
      : enabled
        ? "发布后分享给家长"
        : "填写标题和学习关系后可创建";
  }

  function applyForm() {
    els.title.value = form.title;
    els.desc.value = form.description;
    els.requirements.value = form.requirements;
    els.learning.value = form.learning_link;
    els.startDate.value = form.start_date;
    els.endDate.value = form.end_date;
    updateDateLabels();
    syncSegments();
    renderDerived();
  }

  function headSubFor(next) {
    if (next === "edit") {
      const child = form.scope === "individual" ? selectedStudent() : null;
      const who = form.scope === "individual" ? (child ? child.name : "个别幼儿") : CLASS.name;
      return who + " · 还没有家长提交";
    }
    if (next === "edit-locked") {
      const child = form.scope === "individual" ? selectedStudent() : null;
      const who = form.scope === "individual" ? (child ? child.name : "个别幼儿") : CLASS.name;
      const submissions = LOCK_SUBMISSION_COUNT > 0
        ? "已有 " + LOCK_SUBMISSION_COUNT + " 份提交"
        : "已有家长提交";
      return who + " · " + submissions;
    }
    const task = created || snapshotTask();
    const child = task.scope === "individual" ? studentById(task.target_student_id) : null;
    const who = child ? child.name : CLASS.name;
    if (next === "updated") return who + " · 已更新到家长端";
    if (next === "created" || next === "share-card" || next === "created-individual" || next === "share-card-individual") {
      return who + " · 已发布到家长端";
    }
    return CLASS.name + " · 发布后转发给家长";
  }

  function setMode(next) {
    mode = next;
    if (next === "edit" || next === "edit-locked") editLockState = next;
    app.dataset.state = next;
    const createdMode = isCreatedMode(next);

    els.pageTitle.textContent = isEditMode(next) || next === "updated" ? "编辑任务" : "新建任务";
    els.headSub.textContent = headSubFor(next);
    els.form.hidden = createdMode;
    els.createdPanel.hidden = !createdMode;
    els.successStrip.hidden = !createdMode;
    els.failStrip.hidden = next !== "error";

    // A0 marker: the form is a record-task surface; the state names the mode.
    TaskFixtures.markTask(
      els.form,
      TaskFixtures.FIXTURES.record,
      next === "edit-locked" ? "edit-locked" : next === "edit" ? "edit" : "create"
    );

    if (createdMode) renderCreated();
    renderDerived();
    if (main) main.scrollTop = 0;
  }

  function renderShareCard() {
    const task = created || snapshotTask();
    const child = task.scope === "individual" ? studentById(task.target_student_id) : null;
    const requirement = task.requirements && task.requirements[0] ? task.requirements[0] : "";

    els.shareTitle.textContent = task.title;
    els.shareClass.textContent = child ? child.name + "家长 · 1 位" : CLASS.name;
    els.shareScope.hidden = !child;
    els.shareScope.textContent = child ? "仅发送给" + child.name + "家长" : "";
    els.shareRequirement.textContent = requirement;
    els.shareRequirement.hidden = requirement === "";
    // Reach, not a delivery or response promise: the parent will see it after
    // the teacher forwards, and the teacher "sees" a submission (never "已阅").
    els.shareDeadline.textContent = TaskFixtures.shareDeadlineText(formatShort(task.end_date));
    els.shareSub.textContent = child
      ? "分享给" + child.name + "家长最快；海报可保存后转发"
      : "分享到群最快；海报可保存后转发";
    // An individual task must not offer a group share; the same native sheet
    // is used, but the label names the one parent it is scoped to.
    els.shareNative.textContent = child ? "分享给" + child.name + "家长" : "分享到群";
    els.shareNative.dataset.shareTitle = task.title + (requirement ? "｜" + requirement : "");
    els.shareNative.dataset.shareImage = "../../_shared/task-cover-autumn.svg";
    els.shareNative.dataset.sharePath =
      "pages/tasks/detail?task_id=312&from=share" + (child ? "&student_id=" + child.student_id : "");
    els.shareCard.setAttribute("aria-label", "分享卡片预览：" + task.title);
  }

  function openShareSheet(opener) {
    renderShareCard();
    shareOpener = opener || els.createdShare;
    if (isCreatedMode(mode) && !mode.startsWith("share-card")) {
      shareReturnMode = mode;
      mode = created && created.scope === "individual" ? "share-card-individual" : "share-card";
      app.dataset.state = mode;
    }
    els.shareLayer.hidden = false;
    setBackgroundInert(true);
    els.shareClose.focus({ preventScroll: true });
  }

  function closeShareSheet(returnFocus) {
    if (els.shareLayer.hidden) return;
    els.shareLayer.hidden = true;
    setBackgroundInert(false);
    if (mode === "share-card" || mode === "share-card-individual") {
      setMode(shareReturnMode || "created");
    }
    if (returnFocus && shareOpener && document.contains(shareOpener)) {
      shareOpener.focus({ preventScroll: true });
    }
  }

  // ---------- individual child picker ----------

  function renderPickerList(query) {
    const needle = String(query || "").trim();
    const matches = STUDENTS.filter((student) => student.name.includes(needle));
    if (!matches.length) {
      els.pickerList.innerHTML = `<li class="picker-empty">没有找到「${escapeHtml(needle)}」</li>`;
      return;
    }
    els.pickerList.innerHTML = matches
      .map((student) => {
        const selected = form.target_student_id === student.student_id;
        const check = selected
          ? '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.2 4.2L19 7"/></svg>'
          : "";
        return `<li>
          <button class="picker-item" type="button" role="option" data-student-id="${student.student_id}" aria-selected="${selected}">
            <span class="picker-avatar" aria-hidden="true">${escapeHtml(student.name.slice(0, 1))}</span>
            <span class="picker-copy">
              <span class="picker-name">${escapeHtml(student.name)}</span>
              <span class="picker-meta">${escapeHtml(student.guardian)} · 仅这位家长会收到</span>
            </span>
            <span class="picker-check" aria-hidden="true">${check}</span>
          </button>
        </li>`;
      })
      .join("");
  }

  function openPickerSheet(opener) {
    if (isLocked()) return;
    pickerOpener = opener || els.childPicker;
    pickerReturnMode = mode === "picker" ? "default" : mode;
    els.pickerSearch.value = "";
    renderPickerList("");
    els.pickerLayer.hidden = false;
    setBackgroundInert(true);
    app.dataset.state = "picker";
    els.pickerSearch.focus({ preventScroll: true });
  }

  function closePickerSheet(returnFocus) {
    if (els.pickerLayer.hidden) return;
    els.pickerLayer.hidden = true;
    setBackgroundInert(false);
    if (mode === "picker") setMode(pickerReturnMode);
    else app.dataset.state = mode;
    if (returnFocus && pickerOpener && document.contains(pickerOpener)) {
      pickerOpener.focus({ preventScroll: true });
    }
  }

  function chooseStudent(id) {
    const student = studentById(id);
    if (!student || isLocked()) return;
    form.target_student_id = student.student_id;
    closePickerSheet(false);
    renderDerived();
    els.childPicker.focus({ preventScroll: true });
  }

  function saveTask() {
    if (form.scope === "individual" && !selectedStudent()) {
      toast("请选择幼儿");
      renderDerived();
      els.childPicker.focus({ preventScroll: true });
      return;
    }
    if (!canSubmit()) return;

    if (form.end_date < form.start_date) {
      toast("结束日期不能早于开始日期");
      return;
    }

    created = snapshotTask();
    if (isEditMode(mode)) {
      setMode("updated");
    } else {
      setMode("created");
    }
    els.createdShare.focus({ preventScroll: true });
  }

  function resetForm() {
    form = Object.assign({}, BASE);
    created = null;
    editLockState = "edit";
    applyForm();
    setMode("default");
    els.title.focus({ preventScroll: true });
  }

  function continueEdit() {
    if (!created) return;
    form = formFromTask(created);
    created = null;
    shareReturnMode = null;
    applyForm();
    setMode(editLockState);
    els.title.focus({ preventScroll: true });
  }

  document.querySelectorAll("[data-scope]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (isLocked()) return;
      form.scope = btn.dataset.scope;
      syncSegments();
      renderDerived();
    });
  });

  document.querySelectorAll("[data-frequency]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (isLocked()) return;
      form.frequency = btn.dataset.frequency;
      syncSegments();
      renderDerived();
    });
  });

  els.title.addEventListener("input", () => {
    if (isLocked()) {
      els.title.value = form.title;
      return;
    }
    form.title = els.title.value;
    renderDerived();
  });

  els.desc.addEventListener("input", () => {
    form.description = els.desc.value;
    renderDerived();
  });

  els.requirements.addEventListener("input", () => {
    form.requirements = els.requirements.value;
    renderDerived();
  });

  els.learning.addEventListener("input", () => {
    if (isLocked()) {
      els.learning.value = form.learning_link;
      return;
    }
    form.learning_link = els.learning.value;
    renderDerived();
  });

  document.querySelectorAll("[data-late]").forEach((btn) => {
    btn.addEventListener("click", () => {
      form.allow_late_submission = btn.dataset.late === "on";
      syncSegments();
      renderDerived();
    });
  });

  els.childPicker.addEventListener("click", () => openPickerSheet(els.childPicker));
  els.pickerClose.addEventListener("click", () => closePickerSheet(true));
  els.pickerBackdrop.addEventListener("click", () => closePickerSheet(true));
  els.pickerSearch.addEventListener("input", () => renderPickerList(els.pickerSearch.value));
  els.pickerList.addEventListener("click", (event) => {
    const option = event.target.closest("[data-student-id]");
    if (!option) return;
    chooseStudent(Number(option.dataset.studentId));
  });

  els.startDate.addEventListener("change", () => {
    if (isLocked()) {
      els.startDate.value = form.start_date;
      return;
    }
    const value = els.startDate.value;
    if (!value) {
      els.startDate.value = form.start_date;
      return;
    }
    form.start_date = value;
    if (form.end_date < form.start_date) {
      form.end_date = value;
      els.endDate.value = value;
    }
    updateDateLabels();
    renderDerived();
  });

  els.endDate.addEventListener("change", () => {
    if (isLocked()) {
      els.endDate.value = form.end_date;
      return;
    }
    const value = els.endDate.value;
    if (!value) {
      els.endDate.value = form.end_date;
      return;
    }
    if (value < form.start_date) {
      toast("结束日期不能早于开始日期");
      els.endDate.value = form.end_date;
      return;
    }
    form.end_date = value;
    updateDateLabels();
    renderDerived();
  });

  els.create.addEventListener("click", saveTask);
  els.createAnother.addEventListener("click", () => {
    if (mode === "updated") continueEdit();
    else resetForm();
  });

  els.createdShare.addEventListener("click", () => openShareSheet(els.createdShare));
  // 新建成功态还没有任务 id，入口去任务列表，不会把老师带到目录里的 301；
  // 编辑保存后任务已存在，才打开正在编辑的那一条。
  els.createdView.addEventListener("click", () => {
    if (mode !== "updated") {
      window.location.href = "../09-tasks-index/index.html";
      return;
    }
    window.location.href =
      "../10-tasks-detail/index.html?id=" + requestedTaskId + "&from=10";
  });
  els.retry.addEventListener("click", () => {
    created = snapshotTask();
    setMode("created");
    els.createdShare.focus({ preventScroll: true });
  });

  els.shareNative.addEventListener("click", () => toast("已打开微信分享面板"));
  els.shareSave.addEventListener("click", () => {
    const child = created && created.scope === "individual" ? studentById(created.target_student_id) : null;
    toast(child ? "海报已保存，可转发给" + child.name + "家长" : "海报已保存，可转发给家长");
  });
  els.shareClose.addEventListener("click", () => closeShareSheet(true));
  els.shareBackdrop.addEventListener("click", () => closeShareSheet(true));

  function activeSheet() {
    if (!els.pickerLayer.hidden) {
      return { layer: els.pickerSheet, close: () => closePickerSheet(true) };
    }
    if (!els.shareLayer.hidden) {
      return { layer: els.shareSheet, close: () => closeShareSheet(true) };
    }
    return null;
  }

  document.addEventListener("keydown", (event) => {
    const sheet = activeSheet();
    if (!sheet) return;

    if (event.key === "Escape") {
      event.preventDefault();
      sheet.close();
      return;
    }

    if (event.key !== "Tab") return;
    const focusables = Array.from(sheet.layer.querySelectorAll("button, input")).filter(
      (el) => !el.disabled && el.offsetParent !== null
    );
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
  });

  $("back").addEventListener("click", () => {
    const from = pageParams.get("from");
    // Edit is entered from the task detail; return to the same task it came
    // from, so the detail keeps its identity after an edit round-trip.
    if (from === "10") {
      window.location.href = "../10-tasks-detail/index.html?id=" + requestedTaskId;
      return;
    }
    window.TeacherDNA.backOrToast("返回上一页");
  });

  window.TeacherDNA.bindToasts();

  if (isCreatedMode(initialState)) {
    created = snapshotTask();
  }
  applyForm();
  setMode(initialState);

  if (initialState === "share-card" || initialState === "share-card-individual") {
    openShareSheet(els.createdShare);
  }
  if (initialState === "picker") openPickerSheet(els.childPicker);
  // 允许补交是 B/C 参考态：默认表单不出现该字段，深链打开时才显示并打标。
  if (initialState === "late") {
    document.getElementById("bc-banner").hidden = false;
    document.getElementById("late-readonly").hidden = true;
    document.getElementById("late-field").hidden = false;
    requestAnimationFrame(() => document.getElementById("late-field").scrollIntoView({ block: "center" }));
  }
})();
