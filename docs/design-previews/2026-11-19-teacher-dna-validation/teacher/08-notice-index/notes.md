# 08 通知列表 · 原型说明

## 这一页验证什么

在 390×844 的一屏里验证「看通知 → 筛选 → 看详情 → 进入完整回执」：列表先回答「哪条需要我处理」，详情 sheet 展示正文、附件与已读统计，完整回执名单走 08b。提醒动作只出现在 08b 未读 tab，本页不提供再次提醒。

不验证：真实发布、真实网络请求、家长端回执、runtime/DNA 验收。

## 状态（`?state=`）

| 状态 | 文件 | 说明 |
| --- | --- | --- |
| `default` | `preview.png` | 6 条通知：3 条已发布、1 条草稿、1 条定时、1 条已撤回；概览 `6 / 3 / 56%` |
| `empty` | `preview-empty.png` | 0 条；空态「还没有通知」+ 说明 +「发通知」 |
| `filter-empty` | `preview-filter-empty.png` | 已发布 + 作业：0 条；`0 条 / 共 6 条` +「清除筛选」 |
| `detail-sheet` | `preview-sheet.png` | 202 详情 sheet：21 已读 / 7 未读 / 18 已确认；75%；1 个附件 |
| `read-status-sheet` | `preview-read-status.png` | 202 详情 + 未读名单展开；只展示样本，不提供提醒按钮 |
| `error` | `preview-error.png` | 列表读取失败：概览与筛选隐藏，错误块 +「重试」 |

未知的 `?state=` 回落到 `default`。

## 交互

1. **状态 / 类型筛选**：客户端筛选当前列表；列表头从 `共 6 条` 变为 `N 条 / 共 6 条`；0 条时显示筛选空态，「清除筛选」同时复位两组 chip。
2. **点通知卡**：打开详情 sheet；`Escape`、遮罩、关闭键都能退出。
3. **查看未读家长 / 收起未读家长**：未读样本在详情 sheet 内展开；完整名单与站内提醒统一去 08b。
4. **详情 sheet 动作行**：所有状态保留「完整详情」；已发布 / 已撤回另给「查看全部回执」；草稿「继续编辑」；定时「编辑定时」。已撤回不提供编辑或提醒。
5. **空态「发通知」/ 页头「＋ 发通知」**：进入 03 新建页。
6. **错误态重试**：恢复默认列表。

## 数据与 API 对齐

- 共享 mock 来自 `_shared/notice-mock.js`，与 08a / 08b 共用通知 id 与回执数字。
- 列表字段、筛选码与 `backend/api/api-teacher/04-notices.md` 对齐；已读只统计小程序内行为，班级群转发不计数。
- 详情 sheet 使用 `read_stats`、`attachments`、`creator`；完整回执名单由 08b 的 `read-status` 契约承载。

## 证据与验收边界

- 2026-12-12 按当前静态原型重制 `docs/product/evidence/teacher-08-notice-index/` 下 6 个 v1 状态：`default / empty / filter-empty / detail-sheet / read-status-sheet / error`。
- 捕获结果：22 个通知状态合计 0 console error、0 page error、无横向溢出；本页只声明自身 6 个静态状态。
- 本页不声明 runtime/DNA 验收；生产 runtime evidence 仍 pending #326。
