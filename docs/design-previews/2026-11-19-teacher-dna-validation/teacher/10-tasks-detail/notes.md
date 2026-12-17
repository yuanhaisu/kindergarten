# 10 亲子任务详情 · 原型说明

使用 `index.html?state=error` 验证提交记录读取失败。此时隐藏回应操作，点击重试后恢复待回应列表。

> 记录型任务的产品决策见 [../../TASK-RECORD-PRODUCT.md](../../TASK-RECORD-PRODUCT.md)。
>
> **v1 范围（#299/#318）**：只保留逐条回应、补充回应与 append-only 历史。任务到期自动结束；页面不提供手动结束、撤回、提醒或批量入口。

## 这一页验证什么

在 390×844 内验证一条记录型亲子任务的「看任务 → 看待回应 → 看一条提交 → 单条回应/补充 → 查看历史」闭环。待回应队列按本周期 / 旧周期分组，v1 对两条队列都只提供逐条回应。

「关闭」在本页指**提交级关闭**：老师回应（贴纸 + 可选文字）后，这条提交不再待回应。任务本身不提供手动结束 / 撤回入口。

## 状态（`?state=`）

| 状态 | 文件 | 说明 |
| --- | --- | --- |
| `pending`（默认） | `preview.png` | 任务卡 + 三统计 + 待回应队列；本周期 3 条 + 旧周期 2 条样本 |
| `parent-withdrawn` | `preview-parent-withdrawn.png` | 家长撤回痕迹：提交离开待回应、不进队列/统计；旧回应以历史样式保留 |
| `submitted` | `preview-submitted.png` | 待回应提交详情；等待回应，底部主按钮 `回应{孩子}`。`?checkin=407` 是家长修改后的历史回应样本（`preview-modified.png`） |
| `sheet` | `preview-sheet.png` | 回应面板初始态：贴纸 + 文字（选填），未选贴纸时提交禁用 |
| `closed` | `preview-closed.png` | 回应后关闭：显示主回应与补充回应；可继续补充 |
| `closed-next` | `preview-closed-next.png` | 刚回应完、队列里还有下一条：底部主按钮 `回应下一条` + ghost `返回待回应` |
| `supplement` | `preview-supplement.png` | 补充回应面板：补充会出现在家长端同一条回应下，不单独推送消息 |
| `supplement-sent` | `preview-supplement-sent.png` | 补充已发送：补充条数 +1，成功条 `补充回应已发送` |
| `no-submissions` | `preview-no-submissions.png` | 刚发布、还没有家长提交：统计 0，编辑可用 |
| `share-card` | `preview-share-card.png` | 两段式分享：卡片先打开老师端分享页，再点击打开家长端任务；保存海报可扫码 |

## 交互

1. **三统计**：`参与 17/28 人`（当前在读孩子口径）+ 脚注 `另 1 位已转班`；`待回应 10 条`、`已回应 15 条`（提交级口径）。三个数不相加，内部已阅不改变统计。
2. **待回应队列分组**：本周期（11月20日）与旧周期（11月19日及以前）各自带组标题和条数。默认样本 5 条 = 本周期 3 条（乐乐、悦悦、糖糖）+ 旧周期 2 条（果果、小满），全任务待回应 10 条；页脚写明 `本页 5 条 · 余 5 条`。
3. **单条回应**：点行进入提交详情；底部主按钮 `回应{孩子}` 打开面板。回应 = 4 选 1 贴纸 + 选填文字（maxlength 100）。未选贴纸不能提交。
4. **回应下一条**：单条回应成功后，如果队列里还有待回应提交，主按钮变为 `回应下一条`（进入下一条提交，不直接提交），ghost 为 `返回待回应`；没有下一条时只保留 `返回待回应`。
5. **补充回应**：已关闭详情的主回应卡片内提供 `补充回应`。补充 = 贴纸 + 选填文字；提交后追加到同一提交的补充列表，成功条 `补充回应已发送`，说明 `家长会在任务详情看到，不会单独收到消息`。
6. **编辑**：任务卡工具行只有 `编辑`。无提交时链到 `../10a-tasks-create/index.html?state=edit&from=10`；有提交时链到 `?state=edit-locked&from=10`。
7. **两段式分享**：任务卡 `分享任务` 打开分享面板。微信原生转发只能打开当前老师端，因此卡片路径指向老师端分享落地页；落地页提供明确「打开家长端任务」按钮，点击后由微信确认并调用 `navigateToMiniProgram`。海报二维码仍由家长端凭据生成，家长扫码可直接进入家长端。截止行固定 `截止 11月23日 · 老师会看到`，不承诺回应或送达。
8. **家长已修改**：悦悦（407）的待回应行带 `家长已修改` 小标签；详情把上一次回应放在历史区，当前回应为空。老师重新回应后历史收起，只显示本次有效回应。
9. **无提交态**：`?state=no-submissions` 把统计归零、队列换成「还没有家长提交」，用于验证编辑入口；此时 dock 为禁用的 `还没有待回应`。
10. 刷新即重置；本页不发请求。

## API 对齐

- `GET /teacher/tasks/:id/detail`：任务、统计与提交队列使用同一 RR 快照。
- `POST /teacher/tasks/:id/checkins/:checkin_id/response`：只提交贴纸 + 选填文字；第二条回应返回 409，因此回应即关闭。
- `POST /teacher/tasks/:id/checkins/:checkin_id/supplement`：补充回应入口；契约的 supplement 支持贴纸 + 文字。
- `GET /teacher/tasks/:id/share-card`：二维码仍来自家长端凭据；海报由客户端预置插画 + Canvas 合成。
- 微信 `onShareAppMessage.path` 只描述当前老师端页面；跨 AppID 跳转由落地页按钮调用 `wx.navigateToMiniProgram`，目标 AppID 配置在 `navigateToMiniProgramAppIdList`。

## 验证

- `teacher/tests/task-prototype-render.test.mjs`：closed 态只使用合法贴纸；v1 深链不暴露排除能力；说明只保留当前范围与两段式分享口径。
- `teacher/tests/task-detail-combined.test.mjs`：生产 closed-next、补充成功卡、刷新失败、null 统计、分享落地页 payload 与重置行为。
- 截图：`preview-*.png` 只记录 v1 状态；归档截图不进入 manifest / 画廊。
