# 家长端设计稿 · OpenDesign DNA 版

- 日期：2026-11-13（2026-11-15 收口）
- 规则：DNA v1（`docs/design-dna/2026-11-11-kinderly/DESIGN.md`，2026-11-12 冻结）
- 交付主稿：`parent-chosen/` 的 29 个 v1 页面（含 07a）+ 4 个 hidden 页面（14 成长报告 / 23 任务墙 / 24 积分 / 28 反馈，保留文件但不进 v1 画廊、不计入通过数）
- 画廊：`chosen.html`（29 个 v1 页面 / 13 契约状态）；hidden 页单独列在 `_shared/checks-chosen/inventory.mjs`
- 对照基线：`docs/design-previews/2026-11-12-parent-dna-full/`（手工全量稿，**仅作参照，不是移植起点**）
- 设计系统：`user:nurture-planet-dna`（OpenDesign 本地设计系统，见 `open-design/.od/design-systems/nurture-planet-dna/`）

## 结论

**`parent-chosen/` 是本批唯一交付主稿**：29 个 v1 页面（含 07a），13 个契约状态截图齐全。
14/23/24/28 是 4 个 hidden 页面：文件保留，但不进 v1 画廊、不被 v1 入口引用、不计入 v1 通过数。
`parent/` 的 baseline 与 `parent-variants/` 的 V1 / V5 / V6 / V7 / V8 只作参照，不再作为移植起点。
07 报名 signup 只保留 chosen 07 的 `?variant=signup` B/C 深链，不在 v1 通过数内（B/C 断言由 T02 处理）。

## v1.0 设计定稿（2026-11-29）

- 页集：**29 个 v1 页面（含 07a）+ 4 个 hidden 页面**；hidden 不进 v1 画廊、不计入通过数。
- 验收：`check-variants --chosen` 29/29、**370** 条断言；`gallery-verify` 67/67；`font-check` 29/29；`audit` 0 error / 25 warning；manifest 29 页 / 72 张；a6 131、a8 83。最终报告：`.claude/runs/task-a/A8/impl/V1.0-final-acceptance.md`。
- P2 backlog（v1.1）：群发提醒二次确认；16 相册查看器上一张/下一张；未知 id 终态（10/10a）；08 本页 detail sheet 死代码清理；08 创建后列表回写（依赖 03 baseline）；08→08b 来源返回；10 回应后样例名单；07 报名入口 / 32 错误页 / 23 命名 / baseline 旧图 / audit warning 记录。
- 定稿后页面只按新 ticket 修改。

后端依赖（移植前先改契约，不要把提案当现状）：

- 07 通知详情：v1 只读；报名 B/C 需要新的报名 API，仅保留 `?variant=signup` 参考深链，不在 v1
- 21 / 22（v1 轻任务）：不产生积分，`06-task` 不恢复 `points` / `streak`；24 积分页已转为 hidden，不接入 v1
- 29 设置（V4 简化提案）：6 个通知细分项按来源合并为 2 个总开关；免打扰时段需 `settings` 补字段。这是刻意的简化取舍，不恢复 9 个开关
- 11 / 13 / 14 成长口径：`04-growth` 需新增 `teacher_note`（可空，非空=有老师寄语）、`stats { records, photos, teacher_notes }`（学期累计，与分页无关）、`album_summary { photos, videos }`（成长记录媒体 + 含孩子的班级相册照片）；当前契约未实现

## 第二轮收口（#88，2026-11-18）

- 孩子切换只在 31；01 无切换、无第二个孩子。31 乐乐 42/32/1245，朵朵 18/12/640，含「添加孩子 · 即将支持」行。
- 11 固定 5/12/3（上拉不变）；14 用 5；13「全部照片」48 照片 / 6 视频（成长记录 + 含孩子的班级相册照片）；31 累计 32。
- 02 v3 是独立的紧凑无插图变体，未选入主稿；chosen 02 去掉手机号登录，保留单一同意行。
- 29 移除 `allow_class_share` 控件（班级相册默认同班可见，无家长关闭入口），保留 `show_phone_to_teacher`；2 个通知总开关 + 免打扰。
- 17 先「选择今天接走人」再出码；18 只有二维码，无短验证码；18 另补未指定 / 加载中 / 已过期 / 网络不可用评审态（不进 13 契约截图）。
- 术语表已同步「班内共享」「成长相册」。

## 怎么审阅

1. 先看 `chosen.html`：交付主稿（29 个 v1 页面，含 07a），说明见 `CHOSEN.md`
2. 全量对照看 `compare.html`：逐页并排
3. baseline 画廊看 `index.html`：仅作对照；hidden 页只在该画廊末尾单列，不进 v1
4. 逐页结论写在 `COMPARE.md`；机械检查用 `_shared/check-variants.mjs --chosen`、`_shared/audit.mjs --chosen`、`_shared/font-check.mjs --chosen`
5. 变体看 `variants.html`：baseline vs 变体 / 提案并排；清单 `VARIANTS.md`，brief 在 `briefs-variants/`

## 状态

- 页集：**29 个 v1 页面（含 07a）+ 4 个 hidden 页面**；13 个契约状态截图（另有评审补充态，不进契约清单）
- 机械检查：`check-variants --chosen` 29/29 通过、4 个 hidden 页存在且无 v1 引用；`audit --chosen` 0 error；`font-check --chosen` 29/29 通过（H1 衬线 30px / 400、390×844 无溢出）
- 产物：`parent-chosen/NN-slug/`，每页 `index.html` / `styles.css` / `app.js` / `preview.png`
- 画廊：`chosen.html`（29 个 v1 页面）；重建：`node _shared/build-gallery.mjs --chosen`
- 截图：`node _shared/shots-chosen.mjs`（v1 页面默认 / 变体 / 13 个契约状态；hidden 页不重出）
- 手工批次与 `parent/` baseline 保持原样，仅供并排比较
- 7 组变体单独生成，不替换主稿；07 报名 B/C 只在 chosen 07 的 `?variant=signup`，不在 v1

## 约定

- chosen 是本批唯一交付主稿；不改产品代码、不迁移 token
- 页面用 `?state=empty|error|away|done|cancelled|detail|switch|photo|meal-fallback` 切换状态
- 字体是本地 `_shared/fonts.css`（Instrument Serif + Noto Serif SC），不引外网
- 截图统一 390×844 @2x
