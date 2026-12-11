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

  // 口径来自 A7c 的共享夹具 _shared/task-fixtures.js：09 的卡片与本页的
  // 统计/名单都从 TaskFixtures.TASK_301 派生，两页不会再出现不同的未提交数。
  // task_type 是 A0 设计夹具（#186），不是生产字段；light 夹具不进入记录态。
  // A2a（#188）收口统计/未提交/提醒/结束；A2b（#189）收口待回应/回应/批量/
  // 内部已阅/编辑撤回/补充。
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
  // A2b 把本周期提交全部纳入样本（3 条），旧周期取 2 条：本页 5 条 / 总待回应 10 条。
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
          stickerKey: "rainbow",
          content: "补一朵彩虹贴纸",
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
  // 展开后不出现勾选点、不参与全选/批量。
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
  // 不能被全选/批量/回应下一条或「已回应」计数当成当前提交。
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
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 11 6.8 6.9a1.5 1.5 0 0 1 2.6-1.5L12 10"/><path d="m12 10-1.2-3.6a1.5 1.5 0 0 1 2.8-1L15 9"/><path d="m15 9 .3-2.1a1.5 1.5 0 0 1 3 .4L18 12"/><path d="M18 12c1.1-1.6 3.4-.4 2.5 1.4l-2.8 4.4A5.5 5.5 0 0 1 13 20h-1.2a5 5 0 0 1-4.3-2.5L4.8 13a1.5 1.5 0 0 1 2.5-1.7L9 13.5"/></svg>',
    fallback:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5 13.8 9l5.7 1.8-5.7 1.8L12 18.2l-1.8-5.6L4.5 10.8 10.2 9 12 3.5Z"/></svg>'
  };

  const panelPending = $("panel-pending");
  const panelDetail = $("panel-detail");
  const successStrip = $("success-strip");
  const taskStatus = $("task-status");
  const taskTools = $("task-tools");
  const editEntry = $("edit-entry");
  const moreBtn = $("more");
  const statsCard = $("stats-card");
  const checkinsSection = document.querySelector(".checkins");
  const withdrawnBlock = $("withdrawn-block");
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
  const closedNote = $("closed-note");

  const successTitle = successStrip.querySelector(".success-title");
  const successSub = successStrip.querySelector(".success-sub");

  const stats = {
    participants: $("stat-participants"),
    total: $("stat-total"),
    transferred: $("stat-transferred"),
    responded: $("stat-responded"),
    pending: $("stat-pending"),
    missing: $("stat-missing")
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

  const dockDefault = $("dock-default");
  const dockSelect = $("dock-select");
  const dockScope = $("dock-scope");
  const dockHint = $("dock-hint");
  const dockReview = $("dock-review");
  const dockRespond = $("dock-respond");
  const dockNext = $("dock-next");
  const dockBack = $("dock-back");

  const selectToggle = $("select-toggle");
  const selectAll = $("select-all");
  const selectCancel = $("select-cancel");
  const selectScope = $("select-scope");
  const batchRespond = $("batch-respond");
  const missingEntry = $("missing-entry");

  const sheetLayer = $("sheet-layer");
  const sheetTitle = $("sheet-title");
  const sheetSub = $("sheet-sub");
  const sheetClose = $("sheet-close");
  const sheetBackdrop = $("sheet-backdrop");
  const sheetConfirm = $("sheet-confirm");
  const responseNote = $("response-note");
  const stickerOpts = Array.from(document.querySelectorAll("#sheet-layer .sticker-opt"));

  const stickerHint = $("sticker-hint");
  const transcribeNote = $("transcribe-note");
  const noteMic = $("note-mic");
  const noteMicLabel = $("note-mic-label");
  const noteRecord = $("note-record");
  const noteRecordTime = $("note-record-time");
  const noteRecordHint = $("note-record-hint");
  const noteRecordCancel = $("note-record-cancel");

  const shareLayer = $("share-layer");
  const shareEntry = $("share-entry");
  const shareClose = $("share-close");
  const shareBackdrop = $("share-backdrop");
  const shareSave = $("share-save");
  const shareNative = $("share-native");
  const shareDeadline = $("share-task-deadline");

  const missingLayer = $("missing-layer");
  const missingClose = $("missing-close");
  const missingBackdrop = $("missing-backdrop");
  const missingView = $("missing-view");
  const missingList = $("missing-list");
  const missingTitle = $("missing-title");
  const missingSub = $("missing-sub");
  const missingRemind = $("missing-remind");
  const missingInvite = $("missing-invite");
  const missingNote = $("missing-note");
  const missingHint = $("missing-scroll-hint");
  const missingCounts = {
    unsubmitted: $("missing-count-unsubmitted"),
    unbound: $("missing-count-unbound"),
    transferred: $("missing-count-transferred")
  };
  const missingRosterView = $("missing-roster-view");
  const missingRosterList = $("missing-roster-list");
  const missingRosterHint = $("missing-roster-hint");
  const remindView = $("remind-view");
  const remindLead = $("remind-lead");
  const remindCopy = $("remind-copy");
  const remindPrimary = $("remind-primary");
  const remindSecondary = $("remind-secondary");

  const batchLayer = $("batch-layer");
  const batchClose = $("batch-close");
  const batchBackdrop = $("batch-backdrop");
  const batchTitle = $("batch-title");
  const batchSub = $("batch-sub");
  const batchView = $("batch-view");
  const batchPeriodHint = $("batch-period-hint");
  const batchNote = $("batch-note");
  const batchConfirm = $("batch-confirm");
  const batchOpts = Array.from(document.querySelectorAll("[data-batch-sticker]"));
  const batchResultView = $("batch-result");
  const batchResultLead = $("batch-result-lead");
  const batchResultCopy = $("batch-result-copy");
  const batchOutcomeList = $("batch-outcome-list");
  const batchResultPrimary = $("batch-result-primary");
  const batchResultSecondary = $("batch-result-secondary");

  const supplementLayer = $("supplement-layer");
  const supplementClose = $("supplement-close");
  const supplementBackdrop = $("supplement-backdrop");
  const supplementTitle = $("supplement-title");
  const supplementNote = $("supplement-note");
  const supplementConfirm = $("supplement-confirm");
  const supplementOpts = Array.from(document.querySelectorAll("[data-supplement-sticker]"));

  const withdrawLayer = $("withdraw-layer");
  const withdrawClose = $("withdraw-close");
  const withdrawBackdrop = $("withdraw-backdrop");
  const withdrawCopy = $("withdraw-copy");
  const withdrawConfirm = $("withdraw-confirm");
  const withdrawCancel = $("withdraw-cancel");

  const endLayer = $("end-layer");
  const endClose = $("end-close");
  const endBackdrop = $("end-backdrop");
  const endConfirm = $("end-confirm");
  const endCancel = $("end-cancel");

  // 结束 / 撤回 / 提醒未提交只作为 B/C 参考：默认态不出现入口，
  // 深链打开时页面顶部显示「B/C 参考」横幅。
  let bcReference = false;

  const state = {
    mode: "pending",
    currentId: 401,
    responded: new Set(),
    selected: new Set(),
    selecting: false,
    ended: false,
    completed: false,
    withdrawn: false,
    parentWithdrawn: false,
    noSubmissions: false,
    sampleEmpty: false,
    expanded: false,
    voiceText: false,
    supplementSent: false,
    opener: null,
    sheetDraft: null,
    shareOpener: null,
    respondedOpener: null,
    missingOpener: null,
    missingRoster: false,
    batchOpener: null,
    supplementOpener: null,
    withdrawOpener: null,
    endOpener: null,
    remindPhase: "list",
    remindOutcome: "all",
    internalRead: new Set(INTERNAL_READ_BASE),
    failedIds: new Set(),
    batchResult: null
  };
  let selectedSticker = "";
  let batchSticker = "";
  let supplementSticker = "";

  // 转写文案只是本页模拟。产品口径：上线主体是企业类型小程序，WechatSI 可用；
  // 当前仓库老师端是个人 AppID，preflight 失败只是现状，不代表生产路径。
  // 生产用 WechatSI，转写失败降级系统键盘；本页不伪造插件调用。
  const TRANSCRIPT = "今天读得真认真，明天也一起读《月亮的味道》吧。";
  const SUPPLEMENT_FIXTURE = "周日也一起读，读完了再讲给我听。";

  const RESPONSE_TIME = "2026-11-20T21:02:00+08:00";
  const BATCH_TIME = "2026-11-20T21:06:00+08:00";
  const SUPPLEMENT_TIME = "2026-11-20T21:12:00+08:00";

  // 未提交名单来自 A7c 共享夹具的 TASK_301.roster（生产对应
  // §9.7 participants?status=unsubmitted），不是 total_students − participant_count：
  // participant_count 含已转班的历史提交者。名单 12 行 = 当前在读 11 + 已转班 1。
  const MISSING_STUDENTS = TASK_SOURCE.roster.map((item) => ({ ...item }));
  // 无提交任务（刚发布）：当前在读 28 人全部未提交。
  const ALL_STUDENT_NAMES = [
    "乐乐", "朵朵", "果果", "糖糖", "淘淘", "安安", "小宇", "辰辰",
    "悦悦", "米粒", "小满", "多多", "悠悠", "暖暖", "小北", "皮皮",
    "笑笑", "一诺", "子墨", "依米", "可乐", "小禾", "阿宝", "圆圆",
    "可心", "小鹿", "凡凡", "小雅"
  ];
  const NO_SUB_MISSING = ALL_STUDENT_NAMES.map((name, index) => ({
    id: 601 + index,
    name,
    status: "unsubmitted"
  }));
  let missingStudents = MISSING_STUDENTS.slice();

  // 10 的「邀请家长绑定」与 02 共用 _shared/teacher-roster.js 的行契约；
  // 这里只放本班夹具。牛牛已转班，不进本班名单。
  const ROSTER_BINDING = {
    501: { no: "2025005", bound: 2, parent: "妈妈 周敏", parentSource: "primary" },
    502: { no: "2025006", bound: 1, parent: "爸爸 贝建国", parentSource: "earliest" },
    503: { no: "2025007", bound: 1, parent: "妈妈 王芳", parentSource: "primary" },
    504: { no: "2025008", bound: 2, parent: "妈妈 李娜", parentSource: "primary" },
    505: { no: "2025009", bound: 1, parent: "奶奶 刘桂英", parentSource: "earliest" },
    506: { no: "2025010", bound: 1, parent: "妈妈 张丽", parentSource: "primary" },
    507: { no: "2025011", bound: 2, parent: "爸爸 陈刚", parentSource: "primary" },
    508: { no: "2025012", bound: 1, parent: "妈妈 赵静", parentSource: "earliest" },
    509: { no: "2025013", bound: 0, parent: "", parentSource: "none" },
    510: { no: "2025014", bound: 0, parent: "", parentSource: "none" },
    511: { no: "2025015", bound: 0, parent: "", parentSource: "none" },
  };

  // P0 编辑身份：入口带当前任务 id，10a 不再固定回落到 301。
  const EDIT_HREF = {
    edit: `../10a-tasks-create/index.html?state=edit&from=10&id=${TASK_SOURCE.id}`,
    locked: `../10a-tasks-create/index.html?state=edit-locked&from=10&id=${TASK_SOURCE.id}`
  };

  const currentMissing = () => missingStudents.filter((item) => item.status !== "transferred");
  const remindableMissing = () => currentMissing().filter((item) => item.status === "unsubmitted");
  const unboundMissing = () => currentMissing().filter((item) => item.status === "unbound");
  const transferredMissing = () => missingStudents.filter((item) => item.status === "transferred");
  const allUnboundFixture = () =>
    MISSING_STUDENTS.map((item) =>
      item.status === "unsubmitted" ? { ...item, status: "unbound" } : item
    );

  let remindTimer = null;
  let remindFailures = 0;

  let noteRec = "idle"; // idle | recording | transcribing
  let noteSeconds = 0;
  let noteTick = null;
  let noteAutoStop = null;
  let noteTranscribe = null;

  const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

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
    if (!response) return GLYPHS.fallback;
    return GLYPHS[response.stickerKey] || GLYPHS.fallback;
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
    if (state.selecting && !isCurrentPeriod(checkin)) return "旧周期 · 逐条回应";
    if (state.failedIds.has(checkin.id)) return "上次回应失败 · 仍待回应";
    return periodNote(checkin);
  }

  function rowMarkup(checkin) {
    const selected = state.selected.has(checkin.id);
    const modified = checkin.modified
      ? '<span class="pill-sm row-pill row-pill--modified">家长已修改</span>'
      : "";
    return `<button class="checkin-row" id="row-${checkin.id}" type="button" data-checkin="${checkin.id}" data-period="${isCurrentPeriod(checkin) ? "current" : "old"}" data-modified="${checkin.modified ? "1" : "0"}" data-internal-read="${state.internalRead.has(checkin.id) ? "1" : "0"}" aria-pressed="${selected}">
      <span class="row-check" aria-hidden="true">
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.2 4.2L19 7"/></svg>
      </span>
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

  // #225：撤回记录是一段痕迹，不是待办。它不进入待回应队列、不参与全选/批量，
  // 也不进统计数字；旧回应只以历史样式留在这一块里。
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
    if (state.mode !== "pending" || state.noSubmissions || state.withdrawn) return;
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
  // 不出现勾选点、不参与全选/批量。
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

  function syncRowSelection() {
    pendingRowEls().forEach((row) => {
      const id = Number(row.dataset.checkin);
      const checkin = find(id);
      const responded = Boolean((checkin && checkin.response) || state.responded.has(id));
      row.hidden = responded;
      const selected = state.selected.has(id);
      row.classList.toggle("is-selected", selected);
      row.classList.toggle("is-batch-failed", state.failedIds.has(id) && !responded);
      row.setAttribute("aria-pressed", String(selected));
      const note = row.querySelector(".row-note");
      if (note && checkin) note.textContent = rowNoteText(checkin);
    });
    // 全选按钮的文案随选中集合走，row 勾选与全选都只经过这里更新；
    // 否则单点/全选后按钮仍写「全选」，与已全选的行自相矛盾。
    const visibleIds = pendingRowEls()
      .filter((row) => !row.hidden && row.dataset.period === "current")
      .map((row) => Number(row.dataset.checkin));
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => state.selected.has(id));
    if (selectAll) {
      selectAll.hidden = !state.selecting || visibleIds.length === 0;
      selectAll.textContent = allSelected ? "全不选" : "全选";
      selectAll.setAttribute("aria-pressed", String(allSelected));
    }
  }

  function renderPending() {
    const noSub = state.noSubmissions;
    stats.participants.textContent = String(noSub ? 0 : STATS.participantCount);
    stats.total.textContent = `/${STATS.totalStudents}`;
    stats.transferred.textContent = `另 ${STATS.transferredParticipants} 位已转班`;
    stats.transferred.hidden = noSub || STATS.transferredParticipants === 0;
    stats.responded.textContent = String(respondedTotal());
    stats.pending.textContent = String(pendingTotal());
    // 未提交来自名单本身（currentMissing），不做 total − participants。
    stats.missing.textContent = String(currentMissing().length);
    missingEntry.dataset.missingCount = String(currentMissing().length);

    pendingCountEl.textContent = String(pendingTotal());
    periodMeta.textContent = `本周期 ${pendingPeriod()} 条 · ${fmtShort(TASK.periodDate)}`;
    respondedCountEl.textContent = String(respondedTotal());

    renderPendingList();
    syncRowSelection();

    pendingList.classList.toggle("is-selecting", state.selecting);
    if (selectToggle) {
      selectToggle.setAttribute("aria-pressed", state.selecting ? "true" : "false");
      selectToggle.textContent = state.selecting ? "完成" : "选择";
      selectToggle.hidden = exhausted || noSub || state.withdrawn;
    }

    taskStatus.textContent = state.withdrawn
      ? "已撤回"
      : state.completed
        ? "已完成"
        : state.ended
          ? "已结束"
          : "进行中";
    taskStatus.className = `status-pill ${
      state.withdrawn || state.ended || state.completed ? "is-ended is-withdrawn" : "is-active"
    }`;

    // 内部已阅是私有分诊标记：不改变完成条件。
    app.dataset.completion = state.withdrawn
      ? "withdrawn"
      : state.completed || (state.ended && respondedTotal() > 0 && pendingTotal() === 0)
        ? "complete"
        : "pending";

    // The sample can run out while the task still has real pending check-ins.
    // Never let the sample's emptiness read as "all done".
    const visibleRows = pendingRowEls().filter((row) => !row.hidden).length;
    const remaining = pendingTotal();
    const exhausted = visibleRows === 0;
    pendingList.hidden = exhausted || state.withdrawn;
    sampleEmpty.hidden = state.withdrawn ? true : !exhausted;
    if (exhausted && state.selecting) {
      state.selecting = false;
      state.selected.clear();
    }
    // T12：样本耗尽后仍有真实待回应时，给 inline 展开入口，不把老师丢给
    // 一句「请在完整列表查看」。展开过的旧周期行不再重复追加。
    const canExpand =
      exhausted && remaining > 0 && !state.expanded && !noSub && !state.withdrawn;
    expandRemainingBtn.hidden = !canExpand;
    expandRemainingBtn.textContent = `查看其余 ${remaining} 条`;
    if (noSub && !state.withdrawn) {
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
      TASK_SOURCE.id !== 301 || noSub || state.withdrawn || respondedTotal() === 0;
    statsCard.hidden = state.withdrawn;
    checkinsSection.hidden = state.withdrawn;
    if (withdrawnBlock) withdrawnBlock.hidden = !state.withdrawn;
    taskTools.hidden = state.withdrawn;
    renderParentWithdrawn();

    syncTaskTools();
  }

  function syncTaskTools() {
    editEntry.setAttribute("href", state.noSubmissions ? EDIT_HREF.edit : EDIT_HREF.locked);
  }

  function renderDock() {
    dock.hidden = state.withdrawn;
    const selecting = state.selecting && state.mode === "pending";
    dockDefault.hidden = selecting;
    if (dockSelect) dockSelect.hidden = !selecting;

    if (selecting) {
      const count = state.selected.size;
      selectScope.textContent = `已选 ${count} 条 · 仅本周期`;
      batchRespond.disabled = count === 0;
      return;
    }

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

    dockScope.textContent = `${current.name} · 回应已完成`;
    dockHint.textContent = hasNext ? "还有待回应提交" : "本条提交已关闭";
    dockBack.textContent = "返回待回应";
    dockNext.textContent = "回应下一条";
  }

  function renderDetail() {
    const current = find(state.currentId);
    const closed = state.mode === "closed";

    detailAvatar.textContent = current.name.slice(0, 1);
    detailName.textContent = current.name;
    detailDate.textContent = `${fmt(current.createdAt)} · ${periodNote(current)}`;
    detailContent.textContent = current.content;
    detailStatus.textContent = closed ? "已关闭" : "已提交";
    detailStatus.className = `status-pill ${closed ? "is-closed" : "is-submitted"}`;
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
    closedNote.hidden = !closed;
    closedNote.textContent = "已关闭 · 这条提交不会再出现在待回应列表";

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
    if (endLayer && !endLayer.hidden) next = "end-confirm";
    else if (withdrawLayer && !withdrawLayer.hidden) next = "withdraw-confirm";
    else if (!respondedLayer.hidden) next = "responded-sheet";
    else if (missingLayer && !missingLayer.hidden)
      next = state.missingRoster
        ? "missing-roster"
        : state.remindPhase === "list"
          ? "missing"
          : `remind-${state.remindPhase}`;
    else if (batchLayer && !batchLayer.hidden)
      next = state.batchResult ? (state.batchResult.failed.length ? "batch-partial" : "batch-result") : "batch-sticker";
    else if (!supplementLayer.hidden) next = "supplement";
    else if (!shareLayer.hidden) next = "share-card";
    else if (!sheetLayer.hidden && state.voiceText) next = "voice-text";
    else if (!sheetLayer.hidden) next = "sheet";
    else if (state.mode === "pending" && state.selecting) next = "select";
    else if (state.mode === "pending" && state.withdrawn) next = "withdrawn";
    else if (state.mode === "pending" && state.parentWithdrawn) next = "parent-withdrawn";
    else if (state.mode === "pending" && state.noSubmissions) next = "no-submissions";
    else if (state.mode === "pending" && state.expanded) next = "expanded";
    else if (state.mode === "pending" && state.sampleEmpty) next = "sample-empty";
    else if (state.mode === "pending" && state.completed) next = "completed";
    else if (state.mode === "pending" && state.ended) next = "ended";
    else if (state.mode === "closed" && state.supplementSent) next = "supplement-sent";
    app.dataset.state = next;
  }

  function setSuccess(kind, count, failedCount) {
    if (kind === "end") {
      successTitle.textContent = "任务已结束";
      successSub.textContent = "不再接受家长提交，已有提交仍可回应";
      return;
    }
    if (kind === "withdraw") {
      successTitle.textContent = "任务已撤回";
      successSub.textContent = "家长端不再显示这个任务。";
      return;
    }
    if (kind === "supplement") {
      successTitle.textContent = "补充回应已发送";
      successSub.textContent = "家长会在任务详情看到，不会单独收到消息";
      return;
    }
    if (kind === "batch") {
      if (failedCount > 0) {
        successTitle.textContent = `已回应 ${count} 条 · ${failedCount} 条失败`;
        successSub.textContent = "失败的提交仍保留在待回应，家长不会收到回应";
      } else {
        successTitle.textContent = `已批量回应 ${count} 条`;
        successSub.textContent = "这些提交已关闭，家长会收到同一张回应";
      }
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
    cancelNoteRecording();
    responseNote.value = "";
    if (transcribeNote) transcribeNote.hidden = true;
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
    if (transcribeNote) transcribeNote.hidden = !draft.transcribed;
    updateConfirm();
  }

  function captureDraft() {
    state.sheetDraft = {
      checkinId: state.currentId,
      sticker: selectedSticker,
      note: responseNote.value,
      transcribed: transcribeNote ? !transcribeNote.hidden : false
    };
  }

  // ---------- voice-to-text ----------
  // 本页把「说完」压缩成 2.2 秒，避免验证要真的等用户讲话。只做转写输入，
  // 不产生独立语音回应。

  function startNoteRecording() {
    if (noteRec !== "idle") return;
    noteRec = "recording";
    noteSeconds = 0;
    noteRecord.dataset.phase = "recording";
    noteRecord.hidden = false;
    noteRecordTime.textContent = clock(0);
    noteRecordHint.textContent = "正在听…";
    noteMic.disabled = false;
    noteMic.setAttribute("aria-pressed", "true");
    noteMicLabel.textContent = "停止";
    transcribeNote.hidden = true;
    noteTick = setInterval(() => {
      noteSeconds += 1;
      noteRecordTime.textContent = clock(noteSeconds);
    }, 1000);
    noteAutoStop = setTimeout(stopNoteRecording, 2200);
  }

  function stopNoteRecording() {
    if (noteRec !== "recording") return;
    clearInterval(noteTick);
    clearTimeout(noteAutoStop);
    noteTick = null;
    noteAutoStop = null;
    noteRec = "transcribing";
    noteRecord.dataset.phase = "transcribing";
    noteRecordHint.textContent = "转成文字中…";
    noteMic.disabled = true;
    noteMicLabel.textContent = "转写中";
    noteTranscribe = setTimeout(() => {
      noteTranscribe = null;
      applyTranscription(TRANSCRIPT);
    }, 900);
  }

  function cancelNoteRecording() {
    clearInterval(noteTick);
    clearTimeout(noteAutoStop);
    clearTimeout(noteTranscribe);
    noteTick = null;
    noteAutoStop = null;
    noteTranscribe = null;
    noteRec = "idle";
    if (noteRecord) noteRecord.hidden = true;
    if (noteMic) {
      noteMic.disabled = false;
      noteMic.setAttribute("aria-pressed", "false");
      noteMicLabel.textContent = "语音转文字";
    }
    updateConfirm();
  }

  function applyTranscription(text) {
    cancelNoteRecording();
    responseNote.value = text;
    transcribeNote.hidden = false;
    updateConfirm();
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
    cancelNoteRecording();
    sheetLayer.hidden = true;
    setBackgroundInert(false);
    state.voiceText = false;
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
      shareNative.dataset.shareTitle = `${TASK.title}｜记录一句话，或传一张阅读照片`;
      shareNative.dataset.sharePath = `pages/tasks/detail?task_id=${TASK_SOURCE.id}&from=share`;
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

  // ---------- selection / missing / batch ----------

  function updateSelection() {
    syncRowSelection();
    renderDock();
    syncDataset();
  }

  function setSelecting(on) {
    state.selecting = on;
    if (!on) state.selected.clear();
    renderPending();
    renderDock();
    syncDataset();
    if (on) selectToggle.focus({ preventScroll: true });
  }

  function toggleSelected(id) {
    if (state.selected.has(id)) state.selected.delete(id);
    else state.selected.add(id);
    updateSelection();
  }

  // 全选只作用于当前可见的本周期样本行：批量回应不关闭旧周期提交。
  function toggleSelectAll() {
    if (!state.selecting) return;
    const visibleIds = pendingRowEls()
      .filter((row) => !row.hidden && row.dataset.period === "current")
      .map((row) => Number(row.dataset.checkin));
    if (!visibleIds.length) return;
    const allSelected = visibleIds.every((id) => state.selected.has(id));
    visibleIds.forEach((id) => {
      if (allSelected) state.selected.delete(id);
      else state.selected.add(id);
    });
    updateSelection();
  }

  function selectedCurrentIds() {
    return Array.from(state.selected).filter((id) => {
      const checkin = find(id);
      return checkin && !checkin.response && isCurrentPeriod(checkin);
    });
  }

  function updateMissingHint() {
    const total = missingStudents.length;
    // Measured on the real list: the 336px scroll box shows ~6 of 12 rows, so
    // the teacher needs an explicit cue that the rest is below the fold.
    if (missingList.scrollHeight <= missingList.clientHeight + 1) {
      missingHint.hidden = true;
      return;
    }
    missingHint.hidden = false;
    const atBottom =
      missingList.scrollTop + missingList.clientHeight >= missingList.scrollHeight - 4;
    // Count the same roster the header describes: 11 current-enrolled
    // unsubmitted + 1 transferred = 12 rows, never a second "unsubmitted" total.
    const transferred = transferredMissing().length;
    const scope = transferred ? `（含 ${transferred} 位已转班）` : "";
    missingHint.textContent = `${atBottom ? "已显示" : "上滑查看"}全部 ${total} 条记录${scope}`;
  }

  function missingTag(item) {
    if (item.status === "transferred") return "已转班";
    if (item.status === "unbound") return state.ended ? "已结束 · 家长未绑定" : "家长未绑定";
    return state.ended ? "已结束 · 未提交" : "未提交";
  }

  function missingSubCopy(item) {
    if (item.status === "transferred") return "已转出本班，不提醒";
    if (item.status === "unbound") return "绑定后才能收到提醒";
    return state.ended ? "任务已结束" : "等待家长提交";
  }

  function renderMissingList() {
    if (!missingLayer) return;
    if (!state.missingRoster) missingTitle.textContent = "未提交名单";
    missingList.innerHTML = missingStudents
      .map((item) => {
        const transferred = item.status === "transferred";
        return `<li class="missing-item" data-missing-status="${item.status}" data-student-id="${item.id}">
          <span class="missing-avatar" aria-hidden="true">${escapeHtml(item.name.slice(0, 1))}</span>
          <span class="missing-copy">
            <span class="missing-name">${escapeHtml(item.name)}</span>
            <span class="missing-sub">${escapeHtml(missingSubCopy(item))}</span>
          </span>
          <span class="missing-tag${transferred ? " missing-tag--muted" : item.status === "unbound" ? " missing-tag--unbound" : ""}">${escapeHtml(missingTag(item))}</span>
        </li>`;
      })
      .join("");
    const pendingCount = currentMissing().length;
    const unboundCount = unboundMissing().length;
    const transferredCount = transferredMissing().length;
    // Header, count cards and scroll hint all describe TASK_301.roster:
    // 11 current-enrolled unsubmitted + 1 transferred = 12 rows.
    const transferredCopy = transferredCount ? ` · 已转班 ${transferredCount} 位` : "";
    if (!state.missingRoster) {
      missingSub.textContent = `${pendingCount} 位幼儿尚未提交 · 当前在读 ${STATS.totalStudents} 人${transferredCopy}`;
    }
    missingCounts.unsubmitted.textContent = String(pendingCount - unboundCount);
    missingCounts.unbound.textContent = String(unboundCount);
    missingCounts.transferred.textContent = String(transferredCount);
    missingNote.textContent = state.ended
      ? "任务已结束。"
      : bcReference
        ? "未绑定家长与已转班幼儿不会被计入提醒。"
        : "未绑定家长可先邀请绑定；已转班幼儿不计入本班。";
    missingInvite.hidden = unboundCount === 0;
    missingInvite.textContent = `邀请 ${unboundCount} 位未绑定家长`;
    const recipients = remindableMissing().length;
    // v1 不做「提醒未提交」，按钮只在 B/C 参考态出现。
    missingRemind.hidden = !bcReference;
    missingRemind.disabled = state.ended;
    missingRemind.textContent = state.ended
      ? "任务已结束，不再提醒"
      : recipients === 0
        ? "查看提醒范围"
        : `提醒 ${recipients} 位家长`;
    updateMissingHint();
  }

  function remindCounts() {
    return {
      recipients: remindableMissing().length,
      unbound: unboundMissing().length,
      transferred: transferredMissing().length
    };
  }

  function renderRemind() {
    const phase = state.remindPhase;
    const roster = state.missingRoster && phase === "list";
    missingView.hidden = phase !== "list" || roster;
    remindView.hidden = phase === "list" || roster;
    missingRosterView.hidden = !roster;
    if (phase === "list") return;

    const { recipients, unbound, transferred } = remindCounts();
    const failed = Math.min(remindFailures, recipients);
    const sent = Math.max(recipients - failed, 0);
    missingTitle.textContent =
      phase === "success" ? "提醒已发送" : phase === "partial" ? "部分发送失败" : "提醒家长";
    remindPrimary.disabled = false;
    remindPrimary.className = "btn btn--primary btn--block";
    remindSecondary.className = "btn btn--ghost btn--block";
    remindSecondary.hidden = false;

    if (phase === "confirm") {
      remindLead.textContent = `将提醒 ${recipients} 位已绑定家长`;
      remindCopy.textContent = `${unbound} 位家长未绑定、${transferred} 位已转班不会被提醒。`;
      remindPrimary.textContent = "确认发送";
      remindSecondary.textContent = "返回名单";
      return;
    }

    if (phase === "sending") {
      remindLead.textContent = "正在发送…";
      remindCopy.textContent = `正在把提醒发到 ${recipients} 位家长的家长端。`;
      remindPrimary.textContent = "发送中…";
      remindPrimary.disabled = true;
      remindSecondary.hidden = true;
      return;
    }

    if (phase === "success") {
      remindLead.textContent = `已发到家长端 ${recipients} 位家长`;
      remindCopy.textContent = `${unbound} 位家长未绑定，未计入提醒；${transferred} 位已转班，未提醒。`;
      remindPrimary.textContent = "完成";
      remindSecondary.hidden = true;
      return;
    }

    if (phase === "partial") {
      remindLead.textContent = `已发到家长端 ${sent} 位家长`;
      remindCopy.textContent = `${failed} 位家长发送失败，可重试；${unbound} 位家长未绑定、${transferred} 位已转班，未计入提醒。`;
      remindPrimary.textContent = "重试失败家长";
      remindSecondary.textContent = "完成";
      return;
    }

    remindLead.textContent = "没有可提醒的家长";
    remindCopy.textContent = `${unbound} 位未提交幼儿的家长都没有绑定微信，未发送任何提醒。绑定后才能收到提醒。`;
    remindPrimary.textContent = "去邀请家长绑定";
    remindSecondary.textContent = "完成";
  }

  function classRoster() {
    return currentMissing().map((item, index) => {
      const base = ROSTER_BINDING[item.id] || {
        no: `2025${String(index + 1).padStart(3, "0")}`,
        bound: item.status === "unbound" ? 0 : 1,
        parent: "",
        parentSource: item.status === "unbound" ? "none" : "primary",
      };
      if (item.status === "unbound" && base.bound) {
        return { id: item.id, name: item.name, ...base, bound: 0, parent: "", parentSource: "none" };
      }
      return { id: item.id, name: item.name, ...base };
    });
  }

  function openMissingRoster() {
    if (missingLayer.hidden) return;
    state.missingRoster = true;
    const roster = classRoster();
    const unbound = roster.filter((item) => !item.bound).length;
    window.TeacherRoster.render(missingRosterList, roster);
    missingTitle.textContent = "邀请家长绑定";
    missingSub.textContent = `未提交 ${roster.length} 位幼儿 · ${unbound} 位家长未绑定。复制学号发给家长即可。`;
    missingClose.setAttribute("aria-label", "返回未提交名单");
    renderRemind();
    syncDataset();
    const sheet = missingLayer.querySelector(".respond-sheet");
    if (sheet) sheet.scrollTop = 0;
    missingRosterList.scrollTop = 0;
    missingRosterHint.hidden =
      missingRosterList.scrollHeight <= missingRosterList.clientHeight + 1;
    missingClose.focus({ preventScroll: true });
  }

  function closeMissingRoster() {
    if (!state.missingRoster) return;
    state.missingRoster = false;
    missingClose.setAttribute("aria-label", "关闭未提交名单");
    renderMissingList();
    renderRemind();
    syncDataset();
    if (document.contains(missingInvite)) missingInvite.focus();
  }

  function openMissingSheet(opener) {
    state.missingOpener = opener || missingEntry;
    state.remindPhase = "list";
    state.missingRoster = false;
    missingClose.setAttribute("aria-label", "关闭未提交名单");
    clearTimeout(remindTimer);
    remindTimer = null;
    renderMissingList();
    renderRemind();
    missingLayer.hidden = false;
    missingList.scrollTop = 0;
    setBackgroundInert(true);
    syncDataset();
    updateMissingHint();
    missingClose.focus({ preventScroll: true });
  }

  function closeMissingSheet(returnFocus) {
    if (missingLayer.hidden) return;
    clearTimeout(remindTimer);
    remindTimer = null;
    state.remindPhase = "list";
    state.remindOutcome = "all";
    state.missingRoster = false;
    remindFailures = 0;
    missingLayer.hidden = true;
    setBackgroundInert(false);
    syncDataset();
    if (returnFocus && state.missingOpener && document.contains(state.missingOpener)) {
      state.missingOpener.focus({ preventScroll: true });
    }
  }

  function beginRemind() {
    if (state.ended) {
      toast("任务已结束，不再提醒");
      return;
    }
    state.remindOutcome = "all";
    remindFailures = 0;
    state.remindPhase = remindableMissing().length ? "confirm" : "unbound";
    renderRemind();
    syncDataset();
    remindSecondary.focus({ preventScroll: true });
  }

  function startRemindSending(outcome) {
    state.remindOutcome = outcome;
    state.remindPhase = "sending";
    renderRemind();
    syncDataset();
    missingClose.focus({ preventScroll: true });
    clearTimeout(remindTimer);
    remindTimer = setTimeout(() => {
      remindTimer = null;
      remindFailures = outcome === "partial" ? 1 : 0;
      state.remindPhase = outcome === "partial" ? "partial" : "success";
      renderRemind();
      syncDataset();
      remindPrimary.focus({ preventScroll: true });
    }, 900);
  }

  function updateBatchConfirm() {
    const count = selectedCurrentIds().length;
    batchConfirm.disabled = !batchSticker || count === 0;
    batchConfirm.textContent = `批量回应 ${count} 条`;
  }

  function resetBatchSheet() {
    state.batchResult = null;
    batchSticker = "";
    batchNote.value = "";
    batchOpts.forEach((opt) => opt.setAttribute("aria-pressed", "false"));
    batchView.hidden = false;
    batchResultView.hidden = true;
    batchPeriodHint.textContent = "仅本周期参与批量；旧周期提交需逐条回应";
    batchTitle.textContent = "批量回应";
    batchSub.textContent = `已选 ${selectedCurrentIds().length} 条 · 同一张贴纸发给 ${selectedCurrentIds().length} 位家长`;
    updateBatchConfirm();
  }

  function openBatchSheet(opener, options = {}) {
    if (state.mode !== "pending") return;
    if (!options.resultOnly && selectedCurrentIds().length === 0) return;
    state.batchOpener = opener || batchRespond;
    if (!options.resultOnly) resetBatchSheet();
    batchLayer.hidden = false;
    setBackgroundInert(true);
    if (options.resultOnly) renderBatchResult();
    syncDataset();
    (options.resultOnly ? batchResultPrimary : batchClose).focus({ preventScroll: true });
  }

  function hideBatchLayer(returnFocus) {
    if (batchLayer.hidden) return;
    batchLayer.hidden = true;
    setBackgroundInert(false);
    syncDataset();
    if (returnFocus && state.batchOpener && document.contains(state.batchOpener)) {
      state.batchOpener.focus({ preventScroll: true });
    }
  }

  function closeBatchSheet(returnFocus) {
    if (batchLayer.hidden) return;
    if (state.batchResult) {
      finishBatchResult();
      return;
    }
    hideBatchLayer(returnFocus);
  }

  // Batch writes only the selected current-period submissions. A failed id is
  // never written and never closed; it stays pending for a retry.
  function writeBatch(ids, failIds) {
    const done = [];
    const failed = [];
    ids.forEach((id) => {
      const checkin = find(id);
      if (!checkin || checkin.response) return;
      if (failIds.has(id)) {
        failed.push(id);
        return;
      }
      checkin.response = {
        ritual: "sticker",
        stickerKey: batchSticker || "star",
        content: batchNote.value.trim(),
        createdAt: BATCH_TIME
      };
      state.responded.add(id);
      state.failedIds.delete(id);
      done.push(id);
    });
    return { done, failed };
  }

  function confirmBatch() {
    if (batchConfirm.disabled) return;
    const ids = selectedCurrentIds();
    if (!ids.length) return;
    const result = writeBatch(ids, new Set());
    state.batchResult = { ids, done: result.done, failed: result.failed };
    state.selecting = false;
    state.selected.clear();
    renderBatchResult();
    renderPending();
    renderDock();
    syncDataset();
    batchResultPrimary.focus({ preventScroll: true });
  }

  function renderBatchResult(retried) {
    if (!state.batchResult) return;
    const { ids, done, failed } = state.batchResult;
    batchView.hidden = true;
    batchResultView.hidden = false;
    batchTitle.textContent = "批量回应结果";
    batchSub.textContent = `已选 ${ids.length} 条 · 仅本周期`;
    batchResultLead.textContent = failed.length
      ? `已回应 ${done.length} 条 · ${failed.length} 条失败`
      : retried
        ? `重试成功 · 已回应 ${done.length} 条`
        : `已回应 ${done.length} 条`;
    batchResultCopy.textContent = failed.length
      ? "失败的提交仍保留在待回应，家长不会收到回应。"
      : "这些提交已关闭，家长会收到同一张回应。";
    batchOutcomeList.innerHTML = ids
      .map((id) => {
        const checkin = find(id);
        const ok = done.includes(id);
        return `<li class="outcome-item" data-outcome="${ok ? "done" : "failed"}">
          <span class="outcome-name">${escapeHtml(checkin ? checkin.name : String(id))}</span>
          <span class="outcome-status">${ok ? "已回应" : "失败 · 仍待回应"}</span>
        </li>`;
      })
      .join("");
    batchResultPrimary.textContent = failed.length ? `重试失败 ${failed.length} 条` : "完成";
    batchResultSecondary.hidden = failed.length === 0;
    batchResultSecondary.textContent = "完成";
    syncDataset();
    commitRespondedState();
  }

  function retryBatchFailures() {
    if (!state.batchResult || !state.batchResult.failed.length) return;
    const retryIds = state.batchResult.failed.slice();
    const result = writeBatch(retryIds, new Set());
    state.batchResult.done = state.batchResult.done.concat(result.done);
    state.batchResult.failed = result.failed;
    renderBatchResult(true);
    renderPending();
    renderDock();
    syncDataset();
    commitRespondedState();
    batchResultPrimary.focus({ preventScroll: true });
  }

  function finishBatchResult() {
    if (!state.batchResult) {
      hideBatchLayer(false);
      return;
    }
    const { done, failed } = state.batchResult;
    failed.forEach((id) => state.failedIds.add(id));
    state.batchResult = null;
    state.selecting = false;
    state.selected.clear();
    hideBatchLayer(false);
    setMode("pending", { justResponded: "batch", count: done.length, failedCount: failed.length });
  }

  // ---------- withdraw ----------

  function openWithdrawSheet(opener) {
    if (state.withdrawn) {
      toast("任务已撤回");
      return;
    }
    if (!state.noSubmissions) {
      toast("已有提交，只能结束任务");
      return;
    }
    if (state.mode !== "pending") return;
    state.withdrawOpener = opener || moreBtn;
    withdrawLayer.hidden = false;
    setBackgroundInert(true);
    syncDataset();
    withdrawCancel.focus({ preventScroll: true });
  }

  function closeWithdrawSheet(returnFocus) {
    if (withdrawLayer.hidden) return;
    withdrawLayer.hidden = true;
    setBackgroundInert(false);
    syncDataset();
    if (returnFocus && state.withdrawOpener && document.contains(state.withdrawOpener)) {
      state.withdrawOpener.focus({ preventScroll: true });
    }
  }

  function confirmWithdraw() {
    if (withdrawLayer.hidden) return;
    state.withdrawn = true;
    closeWithdrawSheet(false);
    setMode("pending", { justResponded: "withdraw" });
    dock.hidden = true;
    moreBtn.focus({ preventScroll: true });
  }

  // ---------- task-level end (A2a) ----------

  function openEndSheet(opener) {
    if (state.ended) {
      toast("任务已结束");
      return;
    }
    if (state.mode !== "pending") return;
    state.endOpener = opener || moreBtn;
    endLayer.hidden = false;
    setBackgroundInert(true);
    syncDataset();
    endCancel.focus({ preventScroll: true });
  }

  function closeEndSheet(returnFocus) {
    if (endLayer.hidden) return;
    endLayer.hidden = true;
    setBackgroundInert(false);
    syncDataset();
    if (returnFocus && state.endOpener && document.contains(state.endOpener)) {
      state.endOpener.focus({ preventScroll: true });
    }
  }

  function confirmEnd() {
    if (endLayer.hidden) return;
    state.ended = true;
    renderMissingList();
    closeEndSheet(false);
    setMode("pending", { justResponded: "end" });
    moreBtn.focus({ preventScroll: true });
  }

  // Delegated so period groups can re-render without losing row handlers.
  pendingList.addEventListener("click", (event) => {
    const row = event.target.closest(".checkin-row");
    if (!row || row.hidden) return;
    const id = Number(row.dataset.checkin);
    if (state.selecting) {
      if (row.dataset.period !== "current") {
        toast("旧周期提交需逐条回应");
        return;
      }
      toggleSelected(id);
      return;
    }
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

  // G9 归档交互只有在归档 DOM 存在时才绑定；v1 页面不注册这些入口。
  if (selectToggle && missingLayer && batchLayer) {
    selectToggle.addEventListener("click", () => setSelecting(!state.selecting));
  selectAll.addEventListener("click", toggleSelectAll);
  selectCancel.addEventListener("click", () => setSelecting(false));

  missingEntry.addEventListener("click", () => openMissingSheet(missingEntry));
  const closeMissingLevel = () => {
    if (state.missingRoster) closeMissingRoster();
    else closeMissingSheet(true);
  };
  missingClose.addEventListener("click", closeMissingLevel);
  missingBackdrop.addEventListener("click", closeMissingLevel);
  missingList.addEventListener("scroll", updateMissingHint, { passive: true });
  // 邀请入口在未提交 sheet 内替换为同一份本班名单，不叠第二层。
  missingInvite.addEventListener("click", openMissingRoster);
  window.TeacherRoster.bind(missingRosterList, (no) => toast(`已复制 ${no}`));
  // 手动提醒：确认 → 发送 → 结果。只提醒已绑定家长，未绑定不计成功。
  missingRemind.addEventListener("click", beginRemind);
  remindPrimary.addEventListener("click", () => {
    if (state.remindPhase === "confirm" || state.remindPhase === "partial") {
      startRemindSending("all");
    } else if (state.remindPhase === "unbound") {
      toast("已打开家长管理");
    } else if (state.remindPhase === "success") {
      closeMissingSheet(true);
    }
  });
  remindSecondary.addEventListener("click", () => {
    if (state.remindPhase === "confirm") {
      state.remindPhase = "list";
      renderMissingList();
      renderRemind();
      syncDataset();
      (missingRemind.hidden ? missingInvite : missingRemind).focus({ preventScroll: true });
      return;
    }
    closeMissingSheet(true);
  });

  batchRespond.addEventListener("click", () => openBatchSheet(batchRespond));
  batchOpts.forEach((opt) => {
    opt.addEventListener("click", () => {
      batchSticker = opt.dataset.batchSticker;
      batchOpts.forEach((item) => {
        item.setAttribute("aria-pressed", String(item === opt));
      });
      updateBatchConfirm();
    });
  });
  batchConfirm.addEventListener("click", confirmBatch);
  batchResultPrimary.addEventListener("click", () => {
    if (state.batchResult && state.batchResult.failed.length) retryBatchFailures();
    else finishBatchResult();
  });
  batchResultSecondary.addEventListener("click", finishBatchResult);
  batchClose.addEventListener("click", () => closeBatchSheet(true));
  batchBackdrop.addEventListener("click", () => closeBatchSheet(true));
  }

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

  if (withdrawLayer && endLayer) {
    withdrawConfirm.addEventListener("click", confirmWithdraw);
    withdrawClose.addEventListener("click", () => closeWithdrawSheet(true));
    withdrawCancel.addEventListener("click", () => closeWithdrawSheet(true));
    withdrawBackdrop.addEventListener("click", () => closeWithdrawSheet(true));

    endConfirm.addEventListener("click", confirmEnd);
    endClose.addEventListener("click", () => closeEndSheet(true));
    endCancel.addEventListener("click", () => closeEndSheet(true));
    endBackdrop.addEventListener("click", () => closeEndSheet(true));
  }

  stickerOpts.forEach((option) => {
    option.addEventListener("click", () => {
      selectedSticker = option.dataset.sticker;
      stickerOpts.forEach((item) => {
        item.setAttribute("aria-pressed", String(item === option));
      });
      updateConfirm();
    });
  });

  if (noteMic) {
    noteMic.addEventListener("click", () => {
      if (noteRec === "recording") stopNoteRecording();
      else if (noteRec === "idle") startNoteRecording();
    });
    noteRecordCancel.addEventListener("click", () => cancelNoteRecording());
  }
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
    if (endLayer && !endLayer.hidden) return { layer: endLayer, close: () => closeEndSheet(true) };
    if (withdrawLayer && !withdrawLayer.hidden) return { layer: withdrawLayer, close: () => closeWithdrawSheet(true) };
    if (!respondedLayer.hidden) return { layer: respondedLayer, close: () => closeRespondedSheet(true) };
    if (!sheetLayer.hidden) return { layer: sheetLayer, close: () => closeSheet(true) };
    if (!supplementLayer.hidden) return { layer: supplementLayer, close: () => closeSupplementSheet(true) };
    if (!shareLayer.hidden) return { layer: shareLayer, close: () => closeShareSheet(true) };
    if (missingLayer && !missingLayer.hidden) {
      return {
        layer: missingLayer,
        close: () => (state.missingRoster ? closeMissingRoster() : closeMissingSheet(true)),
      };
    }
    if (batchLayer && !batchLayer.hidden) return { layer: batchLayer, close: () => closeBatchSheet(true) };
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

  if (moreBtn) {
    moreBtn.addEventListener("click", () => {
      if (state.withdrawn) {
        toast("任务已撤回");
        return;
      }
      if (state.ended) {
        toast("任务已结束");
        return;
      }
      if (state.mode !== "pending") return;
      if (state.noSubmissions) openWithdrawSheet(moreBtn);
      else openEndSheet(moreBtn);
    });
  }

  function applyNoSubmissions() {
    state.noSubmissions = true;
    // 302 是个别幼儿任务，没提交时名单只有那 1 个孩子；301 才是全班 28 人。
    missingStudents =
      TASK_SOURCE.id === 301
        ? NO_SUB_MISSING.slice()
        : TASK_SOURCE.roster.map((item) => ({ ...item }));
    renderMissingList();
  }

  function enterSelectDemo(ids) {
    state.selecting = true;
    state.selected = new Set(ids);
    renderPending();
    renderDock();
    syncDataset();
  }

  function setupBatchPartial() {
    setMode("pending");
    state.selecting = false;
    state.selected.clear();
    batchSticker = "star";
    batchNote.value = "";
    const ids = [406, 407];
    const result = writeBatch(ids, new Set([407]));
    state.batchResult = { ids, done: result.done, failed: result.failed };
    renderPending();
    renderDock();
    openBatchSheet(null, { resultOnly: true });
  }

  const params = pageQuery;
  const requestedId = Number(params.get("checkin"));
  const G9_STATES = new Set([
    "select", "batch-sticker", "batch-result", "batch-partial", "voice-text",
    "missing", "invite-roster", "remind-confirm", "remind-sending", "remind-success",
    "remind-partial", "remind-unbound", "end-confirm", "ended", "withdraw-confirm", "withdrawn"
  ]);
  const rawState = params.get("state");
  // G9 归档深链在 v1 页面一律回落普通待回应态，不能进入已移除的 DOM 分支。
  const requestedState = G9_STATES.has(rawState) ? null : rawState;

  // v1 只做到期结束：结束 / 撤回 / 提醒未提交只保留为 B/C 参考深链，
  // 打开这些状态时整页打标；默认态不出现任何相关入口。
  const END_WITHDRAW_STATES = ["end-confirm", "ended", "withdraw-confirm", "withdrawn"];
  const REMIND_STATES = [
    "remind-confirm",
    "remind-sending",
    "remind-success",
    "remind-partial",
    "remind-unbound"
  ];
  bcReference = END_WITHDRAW_STATES.includes(requestedState) || REMIND_STATES.includes(requestedState);
  const bcBanner = $("bc-banner");
  if (bcReference && bcBanner) bcBanner.hidden = false;
  if (END_WITHDRAW_STATES.includes(requestedState) && moreBtn) moreBtn.hidden = false;

  applyTaskIdentity();
  renderMissingList();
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
  } else if (requestedState === "missing") {
    setMode("pending");
    openMissingSheet(missingEntry);
  } else if (requestedState === "invite-roster") {
    setMode("pending");
    openMissingSheet(missingEntry);
    openMissingRoster();
  } else if (
    requestedState === "remind-confirm" ||
    requestedState === "remind-sending" ||
    requestedState === "remind-success" ||
    requestedState === "remind-partial"
  ) {
    setMode("pending");
    openMissingSheet(missingEntry);
    state.remindPhase = requestedState.slice("remind-".length);
    if (state.remindPhase === "partial") remindFailures = 1;
    renderRemind();
    syncDataset();
    if (state.remindPhase === "sending") missingClose.focus({ preventScroll: true });
    else if (state.remindPhase === "confirm") remindSecondary.focus({ preventScroll: true });
    else remindPrimary.focus({ preventScroll: true });
  } else if (requestedState === "remind-unbound") {
    // 新学期名单刚导入时可能出现「一个家长都没绑定」：提醒不可发出。
    missingStudents = allUnboundFixture();
    setMode("pending");
    openMissingSheet(missingEntry);
    state.remindPhase = "unbound";
    renderRemind();
    syncDataset();
    remindSecondary.focus({ preventScroll: true });
  } else if (requestedState === "select") {
    setMode("pending");
    enterSelectDemo([]);
    selectToggle.focus({ preventScroll: true });
  } else if (requestedState === "batch-sticker") {
    setMode("pending");
    enterSelectDemo([401, 406]);
    openBatchSheet(batchRespond);
    const star = document.querySelector('[data-batch-sticker="star"]');
    if (star) star.click();
  } else if (requestedState === "batch-partial") {
    setupBatchPartial();
  } else if (requestedState === "end-confirm") {
    setMode("pending");
    openEndSheet(moreBtn);
  } else if (requestedState === "ended") {
    state.ended = true;
    renderMissingList();
    setMode("pending");
  } else if (requestedState === "submitted") {
    const requested = requestedId ? find(requestedId) : null;
    state.currentId = requested && !requested.response ? requested.id : firstPending().id;
    openDetail(state.currentId);
    if (params.get("sheet") === "1") openSheet(dockRespond);
  } else if (requestedState === "sheet") {
    state.currentId = firstPending().id;
    openDetail(state.currentId);
    openSheet(dockRespond);
  } else if (requestedState === "voice-text") {
    const requestedVoice = requestedId ? find(requestedId) : null;
    state.currentId =
      requestedVoice && !requestedVoice.response ? requestedVoice.id : firstPending().id;
    openDetail(state.currentId);
    openSheet(dockRespond);
    document.querySelector('#sheet-layer .sticker-opt[data-sticker="star"]').click();
    applyTranscription(TRANSCRIPT);
    state.voiceText = true;
    syncDataset();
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
  } else if (requestedState === "withdraw-confirm") {
    applyNoSubmissions();
    setMode("pending");
    openWithdrawSheet(moreBtn);
  } else if (requestedState === "withdrawn") {
    applyNoSubmissions();
    state.withdrawn = true;
    setMode("pending", { justResponded: "withdraw" });
  } else if (requestedState === "parent-withdrawn") {
    // #225：任务仍在进行，只有一条家长提交被撤回；不进 B/C 参考横幅。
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
  }
})();
