# 0019 — 规格工作流改用 GitHub issue + Matt skills

- Status: Accepted
- Date: 2026-11-20

## Context

CLAUDE.md 目前把 OpenSpec 写成规格工作流，并把「行为需求 + 验收标准」的真相源放在 `openspec/specs/`。

2026-11-20 用户明确决定：项目不再使用 OpenSpec 开发，主要使用 Matt Pocock 的 skills 包；需求与验收以 GitHub issue 为准，执行走 `ready-for-agent` 流程。

## Decision

- 新工作的规格与验收写进 GitHub issue（`gh` CLI），使用 Matt skills 的 issue → triage → `ready-for-agent` 流程。
- 不再为新增工作创建或更新 `openspec/` 工件；已有 `openspec/` 只作历史归档。
- 设计与视觉质量评审使用 `impeccable`；截图分析使用 `mcp-vision.analyze_image`。
- 每个 issue 的 brief/verdict/review 作为过程证据；耐久规格在 issue 本身。

## Consequences

- CLAUDE.md 中的 OpenSpec 段落已过时，需要单独更新（需用户确认）；在本 ADR 生效后，新工作以本 ADR + 对应 issue 为准。
- 读取 CLAUDE.md 的 agent 可能仍按 OpenSpec 行事；执行本批任务前先读本 ADR。
- GitHub issue 标签 `ready-for-agent`、issue tracker 约定和 Matt skills 成为新的工作流入口。
- 已归档的 OpenSpec 内容不再维护，避免与 issue 规格形成第二真相源。
