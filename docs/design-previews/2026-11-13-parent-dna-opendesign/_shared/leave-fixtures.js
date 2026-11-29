/* Shared leave records for 08 (list) and 10 (detail).
   Identity travels as `?record=<id>` so the detail page cannot drift from the card. */
window.LEAVE_RECORDS = {
  fever: {
    id: 'fever',
    title: '因发烧请假一天',
    type: '病假',
    typeCode: 'sick',
    status: 'pending',
    overline: '11 月 13 日 · 病假',
    start: { label: '11 月 13 日', weekday: '周五', iso: '2026-11-13' },
    end: { label: '11 月 13 日', weekday: '周五', iso: '2026-11-13' },
    daysLabel: '共 1 天',
    reasonHtml: '凌晨乐乐发烧到 <span class="hl">38.4℃</span>，吃了退烧药还没完全退下来。医生建议在家观察一天，麻烦老师明天不用准备他的午餐。',
    reasonText: '凌晨乐乐发烧到 38.4℃，吃了退烧药还没完全退下来。医生建议在家观察一天，麻烦老师明天不用准备他的午餐。',
    submitted: '11 月 12 日 08:20',
    submitter: '妈妈',
    receipts: 2
  },
  cough: {
    id: 'cough',
    title: '咳嗽加重，在家休养两天',
    type: '病假',
    typeCode: 'sick',
    status: 'approved',
    overline: '10 月 20 日 – 10 月 21 日 · 病假',
    start: { label: '10 月 20 日', weekday: '周二', iso: '2026-10-20' },
    end: { label: '10 月 21 日', weekday: '周三', iso: '2026-10-21' },
    daysLabel: '共 2 天',
    reasonHtml: '夜里咳得厉害，医生建议休息两天，周四再返园。',
    reasonText: '夜里咳得厉害，医生建议休息两天，周四再返园。',
    submitted: '10 月 19 日 20:05',
    submitter: '妈妈',
    receipts: 0
  },
  birthday: {
    id: 'birthday',
    title: '回老家给外婆过生日',
    type: '事假',
    typeCode: 'personal',
    status: 'approved',
    overline: '10 月 9 日 · 事假',
    start: { label: '10 月 9 日', weekday: '周五', iso: '2026-10-09' },
    end: { label: '10 月 9 日', weekday: '周五', iso: '2026-10-09' },
    daysLabel: '共 1 天',
    reasonHtml: '一早出发，当天下午返程，第二天正常入园。',
    reasonText: '一早出发，当天下午返程，第二天正常入园。',
    submitted: '10 月 7 日 19:20',
    submitter: '妈妈',
    receipts: 0
  }
};
