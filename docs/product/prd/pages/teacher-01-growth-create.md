# 老师端 · 01 写成长记录

> 设计：`docs/design-previews/2026-11-19-teacher-dna-validation/teacher/01-growth-create`
> 契约：`backend/api/api-teacher/06-growth.md`
> 状态：#316 生产迁移已实现；DNA/runtime 真实验收 pending #326，**未 accept**

## 1. 页面定位

老师写一条成长记录：拍照 → 补一句 → 发布给全班或个别家长。照片与已确认点名使用真实接口数据，未确认识别建议不得自动写成孩子关联。同一表单复用为编辑，编辑只用于纠错，不做追加；发布后只显示「已发布 / 给谁」，不显示已读。

G4/H04 已批准：语音转文字与成长删除入口正式移出 DNA v1。本页不提供语音入口，不以定时器或假文本模拟转写。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 02 工作台「成长记录」/ 今日待办「去记录」 | `from=02` | 返回 02 并带 `growth_done=1` |
| 入口 | 07 成长详情「编辑」 | `id=<record>&state=edit` | 预填编辑 |
| 出口 | 发布成功「查看记录」 | `id=<record>` | → `07-growth-detail` |
| 出口 | 编辑保存 / 返回 | — | → `07-growth-detail` |
| 出口 | 发布成功「再写一条」 | — | 重置本页 |
| 出口 | 返回（无 from） | — | 历史返回或 02 兜底 |

## 3. 布局

- 页头标题「写成长记录」/「编辑成长记录」+ 日期；编辑态日期锁定。
- 照片区：`照片 0/20` / `N/20`；拍照/选图入口；真实上传进度、失败重试、已确认点名与建议状态。
- 记录区：`写一句` 文本框（0/200）；无语音转文字入口。
- 发布给：`小一班全体家长可见` / `乐乐的家长可见`；「改为个人」/「修改」/「改为全班」。
- 补充观察（默认收起）：餐点 / 午睡 / 情绪 / 表现标签 / 照片说明 / 同步开关 / 可选徽章。
- 底部 dock：可见范围文案 + 发布/保存修改；publishing 禁用重复提交，error 保留输入并允许重试。
- 发布成功：成功条 `已发布 / 给谁` +「再写一条 / 查看记录」，不自动跳走。

## 4. 字段

| 区域 | 字段 | 生产口径 | 契约来源 | 状态 |
|---|---|---|---|---|
| 页头 | 日期 | 创建默认真今天；编辑锁定 | `date`；PUT 不含 `date` | 已有 |
| 照片 | 数量 | `0/20`；单张 ≤20MB | `media[]` 上限 20 | 已有 |
| 照片 | 孩子标签 | 仅真实已确认 `student_ids`；建议不自动生效 | `media[].student_ids` / `student_suggestions` | 已有 |
| 记录 | 文本 | 一句记录，最多 200 字 | `content` | 已有 |
| 记录 | 字数 | `N/200` | 前端限制 | 已有 |
| 范围 | 班级/个人 | 全班全体家长 / 选中幼儿家长 | `target_type` + `student_ids` | 已有 |
| 范围 | 同步 | 全班可开关（含编辑）；关闭后仅内部记录 | `sync_to_feed` | 已有 |
| 补充 | 餐点 | 早/午/晚，3/2/1/0 | `breakfast_rating/lunch_rating/dinner_rating` | 已有 |
| 补充 | 午睡 | 时长 + 质量 | `nap_duration/sleep_quality` | 已有 |
| 补充 | 情绪 | 上午/下午，3/2/1/0 | `morning_mood/afternoon_mood` | 已有 |
| 补充 | 表现标签 | 字典 `performance_tag` | `performance_tags[]` | 已有 |
| 编辑 | 日期锁定 | `已发布记录不能改日期` | PUT 不含 `date` | 已有 |

## 5. 状态

| 状态 | 触发 | 表现 | 证据 |
|---|---|---|---|
| `default` | 无照片/文字 | 0/20、0/200；补充观察收起；发布禁用 | `teacher/tests/growth-pages.test.mjs` |
| `photo-text` | 有照片且已有文字 | 最短路径可发布 | 同上；runtime pending #326 |
| `text` | 无照片但已有文字 | 纯文本可发布，不标为 default | 同上；runtime pending #326 |
| `publishing` | 提交中 | 表单/范围/徽章快照冻结；按钮「发布中…」；重复提交禁用 | 同上 |
| `success` | 创建成功 | 成功条 + 范围；可查看记录或再写一条 | 同上；runtime pending #326 |
| `error` | 创建失败 | 内联错误；保留输入；可重试 | 同上 |
| `expired-readonly` | 成长授权到期 | 新增禁用；编辑历史仍可读 | 同上 |
| `edit` | `?id=<record>&state=edit` | 预填；日期锁定；保存修改 | 同上 |

## 6. 交互

| 动作 | 结果 | 目标 / 状态 |
|---|---|---|
| 拍照/选照片 | 真实上传并显示进度/失败重试；未确认建议不自动点名 | 本页；`media[]` |
| 移除照片 | 从本次附件清单移除 | 本页 |
| 写一句 | 字数与发布门槛同步 | 本页 |
| 改为个人/修改 | 打开本班幼儿面板；多选；0 选不改变全班范围 | scope sheet |
| 改为全班 | 清空个人选择 | 本页 |
| 补充观察 | 默认收起；展开后编辑真实字段 | 本页 |
| 发布 | 门槛满足才可用；publishing 冻结提交载荷、范围与徽章快照；success/error 使用同一快照口径 | published / error |
| 再写一条 | 清空照片/文字/范围/补充观察 | default |
| 查看记录 | 打开 07 | `07?id=<record>` |
| 编辑保存 | 字段预填；日期锁定；保存回 07 | `07?id=<record>` |
| 返回 | `from=02` 回 02；编辑回 07 | 对应页 |

## 7. 业务规则

1. **最短路径**：首屏是照片和一句话；餐点/午睡/情绪/标签/照片说明收进「补充观察」，默认收起。
2. **真实点名**：未确认识别建议不得写入 `media[].student_ids`；只有老师确认或真实接口返回的已确认名单可进入提交。
3. **默认全班**：`target_type=1` + `student_ids=[]`；个人 `target_type=2` + 非空 `student_ids`。
4. **同步范围**：全班 `sync_to_feed=false` 时仅内部保存，不在家长端显示；编辑态可把已发布记录改为仅内部。个体记录按目标幼儿家长可见。
5. **不做追加**：想记录新瞬间就新增一条；`?state=append` 回落默认。
6. **不做已读**：创建/列表/详情都不显示已读，也没有 `read_count`。
7. **编辑只纠错**：预填原记录；日期不可改；媒体全量替换（带 id 保留、无 id 新增、未出现解绑）。
8. **G4**：不提供语音转文字或成长删除入口，不伪造能力。
9. **A 页面不出现 public/star/points/draft**；不出现「老师已阅」。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 发布 | `POST /teacher/growth/logs` | `content,media[],performance_tags,sync_to_feed,target_type,student_ids,date` | 已接 |
| 编辑 | `PUT /teacher/growth/logs/:id` | 同 POST；`date` 不可改；媒体全量替换 | 已接 |
| 上传 | `POST /common/upload` | `biz_type=growth` | 已接 |
| 详情 | `GET /teacher/growth/logs/:id` | 编辑预填 | 已接 |
| 照片点名 | `POST /teacher/growth/logs`；`PUT /teacher/growth/logs/:id` | `media[].student_ids` | 已接 |

**已收敛差异**：

- 照片上限以契约为准：20 张；原型历史 `1/9` 不再作为生产验收口径。
- 识别建议必须经确认端点或编辑提交后生效；页面不自动把建议写成已确认孩子。
- 语音转文字按 H04 正式移出，不再作为 TBC。
- 家长数量不由幼儿人数推断；生产只显示真实范围文案，不伪造家长计数。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror；真实交互与视觉证据 pending #326。
- [ ] AC2：默认照片→一句话路径；补充观察默认收起；发布门槛正确。
- [ ] AC3：真实上传/失败重试/已确认点名生效；未确认建议不自动写入 `student_ids`。
- [ ] AC4：纯文本可发布且不标 default；publishing 冻结表单/范围/徽章快照；success 与真实提交一致；error 保留输入并可重试。
- [ ] AC5：个人范围多选、0 选保护、改为全班复位真实生效。
- [ ] AC6：成功条只写「已发布 / 给谁」，不出现「已读」；再写一条清空。
- [ ] AC7：编辑预填正文/照片/范围/幼儿/标签；日期锁定；全班可切换 `sync_to_feed`；保存/返回回 07。
- [ ] AC8：到期编辑历史可读但不可提交，展示补充观察与真实班级/幼儿名；无追加、无语音、无删除、无 public/star/points。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | AI 建议确认时机 | 错标风险 | 仅确认后写 `student_ids`，已按契约实现 |
| Q2 | 餐点/午睡/情绪映射 | 契约字段 | 使用现有真实字段，不裁剪为原型单值 |
| Q3 | 未保存离开 | 体验 | 本票不做离页确认，后续单独评估 |

## 11. 证据

- 自动化：`teacher/tests/growth-pages.test.mjs`（TC-NEW-TGR-0008..0010、0016、0018..0020）。
- 本轮回归：`teacher/tests/growth-pages.test.mjs`（TC-NEW-TGR-0021、TC-NEW-TGR-0022、TC-NEW-TGR-0023、TC-NEW-TGR-0024、TC-NEW-TGR-0025、TC-NEW-TGR-0026、TC-NEW-TGR-0027、TC-NEW-TGR-0028、TC-NEW-TGR-0029、TC-NEW-TGR-0030、TC-NEW-TGR-0031）；其中 0027..0029 覆盖详情评论竞态、分页重试与评论区独立渲染。
- 既有授权回归：`teacher/tests/entitlement-page-wiring.test.mjs`。
- 构建：`npm --prefix teacher run build:mp-weixin`。
- DNA/runtime：真实构建、390×844、交互故障矩阵、reviewer 与 mcp-vision 证据 pending #326；本票未执行 DNA accept。
