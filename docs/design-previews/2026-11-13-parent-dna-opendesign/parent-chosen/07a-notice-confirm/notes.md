# 07a 确认收到（need_confirm）

## 与 07 的边界

- **07**：通知详情。v1 默认只读，没有报名入口；`?variant=signup` 只是 B/C 参考深链（页级横幅，不进入 v1 构建与画廊）。
- **07a**：确认收到（need_confirm）。动作只有「确认收到」，不占名额、不选项目、没有取消报名。
- 两者都是通知详情，但**不能合并成同一个底部动作**；需要回执的通知走 07a，普通告知走 07。

## 页面与状态

`index.html` 支持 `?state=`，未知值回落到 `default`。

| state | 表现 |
| --- | --- |
| `default` | 正文 +「已读 · 今天 10:20」+ 底部确认栏（提示「请确认收到，老师会看到」+「确认收到」） |
| `confirmed` | 顶部 banner「已确认收到 · 11月22日 10:20」，无底部栏 |
| `submitting` | 按钮「确认中…」且禁用，无 banner |
| `error` | 底部栏保留，内联「确认失败，请重试」 |
| `revoked` | 无底部栏，正文下方提示「该通知已撤回，无需确认。」 |

交互：点击「确认收到」→ 按钮立即「确认中…」并禁用 → 900ms 后 banner 出现、底部栏消失。
`error` 态再次点击会重试并同样落到 `confirmed`。

## 契约字段（供实现参考）

- `need_confirm: boolean` — 通知是否要求家长回执；只有 true 才展示 07a 的确认栏。
- `is_confirmed: boolean` — 当前家长是否已确认。
- `confirmed_at: datetime | null` — 确认时间；`confirmed` 态 banner 用它渲染。
- 读态独立于确认态：打开即已读，`read_at` 与 `confirmed_at` 不是同一个字段。
- 家长个人回执不展示「N 位家长已读」，避免把回执做成社交证明。
- v1 不渲染确认截止（`confirm_deadline` 不计入待确认，也不需要 `overdue` 态）。

## 家长路径

1. 06 列表看到「待确认」徽标，点击进 07a。
2. 07a 阅读正文与附件；底部有「确认收到」。
3. 点击后「确认中…」，成功后顶部显示确认时间，列表回执变「已确认」。

## 老师端 08b 的落点

老师端「站内提醒」在家长端对应 `30-messages` 的第一条：王老师「提醒你确认：流感疫苗接种安排」，
带「待我确认」徽标与未读点，点击直达 07a。消息本身不承载确认动作，确认仍只在 07a 完成。

## 06 通知列表

- 流感卡片：`data-need-confirm="true"`，徽标「待确认」，点击进 07a。
- 运动会卡片：只读「秋季亲子运动会安排」，无报名入口，点击进 07。
- 筛选「待我确认」：包含所有需要确认且未确认的通知（含未读）；0 条时显示「没有待确认的通知」空态。
- `?state=confirmed`：流感卡片变「已确认」（鼠尾草绿），并从待确认筛选移除。
- 不提供 `?state=overdue`，也不出现「已截止」或确认截止文案。

## 不在本次范围（P1）

- 截止前的催确认提醒、临期提醒。
- 老师端已确认/未确认家长名单与统计。
- 撤回后的重新发布与版本关联。

## 验证

- 截图：`preview.png`（default）、`preview-confirmed.png`、`preview-submitting.png`、
  `preview-error.png`、`preview-revoked.png`，均 780×1688（390×844 @2x）。
- DOM/交互检查见 `_shared/checks-chosen/56-detail-states.mjs` 与 `_shared/checks-chosen/60-v1-notice-boundary.mjs`。
