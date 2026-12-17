(function () {
  "use strict";

  const app = document.querySelector(".mp-app");
  const main = document.getElementById("main");
  const dock = document.querySelector(".dock");
  const toast = window.TeacherDNA.toast;
  const $ = (id) => document.getElementById(id);

  // Sheets are modal: keep the page behind them out of the tab order and the
  // accessibility tree until the sheet closes.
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

  // 统计与待回应样本来自共享任务夹具；本页只展示记录型 v1 状态。
  const TaskFixtures = window.TaskFixtures;
  // P0 任务身份：09 的卡片带 id 进来；旧的 checkin 深链仍作为兜底。
  // 未知 id 回落 301，避免空白详情。
  const pageQuery = new URLSearchParams(window.location.search);
  const requestedTaskId =
    Number(pageQuery.get("id")) || Number(pageQuery.get("checkin")) || 301;
  const TASK_SOURCE =
    (TaskFixtures.TASKS_BY_ID && TaskFixtures.TASKS_BY_ID[requestedTaskId]) ||
    TaskFixtures.TASK_301;
  const TASK = {
    id: TASK_SOURCE.id,
    task_type: TASK_SOURCE.task_type,
    title: TASK_SOURCE.title,
    description: TASK_SOURCE.description,
    periodStart: TASK_SOURCE.startDate,
    periodEnd: TASK_SOURCE.endDate,
    frequency: TASK_SOURCE.frequencyLabel,
    targetStudentId: TASK_SOURCE.targetStudentId || 0,
    periodDate: TASK_SOURCE.periodDate || "2026-11-20",
    detailState: TASK_SOURCE.detailState || "pending"
  };

  // 参与的分母是当前在读 28；分子 17 只数当前在读孩子（#228）。
  // T04：共享夹具已把 participant=18 拆成 currentParticipant=17 + 转班 1，
  // 本页不再自己数转班人数，只把转班 1 作为脚注「另 1 位已转班」。
  // 待回应/已回应仍是提交级口径（25 条 = 15 + 10），不能与孩子数相加。
  // internalReadCount 是老师私有分诊标记：家长不可见，不算已回应，不推动完成。
  const TeacherFixtures = window.TeacherFixtures;
  if (!TeacherFixtures) {
    console.error("10-tasks-detail: 缺少 _shared/teacher-fixtures.js，统计回落到 TaskFixtures.TASK_301");
  } else {
    TeacherFixtures.applyClock(document.querySelector(".mp-app"));
  }
  // 301 仍走 TeacherFixtures 的派生口径；302/303/304 直接读共享夹具。
  const SHARED_STATS =
    TASK_SOURCE.id === 301 && TeacherFixtures
      ? TeacherFixtures.task301()
      : TaskFixtures.detailStats(TASK_SOURCE);
  const STATS = {
    totalStudents: SHARED_STATS.studentCount,
    participantCount: SHARED_STATS.currentParticipant,
    transferredParticipants: SHARED_STATS.transferredParticipants,
    respondedCount: SHARED_STATS.respondedCount,
    pendingCount: SHARED_STATS.pendingResponses,
    pendingPeriod: SHARED_STATS.pendingPeriod,
    internalReadCount: SHARED_STATS.internallyRead
  };

  // 09 → 10 的回应回写只带「本任务已回应多少条」，没有具体孩子 id。
  // 重进详情时用这个基数补齐统计；本页 state.responded 仍只记本次打开后
  // 的新回应，两者相加写回，避免把之前的回应冲掉或重复计数。
  const RESTORED_RESPONDED = Math.max(
    0,
    Number(
      window.TeacherState &&
        window.TeacherState.get(`task.${TASK_SOURCE.id}.responded`)
    ) || 0
  );

  // 与 mock-data.json 的 checkins["301"].list 同构；只在本页演示中使用。
  // 本周期 3 条、旧周期 2 条：本页 5 条 / 总待回应 10 条。
  let CHECKINS = [
    {
      id: 401,
      name: "乐乐",
      createdAt: "2026-11-20T20:30:00+08:00",
      content: "今天和爸爸一起读了《小王子》。",
      media: "gold",
      wasPending: true,
      response: null,
      supplements: []
    },
    // #224：悦悦已有老师回应，家长随后修改了内容，提交重新进入待回应。
    // response 为 null 表示「当前没有有效回应」，previousResponse 只作为历史展示。
    {
      id: 407,
      name: "悦悦",
      createdAt: "2026-11-20T20:15:00+08:00",
      content: "今天读了《猜猜我有多爱你》，说到妈妈的时候笑了。",
      media: "sage",
      wasPending: true,
      modified: true,
      response: null,
      previousResponse: {
        ritual: "sticker",
        stickerKey: "flower",
        content: "说到妈妈笑了，这一刻真好。",
        createdAt: "2026-11-20T20:40:00+08:00"
      },
      supplements: []
    },
    {
      id: 406,
      name: "糖糖",
      createdAt: "2026-11-20T19:40:00+08:00",
      content: "读了《好饿的小蛇》，自己翻完了整本。",
      media: "clay",
      wasPending: true,
      response: null,
      supplements: []
    },
    {
      id: 403,
      name: "果果",
      createdAt: "2026-11-19T20:10:00+08:00",
      content: "和妈妈读了绘本，认识了三只小猪。",
      media: "sage",
      wasPending: true,
      response: null,
      supplements: []
    },
    {
      id: 405,
      name: "小满",
      createdAt: "2026-11-18T20:05:00+08:00",
      content: "今天读了《月亮的味道》。",
      media: "clay",
      wasPending: true,
      response: null,
      supplements: []
    },
    {
      id: 402,
      name: "朵朵",
      createdAt: "2026-11-20T20:35:00+08:00",
      content: "读了《好饿的毛毛虫》，她最喜欢毛毛虫吃水果那一页。",
      media: "gold",
      wasPending: false,
      response: {
        ritual: "sticker",
        stickerKey: "heart",
        content: "",
        createdAt: "2026-11-20T20:45:00+08:00"
      },
      supplements: [
        {
          ritual: "sticker",
          stickerKey: "smile",
          content: "补一张笑脸贴纸",
          createdAt: "2026-11-20T20:50:00+08:00"
        }
      ]
    },
    // T12：已回应 15 条 = 402 + 下面 14 条样本。已回应 sheet 复用已关闭的
    // 提交详情，所以这些提交必须能通过 find(id) 找到；它们都是当前有效回应，
    // 407 的 previousResponse 与 PARENT_WITHDRAWN 的旧回应不属于这里。
    // 同一孩子可以有多条提交（朵朵 402 本周期 + 423 旧周期），与统计口径一致。
    {
      id: 410,
      name: "淘淘",
      createdAt: "2026-11-20T19:10:00+08:00",
      content: "今天读了《好饿的小蛇》，学着蛇的样子扭来扭去。",
      media: "sage",
      wasPending: false,
      response: {
        ritual: "sticker",
        stickerKey: "heart",
        content: "",
        createdAt: "2026-11-20T19:40:00+08:00"
      },
      supplements: []
    },
    {
      id: 411,
      name: "安安",
      createdAt: "2026-11-20T18:40:00+08:00",
      content: "和妈妈一起读了《大卫，不可以》。",
      media: "gold",
      wasPending: false,
      response: {
        ritual: "sticker",
        stickerKey: "flower",
        content: "读得很投入。",
        createdAt: "2026-11-20T19:05:00+08:00"
      },
      supplements: []
    },
    {
      id: 412,
      name: "小宇",
      createdAt: "2026-11-20T17:55:00+08:00",
      content: "自己挑了一本《月亮的味道》。",
      media: "clay",
      wasPending: false,
      response: {
        ritual: "sticker",
        stickerKey: "heart",
        content: "",
        createdAt: "2026-11-20T18:20:00+08:00"
      },
      supplements: []
    },
    {
      id: 413,
      name: "辰辰",
      createdAt: "2026-11-19T21:10:00+08:00",
      content: "读了《猜猜我有多爱你》，抱着妈妈比划了半天。",
      media: "gold",
      wasPending: false,
      response: {
        ritual: "sticker",
        stickerKey: "thumb",
        content: "这个动作真暖。",
        createdAt: "2026-11-19T21:30:00+08:00"
      },
      supplements: []
    },
    {
      id: 414,
      name: "悦悦",
      createdAt: "2026-11-19T20:30:00+08:00",
      content: "读了《小熊很忙》，翻到最后一页还自己讲了讲。",
      media: "sage",
      wasPending: false,
      response: {
        ritual: "sticker",
        stickerKey: "heart",
        content: "",
        createdAt: "2026-11-19T20:55:00+08:00"
      },
      supplements: []
    },
    {
      id: 415,
      name: "多多",
      createdAt: "2026-11-19T19:20:00+08:00",
      content: "和爸爸读了《好饿的毛毛虫》。",
      media: "clay",
      wasPending: false,
      response: {
        ritual: "sticker",
        stickerKey: "flower",
        content: "",
        createdAt: "2026-11-19T19:45:00+08:00"
      },
      supplements: []
    },
    {
      id: 416,
      name: "悠悠",
      createdAt: "2026-11-19T18:05:00+08:00",
      content: "今天读了《小蓝和小黄》。",
      media: "gold",
      wasPending: false,
      response: {
        ritual: "sticker",
        stickerKey: "heart",
        content: "明天试着讲讲颜色混在一起会怎样。",
        createdAt: "2026-11-19T18:30:00+08:00"
      },
      supplements: []
    },
    {
      id: 417,
      name: "暖暖",
      createdAt: "2026-11-18T21:35:00+08:00",
      content: "读了《月亮的味道》，说想尝一口月亮。",
      media: "sage",
      wasPending: false,
      response: {
        ritual: "sticker",
        stickerKey: "heart",
        content: "",
        createdAt: "2026-11-18T21:50:00+08:00"
      },
      supplements: []
    },
    {
      id: 418,
      name: "小北",
      createdAt: "2026-11-18T20:15:00+08:00",
      content: "和奶奶读了《好饿的小蛇》。",
      media: "clay",
      wasPending: false,
      response: {
        ritual: "sticker",
        stickerKey: "thumb",
        content: "",
        createdAt: "2026-11-18T20:40:00+08:00"
      },
      supplements: []
    },
    {
      id: 419,
      name: "皮皮",
      createdAt: "2026-11-18T19:05:00+08:00",
      content: "读了《大卫，上学去》。",
      media: "gold",
      wasPending: false,
      response: {
        ritual: "sticker",
        stickerKey: "heart",
        content: "",
        createdAt: "2026-11-18T19:30:00+08:00"
      },
      supplements: []
    },
    {
      id: 420,
      name: "笑笑",
      createdAt: "2026-11-17T21:20:00+08:00",
      content: "读了《猜猜我有多爱你》，笑个不停。",
      media: "sage",
      wasPending: false,
      response: {
        ritual: "sticker",
        stickerKey: "flower",
        content: "笑声都传到书里了。",
        createdAt: "2026-11-17T21:40:00+08:00"
      },
      supplements: []
    },
    {
      id: 421,
      name: "一诺",
      createdAt: "2026-11-17T20:10:00+08:00",
      content: "读了《小熊很忙》，最喜欢拉一拉的那页。",
      media: "clay",
      wasPending: false,
      response: {
        ritual: "sticker",
        stickerKey: "heart",
        content: "",
        createdAt: "2026-11-17T20:35:00+08:00"
      },
      supplements: []
    },
    {
      id: 422,
      name: "子墨",
      createdAt: "2026-11-17T19:30:00+08:00",
      content: "和妈妈读了《月亮的味道》。",
      media: "gold",
      wasPending: false,
      response: {
        ritual: "sticker",
        stickerKey: "heart",
        content: "",
        createdAt: "2026-11-17T19:55:00+08:00"
      },
      supplements: []
    },
    {
      id: 423,
      name: "朵朵",
      createdAt: "2026-11-18T20:50:00+08:00",
      content: "今天又读了一遍《好饿的毛毛虫》，这次自己讲给我听。",
      media: "sage",
      wasPending: false,
      response: {
        ritual: "sticker",
        stickerKey: "thumb",
        content: "",
        createdAt: "2026-11-18T21:10:00+08:00"
      },
      supplements: []
    }
  ];

  // T12：待回应样本只有 5 条，任务实际仍有 10 条。样本耗尽后用 inline
  // 「查看其余 N 条」把余下 5 条展开在同一个列表里；它们都是旧周期，
  // 展开行仍属于普通待回应队列。
  const EXTRA_PENDING = [
    {
      id: 431,
      name: "淘淘",
      createdAt: "2026-11-19T21:25:00+08:00",
      content: "今天读了《好饿的毛毛虫》，数了里面的水果。",
      media: "gold",
      wasPending: true,
      response: null,
      supplements: []
    },
    {
      id: 432,
      name: "安安",
      createdAt: "2026-11-19T20:35:00+08:00",
      content: "和爸爸读了《大卫，不可以》。",
      media: "sage",
      wasPending: true,
      response: null,
      supplements: []
    },
    {
      id: 433,
      name: "小宇",
      createdAt: "2026-11-18T20:45:00+08:00",
      content: "自己挑了一本《月亮的味道》。",
      media: "clay",
      wasPending: true,
      response: null,
      supplements: []
    },
    {
      id: 434,
      name: "辰辰",
      createdAt: "2026-11-18T19:35:00+08:00",
      content: "读了《猜猜我有多爱你》，学着小兔子跳。",
      media: "gold",
      wasPending: true,
      response: null,
      supplements: []
    },
    {
      id: 435,
      name: "悠悠",
      createdAt: "2026-11-17T21:15:00+08:00",
      content: "读了《小熊很忙》，最喜欢最后一页。",
      media: "sage",
      wasPending: true,
      response: null,
      supplements: []
    }
  ];

  // 302/303 没有待回应提交；304 用 5 条最小夹具。301 保持上面的完整样本。
  if (TASK_SOURCE.id !== 301) {
    CHECKINS = TaskFixtures.checkinsForTask(TASK_SOURCE);
  }

  // #225：家长撤回后，提交离开待回应，旧回应不再有效但保留为历史。
  // 只在 ?state=parent-withdrawn 演示，不放进 CHECKINS：撤回记录不是待办，
  // 不能进入回应队列或当前统计。
  const PARENT_WITHDRAWN = {
    id: 404,
    name: "米粒",
    createdAt: "2026-11-19T19:35:00+08:00",
    content: "读了《小熊很忙》，翻到最后一页还自己讲了讲。",
    media: "gold",
    withdrawnAt: "2026-11-20T21:16:00+08:00",
    previousResponse: {
      ritual: "sticker",
      stickerKey: "thumb",
      content: "讲得完整，明天再听你讲一本。",
      createdAt: "2026-11-19T21:05:00+08:00"
    }
  };

  // 09 的 301 卡片同样有 4 条内部已阅：样本内 2 条 + 未展示的 2 条。
  // 打开未读提交只增加这个私有计数，不改待回应/已回应/已完成。
  // 301 的 4 条内部已阅含样本内 2 条 + 未展示的 2 条；其余任务从 0 起算。
  const INTERNAL_READ_BASE = new Set(TASK_SOURCE.id === 301 ? [401, 403] : []);

  const STICKER_LABELS = {
    heart: "小红心",
    thumb: "大拇指",
    flower: "小红花",
    smile: "笑脸",
    clap: "鼓掌"
  };

  const GLYPHS = {
    heart:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="M12 20s-7-4.4-7-9.2A4.1 4.1 0 0 1 12 8a4.1 4.1 0 0 1 7 2.8C19 15.6 12 20 12 20Z"/></svg>',
    flower:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="12" cy="6.4" r="2.4"/><circle cx="6.6" cy="10.2" r="2.4"/><circle cx="8.6" cy="16.6" r="2.4"/><circle cx="15.4" cy="16.6" r="2.4"/><circle cx="17.4" cy="10.2" r="2.4"/><circle cx="12" cy="12.4" r="2" fill="currentColor" stroke="none"/></svg>',
    thumb:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 10.5V20H4.8A1.8 1.8 0 0 1 3 18.2v-5.9a1.8 1.8 0 0 1 1.8-1.8H7Z"/><path d="m7 10.5 4.4-6.1a1.6 1.6 0 0 1 2.9.9v3.2h4.2a1.9 1.9 0 0 1 1.9 2.2l-1.1 6.4a2.4 2.4 0 0 1-2.4 2H7"/></svg>',
    smile:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M8.6 14.2c.9 1.2 2 1.8 3.4 1.8s2.5-.6 3.4-1.8"/><path d="M9.2 9.8h.01M14.8 9.8h.01"/></svg>',
    clap:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 11 6.8 6.9a1.5 1.5 0 0 1 2.6-1.5L12 10"/><path d="m12 10-1.2-3.6a1.5 1.5 0 0 1 2.8-1L15 9"/><path d="m15 9 .3-2.1a1.5 1.5 0 0 1 3 .4L18 12"/><path d="M18 12c1.1-1.6 3.4-.4 2.5 1.4l-2.8 4.4A5.5 5.5 0 0 1 13 20h-1.2a5 5 0 0 1-4.3-2.5L4.8 13a1.5 1.5 0 0 1 2.5-1.7L9 13.5"/></svg>'
  };

  const panelPending = $("panel-pending");
  const panelDetail = $("panel-detail");
  const successStrip = $("success-strip");
  const taskStatus = $("task-status");
  const taskTools = $("task-tools");
  const editEntry = $("edit-entry");
  const statsCard = $("stats-card");
  const detailCard = $("detail-card");
  const detailAvatar = $("detail-avatar");
  const detailName = $("detail-name");
  const detailDate = $("detail-date");
  const detailStatus = $("detail-status");
  const detailContent = $("detail-content");
  const detailMedia = $("detail-media");
  const detailPhoto = detailMedia.querySelector(".photo-img");
  const waitNote = $("wait-note");
  const waitCopy = $("wait-copy");
  const historyBlock = $("history-block");
  const historyTime = $("history-time");
  const historySticker = $("history-sticker");
  const historyStickerLabel = $("history-sticker-label");
  const historyKind = $("history-kind");
  const historyComment = $("history-comment");
  const responseBlock = $("response-block");
  const responseTime = $("response-time");
  const responseSticker = $("response-sticker");
  const responseStickerLabel = $("response-sticker-label");
  const responseKind = $("response-kind");
  const responseComment = $("response-comment");
  const supplements = $("supplements");
  const supplementCount = $("supplement-count");
  const supplementList = $("supplement-list");
  const supplementEntry = $("supplement-entry");
  const supplementSuccessBadge = $("supplement-success-badge");
  const closedNote = $("closed-note");

  const successTitle = successStrip.querySelector(".success-title");
  const successSub = successStrip.querySelector(".success-sub");

  const stats = {
    participants: $("stat-participants"),
    total: $("stat-total"),
    transferred: $("stat-transferred"),
    responded: $("stat-responded"),
    pending: $("stat-pending")
  };
  const pendingCountEl = $("pending-count");
  const periodMeta = $("period-meta");
  const respondedCountEl = $("responded-count");
  const viewResponded = $("view-responded");
  const expandRemainingBtn = $("expand-remaining");
  const pendingList = $("pending-list");
  const sampleEmpty = $("sample-empty");
  const sampleEmptyTitle = $("sample-empty-title");
  const sampleEmptyCopy = $("sample-empty-copy");
  const listNote = $("list-note");
  const parentWithdrawnBlock = $("parent-withdrawn");
  const statExclusion = $("stat-exclusion");

  const respondedLayer = $("responded-layer");
  const respondedClose = $("responded-close");
  const respondedBackdrop = $("responded-backdrop");
  const respondedListEl = $("responded-list");
  const respondedSub = $("responded-sub");

  const dockScope = $("dock-scope");
  const dockHint = $("dock-hint");
  const dockReview = $("dock-review");
  const dockRespond = $("dock-respond");
  const dockNext = $("dock-next");
  const dockBack = $("dock-back");

  const sheetLayer = $("sheet-layer");
  const sheetTitle = $("sheet-title");
  const sheetSub = $("sheet-sub");
  const sheetClose = $("sheet-close");
  const sheetBackdrop = $("sheet-backdrop");
  const sheetConfirm = $("sheet-confirm");
  const responseNote = $("response-note");
  const stickerOpts = Array.from(document.querySelectorAll("#sheet-layer .sticker-opt"));

  const stickerHint = $("sticker-hint");

  const shareLayer = $("share-layer");
  const shareEntry = $("share-entry");
  const shareClose = $("share-close");
  const shareBackdrop = $("share-backdrop");
  const shareSave = $("share-save");
  const shareNative = $("share-native");
  const shareDeadline = $("share-task-deadline");

  const supplementLayer = $("supplement-layer");
  const supplementClose = $("supplement-close");
  const supplementBackdrop = $("supplement-backdrop");
  const supplementTitle = $("supplement-title");
  const supplementNote = $("supplement-note");
  const supplementConfirm = $("supplement-confirm");
  const supplementOpts = Array.from(document.querySelectorAll("[data-supplement-sticker]"));

  const state = {
    mode: "pending",
    currentId: 401,
    responded: new Set(),
    ended: false,
    completed: false,
    parentWithdrawn: false,
    noSubmissions: false,
    sampleEmpty: false,
    expanded: false,
    supplementSent: false,
    opener: null,
    sheetDraft: null,
    shareOpener: null,
    respondedOpener: null,
    supplementOpener: null,
    internalRead: new Set(INTERNAL_READ_BASE)
  };
  let selectedSticker = "";
  let supplementSticker = "";

  const SUPPLEMENT_FIXTURE = "周日也一起读，读完了再讲给我听。";

  const RESPONSE_TIME = "2026-11-20T21:02:00+08:00";
  const SUPPLEMENT_TIME = "2026-11-20T21:12:00+08:00";

  // P0 编辑身份：入口带当前任务 id，10a 不再固定回落到 301。
  const EDIT_HREF = {
    edit: `../10a-tasks-create/index.html?state=edit&from=10&id=${TASK_SOURCE.id}`,
    locked: `../10a-tasks-create/index.html?state=edit-locked&from=10&id=${TASK_SOURCE.id}`
  };

  const find = (id) => CHECKINS.find((item) => item.id === id);
  const fmt = (iso) => `${Number(iso.slice(5, 7))}月${Number(iso.slice(8, 10))}日 ${iso.slice(11, 16)}`;
  const fmtShort = (iso) => `${Number(iso.slice(5, 7))}月${Number(iso.slice(8, 10))}日`;
  const isCurrentPeriod = (checkin) => checkin.createdAt.slice(0, 10) === TASK.periodDate;
  const periodNote = (checkin) => (isCurrentPeriod(checkin) ? "本周期" : "旧周期");
  const firstPending = () => CHECKINS.find((item) => !item.response);
  const firstResponded = () => CHECKINS.find((item) => item.response);

  function respondedTotal() {
    if (state.noSubmissions) return 0;
    return STATS.respondedCount + RESTORED_RESPONDED + state.responded.size;
  }

  function pendingTotal() {
    if (state.noSubmissions) return 0;
    return Math.max(
      0,
      STATS.pendingCount - RESTORED_RESPONDED - state.responded.size
    );
  }

  // 回应写回 09：只记本任务已回应的总数，09 用它扣对应任务的待回应。
  // 含进入本页前已回应的基数，否则第二次回应会把第一次的覆盖掉。
  function commitRespondedState() {
    if (!window.TeacherState) return;
    window.TeacherState.commit({
      [`task.${TASK_SOURCE.id}.responded`]:
        RESTORED_RESPONDED + state.responded.size
    });
  }

  function pendingPeriod() {
    if (state.noSubmissions) return 0;
    // 回写只带总数、不带周期；按刚回应的口径算在本周期里，再收敛到 0。
    let used = RESTORED_RESPONDED;
    state.responded.forEach((id) => {
      const checkin = find(id);
      if (checkin && isCurrentPeriod(checkin)) used += 1;
    });
    return Math.max(0, STATS.pendingPeriod - used);
  }

  function internalReadCount() {
    let extra = 0;
    state.internalRead.forEach((id) => {
      if (!INTERNAL_READ_BASE.has(id)) extra += 1;
    });
    return STATS.internalReadCount + extra;
  }

  function responseLabel(response) {
    if (!response) return "";
    return STICKER_LABELS[response.stickerKey] || "贴纸";
  }

  function responseGlyph(response) {
    if (!response || !GLYPHS[response.stickerKey]) {
      return '<span class="sticker-glyph-fallback">•</span>';
    }
    return GLYPHS[response.stickerKey];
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

  // ---------- pending queue: period groups ----------

  const visiblePending = () =>
    state.noSubmissions ? [] : CHECKINS.filter((item) => !item.response && !state.responded.has(item.id));
  const currentPending = () => visiblePending().filter(isCurrentPeriod);
  const oldPending = () => visiblePending().filter((item) => !isCurrentPeriod(item));
  const pendingRowEls = () => Array.from(pendingList.querySelectorAll(".checkin-row"));

  function rowNoteText(checkin) {
    return periodNote(checkin);
  }

  function rowMarkup(checkin) {
    const modified = checkin.modified
      ? '<span class="pill-sm row-pill row-pill--modified">家长已修改</span>'
      : "";
    return `<button class="checkin-row" id="row-${checkin.id}" type="button" data-checkin="${checkin.id}" data-period="${isCurrentPeriod(checkin) ? "current" : "old"}" data-modified="${checkin.modified ? "1" : "0"}" data-internal-read="${state.internalRead.has(checkin.id) ? "1" : "0"}">
      <span class="row-avatar" aria-hidden="true">${escapeHtml(checkin.name.slice(0, 1))}</span>
      <span class="row-main">
        <span class="row-top">
          <b class="row-name">${escapeHtml(checkin.name)}</b>
          <span class="row-date">${fmt(checkin.createdAt)}</span>
        </span>
        <span class="row-content">${escapeHtml(checkin.content)}</span>
        <span class="row-tags"><span class="pill-sm row-pill">待回应</span>${modified}<span class="row-note">${escapeHtml(rowNoteText(checkin))}</span></span>
      </span>
      <span class="row-thumb" aria-hidden="true">
        <span class="photo-img photo-img--${checkin.media}"></span>
        <span class="photo-sample">示例照片</span>
      </span>
    </button>`;
  }

  function periodGroupMarkup(key, label, meta, rows) {
    if (!rows.length) return "";
    return `<div class="period-group" data-period-group="${key}">
      <span>${label} · ${meta}</span><b>${rows.length} 条</b>
    </div>${rows.map(rowMarkup).join("")}`;
  }

  function renderPendingList() {
    const current = currentPending();
    const old = oldPending();
    pendingList.innerHTML =
      periodGroupMarkup("current", "本周期", fmtShort(TASK.periodDate), current) +
      periodGroupMarkup("old", "旧周期", "11月19日及以前", old);
    pendingList.dataset.internalReadCount = String(internalReadCount());
  }

  // 撤回记录是一段痕迹，不是待办，也不进入当前回应统计。
  function renderParentWithdrawn() {
    const active = state.parentWithdrawn;
    statExclusion.hidden = !active;
    parentWithdrawnBlock.hidden = !active;
    parentWithdrawnBlock.dataset.withdrawn = active ? "1" : "0";
    if (!active) return;
    const item = PARENT_WITHDRAWN;
    const history = item.previousResponse;
    parentWithdrawnBlock.innerHTML = `
      <h3 class="withdrawn-trace-title">已撤回 · 不计入待回应 / 已回应</h3>
      <div class="withdrawn-trace-head">
        <span class="row-avatar" aria-hidden="true">${escapeHtml(item.name.slice(0, 1))}</span>
        <span class="withdrawn-trace-who">
          <span class="withdrawn-trace-top">
            <b class="withdrawn-trace-name">${escapeHtml(item.name)}</b>
            <span class="pill-sm withdrawn-trace-pill">家长已撤回</span>
          </span>
          <span class="withdrawn-trace-date">${fmt(item.withdrawnAt)} 撤回 · ${periodNote(item)}提交</span>
        </span>
      </div>
      <p class="withdrawn-trace-content">${escapeHtml(item.content)}</p>
      <p class="withdrawn-trace-note">这条提交已离开待回应，旧回应转为历史、不再计入已回应；家长重新提交后会回到待回应。</p>
      <div class="response-block response-block--history withdrawn-trace-history">
        <div class="response-head">
          <span class="response-label">上一次回应</span>
          <span class="response-time">${fmt(history.createdAt)}</span>
        </div>
        <div class="response-main">
          <span class="sticker-badge" aria-hidden="true">${responseGlyph(history)}</span>
          <span class="response-copy">
            <b>${escapeHtml(responseLabel(history))}</b>
            <span class="response-kind">家长撤回后已转为历史</span>
          </span>
        </div>
        <p class="response-comment">${escapeHtml(history.content || "")}</p>
      </div>`;
  }

  // ---------- responded sheet (T12) ----------

  // 只列「当前有效回应」：response 非空。407 的 previousResponse 与
  // PARENT_WITHDRAWN 的旧回应属于历史/撤回，不会进入这个列表。
  function respondedList() {
    return CHECKINS.filter((item) => item.response).sort((a, b) =>
      b.response.createdAt.localeCompare(a.response.createdAt)
    );
  }

  function respondedRowMarkup(item) {
    const response = item.response;
    return `<li>
      <button class="responded-row" type="button" data-responded="${item.id}">
        <span class="row-avatar" aria-hidden="true">${escapeHtml(item.name.slice(0, 1))}</span>
        <span class="responded-main">
          <span class="responded-top">
            <b class="responded-name">${escapeHtml(item.name)}</b>
            <span class="responded-period">${periodNote(item)}</span>
          </span>
          <span class="responded-meta">${escapeHtml(responseLabel(response))} · ${fmt(response.createdAt)}</span>
          <span class="responded-content">${escapeHtml(item.content)}</span>
        </span>
        <span class="responded-arrow" aria-hidden="true">›</span>
      </button>
    </li>`;
  }

  function renderRespondedSheet() {
    const list = respondedList();
    respondedSub.textContent = `${list.length} 条 · 只列当前有效回应；已撤回与历史版本不计入`;
    respondedListEl.innerHTML = list.map(respondedRowMarkup).join("");
  }

  function openRespondedSheet(opener) {
    if (state.mode !== "pending" || state.noSubmissions) return;
    state.respondedOpener = opener || viewResponded;
    renderRespondedSheet();
    respondedLayer.hidden = false;
    setBackgroundInert(true);
    syncDataset();
    respondedClose.focus({ preventScroll: true });
  }

  function closeRespondedSheet(returnFocus) {
    if (respondedLayer.hidden) return;
    respondedLayer.hidden = true;
    setBackgroundInert(false);
    syncDataset();
    if (returnFocus && state.respondedOpener && document.contains(state.respondedOpener)) {
      state.respondedOpener.focus({ preventScroll: true });
    }
  }

  // T12：待回应样本耗尽后 inline 展开真实余量；展开行都是旧周期，
  // 展开行仍是普通待回应提交。
  function expandRemaining() {
    if (state.expanded) return;
    EXTRA_PENDING.forEach((item) => {
      if (!find(item.id)) CHECKINS.push({ ...item });
    });
    state.expanded = true;
    renderPending();
    renderDock();
    syncDataset();
  }

  function renderPending() {
    const noSub = state.noSubmissions;
    stats.participants.textContent = String(noSub ? 0 : STATS.participantCount);
    stats.total.textContent = `/${STATS.totalStudents}`;
    stats.transferred.textContent = `另 ${STATS.transferredParticipants} 位已转班`;
    stats.transferred.hidden = noSub || STATS.transferredParticipants === 0;
    stats.responded.textContent = String(respondedTotal());
    stats.pending.textContent = String(pendingTotal());

    pendingCountEl.textContent = String(pendingTotal());
    periodMeta.textContent = `本周期 ${pendingPeriod()} 条 · ${fmtShort(TASK.periodDate)}`;
    respondedCountEl.textContent = String(respondedTotal());

    renderPendingList();

    taskStatus.textContent = state.completed
        ? "已完成"
        : state.ended
          ? "已结束"
          : "进行中";
    taskStatus.className = `status-pill ${
      state.ended || state.completed ? "is-ended" : "is-active"
    }`;

    // 内部已阅是私有分诊标记：不改变完成条件。
    app.dataset.completion = state.completed || (state.ended && respondedTotal() > 0 && pendingTotal() === 0)
      ? "complete"
      : "pending";

    // The sample can run out while the task still has real pending check-ins.
    // Never let the sample's emptiness read as "all done".
    const visibleRows = pendingRowEls().filter((row) => !row.hidden).length;
    const remaining = pendingTotal();
    const exhausted = visibleRows === 0;
    pendingList.hidden = exhausted;
    sampleEmpty.hidden = !exhausted;
    // T12：样本耗尽后仍有真实待回应时，给 inline 展开入口，不把老师丢给
    // 一句「请在完整列表查看」。展开过的旧周期行不再重复追加。
    const canExpand =
      exhausted && remaining > 0 && !state.expanded && !noSub;
    expandRemainingBtn.hidden = !canExpand;
    expandRemainingBtn.textContent = `查看其余 ${remaining} 条`;
    if (noSub) {
      sampleEmptyTitle.textContent = "还没有家长提交";
      sampleEmptyCopy.textContent = "分享到班级群后，家长提交会出现在这里。";
    } else if (exhausted) {
      sampleEmptyTitle.textContent = state.completed
        ? "无待回应"
        : remaining === 0
          ? "已全部回应"
          : "本页已回应完";
      sampleEmptyCopy.textContent =
        state.completed
          ? "本任务已完成，没有待回应的提交。"
          : remaining === 0
            ? "本任务没有待回应提交了。"
            : `本页样本已回应完，其余 ${remaining} 条待回应可以展开查看。`;
    }

    if (noSub) {
      listNote.textContent = "尚无提交";
    } else if (exhausted && remaining > 0) {
      listNote.textContent = `已回应 5 条 · 余 ${remaining} 条待回应`;
    } else if (exhausted) {
      listNote.textContent = state.completed ? "无待回应" : "已回应 5 条";
    } else {
      listNote.textContent = `本页 ${visibleRows} 条 · 余 ${Math.max(remaining - visibleRows, 0)} 条`;
    }

    // 302/303/304 是卡片跳转的最小夹具，只有统计数字、没有已回应明细；
    // 这些任务不提供「查看已回应」，避免打开空 sheet 与统计数字打架。
    viewResponded.hidden =
      TASK_SOURCE.id !== 301 || noSub || respondedTotal() === 0;
    renderParentWithdrawn();

    syncTaskTools();
  }

  function syncTaskTools() {
    editEntry.setAttribute("href", state.noSubmissions ? EDIT_HREF.edit : EDIT_HREF.locked);
  }

  function renderDock() {
    const current = find(state.currentId);
    const hasNext = Boolean(firstPending());
    dockReview.hidden = state.mode !== "pending";
    dockRespond.hidden = state.mode !== "submitted";
    dockBack.hidden = state.mode !== "closed";
    dockNext.hidden = state.mode !== "closed" || !hasNext;

    if (state.mode === "pending") {
      if (state.noSubmissions) {
        dockScope.textContent = "还没有家长提交";
        dockHint.textContent = "分享后家长可提交";
        dockReview.disabled = true;
        dockReview.textContent = "还没有待回应";
        return;
      }
      const visible = pendingRowEls().filter((row) => !row.hidden).length;
      const remaining = pendingTotal();
      dockScope.textContent = `本周期待回应 ${pendingPeriod()} 条 · 共 ${remaining} 条`;
      dockHint.textContent = state.completed
        ? "任务已完成 · 没有待回应"
        : state.ended
          ? "任务已结束 · 已提交仍可回应"
          : visible === 0 && remaining > 0
          ? `其余 ${remaining} 条待回应`
          : "回应后提交会关闭";
      dockReview.disabled = visible === 0;
      dockReview.textContent =
        visible === 0 ? (remaining === 0 ? "已全部回应" : "本页已回应完") : "回应最新一条";
      return;
    }

    if (state.mode === "submitted") {
      dockScope.textContent = `${current.name} · 已提交`;
      dockHint.textContent = "回应后本条提交会关闭";
      dockRespond.textContent = `回应${current.name}`;
      return;
    }

    dockScope.textContent = state.supplementSent
      ? `${current.name} · 补充已发送`
      : `${current.name} · 回应已完成`;
    dockHint.textContent = state.supplementSent
      ? "补充已追加，不会单独通知家长"
      : hasNext ? "还有待回应提交" : "本条提交已关闭";
    dockBack.textContent = "返回待回应";
    dockNext.textContent = "回应下一条";
    dockNext.hidden = state.mode !== "closed" || state.supplementSent || !hasNext;
  }

  function renderDetail() {
    const current = find(state.currentId);
    const closed = state.mode === "closed";

    detailAvatar.textContent = current.name.slice(0, 1);
    detailName.textContent = current.name;
    detailDate.textContent = `${fmt(current.createdAt)} · ${periodNote(current)}`;
    detailContent.textContent = current.content;
    detailStatus.textContent = state.supplementSent ? "已补充" : closed ? "已关闭" : "已提交";
    detailStatus.className = `status-pill ${
      state.supplementSent ? "is-supplemented" : closed ? "is-closed" : "is-submitted"
    }`;
    detailCard.dataset.internalRead = state.internalRead.has(current.id) ? "1" : "0";

    detailMedia.hidden = !current.media;
    if (current.media) {
      detailPhoto.className = `photo-img photo-img--${current.media}`;
    }

    // #224：家长修改后旧回应失效，但保留为历史；老师重新回应后历史收起，
    // 只显示本次有效回应，避免把两次回应并排当成两条已完成。
    const history = !closed && current.modified ? current.previousResponse : null;
    waitNote.hidden = closed;
    if (current.modified) {
      waitCopy.textContent = history
        ? "家长修改了内容 · 请重新回应，上一次回应已转为历史"
        : "家长修改了内容 · 请回应最新内容";
    } else {
      waitCopy.textContent = "等待你的回应 · 回应后这条提交会关闭";
    }
    historyBlock.hidden = !history;
    if (history) {
      historyTime.textContent = fmt(history.createdAt);
      historySticker.innerHTML = responseGlyph(history);
      historyStickerLabel.textContent = responseLabel(history);
      historyKind.textContent = "家长修改后已转为历史";
      historyComment.textContent = history.content || "";
      historyComment.hidden = !historyComment.textContent;
    }
    responseBlock.hidden = !closed;
    supplementEntry.hidden = !closed || !current.response;
    supplementSuccessBadge.hidden = !state.supplementSent;
    closedNote.hidden = !closed;
    closedNote.textContent = state.supplementSent
      ? "主回应保持不变 · 补充已追加到同一条回应下"
      : "已关闭 · 这条提交不会再出现在待回应列表";

    if (closed && current.response) {
      responseTime.textContent = fmt(current.response.createdAt);
      responseSticker.innerHTML = responseGlyph(current.response);
      responseStickerLabel.textContent = responseLabel(current.response);
      responseKind.textContent = "贴纸回应";
      responseComment.textContent = current.response.content || "";
      responseComment.hidden = !responseComment.textContent;
    }

    const supplementsList = closed ? current.supplements : [];
    supplements.hidden = supplementsList.length === 0;
    supplementCount.textContent = `补充回应 ${supplementsList.length} 条`;
    supplementList.innerHTML = supplementsList
      .map(
        (item) => `<li class="supplement-item">
          <span class="sticker-badge sticker-badge--sm" aria-hidden="true">${responseGlyph(item)}</span>
          <span class="supplement-copy">
            <span class="supplement-text">${escapeHtml(item.content || responseLabel(item))}</span>
            <span class="supplement-time">${fmt(item.createdAt)}</span>
          </span>
        </li>`
      )
      .join("");
  }

  // `data-state` 既要表达页面模式，也要表达叠加层，截图脚本据此判定场景。
  function syncDataset() {
    let next = state.mode;
    if (!respondedLayer.hidden) next = "responded-sheet";
    else if (!supplementLayer.hidden) next = "supplement";
    else if (!shareLayer.hidden) next = "share-card";
    else if (!sheetLayer.hidden) next = "sheet";
    else if (state.mode === "pending" && state.parentWithdrawn) next = "parent-withdrawn";
    else if (state.mode === "pending" && state.noSubmissions) next = "no-submissions";
    else if (state.mode === "pending" && state.expanded) next = "expanded";
    else if (state.mode === "pending" && state.sampleEmpty) next = "sample-empty";
    else if (state.mode === "pending" && state.completed) next = "completed";
    else if (state.mode === "pending" && state.ended) next = "ended";
    else if (state.mode === "closed" && state.supplementSent) next = "supplement-sent";
    app.dataset.state = next;
  }

  function setSuccess(kind) {
    if (kind === "supplement") {
      successTitle.textContent = "补充回应已发送";
      successSub.textContent = "家长会在任务详情看到，不会单独收到消息";
      return;
    }
    successTitle.textContent = "回应已提交";
    successSub.textContent = "本条提交已关闭，家长会收到通知";
  }

  function setMode(mode, options = {}) {
    state.mode = mode;
    panelPending.hidden = mode !== "pending";
    panelDetail.hidden = mode === "pending";
    successStrip.hidden = !options.justResponded;
    if (!options.justResponded) state.supplementSent = false;
    if (options.justResponded) setSuccess(options.justResponded, options.count, options.failedCount);

    // 列表数据在详情态也同步更新，回应后返回列表不会看到旧计数。
    renderPending();
    if (mode !== "pending") renderDetail();
    renderDock();
    syncDataset();

    if (main) main.scrollTop = 0;
  }

  function openDetail(id) {
    if (!find(id)) return;
    state.currentId = id;
    // 打开即自动写内部已阅；不产生回应、不改口径、家长不可见。
    state.internalRead.add(id);
    setMode("submitted");
  }

  function updateConfirm() {
    sheetConfirm.disabled = !selectedSticker;
    sheetConfirm.textContent = "提交回应";
    stickerHint.hidden = Boolean(selectedSticker) || responseNote.value.trim() === "";
  }

  function resetSheet() {
    responseNote.value = "";
    selectedSticker = "";
    stickerOpts.forEach((option) => {
      option.setAttribute("aria-pressed", "false");
    });
    updateConfirm();
  }

  function restoreDraft(draft) {
    selectedSticker = draft.sticker;
    stickerOpts.forEach((option) => {
      option.setAttribute("aria-pressed", String(option.dataset.sticker === selectedSticker));
    });
    responseNote.value = draft.note;
    updateConfirm();
  }

  function captureDraft() {
    state.sheetDraft = {
      checkinId: state.currentId,
      sticker: selectedSticker,
      note: responseNote.value
    };
  }

  function openSheet(opener) {
    if (state.mode !== "submitted") return;
    const current = find(state.currentId);
    state.opener = opener || dockRespond;
    sheetTitle.textContent = `回应${current.name}`;
    if (state.sheetDraft && state.sheetDraft.checkinId !== current.id) {
      state.sheetDraft = null;
    }
    const draft = state.sheetDraft;
    resetSheet();
    if (draft) restoreDraft(draft);
    sheetLayer.hidden = false;
    setBackgroundInert(true);
    syncDataset();
    sheetClose.focus({ preventScroll: true });
  }

  function closeSheet(returnFocus, { discardDraft = false } = {}) {
    if (discardDraft) state.sheetDraft = null;
    else if (!sheetLayer.hidden) captureDraft();
    sheetLayer.hidden = true;
    setBackgroundInert(false);
    syncDataset();
    if (returnFocus && state.opener) {
      state.opener.focus({ preventScroll: true });
    }
  }

  function syncShareDeadline() {
    // Single source: the task period. Never keep a second copy of the date in HTML.
    shareDeadline.textContent = TaskFixtures.shareDeadlineText(fmtShort(TASK.periodEnd));
    shareDeadline.dataset.endDate = TASK.periodEnd;
  }

  // 301 的静态文案保持原样；其余任务把标题 / 描述 / 周期 / 分享卡换成自己的。
  function applyTaskIdentity() {
    if (TASK_SOURCE.id === 301) return;
    const titleEl = $("task-title");
    const descEl = $("task-desc");
    const metaEl = $("task-meta");
    if (titleEl) titleEl.textContent = TASK.title;
    if (descEl) descEl.textContent = TASK.description;
    if (metaEl) {
      metaEl.textContent = `${fmtShort(TASK.periodStart)}–${fmtShort(TASK.periodEnd)} · ${TASK.frequency}`;
    }
    const linkRow = document.querySelector(".task-link");
    if (linkRow) linkRow.hidden = true;
    const headSub = document.querySelector(".head-sub");
    if (headSub) headSub.textContent = `小一班 · ${TASK.title}`;
    const cardTitle = document.querySelector(".share-card-title");
    if (cardTitle) cardTitle.textContent = TASK.title;
    const shareCard = $("share-card");
    if (shareCard) shareCard.setAttribute("aria-label", `分享卡片预览：${TASK.title}`);
    if (shareNative) {
      shareNative.dataset.shareTitle = `打开任务分享页｜${TASK.title}｜记录一句话，或传一张阅读照片`;
      shareNative.dataset.sharePath =
        `pages/tasks/detail?id=${TASK_SOURCE.id}&from=share` +
        (TASK.targetStudentId > 0 ? `&target_student_id=${TASK.targetStudentId}` : "");
    }
    document.title = `养成星球 · 老师端 · ${TASK.title}`;
  }

  // 09 卡片默认进入各任务自己的真实状态，不要求 URL 再拼 state。
  function applyTaskDetailState() {
    if (TASK.detailState === "no-submissions") {
      applyNoSubmissions();
      setMode("pending");
      return;
    }
    if (TASK.detailState === "completed") {
      state.completed = true;
      state.ended = true;
      setMode("pending");
      return;
    }
    if (TASK.detailState === "ended-pending") {
      state.ended = true;
      setMode("pending");
      return;
    }
    setMode("pending");
  }

  function openShareSheet(opener) {
    state.shareOpener = opener || shareEntry;
    syncShareDeadline();
    shareLayer.hidden = false;
    setBackgroundInert(true);
    syncDataset();
    shareClose.focus({ preventScroll: true });
  }

  function closeShareSheet(returnFocus) {
    if (shareLayer.hidden) return;
    shareLayer.hidden = true;
    setBackgroundInert(false);
    syncDataset();
    if (returnFocus && state.shareOpener && document.contains(state.shareOpener)) {
      state.shareOpener.focus({ preventScroll: true });
    }
  }

  function focusClosedPrimary() {
    (firstPending() ? dockNext : dockBack).focus({ preventScroll: true });
  }

  function submitResponse() {
    if (sheetConfirm.disabled || state.mode !== "submitted") return;
    const current = find(state.currentId);
    if (!selectedSticker) return;
    current.response = {
      ritual: "sticker",
      stickerKey: selectedSticker,
      content: responseNote.value.trim(),
      createdAt: RESPONSE_TIME
    };
    state.responded.add(current.id);
    commitRespondedState();
    closeSheet(false, { discardDraft: true });
    setMode("closed", { justResponded: "sticker" });
    focusClosedPrimary();
  }

  // ---------- supplement ----------

  function updateSupplementConfirm() {
    supplementConfirm.disabled = !supplementSticker;
  }

  function resetSupplementSheet() {
    supplementSticker = "";
    supplementNote.value = "";
    supplementOpts.forEach((option) => option.setAttribute("aria-pressed", "false"));
    updateSupplementConfirm();
  }

  function openSupplementSheet(opener) {
    if (state.mode !== "closed") return;
    const current = find(state.currentId);
    if (!current || !current.response) return;
    state.supplementOpener = opener || supplementEntry;
    supplementTitle.textContent = `补充回应${current.name}`;
    resetSupplementSheet();
    supplementLayer.hidden = false;
    setBackgroundInert(true);
    syncDataset();
    supplementClose.focus({ preventScroll: true });
  }

  function closeSupplementSheet(returnFocus) {
    if (supplementLayer.hidden) return;
    supplementLayer.hidden = true;
    setBackgroundInert(false);
    syncDataset();
    if (returnFocus && state.supplementOpener && document.contains(state.supplementOpener)) {
      state.supplementOpener.focus({ preventScroll: true });
    }
  }

  function submitSupplement() {
    if (supplementConfirm.disabled || state.mode !== "closed") return;
    const current = find(state.currentId);
    if (!current || !current.response) return;
    current.supplements.push({
      ritual: "sticker",
      stickerKey: supplementSticker,
      content: supplementNote.value.trim(),
      createdAt: SUPPLEMENT_TIME
    });
    closeSupplementSheet(false);
    state.supplementSent = true;
    setMode("closed", { justResponded: "supplement", count: 1 });
    syncDataset();
  }

  // Delegated so period groups can re-render without losing row handlers.
  pendingList.addEventListener("click", (event) => {
    const row = event.target.closest(".checkin-row");
    if (!row || row.hidden) return;
    const id = Number(row.dataset.checkin);
    openDetail(id);
  });

  $("back-to-list").addEventListener("click", () => {
    setMode("pending");
    dockReview.focus({ preventScroll: true });
  });

  dockReview.addEventListener("click", () => {
    const next = firstPending();
    if (next) openDetail(next.id);
  });

  dockRespond.addEventListener("click", () => openSheet(dockRespond));

  dockNext.addEventListener("click", () => {
    const next = firstPending();
    if (next) openDetail(next.id);
  });

  dockBack.addEventListener("click", () => {
    setMode("pending");
    dockReview.focus({ preventScroll: true });
  });

  supplementEntry.addEventListener("click", () => openSupplementSheet(supplementEntry));
  supplementOpts.forEach((opt) => {
    opt.addEventListener("click", () => {
      supplementSticker = opt.dataset.supplementSticker;
      supplementOpts.forEach((item) => {
        item.setAttribute("aria-pressed", String(item === opt));
      });
      updateSupplementConfirm();
    });
  });
  supplementConfirm.addEventListener("click", submitSupplement);
  supplementClose.addEventListener("click", () => closeSupplementSheet(true));
  supplementBackdrop.addEventListener("click", () => closeSupplementSheet(true));

  stickerOpts.forEach((option) => {
    option.addEventListener("click", () => {
      selectedSticker = option.dataset.sticker;
      stickerOpts.forEach((item) => {
        item.setAttribute("aria-pressed", String(item === option));
      });
      updateConfirm();
    });
  });

  responseNote.addEventListener("input", updateConfirm);

  sheetConfirm.addEventListener("click", submitResponse);
  sheetClose.addEventListener("click", () => closeSheet(true));
  sheetBackdrop.addEventListener("click", () => closeSheet(true));

  shareEntry.addEventListener("click", () => openShareSheet(shareEntry));
  shareClose.addEventListener("click", () => closeShareSheet(true));
  shareBackdrop.addEventListener("click", () => closeShareSheet(true));
  // Native share is the main path; in production this reads the same payload
  // from onShareAppMessage. The prototype only shows the WeChat panel.
  shareNative.addEventListener("click", () => toast("已打开微信分享面板"));
  shareSave.addEventListener("click", () => toast("海报已保存，可转发给家长"));

  function focusablesIn(layer) {
    return Array.from(layer.querySelectorAll("button, textarea")).filter(
      (el) => !el.disabled && el.offsetParent !== null
    );
  }

  function activeModal() {
    if (!respondedLayer.hidden) return { layer: respondedLayer, close: () => closeRespondedSheet(true) };
    if (!sheetLayer.hidden) return { layer: sheetLayer, close: () => closeSheet(true) };
    if (!supplementLayer.hidden) return { layer: supplementLayer, close: () => closeSupplementSheet(true) };
    if (!shareLayer.hidden) return { layer: shareLayer, close: () => closeShareSheet(true) };
    return null;
  }

  document.addEventListener("keydown", (event) => {
    const modal = activeModal();
    if (!modal) return;
    if (event.key === "Escape") {
      modal.close();
      return;
    }
    if (event.key !== "Tab") return;

    const items = focusablesIn(modal.layer);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;

    if (!modal.layer.contains(active)) {
      event.preventDefault();
      first.focus({ preventScroll: true });
      return;
    }
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus({ preventScroll: true });
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
  });

  viewResponded.addEventListener("click", () => openRespondedSheet(viewResponded));
  expandRemainingBtn.addEventListener("click", expandRemaining);

  respondedClose.addEventListener("click", () => closeRespondedSheet(true));
  respondedBackdrop.addEventListener("click", () => closeRespondedSheet(true));
  // 已回应条目复用已关闭的提交详情：关掉 sheet 后直接进 closed 态，
  // 不经过「已提交」，避免给已回应提交再开一个回应入口。
  respondedListEl.addEventListener("click", (event) => {
    const row = event.target.closest("[data-responded]");
    if (!row) return;
    const id = Number(row.dataset.responded);
    const checkin = find(id);
    if (!checkin || !checkin.response) return;
    closeRespondedSheet(false);
    state.currentId = id;
    state.internalRead.add(id);
    setMode("closed");
    dockBack.focus({ preventScroll: true });
  });

  $("back").addEventListener("click", () => {
    // T12：09 卡片带 from=09&id=301 进来；返回时把本页回应数一并带回列表。
    if (pageQuery.get("from") === "09" && window.TeacherState) {
      window.location.href = window.TeacherState.href("../09-tasks-index/index.html");
      return;
    }
    TeacherDNA.backOrToast("返回上一页");
  });

  function applyNoSubmissions() {
    state.noSubmissions = true;
  }

  const params = pageQuery;
  const requestedId = Number(params.get("checkin"));
  const V1_STATES = new Set([
    "parent-withdrawn", "submitted", "sheet", "closed", "closed-next",
    "supplement", "supplement-sent", "sample-empty", "no-submissions",
    "share-card", "expanded", "error"
  ]);
  const rawState = params.get("state");
  // 未知与已移除的深链一律回落普通待回应态。
  const requestedState = V1_STATES.has(rawState) ? rawState : null;

  applyTaskIdentity();
  syncShareDeadline();

  if (requestedState === "closed") {
    const requested = requestedId ? find(requestedId) : null;
    state.currentId = requested && requested.response ? requested.id : firstResponded().id;
    setMode("closed");
  } else if (requestedState === "closed-next") {
    // 演示「回应并下一条」：先把 401 置为刚回应，列表里仍有 407/406/403/405。
    const first = CHECKINS[0];
    if (!first.response) {
      first.response = {
        ritual: "sticker",
        stickerKey: "heart",
        content: "",
        createdAt: RESPONSE_TIME
      };
      state.responded.add(first.id);
    }
    state.currentId = first.id;
    setMode("closed", { justResponded: "sticker" });
    focusClosedPrimary();
  } else if (requestedState === "submitted") {
    const requested = requestedId ? find(requestedId) : null;
    state.currentId = requested && !requested.response ? requested.id : firstPending().id;
    openDetail(state.currentId);
    if (params.get("sheet") === "1") openSheet(dockRespond);
  } else if (requestedState === "sheet") {
    state.currentId = firstPending().id;
    openDetail(state.currentId);
    openSheet(dockRespond);
  } else if (requestedState === "supplement") {
    state.currentId = firstResponded().id;
    setMode("closed");
    openSupplementSheet(supplementEntry);
  } else if (requestedState === "supplement-sent") {
    state.currentId = firstResponded().id;
    find(state.currentId).supplements.push({
      ritual: "sticker",
      stickerKey: "heart",
      content: SUPPLEMENT_FIXTURE,
      createdAt: SUPPLEMENT_TIME
    });
    state.supplementSent = true;
    setMode("closed", { justResponded: "supplement", count: 1 });
    syncDataset();
  } else if (requestedState === "sample-empty") {
    CHECKINS.filter((checkin) => checkin.wasPending).forEach((checkin) => {
      checkin.response = {
        ritual: "sticker",
        stickerKey: "heart",
        content: "",
        createdAt: RESPONSE_TIME
      };
      state.responded.add(checkin.id);
    });
    state.sampleEmpty = true;
    setMode("pending");
  } else if (requestedState === "no-submissions") {
    applyNoSubmissions();
    setMode("pending");
  } else if (requestedState === "parent-withdrawn") {
    // #225：任务仍在进行，只有一条家长提交被撤回。
    state.parentWithdrawn = true;
    setMode("pending");
  } else if (requestedState === "share-card") {
    setMode("pending");
    openShareSheet(shareEntry);
  } else if (TASK_SOURCE.id !== 301) {
    applyTaskDetailState();
  } else {
    setMode("pending");
  }

  // A0 fixture gate: a light task never enters this page's record states.
  const taskCard = document.querySelector(".task-card");
  if (params.get("fixture") === "light") {
    TaskFixtures.markTask(taskCard, TaskFixtures.FIXTURES.light);
    document.getElementById("panel-pending").hidden = true;
    document.getElementById("success-strip").hidden = true;
    document.querySelector(".dock").hidden = true;
    document.querySelectorAll(".sheet-layer").forEach((layer) => {
      layer.hidden = true;
    });
    setBackgroundInert(false);
  } else {
    TaskFixtures.markTask(taskCard, TASK, "pending");
    if (requestedState === "error") {
      const failure = $("task-detail-error");
      panelPending.hidden = dock.hidden = true;
      failure.hidden = false;
      app.dataset.state = "error";
      $("retry-detail").addEventListener("click", () => {
        failure.hidden = true;
        dock.hidden = false;
        setMode("pending");
      });
    }
  }
})();
