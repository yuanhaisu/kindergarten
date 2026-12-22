## Context

基线 468e3922。撤回和重交同样递增版本，最近记录可能来自上期。首页只取一次概览。任务修复按 L3 复核，通知页按局部布局修复单独交付。

## Goals / Non-Goals

让家长辨别本期结果、最近操作、可用动作。保留生效日期、老师回应、发布范围、已读及统计口径。不改写入权限、表结构或共享组件。

## Decisions

仅隐藏撤回时的修改标记仍会误报重交。新增完整状态机扩大回归面。选用现有周期快照与事件，保留历史展示。

    本期未交 -> 提交 -> 修改或撤回 -> 同期允许时重交
    跨期 -> 按新周期判断          结束 -> 只读

### 跨端触点清单

- Go domain 不改，已有 modified、withdrawn、resubmitted 事件。无迁移。
- repository 会改，按已授权的本期提交 ID 批量读取最新版本事件，限定租户与孩子，禁止逐行查询。若现有批量方法可用则复用。
- service 会改，首页保留所选待办与其周期记录的对应关系，列表区分 period 和 latest。handler、Casbin policy、router.go 不改，沿用原响应通道和权限。
- backend/api/api-parent/01-home.md 会改。today_summary.today_task.withdrawn_current_period 为布尔值，标识所选任务本期撤回。原未提交字段无法区分撤回和未交。无任务仍为空。
- backend/api/api-parent/06-task.md 会改。列表项 current_period_event 只返回本期最近操作类型，无匹配事件为空。version 和更新时间无法识别操作类型。详情复用 history_summary 中匹配当前提交和版本的事件，避免下发重复历史。只认本期，旧服务字段缺失时不猜测修改。
- parent/src/pages/index/index.vue 会改，撤回时显示已撤回，按钮查看详情，navigateTo 打开任务。无新请求，字段缺失沿用旧三态。
- parent/src/pages/tasks/index.vue、tasks/detail.vue 会改，修改与重交按事件互斥显示，撤回不重复贴标。有效结束优先，日期未知不推断权限。历史回应保留。
- parent/src/pages/notice/index.vue 单独改，局部吸顶或固定导航，按胶囊与状态栏实测高度预留空间并遮挡滚动正文。详情 navigateTo，返回 navigateBack，失败 switchTab 首页。teacher、admin、设计 token 和 DnaPage 不改，无关联布局变动。

## Risks / Trade-offs

重点核对多任务、换孩子、滚动七天边界、补交、旧服务兼容。若记录缺失不显示无依据的操作标记，查询故障沿用错误处理。服务先行，小程序后发。异常时按独立提交回退界面再回退读取变更，保留原始记录。
