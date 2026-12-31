# Design

## Context

园方首页和统计页共用任务统计接口。首页仅消费 `pending_count`。统计页读取全园、分班及分活动指标。

## Goals / Non-Goals

- 用一次数据库计数为首页提供相同的组织范围、日期窗口和待回应判定。
- 保留统计页完整视图，以及首页目前的加载、零值、无统计和失败提示。

## Decisions

在 `GET /admin/tasks/stats` 增加可选的 `view=pending_count`。投影从现有返回中沿用 `pending_count`，与园方首页「本月任务待回应」卡片一一对应。既有查询忽略这个新参数，首页从旧 API 的完整响应读取同名字段。新 API 对未选中投影的请求继续给出完整统计。

在仓储层共享任务日期交叠、有效班级及当前提交的筛选。投影在 SQL 内计数。完整统计沿用已有的任务 ID 列表和应用层指标计算。仅在 handler 裁掉完整结果也可减小传输，但仍需逐活动聚合。单独增加路由会增加兼容回退和权限配置。

### 跨端触点清单

- Go repository、service、handler 增加同口径计数查询和响应投影。
- `backend/api/` 记载该可选契约。园方 `admin/pages/index.vue` 通过 API 客户端请求投影。
- Go domain、Casbin policy、router、设计 token 与现有端页面继承已有结构和授权，生效范围为园方首页。

## Risks / Trade-offs

旧服务仍会执行完整聚合，因此收益随服务端升级生效。查询失败沿用当前卡片错误提示。通过独立 MySQL 夹具比对日期、租户、班级和提交状态边界，以及旧版和新版的响应契约。

## Migration Plan

两端可各自部署。回退任一端时使用既有完整统计响应。
