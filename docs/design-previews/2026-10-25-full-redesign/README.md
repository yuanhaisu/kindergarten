# 全量页面重设计（2026-10-25）

老师端 + 家长端所有页面，每页一份独立 HTML 原型。先看 [index.html](index.html) 画廊。

> **探索资产边界**：`_shared/teacher-dna.css` 与 `_shared/teacher-dna.js` 是早期老师端视觉探索资产，包含独立硬编码样式，**不是生产 design token，禁止用于生产验收**。生产样式仍以 `shared-design-tokens/tokens.json` 及已接受页面为准；除非未来明确迁入 token 体系，否则不要把这批 CSS 当作实现基准。

- 页面总数：25
- 已出稿：25
- 共享约束：[_shared/brief.md](_shared/brief.md)
- 设计系统：`user:nurture-planet-local`

### 老师端（24）

| # | 页面 | slug | 原型 | 说明 |
|---|---|---|---|---|
| 1 | 老师工作台 | `01-workbench` | [打开](teacher/01-workbench/index.html) | [notes](teacher/01-workbench/notes.md) |
| 2 | 老师登录 | `02-login` | [打开](teacher/02-login/index.html) | [notes](teacher/02-login/notes.md) |
| 3 | notice-create | `03-notice-create` | [打开](teacher/03-notice-create/index.html) | [notes](teacher/03-notice-create/notes.md) |
| 4 | 成长记录列表 | `04-growth-index` | [打开](teacher/04-growth-index/index.html) | [notes](teacher/04-growth-index/notes.md) |
| 5 | 添加成长记录 | `05-growth-create` | [打开](teacher/05-growth-create/index.html) | [notes](teacher/05-growth-create/notes.md) |
| 6 | 成长记录详情 | `06-growth-detail` | [打开](teacher/06-growth-detail/index.html) | [notes](teacher/06-growth-detail/notes.md) |
| 7 | 接送管理 | `07-pickup-index` | [打开](teacher/07-pickup-index/index.html) | [notes](teacher/07-pickup-index/notes.md) |
| 8 | 接送记录 | `08-pickup-records` | [打开](teacher/08-pickup-records/index.html) | [notes](teacher/08-pickup-records/notes.md) |
| 9 | 亲子任务 | `09-tasks-index` | [打开](teacher/09-tasks-index/index.html) | [notes](teacher/09-tasks-index/notes.md) |
| 10 | 任务回应 | `10-tasks-detail` | [打开](teacher/10-tasks-detail/index.html) | [notes](teacher/10-tasks-detail/notes.md) |
| 11 | 10a-tasks-create | `10a-tasks-create` | [打开](teacher/10a-tasks-create/index.html) | [notes](teacher/10a-tasks-create/notes.md) |
| 12 | 班级日历 | `11-calendar-index` | [打开](teacher/11-calendar-index/index.html) | [notes](teacher/11-calendar-index/notes.md) |
| 13 | 添加活动 | `12-calendar-create` | [打开](teacher/12-calendar-create/index.html) | [notes](teacher/12-calendar-create/notes.md) |
| 14 | 活动详情 | `13-calendar-detail` | [打开](teacher/13-calendar-detail/index.html) | [notes](teacher/13-calendar-detail/notes.md) |
| 15 | 请假审批 | `14-leave-index` | [打开](teacher/14-leave-index/index.html) | [notes](teacher/14-leave-index/notes.md) |
| 16 | 我的班级 | `15-class-index` | [打开](teacher/15-class-index/index.html) | [notes](teacher/15-class-index/notes.md) |
| 17 | 班级相册 | `16-album-index` | [打开](teacher/16-album-index/index.html) | [notes](teacher/16-album-index/notes.md) |
| 18 | 更多功能 | `17-more-index` | [打开](teacher/17-more-index/index.html) | [notes](teacher/17-more-index/notes.md) |
| 19 | 消息 | `18-messages-index` | [打开](teacher/18-messages-index/index.html) | [notes](teacher/18-messages-index/notes.md) |
| 20 | 我的 | `19-profile-index` | [打开](teacher/19-profile-index/index.html) | [notes](teacher/19-profile-index/notes.md) |
| 21 | 入园晨检 | `20-doctor-checkin` | [打开](teacher/20-doctor-checkin/index.html) | [notes](teacher/20-doctor-checkin/notes.md) |
| 22 | 园级事件 | `21-doctor-calendar` | [打开](teacher/21-doctor-calendar/index.html) | [notes](teacher/21-doctor-calendar/notes.md) |
| 23 | kindergartens | `22-kindergartens` | [打开](teacher/22-kindergartens/index.html) | — |
| 24 | 通知列表 | `23-notice-index` | [打开](teacher/23-notice-index/index.html) | [notes](teacher/23-notice-index/notes.md) |

### 家长端（1）

| # | 页面 | slug | 原型 | 说明 |
|---|---|---|---|---|
| 1 | kindergartens | `30-kindergartens` | [打开](parent/30-kindergartens/index.html) | — |
