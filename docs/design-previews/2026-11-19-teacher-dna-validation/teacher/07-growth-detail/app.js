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
  const photoThumb = $("photo-thumb");
  const photoThumbCount = $("photo-thumb-count");
  const photoCaption = $("photo-caption");
  const obsToggle = $("obs-toggle");
  const obsSummary = $("obs-summary");
  const obsBody = $("obs-body");
  const relatedRow = $("related-row");
  const relatedName = $("related-name");
  const likesStat = $("likes-stat");
  const commentsStat = $("comments-stat");

  const commentsCard = $("comments-card");
  const commentsTotal = $("comments-total");
  const commentList = $("comment-list");
  const emptyBlock = $("comments-empty");
  const emptyCta = $("empty-cta");
  const blockedBlock = $("comments-blocked");
  const commentsRetry = $("comments-retry");
  const detailCard = $("detail-card");

  const composerNote = $("composer-note");
  const commentLayer = $("comment-layer");
  const commentScrim = $("comment-scrim");
  const commentClose = $("comment-close");
  const replyStrip = $("reply-strip");
  const replyName = $("reply-name");
  const cancelReply = $("cancel-reply");
  const commentMic = $("comment-mic");
  const commentMicLabel = $("comment-mic-label");
  const commentRecord = $("comment-record");
  const commentRecordTime = $("comment-record-time");
  const commentRecordHint = $("comment-record-hint");
  const commentRecordCancel = $("comment-record-cancel");
  const commentInput = $("comment-input");
  const commentCount = $("comment-count");
  const commentVoiceNote = $("comment-voice-note");
  const sendButton = $("send-comment");

  const errorBlock = $("error-block");
  const retry = $("retry");
  const deletedBlock = $("deleted-block");
  const backList = $("back-list");

  const dock = $("dock");
  const writeAction = $("write-action");
  const editAction = $("edit-action");
  const deleteAction = $("delete-action");
  const deleteLayer = $("delete-layer");
  const deleteScrim = $("delete-scrim");
  const deleteCancel = $("delete-cancel");
  const deleteConfirm = $("delete-confirm");

  const photoLayer = $("photo-layer");
  const photoScrim = $("photo-scrim");
  const photoClose = $("photo-close");
  const photoLarge = $("photo-large");
  const photoCount = $("photo-count");
  const photoNav = $("photo-nav");
  const photoPrev = $("photo-prev");
  const photoNext = $("photo-next");
  const photoDesc = $("photo-desc");
  const faceList = $("face-list");
  const facesEmpty = $("faces-empty");
  const facesEmptyTitle = $("faces-empty-title");
  const facesEmptyCopy = $("faces-empty-copy");
  const facesSource = $("faces-source");
  const classRosterBtn = $("class-roster");
  const facesRoster = $("faces-roster");
  const facesRosterTitle = $("faces-roster-title");
  const rosterChips = $("roster-chips");
  const confirmHigh = $("confirm-high");
  const facesDone = $("faces-done");

  // 文案与数值按 backend/api/api-teacher/06-growth.md 的字段投影；
  // 评论 total / root_total / has_more 见 comments 顶层包络。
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

  // 在园观察在 growth mock 中没有完整字段；详情页沿用 prototype 默认值。
  const DEFAULT_OBS = { breakfast: 3, lunch: 3, dinner: 2, nap: 98, quality: 3, morning: 3, afternoon: 2 };

  // 101–108 与 _shared/mock-data.json → growth.logs 对齐；正文/标签/时间/
  // 可见范围/相关孩子/点赞数取自列表 mock。media 是占位图 + 识别结果：
  // students = 已确认，suggestions = AI 待确认（confidence 来自 mock）。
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
      media: [
        { desc: "乐乐在鞋架前", variant: "photo-img--sage", students: ["乐乐"], suggestions: [] }
      ],
      relatedNames: ["乐乐"],
      likes: 9,
      dockScope: "个体记录 · 乐乐",
      obs: { breakfast: 3, lunch: 3, dinner: 2, nap: 110, quality: 3, morning: 3, afternoon: 3 }
    },
    "102": {
      id: 102,
      creator: "王老师",
      dateLabel: "11 月 20 日 星期五",
      time: "10:05",
      headSub: "小一班 · 11 月 20 日 星期五 · 10:05",
      scopeLabel: "个体记录",
      content: "户外活动时，她主动拉着新同学一起玩。",
      tags: ["交往", "户外"],
      media: [
        { desc: "朵朵和新同学在户外", variant: "photo-img--gold", students: ["朵朵"], suggestions: [] }
      ],
      relatedNames: ["朵朵"],
      likes: 12,
      dockScope: "个体记录 · 朵朵",
      obs: Object.assign({}, DEFAULT_OBS, { nap: 105, afternoon: 3 })
    },
    "103": {
      id: 103,
      creator: "王老师",
      dateLabel: "11 月 20 日 星期五",
      time: "09:30",
      headSub: "小一班 · 11 月 20 日 星期五 · 09:30",
      scopeLabel: "全班记录",
      targetType: 1,
      content: "晨间活动，孩子们在自然角发现了第一片变红的叶子。",
      tags: ["观察", "自然"],
      media: [
        { desc: "自然角里的红叶", variant: "photo-img--clay", students: [], suggestions: [] },
        { desc: "孩子们围在自然角", variant: "photo-img--clay", students: [], suggestions: [] },
        { desc: "把叶子放进观察盒", variant: "photo-img--clay", students: [], suggestions: [] }
      ],
      relatedNames: [],
      likes: 15,
      dockScope: "全班记录 · 28 位家长",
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
      media: [
        {
          desc: "果果在叠被子",
          variant: "photo-img--sage",
          students: ["果果"],
          suggestions: [
            { name: "淘淘", confidence: 72.4 },
            { name: "多多", confidence: 68.1 },
            { name: "米粒", confidence: 91.2, tier: "high" }
          ]
        }
      ],
      relatedNames: ["果果"],
      likes: 7,
      dockScope: "个体记录 · 果果",
      obs: { breakfast: 2, lunch: 3, dinner: 3, nap: 100, quality: 2, morning: 2, afternoon: 3 }
    },
    "105": {
      id: 105,
      creator: "王老师",
      dateLabel: "11 月 18 日 星期三",
      time: "11:00",
      headSub: "小一班 · 11 月 18 日 星期三 · 11:00",
      scopeLabel: "全班记录",
      targetType: 1,
      content: "今天的音乐课，孩子们跟着节奏拍手。",
      tags: ["音乐", "节奏"],
      media: [],
      relatedNames: [],
      likes: 5,
      dockScope: "全班记录 · 28 位家长",
      obs: Object.assign({}, DEFAULT_OBS, { nap: 96 })
    },
    "106": {
      id: 106,
      creator: "王老师",
      dateLabel: "11 月 17 日 星期二",
      time: "12:10",
      headSub: "小一班 · 11 月 17 日 星期二 · 12:10",
      scopeLabel: "个体记录",
      content: "安安今天主动帮老师分发餐具。",
      tags: ["助人"],
      media: [
        { desc: "安安在分发餐具", variant: "photo-img--gold", students: ["安安"], suggestions: [] },
        { desc: "午餐前的餐桌", variant: "photo-img--gold", students: [], suggestions: [] }
      ],
      relatedNames: ["安安"],
      likes: 6,
      dockScope: "个体记录 · 安安",
      obs: Object.assign({}, DEFAULT_OBS, { nap: 100, afternoon: 3 })
    },
    "107": {
      id: 107,
      creator: "王老师",
      dateLabel: "11 月 14 日 星期六",
      time: "10:30",
      headSub: "小一班 · 11 月 14 日 星期六 · 10:30",
      scopeLabel: "全班记录",
      targetType: 1,
      content: "第一次尝试用树叶做拼贴画。",
      tags: ["艺术", "动手"],
      media: [
        { desc: "第一片树叶拼贴", variant: "photo-img--clay", students: [], suggestions: [] },
        { desc: "拼贴的细节", variant: "photo-img--clay", students: [], suggestions: [] },
        { desc: "孩子们的作品", variant: "photo-img--clay", students: [], suggestions: [] },
        { desc: "作品晒在窗边", variant: "photo-img--clay", students: [], suggestions: [] }
      ],
      relatedNames: [],
      likes: 18,
      dockScope: "全班记录 · 28 位家长",
      obs: Object.assign({}, DEFAULT_OBS, { nap: 92 })
    },
    "108": {
      id: 108,
      creator: "王老师",
      dateLabel: "11 月 13 日 星期五",
      time: "16:20",
      headSub: "小一班 · 11 月 13 日 星期五 · 16:20",
      scopeLabel: "个体记录",
      content: "悦悦在阅读角给小朋友讲了一页绘本。",
      tags: ["语言", "表达"],
      media: [
        { desc: "悦悦在阅读角讲绘本", variant: "photo-img--sage", students: ["悦悦"], suggestions: [] }
      ],
      relatedNames: ["悦悦"],
      likes: 4,
      dockScope: "个体记录 · 悦悦",
      obs: Object.assign({}, DEFAULT_OBS, { nap: 100 })
    }
  };

  // 全班大合影不走逐人建议：一键全班写入的最终名单由服务端返回
  // （POST /teacher/growth/media/:id/class-roster → named），客户端不得本地并集。
  // 原型用 28 人班级名册模拟「全员到场」，生产 named 可能少于 28（当日请假）。
  const CLASS_ROSTER = [
    "乐乐", "朵朵", "果果", "糖糖", "淘淘", "安安", "小宇", "辰辰", "悦悦", "米粒",
    "小满", "多多", "悠悠", "暖暖", "小北", "皮皮", "笑笑", "一诺", "子墨", "依米",
    "可乐", "小禾", "阿宝", "圆圆", "可心", "小鹿", "凡凡", "小雅"
  ];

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
    deleted: { record: "101" },
    photo: { record: "101" },
    "photo-suggestions": { record: "104" },
    "photo-class": { record: "103" }
  };

  const PHOTO_STATES = {
    photo: true,
    "photo-suggestions": true,
    "photo-class": true
  };

  const ui = {
    state: "default",
    commentsLocked: false,
    emptyAllowed: true,
    replyTarget: null,
    seq: 0,
    photoIndex: 0
  };

  let model = { record: RECORDS["101"], recordId: 101, likes: 0, comments: [] };

  const COMMENT_TRANSCRIPT = "谢谢您的反馈，我们会继续关注孩子的表现。";
  let voicePhase = "idle";
  let voiceSeconds = 0;
  let voiceTickTimer = null;
  let voiceRecordTimer = null;
  let voiceTranscribeTimer = null;

  // 生产口径：企业主体小程序接 WechatSI 插件（startRecord / onStop / translate）。
  // 本页只模拟录音与转写结果，不发起网络或插件调用。
  function clearVoiceTimers() {
    window.clearInterval(voiceTickTimer);
    window.clearTimeout(voiceRecordTimer);
    window.clearTimeout(voiceTranscribeTimer);
    voiceTickTimer = null;
    voiceRecordTimer = null;
    voiceTranscribeTimer = null;
  }

  function renderVoicePhase() {
    const recording = voicePhase === "recording";
    const transcribing = voicePhase === "transcribing";
    commentMic.setAttribute("aria-pressed", String(recording));
    commentMic.disabled = transcribing;
    commentMicLabel.textContent = recording ? "停止" : transcribing ? "转写中" : "语音转文字";
    commentRecord.hidden = voicePhase === "idle";
    commentRecord.dataset.phase = transcribing ? "transcribing" : "recording";
    commentRecordHint.textContent = transcribing ? "正在转成文字…" : "正在听…";
  }

  function tickVoice() {
    voiceSeconds += 1;
    commentRecordTime.textContent =
      Math.floor(voiceSeconds / 60) + ":" + String(voiceSeconds % 60).padStart(2, "0");
  }

  function startVoice() {
    clearVoiceTimers();
    voiceSeconds = 0;
    commentRecordTime.textContent = "0:00";
    commentVoiceNote.hidden = true;
    voicePhase = "recording";
    renderVoicePhase();
    voiceTickTimer = window.setInterval(tickVoice, 1000);
    voiceRecordTimer = window.setTimeout(stopVoice, 2200);
  }

  function stopVoice() {
    if (voicePhase !== "recording") return;
    clearVoiceTimers();
    voicePhase = "transcribing";
    renderVoicePhase();
    voiceTranscribeTimer = window.setTimeout(() => applyVoiceTranscript(COMMENT_TRANSCRIPT), 900);
  }

  function resetVoice() {
    clearVoiceTimers();
    voicePhase = "idle";
    voiceSeconds = 0;
    commentRecordTime.textContent = "0:00";
    commentVoiceNote.hidden = true;
    renderVoicePhase();
  }

  function cancelVoice(restoreFocus) {
    const wasActive = voicePhase !== "idle";
    resetVoice();
    if (restoreFocus && wasActive) commentMic.focus({ preventScroll: true });
  }

  function applyVoiceTranscript(text) {
    voicePhase = "idle";
    renderVoicePhase();
    const existing = commentInput.value.trim();
    commentInput.value = (existing ? existing + " " : "") + text;
    updateSendState();
    commentVoiceNote.hidden = false;
    commentInput.focus({ preventScroll: true });
    const end = commentInput.value.length;
    commentInput.setSelectionRange(end, end);
  }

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

    const hasMedia = record.media.length > 0;
    recordPhoto.hidden = !hasMedia;
    photoCaption.hidden = !hasMedia;
    if (hasMedia) {
      const first = record.media[0];
      photoThumb.className = "photo-img " + first.variant;
      photoThumb.innerHTML = '<span class="photo-sample">示例照片</span>';
      photoCaption.textContent = first.desc;
      photoThumbCount.hidden = record.media.length <= 1;
      photoThumbCount.textContent = "共 " + record.media.length + " 张";
      recordPhoto.setAttribute(
        "aria-label",
        record.media.length > 1 ? "查看照片，共 " + record.media.length + " 张" : "查看照片"
      );
    }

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

    relatedRow.hidden = record.relatedNames.length === 0;
    relatedName.textContent = record.relatedNames.join("、");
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

  function commentTotals() {
    const roots = model.comments.length;
    const replies = model.comments.reduce((sum, comment) => sum + comment.replies.length, 0);
    return { roots: roots, replies: replies, total: roots + replies };
  }

  function syncWriteEntry() {
    const total = commentTotals().total;
    writeAction.textContent = "写一句 · " + total;
    writeAction.setAttribute(
      "aria-label",
      total > 0 ? "写一句回应，共 " + total + " 条评论" : "写一句回应，还没有评论"
    );
  }

  function syncCounters() {
    const { roots, replies, total } = commentTotals();

    likesStat.textContent = model.likes + " 个点赞";
    commentsStat.textContent = roots + " 条评论";
    syncWriteEntry();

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
    if (commentInput.value.length > 120) commentInput.value = commentInput.value.slice(0, 120);
    commentCount.textContent = commentInput.value.length + "/120";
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

  function openCommentSheet(replyId, name) {
    if (ui.commentsLocked || ui.state === "comments-blocked") return;
    resetVoice();
    resetComposer();
    if (replyId != null) {
      ui.replyTarget = replyId;
      replyName.textContent = name || "这条评论";
      replyStrip.hidden = false;
    }
    commentLayer.hidden = false;
    app.classList.add("is-sheet-open");
    document.addEventListener("keydown", onCommentKeydown);
    requestAnimationFrame(() => commentInput.focus({ preventScroll: true }));
  }

  function closeCommentSheet(returnFocus) {
    if (commentLayer.hidden) return;
    commentLayer.hidden = true;
    app.classList.remove("is-sheet-open");
    document.removeEventListener("keydown", onCommentKeydown);
    resetVoice();
    resetComposer();
    if (returnFocus) writeAction.focus({ preventScroll: true });
  }

  function startReply(id, name) {
    if (ui.commentsLocked) return;
    openCommentSheet(id, name);
  }

  function onCommentKeydown(event) {
    if (commentLayer.hidden) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closeCommentSheet(true);
      return;
    }
    if (event.key !== "Tab") return;
    const focusables = Array.from(commentLayer.querySelectorAll("button, textarea"))
      .filter((element) => !element.disabled && element.offsetParent !== null);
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

    renderComments();
    syncCounters();
    resetComposer();
    closeCommentSheet(true);
    toast("已发送");
  }

  // ---- photo viewer + face results ----

  function faceRow(student, status) {
    const isConfirmed = status === "confirmed";
    const name = escapeHtml(student.name);
    const avatar =
      '<span class="face-avatar" aria-hidden="true">' + escapeHtml(student.name.slice(0, 1)) + "</span>";
    if (isConfirmed) {
      return (
        '<li class="face-row" data-name="' + name + '">' + avatar +
          '<span class="face-name">' + name + "</span>" +
          '<span class="face-status face-status--ok">已确认</span>' +
        "</li>"
      );
    }
    return (
      '<li class="face-row face-row--pending" data-name="' + name + '">' + avatar +
        '<div class="face-main">' +
          '<div class="face-line">' +
            '<span class="face-name">' + name + "</span>" +
            '<span class="face-score">相似 ' + Math.round(student.confidence) + "%</span>" +
            '<span class="face-status face-status--pending">待确认</span>' +
          "</div>" +
          '<div class="face-actions">' +
            '<button class="face-action face-action--ok" type="button" data-face-confirm="' + name + '">确认</button>' +
            '<button class="face-action" type="button" data-face-reject="' + name + '">不是 TA</button>' +
          "</div>" +
        "</div>" +
      "</li>"
    );
  }

  function renderFaces(item) {
    const confirmed = (item.students || []).map((name) => ({ name: name }));
    const suggestions = item.suggestions || [];
    const classRecord = model.record.targetType === 1;
    const roster = item.classNamed || [];
    facesSource.textContent = classRecord ? "到场名单" : "AI 识别结果";

    // 大合影一键全班后只展示最终名单，不再铺 28 行逐人确认。
    if (roster.length) {
      faceList.innerHTML = "";
      faceList.hidden = true;
      facesEmpty.hidden = true;
      confirmHigh.hidden = true;
      facesDone.hidden = true;
      facesRoster.hidden = false;
      facesRosterTitle.textContent = "已点名 " + roster.length + " 人";
      rosterChips.innerHTML = roster
        .map((name) => '<li class="roster-chip">' + escapeHtml(name) + "</li>")
        .join("");
      return;
    }

    const rows = confirmed.map((student) => faceRow(student, "confirmed"))
      .concat(suggestions.map((student) => faceRow(student, "suggested")));
    faceList.innerHTML = rows.join("");
    faceList.hidden = rows.length === 0;
    facesRoster.hidden = true;
    // 全班记录的大合影不产生逐人建议，空态改为一键点名全班。
    facesEmptyTitle.textContent = classRecord ? "这张大合影还没点名" : "这张照片还没标记孩子";
    facesEmptyCopy.textContent = classRecord
      ? "班级大合影不逐人建议，可一键点名到场孩子；也可在编辑页调整。"
      : "可在编辑页点名。";
    // 处理过建议后即使没有孩子，也不再显示「还没标记」，避免和「建议已处理」打架。
    facesEmpty.hidden = rows.length > 0 || item.resolved;
    classRosterBtn.hidden = !classRecord || rows.length > 0 || item.resolved;
    confirmHigh.hidden = !suggestions.some((student) => student.tier === "high");
    facesDone.hidden = !(item.resolved && suggestions.length === 0);
  }

  function focusNextFace() {
    const next = faceList.querySelector(".face-row--pending .face-action--ok");
    if (next) {
      next.focus({ preventScroll: true });
      return;
    }
    if (!confirmHigh.hidden) {
      confirmHigh.focus({ preventScroll: true });
      return;
    }
    photoClose.focus({ preventScroll: true });
  }

  function resolveFace(name, confirm) {
    const item = model.record.media[ui.photoIndex];
    if (!item) return;
    const index = (item.suggestions || []).findIndex((student) => student.name === name);
    if (index < 0) return;
    item.suggestions.splice(index, 1);
    item.resolved = true;
    if (confirm) {
      item.students = item.students || [];
      if (!item.students.includes(name)) item.students.push(name);
      toast(name + " 已确认");
    } else {
      toast("已标记不是 " + name);
    }
    renderPhoto();
    focusNextFace();
  }

  function renderPhoto() {
    const media = model.record.media;
    const item = media[ui.photoIndex];
    if (!item) return;
    photoLarge.className = "photo-img " + item.variant;
    photoLarge.innerHTML = '<span class="photo-sample">示例照片</span>';
    photoCount.textContent = "第 " + (ui.photoIndex + 1) + " 张 / 共 " + media.length + " 张";
    photoDesc.textContent = item.desc;
    photoNav.hidden = media.length <= 1;
    const atStart = ui.photoIndex === 0;
    const atEnd = ui.photoIndex === media.length - 1;
    photoPrev.classList.toggle("is-disabled", atStart);
    photoPrev.setAttribute("aria-disabled", String(atStart));
    photoNext.classList.toggle("is-disabled", atEnd);
    photoNext.setAttribute("aria-disabled", String(atEnd));
    renderFaces(item);
  }

  function openPhoto(index, manageFocus) {
    if (!model.record.media.length) return;
    ui.photoIndex = Math.max(0, Math.min(index, model.record.media.length - 1));
    photoLayer.hidden = false;
    app.classList.add("is-sheet-open");
    renderPhoto();
    document.addEventListener("keydown", onPhotoKeydown);
    if (manageFocus !== false) {
      requestAnimationFrame(() => photoClose.focus({ preventScroll: true }));
    }
  }

  function closePhoto(returnFocus) {
    if (photoLayer.hidden) return;
    photoLayer.hidden = true;
    app.classList.remove("is-sheet-open");
    document.removeEventListener("keydown", onPhotoKeydown);
    if (returnFocus) recordPhoto.focus({ preventScroll: true });
  }

  function stepPhoto(delta) {
    const media = model.record.media;
    const next = ui.photoIndex + delta;
    if (next < 0 || next >= media.length) return;
    ui.photoIndex = next;
    renderPhoto();
  }

  function onPhotoKeydown(event) {
    if (photoLayer.hidden) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closePhoto(true);
      return;
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      stepPhoto(-1);
      return;
    }
    if (event.key === "ArrowRight") {
      event.preventDefault();
      stepPhoto(1);
      return;
    }
    if (event.key !== "Tab") return;
    const focusables = Array.from(photoLayer.querySelectorAll("button"))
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

  // ---- page states ----

  function applyState(name, manageFocus) {
    const state = normalizeState(name);
    ui.state = state;
    app.dataset.state = state;

    closePhoto(false);
    closeCommentSheet(false);

    const stateRecordId = STATES[state].record;
    const record = RECORDS[requestedId] || RECORDS[stateRecordId];
    renderRecord(record);

    model = {
      record: record,
      recordId: record.id,
      likes: record.likes,
      comments: clone(COMMENTS[String(record.id)] || [])
    };
    ui.commentsLocked = state === "expired";
    ui.emptyAllowed = state !== "comments-blocked" && state !== "expired" && state !== "error" && state !== "deleted";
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
    detailCard.hidden = !hasContent;
    banner.hidden = state !== "expired";
    composerNote.hidden = state !== "expired";
    dock.hidden = !hasContent;
    errorBlock.hidden = !isError;
    deletedBlock.hidden = !isDeleted;
    blockedBlock.hidden = state !== "comments-blocked";

    writeAction.hidden = state === "comments-blocked";
    writeAction.disabled = state === "expired";
    editAction.disabled = state === "expired";
    // 删除需要记录级权限；原型用「评论不可见 / 已到期」代表不可删。
    deleteAction.disabled = state === "expired" || state === "comments-blocked";

    if (main) main.scrollTop = 0;

    if (PHOTO_STATES[state] && hasContent && record.media.length) {
      openPhoto(0, true);
      return;
    }
    if (manageFocus && hasContent) editAction.focus({ preventScroll: true });
  }

  // ---- interactions ----

  obsToggle.addEventListener("click", () => {
    const expanded = obsToggle.getAttribute("aria-expanded") === "true";
    obsToggle.setAttribute("aria-expanded", String(!expanded));
    obsBody.hidden = expanded;
  });

  recordPhoto.addEventListener("click", () => openPhoto(0, true));

  photoScrim.addEventListener("click", () => closePhoto(true));
  photoClose.addEventListener("click", () => closePhoto(true));
  photoPrev.addEventListener("click", () => {
    if (photoPrev.getAttribute("aria-disabled") === "true") return;
    stepPhoto(-1);
  });
  photoNext.addEventListener("click", () => {
    if (photoNext.getAttribute("aria-disabled") === "true") return;
    stepPhoto(1);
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

  commentInput.addEventListener("input", () => {
    commentVoiceNote.hidden = true;
    updateSendState();
  });

  commentMic.addEventListener("click", () => {
    if (voicePhase === "recording") {
      stopVoice();
      return;
    }
    if (voicePhase === "transcribing") return;
    startVoice();
  });

  commentRecordCancel.addEventListener("click", () => cancelVoice(true));

  sendButton.addEventListener("click", submitComment);

  writeAction.addEventListener("click", () => {
    if (writeAction.disabled) return;
    openCommentSheet(null, "");
  });

  commentScrim.addEventListener("click", () => closeCommentSheet(true));
  commentClose.addEventListener("click", () => closeCommentSheet(true));

  cancelReply.addEventListener("click", () => {
    ui.replyTarget = null;
    replyStrip.hidden = true;
    commentInput.focus();
  });

  emptyCta.addEventListener("click", () => {
    openCommentSheet(null, "");
  });

  commentsRetry.addEventListener("click", () => {
    toast("重新加载评论");
  });

  contactAdmin.addEventListener("click", () => {
    toast("联系园长");
  });

  editAction.addEventListener("click", () => {
    if (editAction.disabled) return;
    window.location.href = "../01-growth-create/index.html?id=" + model.recordId + "&state=edit";
  });

  faceList.addEventListener("click", (event) => {
    const button = event.target.closest("[data-face-confirm], [data-face-reject]");
    if (!button) return;
    resolveFace(button.dataset.faceConfirm || button.dataset.faceReject, !!button.dataset.faceConfirm);
  });

  confirmHigh.addEventListener("click", () => {
    const item = model.record.media[ui.photoIndex];
    if (!item) return;
    const highs = (item.suggestions || []).filter((student) => student.tier === "high");
    if (!highs.length) return;
    item.suggestions = (item.suggestions || []).filter((student) => student.tier !== "high");
    item.students = item.students || [];
    highs.forEach((student) => {
      if (!item.students.includes(student.name)) item.students.push(student.name);
    });
    item.resolved = true;
    renderPhoto();
    toast("已确认 " + highs.length + " 位高置信孩子");
    focusNextFace();
  });

  classRosterBtn.addEventListener("click", () => {
    const item = model.record.media[ui.photoIndex];
    if (!item || model.record.targetType !== 1) return;
    item.students = CLASS_ROSTER.slice();
    item.classNamed = CLASS_ROSTER.slice();
    item.resolved = true;
    renderPhoto();
    toast("已点名 " + CLASS_ROSTER.length + " 人");
    photoClose.focus({ preventScroll: true });
  });

  function openDeleteSheet() {
    if (deleteAction.disabled || deleteLayer.hidden === false) return;
    closePhoto(false);
    closeCommentSheet(false);
    deleteLayer.hidden = false;
    app.classList.add("is-sheet-open");
    document.addEventListener("keydown", onDeleteKeydown);
    requestAnimationFrame(() => deleteCancel.focus({ preventScroll: true }));
  }

  function closeDeleteSheet(returnFocus) {
    if (deleteLayer.hidden) return;
    deleteLayer.hidden = true;
    app.classList.remove("is-sheet-open");
    document.removeEventListener("keydown", onDeleteKeydown);
    if (returnFocus) deleteAction.focus({ preventScroll: true });
  }

  function onDeleteKeydown(event) {
    if (deleteLayer.hidden) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closeDeleteSheet(true);
      return;
    }
    if (event.key !== "Tab") return;
    const focusables = Array.from(deleteLayer.querySelectorAll("button"))
      .filter((element) => !element.disabled && element.offsetParent !== null);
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

  deleteAction.addEventListener("click", openDeleteSheet);
  deleteScrim.addEventListener("click", () => closeDeleteSheet(true));
  deleteCancel.addEventListener("click", () => closeDeleteSheet(true));
  deleteConfirm.addEventListener("click", () => {
    closeDeleteSheet(false);
    applyState("deleted", false);
    toast("已删除");
  });

  retry.addEventListener("click", () => {
    applyState("default", true);
  });

  function goBack() {
    if (params.get("from") === "gallery") {
      window.location.href = "../../index.html";
      return;
    }
    const fromList = params.get("from") === "06" || document.referrer.includes("/06-growth-index/");
    if (fromList) {
      window.location.href = "../06-growth-index/index.html";
      return;
    }
    toast("返回成长记录列表");
  }

  // 删除后记录已不存在，返回列表是唯一有意义的去向（不再依赖 from）。
  backList.addEventListener("click", () => {
    if (ui.state === "deleted") {
      window.location.href = "../06-growth-index/index.html";
      return;
    }
    goBack();
  });
  document.getElementById("back").addEventListener("click", goBack);

  document.getElementById("more").addEventListener("click", () => {
    toast("更多操作");
  });

  const params = new URLSearchParams(window.location.search);
  const requestedId = params.get("id") && RECORDS[params.get("id")] ? params.get("id") : null;
  const initialState = params.get("state") || "default";
  applyState(initialState, false);
  // 画廊深链：直接打开删除二次确认（与 08a 的 confirm 深链同口径）。
  if (initialState === "delete-confirm") openDeleteSheet();
})();
