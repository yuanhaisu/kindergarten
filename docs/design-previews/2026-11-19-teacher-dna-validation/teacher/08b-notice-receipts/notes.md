# 08b 查看回执 · 原型说明

## 这一页验证什么

把「谁看了、谁没看、谁还没确认」做成可逐人核对的名单，并保留两个手动入口：**分享阻塞说明**与**站内提醒未读**。页面回答总数、名单检索与提醒成功状态；分享当前 BLOCKED，不承诺跨小程序转发。

不验证：真实提醒请求、真实分页 / 搜索接口、家长手机号、家长端回执写入、runtime/DNA 验收。

## 状态（`?id=` / `?tab=` / `?state=`）

| 状态 | 入口 | 文件 | 说明 |
| --- | --- | --- | --- |
| 未读（默认） | `?id=202` / `?id=202&tab=unread` | `preview.png` | 21 已读 / 7 未读 / 18 已确认；7 行未读；分享入口（BLOCKED）+ 站内提醒未读 |
| 待确认 | `?id=202&tab=unconfirmed` | `preview-unconfirmed.png` | 3 行；仅分享入口（BLOCKED）；提示「已读但还没有点确认的家长。」 |
| 已确认 | `?id=202&tab=confirmed` | `preview-confirmed.png` | 18 行；无动作条 |
| 已读 | `?id=202&tab=read` | `preview-read.png` | 21 行（含已确认）；提示 `已读家长 21 = 待确认家长 3 + 已确认 18` |
| 搜索空 | `?id=202&q=zzz` | `preview-empty.png` | 「没有找到匹配的家长」+「清除搜索」 |
| 提醒成功 | `?id=202&tab=unread&state=remind-success` | `preview-remind.png` | 按钮「已提醒」禁用；内联「已提醒 7 位未读家长」 |
| 无需确认 | `?id=201` | `preview-no-confirm.png` | 只有未读 / 已读两个 tab；28 位未读 |
| 无回执 | `?id=204` / `?id=205` | `preview-no-stats.png` | 草稿 / 定时「还没有回执」+ 返回动作 |
| 错误 | `?state=error` | `preview-error.png` | 「回执没有加载出来」+「重试」；概览、tab、名单隐藏 |

未知 `?id=` 回落到 202；未知 `?tab=` 回落到 unread。`tab=unconfirmed|confirmed` 只在 `need_confirm=true` 时存在。

## 名单与交互

1. **概览**：202 显示 `21 已读 / 7 未读 / 18 已确认`；`need_confirm=false` 时隐藏已确认列。
2. **行格式**：家长名 + 关系 + 幼儿 + 状态 + 时间；不显示手机号。
3. **tab 切换**：只切当前名单与动作条，不改概览；已确认 / 已读不显示动作条。
4. **统计口径**：仅统计小程序内已读 / 已确认；班级群转发不计数。
5. **站内提醒**：只在未读 tab 且未读数大于 0 时出现；成功后按钮禁用并显示「已提醒」，不暗示再次转发可提醒。
6. **分享 BLOCKED**：固定说明「跨小程序分享尚未接入，暂不能分享到家长端。」；多班只说明覆盖范围，不提供转发指引。
7. **搜索**：按家长名或幼儿名过滤当前 tab；0 条显示搜索空态，清除后恢复。
8. **返回**：`from=02` 返回工作台；否则返回 08a。无回执态同样遵循来源返回规则。
9. **错误重试**：恢复概览、tab、搜索、动作条与名单。

## 数据与 API 对齐

- 数据来自 `_shared/notice-mock.js`，与 08 / 08a 共用通知标题、班级、`need_confirm` 与回执数字。
- 对齐 `GET /teacher/notices/:id/read-status`：按 `status=unread|unconfirmed|confirmed|read` 取名单。
- 提醒对应 `POST /teacher/notices/:id/remind`；只作用于未读家长，成功文案不宣称真实触达。
- v1 不设确认截止，不做逾期提示或提醒禁用。

## 证据与验收边界

- 2026-12-12 按当前静态原型重制 `docs/product/evidence/teacher-08b-notice-receipts/` 下 9 个 v1 状态：`unread / unconfirmed / confirmed / read / search-empty / remind-success / no-confirm / no-stats / error`。
- 捕获结果：22 个通知状态合计 0 console error、0 page error、无横向溢出；本页只声明自身 9 个静态状态。
- 本页不声明 runtime/DNA 验收；生产 runtime evidence 仍 pending #326。
