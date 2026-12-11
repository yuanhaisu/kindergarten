# 08a 通知详情 · 原型说明

## 这一页验证什么

把一条通知从列表摘要展开成完整页面：正文、附件、回执统计与按状态允许的动作。v1 已发布只看分享阻塞说明与回执；草稿 / 定时仅编辑；存量已撤回只读查看回执。页面不提供撤回、删除、重发、取消定时或失败重试。

不验证：真实发布 / 编辑请求、真实附件下载、家长端回执、runtime/DNA 验收。

## 状态（`?id=` / `?state=`）

| 状态 | 入口 | 文件 | 说明 |
| --- | --- | --- | --- |
| 已发布 | `?id=202` | `preview.png` | 正文 + 1 个附件；21 已读 / 7 未读 / 18 已确认；dock「分享到班级群」+「查看回执」 |
| 分享 | `?id=202&state=share` | `preview-share.png` | 「分享暂不可用」；卡片预览 + 跨小程序分享阻塞说明 +「知道了」 |
| 草稿 | `?id=204` | `preview-draft.png` | 无回执统计；dock「编辑」 |
| 定时 | `?id=205` | `preview-scheduled.png` | 写明 11 月 22 日 09:00 自动发送；dock「编辑定时」 |
| 已撤回 | `?id=206` | `preview-revoked.png` | 保留 12/28 · 43% 并标「撤回前数据」；dock「查看回执」 |
| 附件 | `?id=202&state=attachment` | `preview-attachment.png` | 附件 sheet：大图占位 + 文件名 + 大小 |
| 错误 | `?state=error` | `preview-error.png` | 错误块 +「重试」；正文与 dock 隐藏 |

未知 `?id=` 回落到 202；未知 `?state=` 留在默认详情。

## 交互

1. **已发布**：「分享到班级群」只打开阻塞说明；「查看回执」进入 08b 未读 tab。
2. **分享 BLOCKED**：固定说明「跨小程序分享尚未接入，暂不能分享到家长端。」；多班只说明覆盖范围，不提供分别转发指引，不注册原生转发。
3. **草稿 / 定时**：「编辑」或「编辑定时」进入 03 对应编辑态。
4. **已撤回**：只提供「查看回执」，保留撤回前数据，不提供重发或删除。
5. **附件**：点附件行打开页内 sheet；关闭键、遮罩、Escape 关闭。
6. **返回**：页头返回 08 通知列表。
7. **错误重试**：恢复正文、统计与 dock。

## 数据与 API 对齐

- 数据来自 `_shared/notice-mock.js`，字段形状对齐 `backend/api/api-teacher/04-notices.md`。
- 状态码：`0 草稿 / 1 定时 / 2 已发布 / 3 已撤回`；仅 0/1 可编辑，2/3 可查看回执。
- 回执区固定写「仅统计小程序内已读/已确认；班级群转发不计数」。
- v1 不设确认截止，不展示「已截止 / 逾期」。

## 证据与验收边界

- 2026-12-12 按当前静态原型重制 `docs/product/evidence/teacher-08a-notice-detail/` 下 7 个 v1 状态：`published / draft / scheduled / revoked / share / attachment / error`。
- 捕获结果：22 个通知状态合计 0 console error、0 page error、无横向溢出；本页只声明自身 7 个静态状态。
- 本页不声明 runtime/DNA 验收；生产 runtime evidence 仍 pending #326。
