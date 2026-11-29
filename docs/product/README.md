# 产品文档 v1 · P0 范围对账

- 日期：2026-11-29
- 设计基线：`design-v1.0.1` / `520152e`
- 状态：**P0 完成；尚未生成 PRD 正文**
- 唯一范围清单：`prd.manifest.json`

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
  "states": [{ "id": "default", "query": "", "kind": "default|contract|v1|review|bc|fixture" }],
  "stateStatus": "inventory | notes | frozen",
  "params": ["from=01", "record=tableware", "demo_state"],
  "contract": { "files": ["backend/api/..."], "status": "todo|baseline-frozen|hidden-frozen|none" },
  "acceptance": { "catalog": "docs/tests/TEST_CATALOG.md", "status": "todo|frozen|not-in-v1", "ids": [] },
  "notes": "页面边界与跨页语义"
}
```

约定：

- `scope=v1` 才进 PRD 正文与 v1 覆盖率；`hidden` / `baseline` 只做存在性与冻结校验。
- `states[].kind=contract` 与顶层 `contractStates` 对齐，共 13 条；`review` / `bc` / `fixture` 不计入 13。
- `07-notice-detail?variant=signup` 是 B/C 参考深链，**不是 v1 页面**；`07a` 是独立 v1 页面。
- 老师端 10 / 10a 的 B/C 状态标 `kind=bc`，不进入 v1 验收。
- `32-unavailable` 是 v1 兜底页；hidden 4 页直达落到它。

## 已完成校验

- 页数：家长 29 v1 / 4 hidden；老师 8 v1 / 7 baseline；总计 48。
- 13 个契约状态全部指向 v1 页面。
- 48 个 `design` 目录均存在 `index.html`。
- 页面 ID 无重复；状态 query 无空值/非法值。

## 还没做（后续阶段）

1. **P1 单页试点**：家长 `01-home` + 老师 `09-tasks-index`；用 Anthropic `webapp-testing` 抓 DOM/状态，按 `code-to-prd` 模板写页面卡，登记 `prd.lock`，试 DocGuard 的 `review`/`trace`。
2. **P2 全量**：按模块分批写 29 + 8 页 PRD；`[TBC]` 集中列 appendix，不猜业务含义。
3. **P3 门禁**：`scripts/prd-check.mjs` 校验页数/状态/关键文案/导航参数/API 路径；设计变更需 `prd:accept --reason`。
4. **P4 追溯**：`P-xx → I-xx → backend/api/ → AC/TC`，接 DocGuard anchors 或自管矩阵。

## 来源

- `docs/design-previews/2026-11-13-parent-dna-opendesign/_shared/checks-chosen/inventory.mjs`
- `docs/design-previews/2026-11-19-teacher-dna-validation/_shared/inventory.mjs`
- `docs/design-previews/2026-11-19-teacher-dna-validation/_shared/baseline-lock.json`
- `.claude/runs/task-a/A8/impl/V1.0-final-acceptance.md`
- `backend/api/`、`docs/tests/TEST_CATALOG.md`、issue #229
