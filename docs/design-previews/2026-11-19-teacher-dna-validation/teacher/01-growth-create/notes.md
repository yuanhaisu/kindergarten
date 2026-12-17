# 01 写成长记录 · 原型说明

## 这一页验证什么

一条记录从「拍照」到「发给谁」的最短路径：老师补一句，默认全班可见，需要时改成个人并多选家长，发布后只显示「已发布 / 给谁」。同一张表单复用为**编辑**，编辑只用于纠错（错字、错孩子、错照片），预填原记录。成长记录不做追加：想记录新瞬间就新增一条。

> G4/H04（2026-12-10）：语音转文字已正式移出 DNA v1。本页历史 `preview-voice.png` 与下方旧语音交互说明仅作归档；生产页不提供麦克风、录音计时或假转写。

## 状态（`?state=`）

可直接打开 `publishing`（冻结输入和发布按钮）、`error`（保留草稿，可重新发布）、`expired-readonly`（展示到期说明并可查看历史记录）。这些链接使用本地示例，不提交到服务器。

| 状态 | 文件 | 说明 |
| --- | --- | --- |
| `empty`（默认） | `preview.png` | 无照片、无文字；范围 `小一班 · 28 位家长`；发布禁用 |
| `ready` | `preview-ready.png` | 已有照片 + 一句记录；照片带出乐乐，范围收窄为`乐乐的家长 · 1 位`；发布可用 |
| `published` | `preview-published.png` | 成功条 `已发布 / 乐乐的家长 · 1 位`；可再写一条或查看记录 |
| `edit`（`?id=101&state=edit`） | `preview-edit.png` | 标题「编辑成长记录」；预填 101 的正文 / 1 张照片 / 乐乐 / 自理·专注 / 个人范围；日期锁定，主按钮「保存修改」 |

`?state=append` 不再是状态：该深链回落到默认 `empty`，页面标题「写成长记录」。

生产页状态映射：`empty→default`、`ready→photo-text`，纯文字已有内容为 `text`，另有 `publishing / success / error / expired-readonly`；原型 `published` 对应生产 `success`。照片上限以契约 20 张为准。

交互态另存：`preview-scope-sheet.png`（选择家长面板）；`preview-voice.png` 为 G4 前历史归档。

## 交互

1. **照片** → 选中后出现真实上传进度与失败重试；只有已确认点名显示孩子标签，未确认建议不自动写入 `student_ids`。移除照片会从本次附件清单移除。
2. **选择家长** → 个体范围下点「修改」开底部面板：本班在读幼儿、多选、每行 ≥44px；0 选时「确定」禁用，确认后范围文案、dock 与成功条同步；「改为全班」随时退回。
3. **发布** → 门槛满足才可用；publishing 冻结提交载荷、范围与徽章快照并禁重复提交；成功条只显示 `已发布 / 给谁`，与真实提交一致，不出现「已读」；失败保留输入并可重试；「再写一条」清空照片 / 文字 / 范围。
4. 面板：X / 遮罩 / Escape 关闭，焦点回到「修改」；打开时主区不滚动，Tab 在面板内循环。
5. **编辑** → 从 07 的「编辑」带 `?id=<id>&state=edit` 进入：正文、照片、范围、幼儿、标签全部预填；标题变「编辑成长记录」，主按钮变「保存修改」，dock 提示「保存后家长端同步更新」。日期行锁定，点按只提示「已发布记录不能改日期」。全班记录可关闭 `sync_to_feed` 改为仅内部；保存与返回都回 07。

## API 对齐

生产页 `teacher/src/pages/growth/create.vue`；契约 `backend/api/api-teacher/06-growth.md`。

- **发布**：`POST /teacher/growth/logs`。全班 = `target_type=1` + `student_ids=[]`；
  个人 = `target_type=2` + 非空 `student_ids`。面板选中的 id 直接进 `student_ids`，不按姓名
  回查。
- **编辑**：`PUT /teacher/growth/logs/:id`。字段可选更新，`date` 不在请求体内，媒体为
  **全量替换**（带 `id` 保留、无 `id` 新增、未出现即解绑）；`target_type=2` 的
  `student_ids` 先删后插。编辑态不改评论 / 点赞。
- **照片**：`media[]` 提交 `file_id / ref_desc / student_ids`；本页历史「照片带出乐乐」是 prototype 预置，生产依赖真实已确认点名，未确认前不写进 `student_ids`。照片上限以契约为准 20 张；历史原型 `media / 9` 仅作归档。
- **已读**：成长记录不做已读，创建 / 列表 / 详情都不显示已读，也没有 `read_count` 字段。
- **追加**：不做，无接口；想补内容就新增一条。
- 语音：G4/H04 已正式移出 DNA v1；生产页不调用 WechatSI，也不模拟录音或转写。

## 刻意不做 / 已知差异

- 不接真实相机、上传、识别、鉴权、推送；照片一律 `.photo-sample` 占位，不画真人。
- 不做草稿持久化 / 离页确认；刷新即回到 `empty`。编辑也不落库，保存只回 07，
  刷新回到初始 mock。
- 编辑的源记录来自本页 `SOURCE_RECORDS`（101–108），只覆盖这 8 条 mock；生产
  必须按详情接口取真实正文 / 媒体 / 范围，不能复用这份映射。
- 家长名册 28 人与「乐乐」映射是 `_shared/mock-data.json` 的 prototype 数据；生产需按
  班级家长关系拉取，不能写死。
- 不做单条家长的搜索 / 全选 / 分组；28 人一屏可滚动，先验证多选与 0 选保护。
- 语音转文字按 G4/H04 移出；历史波形、计时与转写状态不再实现或验收。
- 生产样式使用已批准的 shared DNA token，不复制原型 CSS；麦克风实现随 G4 一并移除。

## 验证

- **历史原型验证（G4 前，不作为当前生产验收）**：`.claude/runs/teacher-dna/01-growth-create/check.mjs` 曾通过 **270 项** DOM / 交互检查；其中语音录音 → 转写 → 计时器清理已在 G4/H04 后移出 v1。
- #316 生产回归：`teacher/tests/growth-pages.test.mjs` 的 `TC-NEW-TGR-0008..0010、0016、0018..0020` 覆盖最短路径、补充观察收起、publishing 快照、编辑同步开关、纯文本状态、到期只读与 G4 负向约束；真实构建、390×844、交互故障矩阵、reviewer 与 mcp-vision 证据 pending #326，未执行 DNA accept。
- 历史截图：`preview.png`、`preview-ready.png`、`preview-published.png`、`preview-scope-sheet.png`、`preview-edit.png`；`preview-voice.png` 仅为 G4 前归档。
