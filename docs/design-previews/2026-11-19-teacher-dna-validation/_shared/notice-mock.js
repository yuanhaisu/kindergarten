/* 通知共享 mock（03 / 08 / 08a / 08b）。
   四个页面读同一组 id、同一组统计口径，避免页面之间漂移。
   字段形状对齐 backend/api/api-teacher/04-notices.md；回执名单是按内容型
   mock 生成的 28 位家长，不包含手机号（契约也不返回）。 */
(function () {
  "use strict";

  const NOTICES = [
    {
      id: 201,
      category: "bring",
      category_label: "带物",
      title: "明天请带水壶",
      content: "明天户外活动时间较长，请给孩子带一个装满水的水壶，并写上名字。",
      class_names: ["小一班"],
      need_confirm: false,
      status: 2,
      status_label: "已发布",
      read_count: 0,
      total_count: 28,
      read_rate: "0%",
      attachments_count: 0,
      published_at: "2026-11-20T08:00:00+08:00",
      created_at: "2026-11-20T07:55:00+08:00",
    },
    {
      id: 202,
      category: "activity",
      category_label: "活动",
      title: "秋季运动会通知",
      content: "本周五上午举行秋季运动会，请给孩子穿运动鞋和班级统一服装。",
      class_names: ["小一班"],
      need_confirm: true,
      status: 2,
      status_label: "已发布",
      read_count: 21,
      total_count: 28,
      read_rate: "75%",
      attachments_count: 1,
      published_at: "2026-11-18T09:00:00+08:00",
      created_at: "2026-11-18T08:50:00+08:00",
    },
    {
      id: 203,
      category: "other",
      category_label: "其他",
      title: "家长会通知",
      content: "本周四下午 15:00 在小一班教室召开家长会，请家长安排好时间。",
      class_names: ["小一班"],
      need_confirm: true,
      status: 2,
      status_label: "已发布",
      read_count: 26,
      total_count: 28,
      read_rate: "93%",
      attachments_count: 0,
      published_at: "2026-11-16T16:00:00+08:00",
      created_at: "2026-11-16T15:50:00+08:00",
    },
    {
      id: 204,
      category: "health",
      category_label: "健康",
      title: "下周食谱",
      content: "下周食谱草稿，待保健医确认后发布。",
      class_names: ["小一班"],
      need_confirm: false,
      status: 0,
      status_label: "草稿",
      read_count: 0,
      total_count: 0,
      read_rate: "0%",
      attachments_count: 0,
      published_at: null,
      created_at: "2026-11-20T09:00:00+08:00",
    },
    {
      id: 205,
      category: "activity",
      category_label: "活动",
      title: "亲子运动会招募",
      content: "亲子运动会招募 8 组家庭，请愿意参加的家长在群里接龙。",
      class_names: ["小一班"],
      need_confirm: false,
      status: 1,
      status_label: "定时待发",
      read_count: 0,
      total_count: 28,
      read_rate: "0%",
      attachments_count: 0,
      published_at: null,
      created_at: "2026-11-20T09:30:00+08:00",
    },
    {
      id: 206,
      category: "activity",
      category_label: "活动",
      title: "秋游通知（旧版）",
      content: "原定 11 月 15 日的秋游因天气取消。",
      class_names: ["小一班"],
      need_confirm: false,
      status: 3,
      status_label: "已撤回",
      read_count: 12,
      total_count: 28,
      read_rate: "43%",
      attachments_count: 0,
      published_at: "2026-11-12T10:00:00+08:00",
      created_at: "2026-11-12T09:50:00+08:00",
    },
  ];

  const CREATOR = { id: 61, nickname: "王老师", avatar: "" };

  /* GET /teacher/notices/:id. Drafts and scheduled notices carry no read_stats;
     the revoked notice keeps its pre-revoke stats on purpose. */
  const DETAILS = {
    201: {
      id: 201,
      title: "明天请带水壶",
      content: "明天户外活动时间较长，请给孩子带一个装满水的水壶，并写上名字。",
      published_at: "2026-11-20T08:00:00+08:00",
      created_at: "2026-11-20T07:55:00+08:00",
      scheduled_at: null,
      revoked_at: null,
      attachments: [],
      read_stats: {
        read_count: 0,
        unread_count: 28,
        confirmed_count: 0,
        total_count: 28,
        read_rate: "0%",
      },
      creator: CREATOR,
    },
    202: {
      id: 202,
      title: "秋季运动会通知",
      content: "本周五上午举行秋季运动会，请给孩子穿运动鞋和班级统一服装。",
      need_confirm: true,
      published_at: "2026-11-18T09:00:00+08:00",
      created_at: "2026-11-18T08:50:00+08:00",
      scheduled_at: null,
      revoked_at: null,
      attachments: [
        {
          id: 3001,
          file_url: "https://cdn.example.com/uploads/notice/sports-day.jpg",
          file_type: "image",
          file_name: "运动会流程.jpg",
          file_size: 512000,
        },
      ],
      read_stats: {
        read_count: 21,
        unread_count: 7,
        confirmed_count: 18,
        total_count: 28,
        read_rate: "75%",
      },
      creator: CREATOR,
    },
    203: {
      id: 203,
      title: "家长会通知",
      content: "本周四下午 15:00 在小一班教室召开家长会，请家长安排好时间。",
      need_confirm: true,
      published_at: "2026-11-16T16:00:00+08:00",
      created_at: "2026-11-16T15:50:00+08:00",
      scheduled_at: null,
      revoked_at: null,
      attachments: [],
      read_stats: {
        read_count: 26,
        unread_count: 2,
        confirmed_count: 24,
        total_count: 28,
        read_rate: "93%",
      },
      creator: CREATOR,
    },
    204: {
      id: 204,
      title: "下周食谱",
      content: "下周食谱草稿，待保健医确认后发布。",
      published_at: null,
      created_at: "2026-11-20T09:00:00+08:00",
      scheduled_at: null,
      revoked_at: null,
      attachments: [],
      read_stats: null,
      creator: CREATOR,
    },
    205: {
      id: 205,
      title: "亲子运动会招募",
      content: "亲子运动会招募 8 组家庭，请愿意参加的家长在群里接龙。",
      published_at: null,
      created_at: "2026-11-20T09:30:00+08:00",
      scheduled_at: "2026-11-22T09:00:00+08:00",
      revoked_at: null,
      attachments: [],
      read_stats: null,
      creator: CREATOR,
    },
    206: {
      id: 206,
      title: "秋游通知（旧版）",
      content: "原定 11 月 15 日的秋游因天气取消。",
      published_at: "2026-11-12T10:00:00+08:00",
      created_at: "2026-11-12T09:50:00+08:00",
      scheduled_at: null,
      revoked_at: "2026-11-13T09:00:00+08:00",
      attachments: [],
      read_stats: {
        read_count: 12,
        unread_count: 16,
        confirmed_count: 0,
        total_count: 28,
        read_rate: "43%",
      },
      creator: CREATOR,
    },
    /* 08 的失败告警卡片（variant=failed）跳到这里；只有详情、没有列表行。
       status 放详情里，08a 在没有 NOTICES 行时按它渲染失败态。 */
    207: {
      id: 207,
      status: 4,
      title: "秋游集合时间调整",
      content: "原定 11 月 22 日 09:00 发送，因天气原因调整集合时间。",
      class_names: ["小一班"],
      need_confirm: false,
      published_at: null,
      created_at: "2026-11-21T18:00:00+08:00",
      scheduled_at: "2026-11-22T09:00:00+08:00",
      revoked_at: null,
      send_error: "发送服务暂时不可用，通知未送出。",
      attachments: [],
      read_stats: null,
      creator: CREATOR,
    },
  };

  /* 小一班 28 位家长账号，每个家庭只取主家长。顺序是 202 的回执口径：
     前 18 位已确认，19–21 已读待确认，22–28 未读。
     `is_primary` 是 v1 夹具标注（一个家庭一行），不是 read-status 契约字段；
     多家长家庭的第二位暂不计入 28，列为已知边界。 */
  const ROSTER = [
    { user_id: 1001, parent_name: "乐乐妈妈", student_name: "乐乐", relation: "mother", is_primary: true },
    { user_id: 1002, parent_name: "悦悦妈妈", student_name: "悦悦", relation: "mother", is_primary: true },
    { user_id: 1003, parent_name: "晨晨爸爸", student_name: "晨晨", relation: "father", is_primary: true },
    { user_id: 1004, parent_name: "沐沐妈妈", student_name: "沐沐", relation: "mother", is_primary: true },
    { user_id: 1005, parent_name: "一诺妈妈", student_name: "一诺", relation: "mother", is_primary: true },
    { user_id: 1006, parent_name: "小满爸爸", student_name: "小满", relation: "father", is_primary: true },
    { user_id: 1007, parent_name: "可可妈妈", student_name: "可可", relation: "mother", is_primary: true },
    { user_id: 1008, parent_name: "木木爸爸", student_name: "木木", relation: "father", is_primary: true },
    { user_id: 1009, parent_name: "团团妈妈", student_name: "团团", relation: "mother", is_primary: true },
    { user_id: 1010, parent_name: "圆圆爸爸", student_name: "圆圆", relation: "father", is_primary: true },
    { user_id: 1011, parent_name: "小艺妈妈", student_name: "小艺", relation: "mother", is_primary: true },
    { user_id: 1012, parent_name: "阳阳爸爸", student_name: "阳阳", relation: "father", is_primary: true },
    { user_id: 1013, parent_name: "辰辰妈妈", student_name: "辰辰", relation: "mother", is_primary: true },
    { user_id: 1014, parent_name: "恬恬妈妈", student_name: "恬恬", relation: "mother", is_primary: true },
    { user_id: 1015, parent_name: "小舟爸爸", student_name: "小舟", relation: "father", is_primary: true },
    { user_id: 1016, parent_name: "宁宁妈妈", student_name: "宁宁", relation: "mother", is_primary: true },
    { user_id: 1017, parent_name: "笑笑爸爸", student_name: "笑笑", relation: "father", is_primary: true },
    { user_id: 1018, parent_name: "星星妈妈", student_name: "星星", relation: "mother", is_primary: true },
    { user_id: 1019, parent_name: "朵朵妈妈", student_name: "朵朵", relation: "mother", is_primary: true },
    { user_id: 1020, parent_name: "禾禾爸爸", student_name: "禾禾", relation: "father", is_primary: true },
    { user_id: 1021, parent_name: "点点妈妈", student_name: "点点", relation: "mother", is_primary: true },
    { user_id: 1022, parent_name: "糖糖爸爸", student_name: "糖糖", relation: "father", is_primary: true },
    { user_id: 1023, parent_name: "果果妈妈", student_name: "果果", relation: "mother", is_primary: true },
    { user_id: 1024, parent_name: "淘淘爸爸", student_name: "淘淘", relation: "father", is_primary: true },
    { user_id: 1025, parent_name: "多多妈妈", student_name: "多多", relation: "mother", is_primary: true },
    { user_id: 1026, parent_name: "安安妈妈", student_name: "安安", relation: "mother", is_primary: true },
    { user_id: 1027, parent_name: "米米爸爸", student_name: "米米", relation: "father", is_primary: true },
    { user_id: 1028, parent_name: "小北妈妈", student_name: "小北", relation: "mother", is_primary: true },
  ];

  /* 回执口径按家长账号算，不是按家庭或孩子算。 */
  const ACCOUNT_TOTAL = ROSTER.length;
  const ACCOUNT_NOTE = "28 位家长账号（每家庭主家长；多家长家庭的第二位暂不计入 v1）";

  /* 每条已发布 / 已撤回通知的回执口径。confirmed + unconfirmed + unread = 28。
     201 / 206 不开启确认，只区分已读 / 未读。 */
  const RECEIPT_PLAN = {
    201: { confirmed: 0, unconfirmed: 0, read: 0, date: "2026-11-20" },
    202: { confirmed: 18, unconfirmed: 3, read: 21, date: "2026-11-18" },
    203: { confirmed: 24, unconfirmed: 2, read: 26, date: "2026-11-16" },
    206: { confirmed: 0, unconfirmed: 0, read: 12, date: "2026-11-12" },
  };

  const pad = (value) => String(value).padStart(2, "0");

  function clock(baseMinutes, offset) {
    const minutes = baseMinutes + offset;
    return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
  }

  function buildRows(id) {
    const plan = RECEIPT_PLAN[id];
    if (!plan) return null;
    return ROSTER.map((person, index) => {
      const isConfirmed = index < plan.confirmed;
      const isUnconfirmed =
        index >= plan.confirmed && index < plan.confirmed + plan.unconfirmed;
      const isRead = isConfirmed || isUnconfirmed || index < plan.read;
      return {
        ...person,
        is_read: isRead,
        is_confirmed: isConfirmed,
        read_at: isRead ? `${plan.date} ${clock(9 * 60 + 5, index * 3)}` : null,
        confirmed_at: isConfirmed
          ? `${plan.date} ${clock(9 * 60 + 23, index * 3)}`
          : null,
      };
    });
  }

  const rows202 = buildRows(202);

  function sampleRow(index) {
    const row = rows202[index];
    return {
      user_id: row.user_id,
      parent_name: row.parent_name,
      student_name: row.student_name,
      relation: row.relation,
      is_read: row.is_read,
      is_confirmed: row.is_confirmed,
    };
  }

  /* GET /teacher/notices/:id/read-status. `sample` keeps 08's compact sheet list;
     `rows` is the 28-person roster used by 08b. Production returns `list` + paging. */
  const READ_STATUS = {
    201: { total: 28, read_count: 0, unread_count: 28, confirmed_count: 0, sample: [], rows: buildRows(201) },
    202: {
      total: 28,
      read_count: 21,
      unread_count: 7,
      confirmed_count: 18,
      sample: [sampleRow(0), sampleRow(18), sampleRow(21)],
      rows: rows202,
    },
    203: { total: 28, read_count: 26, unread_count: 2, confirmed_count: 24, sample: [], rows: buildRows(203) },
    206: { total: 28, read_count: 12, unread_count: 16, confirmed_count: 0, sample: [], rows: buildRows(206) },
  };

  window.NoticeMock = {
    NOTICES,
    DETAILS,
    READ_STATUS,
    ROSTER,
    CREATOR,
    ACCOUNT_TOTAL,
    ACCOUNT_NOTE,
  };
})();
