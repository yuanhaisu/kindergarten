# 产品文档 v1 · 内部 PRD 基线

- 日期：2026-11-29（2026-12-01 补 G-01 手机号状态）
- 设计基线：`design-v1.0.2` / `eadbf0bd`（含 08b 通知 207 发送失败文案修复；01 首页 G-01 手机号状态为局部补充）
- 状态：**P0-P2 完成：家长 29/29 页、老师 8/8 页；186 个设计状态；lock 覆盖 37 页**
- P3：CI 已挂「产品 PRD 一致性检查」（`npm run prd:check`，strict）
- P4：追溯矩阵 `prd.trace.json` 已挂 CI（`npm run prd:trace:check`）
- v1 试点范围与 GAP 处置：`pilot-scope.md`（草案，待产品确认）
- 唯一范围清单：`prd.manifest.json`
- 已完成：家长 `01/02/03/04/05/06/07/07a/08/09/10/11/12/13/15/16/17/18/19/20/21/22/25/26/27/29/30/31/32`；老师 `01/02/08/08a/08b/09/10/10a`

## 这一步解决了什么

此前三处口径不一致，直接生成 PRD 会导致页数、状态矩阵、覆盖率全错：

| 来源 | 家长端口径 | 老师端口径 |
|---|---|---|
| 旧记录 / 任务书 | 29 v1 + 4 hidden，13 契约态 | 8 v1 + 7 baseline |
| `CHOSEN.md` | 31 页 / 13 状态 | — |
| `README.md` | 31 页 / 10 状态 | — |
| 当前旧分支目录数 | 31 个目录 + 07a + 32 未合并 | 12 个目录（08a/08b/10a、03a/03b 缺失） |

以 `520152e`（main）的 `_shared/checks-chosen/inventory.mjs` 与老师端 `_shared/inventory.mjs` 为准，对账结果：

- 家长端：31 个目录 + `07a-notice-confirm` + `32-unavailable` = 33 个页面单元；减去 hidden 4 页（`14-growth-report` / `23-tasks-wall` / `24-points` / `28-feedback`）= **29 v1**；13 个契约状态。
- 老师端：**8 v1 + 7 baseline**（共 15 个目录）；baseline 由 `baseline-lock.json` 锁定源码 hash。
- 旧分支只有 12 个老师端目录，是**分支落后**，不是设计缺失；本工作树从 `520152e` 创建。

## Manifest 字段

```json
{
  "id": "parent/01-home",
  "app": "parent",
  "no": "01",
  "title": "首页",
  "group": "核心页面",
  "design": "docs/design-previews/.../parent-chosen/01-home",
  "scope": "v1 | hidden | baseline",
  "states": [{ "id": "default", "query": "", "kind": "default|contract|v1|review|bc|fixture",
               "actions": [{ "click": "<selector>", "wait_ms": 300 }] }],
  "stateStatus": "inventory | notes | frozen",
  "params": ["from=01", "record=tableware", "demo_state"],
  "contract": { "files": ["backend/api/..."], "status": "todo|done|baseline-frozen|hidden-frozen|none" },
  "acceptance": { "catalog": "docs/tests/TEST_CATALOG.md", "status": "todo|in-progress|frozen|not-in-v1", "ids": [] },
  "notes": "页面边界与跨页语义"
}
```

约定：

- `scope=v1` 才进 PRD 正文与 v1 覆盖率；`hidden` / `baseline` 只做存在性与冻结校验。
- 无独立 URL 的交互态用 `states[].actions` 记录点击路径；evidence 的 `url` 仍是页面默认地址，PRD 写交互路径而非深链。
- `states[].kind=contract` 与顶层 `contractStates` 对齐，共 13 条；`review` / `bc` / `fixture` 不计入 13。
- `07-notice-detail?variant=signup` 是 B/C 参考深链，**不是 v1 页面**；`07a` 是独立 v1 页面。
- 老师端 10 的 G9 排除态（名单、邀请/提醒、选中批量、部分失败、语音、手动结束/撤回）不进入 `states`；10a 的 `allow_late_submission` / `state=late` 属于 v1。
- `32-unavailable` 是 v1 兜底页；hidden 4 页直达落到它。

## 已完成校验

- 页数：家长 29 v1 / 4 hidden；老师 8 v1 / 7 baseline；总计 48。
- 13 个契约状态全部指向 v1 页面。
- 48 个 `design` 目录均存在 `index.html`。
- 页面 ID 无重复；状态 query 无空值/非法值。

## P1 试点结果（2026-11-29）

- `webapp-testing` 官方 skill 已装到 `.claude/skills/webapp-testing`（pin `anthropics/skills@e4bb5d960d87126ff3b3a8af1a104b7db67560ba`）。
- Python Playwright 1.65.2 装在仓库外 venv `kg-product-doc-venv`，用系统 Chrome（`channel=chrome`），未下载浏览器。
- 抓取 10 个状态：家长 01（default / tonight-submitted / tonight-waiting）+ 老师 09（default / active / pending / todo / ended / empty / light）；0 console error、0 pageerror、无横向溢出；证据在 `evidence/`。
- PRD 两页：`prd/pages/parent-01-home.md`、`prd/pages/teacher-09-tasks-index.md`。
- `prd.lock.json` 已生成；`node docs/product/tools/prd-lock.mjs --check` PASS。
- **DocGuard 试点结论**：`npx docguard-cli` v0.46.0 可运行，但对没有 `docguard:section` / canonical 结构的 PRD 返回 `sections: []`，`trace --matrix` 0 行；要生效需另建 `docs-canonical/` 与 `.docguard.json`。P1 不接 DocGuard 作门禁，先用 `prd-lock.mjs` 复刻其 lock/accept 语义；若 P2 后仍需要它的 anchors/trace，再评估 canonical 迁移。

## P2 通知模块（2026-11-29）

- 页面：家长 `06-notice-index` / `07-notice-detail` / `07a-notice-confirm` + 老师 `08-notice-index` / `08a-notice-detail` / `08b-notice-receipts`，共 6 页。
- 抓取 39 个通知状态；0 console/page error；无横向溢出。
- PRD：`prd/pages/parent-06-notice-index.md`、`parent-07-notice-detail.md`、`parent-07a-notice-confirm.md`、`teacher-08-notice-index.md`、`teacher-08a-notice-detail.md`、`teacher-08b-notice-receipts.md`。
- `prd.lock.json` 当时覆盖 8 页（P1 2 + P2 6）；`--check` PASS。当前 14 页见 P2 任务/老师端收尾。
- manifest 补充：08 默认 6 条通知；207 发送失败只在 `?variant=failed`，已新增 `failed-variant`（08）与 `failed`（08a）状态。

**P2 关键发现**：

1. **08b `id=207` 文案 bug（已修复，design-v1.0.2）**：原 `summary` 不在 `NOTICES`，`failed` 为 false，显示通用「还没有回执」；已改为同时判断 `detail.status === 4`，`send-failed` 证据重出后显示「通知尚未发出，暂无回执」+ 重试说明。
2. **契约缺 status=4 发送失败 / send_error**：老师通知状态机只到 0/1/2/3；设计用 4 + 失败原因。
3. **待确认筛选依赖逐条回执**：08 用 `read_count - confirmed_count`，列表无 `confirmed_count`；需列表补字段或 `pending=true`。
4. **概览聚合缺失**：08 的 `3 已发布 / 56% 平均已读` 无班级级 stats 字段。
5. **家长侧缺口**：06 的待我确认筛选、待确认计数无 query；07 打开详情写已读无明确端点。已写入 `decisions.contractDeltas`。

## P2 任务模块（2026-11-29）

- 页面：家长 `21-tasks` / `22-tasks-detail` + 老师 `10-tasks-detail` / `10a-tasks-create`，共 4 页。
- 抓取 58 个任务状态；累计 **107 个状态**（P1 10 + P2 通知 39 + P2 任务 58）；0 console/page error，无横向溢出。
- PRD：`prd/pages/parent-21-tasks.md`、`parent-22-tasks-detail.md`、`teacher-10-tasks-detail.md`、`teacher-10a-tasks-create.md`。
- `prd.lock.json` 当时覆盖 **12 页**（P2 任务完成时快照）；当前 14 页见老师端收尾。

**P2 任务关键发现**：

1. **家长契约缺提交修改/撤回**：设计 22 有 `edit` / `waiting-edited` / `withdrawn`，契约只有 `POST /checkin`，没有 update/withdraw。
2. **家长契约缺补交字段**：C5-T1（#278）已补齐 `allow_late_submission` 与有效结束口径；补交 UI 仍属后续切片。
3. **家长任务缺老师/更新时间**：21 列表缺提交时间与任务老师；22 缺 `checkin.updated_at` / 历史版本。
4. **老师 10 的已阅口径已按设计落地**：内部已阅仍计入待回应；契约需改为只按 `response_id=0`。
5. **老师 10 的家长修改/撤回痕迹**：契约 checkins 缺 `updated_at` 与撤回 trace；设计需要旧回应历史与统计排除。
6. **10a 编辑冻结**：C5-T1（#278）已实现后端结构冻结与安全字段编辑；页面锁定态仍属后续 UI 切片。
7. **10a 提交数**：`edit-locked` 的「已有 25 份提交」需明确 `submission_count` 来源。

## P2 老师端收尾（2026-11-29）

- 页面：老师 `01-growth-create` / `02-home-feed`；老师端 v1 **8/8 完成**。
- 抓取 7 个状态；累计 **114 个状态**；0 console/page error，无横向溢出。
- PRD：`prd/pages/teacher-01-growth-create.md`、`teacher-02-home-feed.md`。
- `prd.lock.json` 现覆盖 **14 页**；`--check` PASS。

**关键发现**：

1. **02 待确认入口无聚合字段**：`2 条通知 / 5 位待确认家长` 需 overview 补字段，或逐条查 `read-status`。
2. **02 邀请名单缺绑定摘要**：设计显示「已绑定 2 位家长 · 妈妈 李娟」，`class/students` 是否返回需核对。
3. **02 快捷动作与底部导航是占位**：发通知/接送/审批/相册为 toast，底栏 `href="#"`；生产目标未定义。
4. **01 照片上限冲突**：设计 `9`，契约 `media` 上限 `20`；需统一。
5. **01 识别与评分映射**：AI 识别孩子、餐点/午睡/情绪与契约三餐/双情绪需明确映射；语音失败态未设计。

## P2 成长/相册模块（2026-11-30）

- 页面：家长 `11-growth` / `12-growth-detail` / `13-growth-album` / `15-album-index` / `16-album-detail`，共 5 页。
- 抓取 8 个状态；累计 **122 个状态**；0 console/page error，无横向溢出。
- PRD：`prd/pages/parent-11-growth.md`、`parent-12-growth-detail.md`、`parent-13-growth-album.md`、`parent-15-album-index.md`、`parent-16-album-detail.md`。
- `prd.lock.json` 现覆盖 **19 页**；`--check` PASS。

**关键发现**：

1. **11 缺统计/寄语/点赞数**：`stats {records,photos,teacher_notes}`、`teacher_note`、列表 `likes_count` 都不是现有契约字段。
2. **11 记录卡未接详情**：设计卡不是链接；生产应进 `12?id=<record>`。
3. **12 缺标题/观察/地点**：契约无 `title` / `teacher_note` / `location`。
4. **13 缺 `album_summary`**：48 照片 / 6 视频需要成长媒体 + 班级相册照片的学期全量聚合；现有 `growth/album` 只覆盖成长媒体。
5. **15 缺精选标记**：设计「本月精选」无字段；16 缺相册说明 `description`。
6. **13/16 查看器**：13 tile 不可点；16 查看器只有关闭，无左右切换。

## P2 接送模块（2026-11-30）

- 页面：家长 `17-pickup` / `18-pickup-qrcode` / `19-pickup-authorized` / `20-pickup-authorized-create`，共 4 页。
- 抓取 15 个状态；累计 **137 个状态**；0 console/page error，无横向溢出。
- PRD：`prd/pages/parent-17-pickup.md`、`parent-18-pickup-qrcode.md`、`parent-19-pickup-authorized.md`、`parent-20-pickup-authorized-create.md`。
- `prd.lock.json` 现覆盖 **23 页**；`--check` PASS。

**关键发现**：

1. **17 今日状态聚合**：「在园中/未入园/已接走」+ 送入/接走时间需要当日 records 聚合；契约无 today status 字段。
2. **17 指定/未指定/无授权**：设计有 `picker` / `undesignated` / `no-auth` 三个评审态，已补进 manifest。
3. **18 二维码渲染/失效态**：契约只返回 `qr_code` 字符串，需前端本地渲染；过期/已核验/未指定态未设计。
4. **19 已拒绝「重新提交」是死控件**：按钮存在但无 handler/跳转；生产应进 20 编辑或重提接口。
5. **19 删除与今日指定联动**：设计文案称删除会使接送码失效；DELETE 是否自动清指定需确认。
6. **20 短信/照片**：契约只有 `sms_code`，发码端点与 upload `biz_type` 未定义；提交成功/失败态未设计。

## P2 请假模块（2026-11-30）

- 页面：家长 `08-leave-index` / `09-leave-create` / `10-leave-detail`，共 3 页。
- 抓取 8 个状态；累计 **145 个状态**；0 console/page error，无横向溢出。
- PRD：`prd/pages/parent-08-leave-index.md`、`parent-09-leave-create.md`、`parent-10-leave-detail.md`。
- `prd.lock.json` 现覆盖 **26 页**；`--check` PASS。

**关键发现**：

1. **08 卡片标题/统计**：设计标题「因发烧请假一天」不是 `reason`；顶部三段与 `stats.all/pending/approved` 的映射未定义；列表无「已取消」筛选。
2. **09 提交成功只 toast**：设计不跳转；生产应回 08/10。上传凭证的 `biz_type` 与 `emergency_contact` 是否采集未定义；30 天上限契约未写。
3. **10 缺标题/提交人**：契约无 `title` / 提交人关系；审批备注 `review_remark` 设计未展示。
4. **10 重新提交**：`from=10&reason=` 预填是设计参数；生产应按原请假 id 取详情。
5. **10 状态参数**：设计用字符串 `pending/approved/rejected/cancelled`；契约详情 `status` 是 0–3，需统一。

## P2 登录/协议模块（2026-11-30）

- 页面：家长 `02-login` / `03-bind` / `04-consent` / `05-policy`，共 4 页。
- 抓取 16 个状态；累计 **161 个状态**；0 console/page error，无横向溢出。
- PRD：`prd/pages/parent-02-login.md`、`parent-03-bind.md`、`parent-04-consent.md`、`parent-05-policy.md`。
- `prd.lock.json` 现覆盖 **30 页**；`--check` PASS。

**关键发现**：

1. **首登链路与设计不符**：未同意 → 04；`roles=[]` → 手机号绑定（#167，需补 `wx.getPhoneNumber` 设计）；家长就绪 → 01/03。待绑定 token 白名单不含 `/parent/students/bind`，03 **不能**作为首跳（403/40302）。
2. **三份文档 vs 单一 policy_version**：02/04/05 都按三份文档分别展示/勾选，契约只有 `policy_version=v1`；是否分别存证未定义。
3. **政策正文与官网版本**：正文当前在 `website/content/site.ts`（`legalDraft: true`），契约声称的 `policyVersion` 字段**尚不存在**；需先补字段再定义正文唯一源。
4. **绑定字段名**：03 文案是「学号」，契约参数是 `invite_code`；`bind-invite` 是老师端专用（#168），不能解释本页。无效/已绑定/没找到/网络的错误码映射缺失。
5. **40030/40031 按接口区分**：同意接口（政策版本已更新 / 无法识别来源端）与 `bind-parent-phone`（`wx_phone_code` 无效 / 手机号未录入）含义不同，不能共用文案。
6. **撤回授权无接口**：04/05 文案承诺「随时可以收回/撤回授权」，契约只有 `GET|POST /common/consent`，没有撤回端点。
7. **班级相册口径冲突**：05 写「本版本无家长端关闭入口」，官网 `privacy` 写「班内共享默认开启，家长可随时撤回」；法务定稿前需统一设计/PRD/官网。

## P2 班级模块（2026-11-30）

- 页面：家长 `25-class` / `26-calendar`，共 2 页。
- 抓取 6 个状态；累计 **167 个状态**；0 console/page error，无横向溢出。
- 新增 `states[].actions`：无独立 URL 的交互态（呼叫 toast、选日、切月）按点击路径截图。
- PRD：`prd/pages/parent-25-class.md`、`parent-26-calendar.md`。
- `prd.lock.json` 现覆盖 **32 页**；`--check` PASS。

**关键发现**：

1. **25 缺信息字段**：契约无教室、在园时间、园所名、老师学科；设计有，需补或改口径。
2. **25 电话脱敏不可拨**：`teachers[].phone` 是 `138****1234`，`wx.makePhoneCall` 需完整号码；需补字段或呼叫接口。
3. **25 入口未接**：31「班级信息」行是 `href="#"`；空/错态也未设计。
4. **26 通知跳转无来源 id**：11/14 议程卡链到 07，契约明确不返回 `notice_id`；需补 `notice_id` 或路由字段。
5. **26 `change_summary` 无设计**：契约支持变更提示窗口，设计没有 banner。
6. **26 事件类型/多事件/全天**：设计图例为活动/家长会/假期，契约样例 `activity`/`checkup`；同日多事件、`is_all_day` 均未设计。
7. **26 空月页脚缺陷**：切到 10 月后仍显示「本月还有 3 场活动」，生产必须按当前月与今天重算。
8. **26 返回丢状态**：07 返回 26 会重置到今天；选中日未保留。

## P2 档案与设置模块（2026-11-30）

- 页面：家长 `27-student` / `29-settings` / `30-messages` / `31-profile` / `32-unavailable`，共 5 页；家长端 v1 **29/29 完成**。
- 抓取 16 个状态；累计 **183 个状态**；0 console/page error，无横向溢出。
- PRD：`prd/pages/parent-27-student.md`、`parent-29-settings.md`、`parent-30-messages.md`、`parent-31-profile.md`、`parent-32-unavailable.md`。
- `prd.lock.json` 现覆盖 **37 页**；`--check` PASS。

**关键发现**：

1. **27 紧急联系人电话缺失**：设计两位联系人都带手机号，契约 `parents[]` 无电话；年龄格式（`4岁半` vs `4 岁 2 个月`）与备注空值/长度也需统一。
2. **29 两个总开关 vs 六个推送键**：设计只有园所通知/老师消息两个总开关，契约有 6 个 `*_push`；免打扰、儿童授权、注销、版本/检查更新均无契约。
3. **29/05 相册口径**：设计移除 `allow_class_share` 开关，官网 `privacy` 仍写「家长可随时撤回」，法务定稿前需统一。
4. **30 缺发送人/头像/徽标**：契约消息只有 `title/content/type`，设计有王老师/李老师/园长、头像与「待我确认/老师回应/任务」徽标；系统/老师筛选也无法映射到 7 个 type。
5. **30 多孩子混排**：`child=duoduo` 只替换任务卡与孩子 chip，普通消息仍是乐乐的；生产必须整个收件箱按孩子隔离。
6. **30 空态 CTA 缺陷**：「回到首页」绑的是 `history.back`，不是回 01。
7. **31 切换孩子已有契约端点**：`PUT /parent/home/switch-student`（`student_id` → `current_student`）；设计只在本地改统计，切换后各页刷新范围未定义；累计数据（接送 42/成长 32）仍无契约字段。
8. **31 死控件**：账号「编辑」与「退出登录」都没有 handler；生产需接 `PUT /common/user/profile` 与 `POST /auth/logout`。
9. **32 纯兜底**：无契约；hidden 4 页直达的路由守卫需在应用层维护。

## P3 门禁（2026-11-30）

- CI 新增 job「产品 PRD 一致性检查」（`.github/workflows/ci.yml` → `product-prd`），执行 `npm run prd:check`。
- `prd:check` = `prd-lock --check --strict`，门禁内容：
  - 37 个 v1 页的 design 源文件、PRD、contract 哈希与 states 列表必须与 `prd.lock.json` 一致；
  - 每个 v1 页必须有 PRD 且已 lock；
  - 每条 lock 必须有非空 `reason` 与 `reviewedAt`。
- 任一设计/PRD/契约变化未重新 accept，CI 失败并输出 `DRIFT <page>: <原因>`。
- 变更流程：`npm run prd:accept -- parent/xx --reason "..."`（reason 指向变更单或实现 commit），然后提交 `prd.lock.json`。
- 本地等价命令：`npm run prd:check`。

## P4 追溯（2026-11-30）

- 矩阵：`prd.trace.json`，由 `npm run prd:trace` 从 PRD 生成，**禁止手改**。
- 可编辑映射：`prd.trace-map.json`（页面级 TC、交互级 AC）；改这里后重新生成矩阵。
- 两条链：
  - **P → I → backend/api**：P 是 manifest 页面；I 是 PRD §8 接口映射表的每一行；API 必须在 `backend/api/` 中找到同方法同路径。
  - **P → AC → TC**：AC 来自 PRD §9；TC 引用 `docs/tests/` 现有编号（含 `PARENT_TEST_CASES.md` 与 `TEACHER_TEST_CASES.md`）。
- 当前覆盖：**37 页 / 170 个交互（138 mapped / 32 gap）/ 286 条 AC / 197 个 TC 引用（32 页）**；交互级 AC 首批 **11/170**（绑孩子、同意、通知确认、老师通知详情、任务创建）。04/05/15/16/32 暂无 TC，如实留空。
- CI 在「产品 PRD 一致性检查」job 中追加 `npm run prd:trace:check`：PRD §8/§9 与矩阵不一致、API 不在契约、TC 编号不存在都会失败。
- 生成后需与 `prd.lock.json` 一起提交；PRD 改动流程：`prd:accept` → 编辑 `prd.trace-map.json`（如需）→ `prd:trace` → 提交。

## 还没做（后续阶段）

1. **契约实现**：各页 `[GAP]` 按优先级排期；PRD 页面不再新增。
2. **交互级 AC/TC 细化**：首批 11 条交互已映射 AC，其余交互的精确 AC/TC 映射继续在 `prd.trace-map.json` 补充。

## 来源

- `docs/design-previews/2026-11-13-parent-dna-opendesign/_shared/checks-chosen/inventory.mjs`
- `docs/design-previews/2026-11-19-teacher-dna-validation/_shared/inventory.mjs`
- `docs/design-previews/2026-11-19-teacher-dna-validation/_shared/baseline-lock.json`
- 本机验收记录 `.claude/runs/task-a/A8/impl/V1.0-final-acceptance.md`（gitignored，不随 PR 提交；审阅以 `prd.lock.json` 与 `evidence/` 为准）
- `backend/api/`、`docs/tests/TEST_CATALOG.md`、issue #229
