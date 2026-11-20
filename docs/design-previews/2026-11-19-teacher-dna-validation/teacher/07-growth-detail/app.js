(function () {
  "use strict";

  const app = document.querySelector(".mp-app");
  const main = document.getElementById("main");
  const toast = window.TeacherDNA.toast;

  const $ = (id) => document.getElementById(id);

  const headSub = $("head-sub");
  const banner = $("expired-banner");
  const contactAdmin = $("contact-admin");
  const recordCard = $("record-card");
  const authorAvatar = $("author-avatar");
  const authorName = $("author-name");
  const recordMeta = $("record-meta");
  const scopePill = $("scope-pill");
  const recordText = $("record-text");
  const tagRow = $("tag-row");
  const recordPhoto = $("record-photo");
  const photoCaption = $("photo-caption");
  const obsToggle = $("obs-toggle");
  const obsSummary = $("obs-summary");
  const obsBody = $("obs-body");
  const relatedRow = $("related-row");
  const likesStat = $("likes-stat");
  const commentsStat = $("comments-stat");

  const commentsCard = $("comments-card");
  const commentsTotal = $("comments-total");
  const commentList = $("comment-list");
  const emptyBlock = $("comments-empty");
  const emptyCta = $("empty-cta");
  const blockedBlock = $("comments-blocked");
  const commentsRetry = $("comments-retry");

  const composerNote = $("composer-note");
  const composer = $("composer");
  const replyStrip = $("reply-strip");
  const replyName = $("reply-name");
  const cancelReply = $("cancel-reply");
  const commentInput = $("comment-input");
  const sendButton = $("send-comment");

  const errorBlock = $("error-block");
  const retry = $("retry");
  const deletedBlock = $("deleted-block");
  const backList = $("back-list");

  const dock = $("dock");
  const dockScope = $("dock-scope");
  const dockHint = $("dock-hint");
  const editAction = $("edit-action");
  const appendAction = $("append-action");

  // 文案与数值按 backend/api/api-teacher/06-growth.md 的字段投影；
  // 评论 total / root_total / has_more 见 comments 顶层包络。已读回执没有契约字段，不展示。
  const MEAL_LABEL = { 3: "好", 2: "一般", 1: "不好" };
  const QUALITY_LABEL = { 3: "很好", 2: "一般", 1: "不好" };
  const RELATION_LABEL = {
    father: "爸爸",
    mother: "妈妈",
    grandfather: "爷爷",
    grandmother: "奶奶",
    maternal_grandfather: "外公",
    maternal_grandmother: "外婆",
    uncle: "叔叔",
    aunt: "阿姨",
    other: "其他"
  };

  const RECORDS = {
    "101": {
      id: 101,
      creator: "王老师",
      dateLabel: "11 月 20 日 星期五",
      time: "10:20",
      headSub: "小一班 · 11 月 20 日 星期五 · 10:20",
      scopeLabel: "个体记录",
      content: "今天第一次自己系好了鞋带。",
      tags: ["自理", "专注"],
      photoCaption: "乐乐在鞋架前",
      relatedName: "乐乐",
      likes: 9,
      dockScope: "个体记录 · 乐乐",
      obs: { breakfast: 3, lunch: 3, dinner: 2, nap: 110, quality: 3, morning: 3, afternoon: 3 }
    },
    "104": {
      id: 104,
      creator: "王老师",
      dateLabel: "11 月 19 日 星期四",
      time: "15:40",
      headSub: "小一班 · 11 月 19 日 星期四 · 15:40",
      scopeLabel: "个体记录",
      content: "午睡起来自己叠好了小被子。",
      tags: ["自理"],
      photoCaption: "果果在叠被子",
      relatedName: "果果",
      likes: 7,
      dockScope: "个体记录 · 果果",
      obs: { breakfast: 2, lunch: 3, dinner: 3, nap: 100, quality: 2, morning: 2, afternoon: 3 }
    }
  };

  const COMMENTS = {
    "101": [
      {
        id: 2001,
        user: { nickname: "乐乐妈妈", relation: "mother", student_name: "乐乐" },
        content: "谢谢王老师记录，他回家特别开心，说还要自己系鞋带。",
        likes_count: 3,
        liked: false,
        created_at: "12:05",
        replies: [
          {
            id: 2002,
            user: { nickname: "王老师" },
            content: "他今天很专注，试了三次就成功了。",
            likes_count: 0,
            liked: true,
            created_at: "12:10"
          }
        ]
      },
      {
        id: 2003,
        user: { nickname: "朵朵妈妈", relation: "mother", student_name: "朵朵" },
        content: "乐乐真棒！",
        likes_count: 1,
        liked: false,
        created_at: "12:20",
        replies: []
      }
    ],
    "104": []
  };

  const STATES = {
    default: { record: "101" },
    "comments-empty": { record: "104" },
    "comments-blocked": { record: "101" },
    expired: { record: "101" },
    error: { record: "101" },
    deleted: { record: "101" }
  };

  const ui = {
    state: "default",
    commentsLocked: false,
    emptyAllowed: true,
    replyTarget: null,
    seq: 0
  };

  let model = { recordId: 101, likes: 0, comments: [] };

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function normalizeState(name) {
    if (name === "no-permission") return "comments-blocked";
    return Object.prototype.hasOwnProperty.call(STATES, name) ? name : "default";
  }

  // 与 teacher/src/utils/relation.js 同口径：未知码原样透出，不吞成「其他」。
  function relationLabel(raw) {
    const value = String(raw == null ? "" : raw).trim();
    if (!value) return "";
    return RELATION_LABEL[value] || value;
  }

  function findComment(id) {
    for (const comment of model.comments) {
      if (comment.id === id) return comment;
      const reply = comment.replies.find((item) => item.id === id);
      if (reply) return reply;
    }
    return null;
  }

  function renderRecord(record) {
    headSub.textContent = record.headSub;
    authorAvatar.textContent = record.creator.slice(0, 1);
    authorName.textContent = record.creator;
    recordMeta.textContent = record.dateLabel + " · " + record.time;
    scopePill.textContent = record.scopeLabel;
    recordText.textContent = record.content;
    tagRow.innerHTML = record.tags.map((tag) => '<span class="tag">' + escapeHtml(tag) + "</span>").join("");
    photoCaption.textContent = record.photoCaption;
    recordPhoto.setAttribute("aria-label", "查看" + record.relatedName + "的照片");
    relatedRow.innerHTML =
      '<span class="related-label">相关孩子</span>' +
      '<span class="related-name">' + escapeHtml(record.relatedName) + "</span>";

    obsSummary.textContent = "午睡 " + record.obs.nap + " 分钟 · 情绪 " + MEAL_LABEL[record.obs.morning];
    obsBody.innerHTML = [
      '<div class="obs-row"><span class="obs-label">进餐</span><span class="obs-value">早餐 ' +
        MEAL_LABEL[record.obs.breakfast] + " · 午餐 " + MEAL_LABEL[record.obs.lunch] +
        " · 晚餐 " + MEAL_LABEL[record.obs.dinner] + "</span></div>",
      '<div class="obs-row"><span class="obs-label">午睡</span><span class="obs-value">' +
        record.obs.nap + " 分钟 · 质量 " + QUALITY_LABEL[record.obs.quality] + "</span></div>",
      '<div class="obs-row"><span class="obs-label">情绪</span><span class="obs-value">上午 ' +
        MEAL_LABEL[record.obs.morning] + " · 下午 " + MEAL_LABEL[record.obs.afternoon] + "</span></div>"
    ].join("");
    obsToggle.setAttribute("aria-expanded", "false");
    obsBody.hidden = true;
  }

  function commentTemplate(comment) {
    const relation = relationLabel(comment.user && comment.user.relation);
    const replies = (comment.replies || []).map(replyTemplate).join("");
    return (
      '<article class="comment" data-comment-id="' + comment.id + '">' +
        '<span class="comment-avatar" aria-hidden="true">' +
          escapeHtml(String(comment.user && comment.user.nickname || "?").slice(0, 1)) +
        "</span>" +
        '<div class="comment-body">' +
          '<div class="comment-head">' +
            '<span class="comment-name">' + escapeHtml(comment.user && comment.user.nickname) + "</span>" +
            (relation ? '<span class="relation-tag">' + relation + "</span>" : "") +
            '<span class="comment-time tabular">' + escapeHtml(comment.created_at) + "</span>" +
          "</div>" +
          '<p class="comment-text">' + escapeHtml(comment.content) + "</p>" +
          '<div class="comment-actions">' +
            '<button class="comment-action like-btn" type="button" data-id="' + comment.id +
              '" aria-pressed="' + String(comment.liked) + '"' + (ui.commentsLocked ? " disabled" : "") +
              ">赞 " + comment.likes_count + "</button>" +
            '<button class="comment-action reply-btn" type="button" data-id="' + comment.id +
              '" data-name="' + escapeHtml(comment.user && comment.user.nickname) + '"' +
              (ui.commentsLocked ? " disabled" : "") + ">回复</button>" +
          "</div>" +
          (replies ? '<div class="replies">' + replies + "</div>" : "") +
        "</div>" +
      "</article>"
    );
  }

  function replyTemplate(reply) {
    return (
      '<div class="reply" data-comment-id="' + reply.id + '">' +
        '<div class="reply-head">' +
          '<span class="reply-name">' + escapeHtml(reply.user && reply.user.nickname) + "</span>" +
          '<span class="comment-time tabular">' + escapeHtml(reply.created_at) + "</span>" +
        "</div>" +
        '<p class="reply-text">' + escapeHtml(reply.content) + "</p>" +
        '<div class="comment-actions comment-actions--reply">' +
          '<button class="comment-action like-btn" type="button" data-id="' + reply.id +
            '" aria-pressed="' + String(reply.liked) + '"' + (ui.commentsLocked ? " disabled" : "") +
            ">赞 " + reply.likes_count + "</button>" +
        "</div>" +
      "</div>"
    );
  }

  function renderComments() {
    commentList.innerHTML = model.comments.map(commentTemplate).join("");
    const empty = model.comments.length === 0;
    commentList.hidden = empty;
    emptyBlock.hidden = !(empty && ui.emptyAllowed);
  }

  function syncCounters() {
    const roots = model.comments.length;
    const replies = model.comments.reduce((sum, comment) => sum + comment.replies.length, 0);
    const total = roots + replies;

    likesStat.textContent = model.likes + " 个点赞";
    commentsStat.textContent = roots + " 条评论";

    if (ui.state === "comments-blocked") {
      commentsTotal.textContent = "暂不可见";
      return;
    }
    if (total === 0) {
      commentsTotal.textContent = "0 条";
    } else if (replies > 0) {
      commentsTotal.textContent = total + " 条（含 " + replies + " 条回复）";
    } else {
      commentsTotal.textContent = total + " 条";
    }
  }

  function updateSendState() {
    sendButton.disabled = !commentInput.value.trim();
  }

  function resetComposer() {
    commentInput.value = "";
    ui.replyTarget = null;
    replyStrip.hidden = true;
    updateSendState();
  }

  function toggleLike(id) {
    if (ui.commentsLocked) return;
    const comment = findComment(id);
    if (!comment) return;
    comment.liked = !comment.liked;
    comment.likes_count += comment.liked ? 1 : -1;
    const button = commentList.querySelector('.like-btn[data-id="' + id + '"]');
    if (button) {
      button.textContent = "赞 " + comment.likes_count;
      button.setAttribute("aria-pressed", String(comment.liked));
    }
  }

  function startReply(id, name) {
    if (ui.commentsLocked) return;
    ui.replyTarget = id;
    replyName.textContent = name;
    replyStrip.hidden = false;
    commentInput.focus();
  }

  function submitComment() {
    const value = commentInput.value.trim();
    if (!value || ui.commentsLocked) return;

    const entry = {
      id: 3000 + (++ui.seq),
      user: { nickname: "王老师" },
      content: value,
      likes_count: 0,
      liked: false,
      created_at: "刚刚",
      replies: []
    };

    if (ui.replyTarget !== null) {
      const target = findComment(ui.replyTarget);
      if (!target) return;
      delete entry.replies;
      target.replies.push(entry);
    } else {
      model.comments.push(entry);
    }

    resetComposer();
    renderComments();
    syncCounters();
  }

  function applyState(name, manageFocus) {
    const state = normalizeState(name);
    ui.state = state;
    app.dataset.state = state;

    const record = RECORDS[STATES[state].record];
    renderRecord(record);

    model = {
      recordId: record.id,
      likes: record.likes,
      comments: clone(COMMENTS[String(record.id)] || [])
    };
    ui.commentsLocked = state === "expired";
    ui.emptyAllowed = state === "default" || state === "comments-empty";
    resetComposer();
    renderComments();
    // 无权限时不把读到的评论留在 DOM 里，避免「暂不可见」旁边还挂着评论正文。
    if (state === "comments-blocked") {
      commentList.innerHTML = "";
      commentList.hidden = true;
    }
    syncCounters();

    const isError = state === "error";
    const isDeleted = state === "deleted";
    const hasContent = !isError && !isDeleted;

    recordCard.hidden = !hasContent;
    commentsCard.hidden = !hasContent;
    banner.hidden = state !== "expired";
    composerNote.hidden = state !== "expired";
    composer.hidden = !hasContent || state === "comments-blocked" || state === "expired";
    dock.hidden = !hasContent;
    errorBlock.hidden = !isError;
    deletedBlock.hidden = !isDeleted;
    blockedBlock.hidden = state !== "comments-blocked";

    editAction.disabled = state === "expired";
    appendAction.disabled = state === "expired";
    dockScope.textContent = state === "expired" ? "个体记录 · 只读" : record.dockScope;
    dockHint.textContent =
      state === "expired" ? "授权到期，编辑与追加已停用" : "编辑会进入创建页编辑模式";

    if (main) main.scrollTop = 0;
    if (manageFocus && hasContent) editAction.focus({ preventScroll: true });
  }

  // ---- interactions ----

  obsToggle.addEventListener("click", () => {
    const expanded = obsToggle.getAttribute("aria-expanded") === "true";
    obsToggle.setAttribute("aria-expanded", String(!expanded));
    obsBody.hidden = expanded;
  });

  recordPhoto.addEventListener("click", () => {
    toast("查看照片大图（原型不展开）");
  });

  commentList.addEventListener("click", (event) => {
    const button = event.target.closest(".like-btn, .reply-btn");
    if (!button || button.disabled) return;
    const id = Number(button.dataset.id);
    if (button.classList.contains("like-btn")) {
      toggleLike(id);
    } else {
      startReply(id, button.dataset.name || "这条评论");
    }
  });

  commentInput.addEventListener("input", updateSendState);

  sendButton.addEventListener("click", submitComment);

  cancelReply.addEventListener("click", () => {
    ui.replyTarget = null;
    replyStrip.hidden = true;
    commentInput.focus();
  });

  emptyCta.addEventListener("click", () => {
    commentInput.focus();
  });

  commentsRetry.addEventListener("click", () => {
    toast("重新加载评论（原型不重试）");
  });

  contactAdmin.addEventListener("click", () => {
    toast("联系园长（原型不发起通话）");
  });

  editAction.addEventListener("click", () => {
    if (editAction.disabled) return;
    toast("编辑：进入创建页编辑模式（create?id=" + model.recordId + "）");
  });

  appendAction.addEventListener("click", () => {
    if (appendAction.disabled) return;
    toast("追加：进入创建页追加内容（create?id=" + model.recordId + "）");
  });

  retry.addEventListener("click", () => {
    applyState("default", true);
  });

  backList.addEventListener("click", () => {
    toast("返回成长记录列表（原型不跳转）");
  });

  document.getElementById("back").addEventListener("click", () => {
    toast("返回成长记录列表（原型不跳转）");
  });

  document.getElementById("more").addEventListener("click", () => {
    toast("更多操作（原型未展开）");
  });

  const params = new URLSearchParams(window.location.search);
  applyState(params.get("state") || "default", false);
})();
