# 家长端 · 17 接送

> 设计：`docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/17-pickup`
> 契约：`backend/api/api-parent/05-pickup.md`
> 状态：P2 接送模块；设计基线 `design-v1.0.2` / `eadbf0bd`

## 1. 页面定位

家长接送 tab（第 3 个）。首屏回答：孩子今天到园/接走了吗、今天谁来接、接送码是否有效；并可进入接送码或接送管理。v1 不做授权审批（家长侧只提交，园所审核）。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 底部 tab「接送」 | — | 01/11/31 均可进入 |
| 出口 | 今日接送码卡 / 全屏出示 | — | → `18-pickup-qrcode` |
| 出口 | 接送管理 | — | → `19-pickup-authorized` |
| 出口 | 已接走「看看今天的成长记录」 | — | → `12-growth-detail` |
| 出口 | 更换 / 去指定 | — | 本页 designate sheet |
| 出口 | 底部 tab | — | → 01/11/31 |

## 3. 布局

- 状态栏 `10:20`；页头孩子标识 + 标题「接送」+ 日期。
- 今日状态卡：`在园中 / 未入园 / 已接走` + 说明；送入/接走两行（时间、接送人、核验状态）。
- 今天谁来接：姓名 + 关系 + `已通过`；「更换」；未指定时「去指定」。
- 今日接送码卡：`有效` +「全屏出示」+「当日有效 · 请勿转发给他人」；已接走时「已失效」。
- 接送管理入口：`可接送人 · 历史记录`。
- 底部导航：首页/成长/接送/我的，接送当前。
- 指定 sheet：`选择今天接走的人` + 已通过授权人列表；无授权人时空态。
- 未指定/无授权：隐藏姓名，显示「还没指定今天接走人」/「还没有可接送人」。

## 4. 字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 今日状态 | 在园状态 | `在园中` / `未入园` / `已接走` | `GET /parent/pickup/records` 聚合 | 部分 |
| 今日状态 | 送入 | `07:52 · 妈妈 · 已核验` | records `type=in` | 部分 |
| 今日状态 | 接走 | `17:12 · 妈妈 · 已核验` | records `type=out` | 部分 |
| 今日状态 | 在园时长 | `9 小时 20 分` | 由送入/接走时间计算 | 设计派生 |
| 指定 | 姓名 | `王磊` | `designation.person.name` | 已有 |
| 指定 | 关系/状态 | `爸爸 · 已通过` | `relation` + `review_status_label` | 已有 |
| 指定 | 未指定 | `还没指定今天接走人` | `designated=false` | 已有 |
| 接送码 | 状态 | `有效` / `已失效` | `qrcode.expire_at` + 记录 | 部分 |
| 接送码 | 有效期 | `当日有效，核验后失效` | `expire_at` | 已有 |
| 管理 | 入口 | `可接送人 · 历史记录` | 19 | 已有 |

## 5. 状态

| 状态 | 深链 | 表现 | 证据 |
|---|---|---|---|
| 默认（在园中） | `index.html` | 07:52 送入；17:00 后可接；王磊指定；码有效 | `evidence/parent-17-pickup/default.json` |
| 未入园 | `?state=away` | `未入园`；送入等待；接走 17:00 后 | `away.json` |
| 已接走 | `?state=done` | `已接走`；17:12 妈妈；码失效；成长记录入口 | `done.json` |
| 指定抽屉 | `?state=picker` | 打开选择今天接走的人；李静/王磊/陈秀兰 | `picker.json` |
| 未指定 | `?state=undesignated` | 隐藏姓名；「去指定」 | `undesignated.json` |
| 无授权人 | `?state=no-auth` | 抽屉空态；无已通过授权人 | `no-auth.json` |

> `state=picker|undesignated|no-auth` 是指定抽屉的评审态；到园状态只认 default/away/done。

## 6. 交互

| 动作 | 结果 | 目标 / 参数 |
|---|---|---|
| 点「更换」/「去指定」 | 打开指定 sheet | 本页 |
| 选授权人 | 指定今日接走人；覆盖旧指定；旧接送码失效 | `POST /parent/pickup/designate` |
| 点接送码卡 / 全屏出示 | 打开接送码 | `18-pickup-qrcode` |
| 点接送管理 | 打开可接送人/历史 | `19-pickup-authorized` |
| 点已接走成长记录 | 打开成长详情 | `12-growth-detail` |
| 切 tab | 01/11/31 | 底部导航 |

## 7. 业务规则

1. **指定优先**：只有已审核通过且有效的授权人才能被指定；指定覆盖当日旧指定，并使旧接送码全部失效。
2. **接送码前提**：必须先指定今日接走人；码当日有效、一次有效；刷新/重新指定会失效。
3. **到园状态**：`在园中` / `未入园` / `已接走` 由当日送入/接出记录派生；已接走后码失效。
4. **未指定/无授权**：不展示接送码，给出「去指定」或引导添加授权人。
5. **接送管理**：授权人按孩子隔离，不是家庭级；新增/修改需园所审核。
6. **A 页面不出现公开/积分/星星/排行**；不出现「老师已阅」。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 今日指定 | `GET /parent/pickup/designation` | `designated,authorization_id,person{name,relation}` | 已有 |
| 指定接走人 | `POST /parent/pickup/designate` | `authorization_id` → `person,designated_at` | 已有 |
| 接送码 | `GET /parent/pickup/qrcode` | `qr_code,student,person,expire_at` | 已有 |
| 接送记录 | `GET /parent/pickup/records` | `type,date,time,person,status` | 部分 |
| 授权人 | `GET /parent/pickup/authorized-persons` | `name,relation,phone,review_status_label` | 已有 |

**缺口**：

- `[GAP]` **今日状态聚合**：设计「在园中/未入园/已接走」+ 送入/接走时间需要当日记录聚合；契约 records 可按日期查，但无专门的 today status 字段。
- `[GAP]` **在园时长**：由送入/接走时间计算；契约无 `duration` 字段（可前端算）。
- `[GAP]` **授权人可指定筛选**：抽屉只展示「已通过且有效」的授权人；列表需 `review_status=1 && status=1`。
- `[TBC]` **接送码失效判定**：已接走后码失效是业务规则；契约 `qrcode` 是否返回失效原因/状态需确认。
- `[TBC]` **刷新/重新指定**：刷新是否重新生成码、旧码是否立即失效；契约「一次有效」需明确。
- `[TBC]` **未指定/无授权**：设计有抽屉空态；生产需引导添加授权人（20）。
- `[TBC]` **记录字段**：`records` 的 `type/date/time/person/status` 形状需与设计「送入/接走」对齐。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：默认在园中：07:52 送入、17:00 后可接、王磊已通过、码有效。
- [ ] AC3：away/done 两态文案与时间正确；done 码失效并显示成长记录入口。
- [ ] AC4：更换/去指定打开 sheet；已通过授权人可选；选定后姓名/关系更新；旧码失效。
- [ ] AC5：未指定/无授权不显示码；给出对应 CTA。
- [ ] AC6：接送码 → 18；接送管理 → 19；成长记录 → 12。
- [ ] AC7：无公开/积分/星星/排行；无「老师已阅」。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | 今日状态聚合 | 首屏 | 补 today 聚合或明确 records 用法 |
| Q2 | 码失效状态 | 接送码卡 | 契约补 `status`/失效原因 |
| Q3 | 刷新语义 | 一次有效 | 明确旧码失效与重生成 |
| Q4 | 授权人筛选 | 指定抽屉 | 只取 approved+valid |
| Q5 | 记录字段 | 时间线 | 对齐 records 形状 |

## 11. 证据

- DOM/状态：`docs/product/evidence/parent-17-pickup/{default,away,done,picker,undesignated,no-auth}.json`
- 截图：同目录 `*.png`
- 源码：`parent-chosen/17-pickup/{app.js,index.html}`、`_shared/nav.js`
- 契约：`backend/api/api-parent/05-pickup.md`
