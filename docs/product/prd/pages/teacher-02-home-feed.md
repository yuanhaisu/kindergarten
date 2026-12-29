# 老师端 · 02 工作台 · 学生作品流

> 设计：`docs/design-previews/2026-11-19-teacher-dna-validation/teacher/02-home-feed`
> 契约：`backend/api/api-teacher/03-home.md`、`06-growth.md`、`09-class-and-tasks.md`
> 状态：生产实现进行中；DNA/runtime 真实证据 pending #326，未 accept

## 1. 页面定位

老师打开小程序后的工作台。首屏回答三件事：今天班里到了多少人、有哪几件要处理、孩子们今天留下了什么作品。v1 不把 8 个功能入口等权铺开，也不把工作台做成待办列表；写记录只保留右下唯一 FAB。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 小程序启动 / 工作台 | — | 老师端首页 |
| 入口 | 其他页面返回 | `from=02` | 返回工作台 |
| 出口 | 今日条 / `?sheet=todos` | — | 今日待处理 sheet |
| 出口 | 邀请卡 / `?sheet=roster` | — | 邀请家长绑定 sheet |
| 出口 | 通知 todo「转发提醒」 | — | 微信原生转发；不伪造单条通知或提醒成功 |
| 出口 | 通知 todo「去提醒」 | `id=<notice>&tab=unread&from=02` | 仅当服务端返回真实 `reference_id` 与 `remind` 时出现 |
| 出口 | 成长 todo「去记录」 | `from=02` | → `01-growth-create` |
| 出口 | 作品卡 | `id=<record>` | → `06-growth-detail` |
| 出口 | 更多「成长记录」 | `from=02` | → `06-growth-index` |
| 出口 | 更多「全部通知」 | `from=02` | `08-notice-index` |
| 出口 | 更多「亲子任务」 | `from=02` | `09-tasks-index` |
| 出口 | 快捷「发通知/接送/审批/相册」 | — | 真实页面路由；相册按模块授权显示 |
| 出口 | 底部导航 | — | 工作台 / 班级 / 消息 / 我的 |

## 3. 布局

- 页头：真实老师头像或首字、`你好，<老师>`、真实班级与职务、消息铃。
- 专属老师工作台优先显示本园档案姓名，未填写时显示本园当前任职和绑定下的昵称，均缺失时显示「老师」。头像缺失时使用首字。不得使用共享账号或其他园的资料补齐。资料服务不可用时显示加载失败并提供重试。
- 今日条：`今天 · M 月 D 日 周五` + 在园 / 请假 / 待处理；整条打开待办 sheet。
- 常用动作：发通知 / 接送 / 审批 / 相册。
- 更多模块：成长记录 / 全部通知 / 亲子任务。
- 邀请家长绑定卡：说明 +「查看名单」。
- 班级作品：今天 / 本周筛选；作品卡显示范围、班级、时间、照片、正文、类型标签、评论数。
- 右下唯一 FAB：写成长记录。
- 底部导航：工作台（当前）/ 班级 / 消息 / 我的。
- 今日待处理 sheet：真实 todos 列表，请假 inline 通过/驳回，通知与成长按真实动作跳转。
- 邀请名单 sheet：真实学生姓名、学号、绑定家长数、主家长摘要、复制学号。

## 4. 字段

| 区域 | 字段 | 契约来源 | 缺失兜底 |
|---|---|---|---|
| 页头 | 老师/头像 | `teacher_name` / `teacher_avatar` | `老师` / 首字 |
| 页头 | 班级/角色 | `class_info.name` / `class_info.title_label` | `班级信息暂不可用`，不编造 |
| 日期 | 今天 | `date` | 上海业务日 |
| 今日条 | 在园/请假 | `attendance.present` / `attendance.leave` | `—` |
| 今日条 | 待处理 | `GET /teacher/home/todos` 实际条数 | 加载中骨架；成功后为真实条数 |
| Todo | 类型/标题/说明/时间 | `type_name` / `title` / `description` / `created_at` | 中性「待处理事项」 |
| Todo | 动作 | `actions` | 无动作不显示按钮 |
| 邀请 | 学号 | `class/students.student_no` | `学号暂不可用`，禁用复制 |
| 邀请 | 绑定数/主家长 | `bound_parent_count` / `primary_parent` | 0 为真实 0；字段缺失显示不可用 |
| 作品 | 范围/班级/时间 | `target_type` / `related_students_count` / `date` / `created_at` | `全班` / `个别记录` / `本班` |
| 作品 | 内容/照片/类型/评论 | `content` / `media_preview` / `performance_tags` / `comments_count` | 空正文/空照片不编造 |

## 5. 状态

| 状态 | 深链 / 触发 | 表现 | 证据 |
|---|---|---|---|
| 默认 | `index.html` | 今日条、作品流、唯一 FAB；sheet 关闭 | pending #326 |
| 加载 | 网络拦截：hold overview/todos/growth 请求 | 今日条与作品骨架；不把空数组当空态 | pending #326 |
| 错误 | 网络拦截：分别 abort overview/todos 与 growth logs | 首页与作品错误边界隔离；明确错误 + 重试；不展示假数据 | pending #326 |
| 空 | API fixture：todos/growth 返回 `200 {list:[]}` | 对应区域空态与主行动 | pending #326 |
| 待办 | `?sheet=todos` | 真实待办明细；与邀请 sheet 互斥 | pending #326 |
| 邀请 | `?sheet=roster` | 真实班级名单；加载/错误/空态齐全 | pending #326 |

> loading/error/empty 不对应 `?state=` 生产深链；取证按上表网络拦截/API fixture 矩阵执行，禁止把默认实时页面当作三种状态。

> 两个 sheet 互斥；打开时主内容与底栏禁用交互，关闭后恢复。小程序无桌面 Esc 语义，提供 X 与遮罩关闭。

## 6. 交互

| 动作 | 结果 | 目标 / 参数 |
|---|---|---|
| 点今日条 | 打开今日待处理 sheet | `sheet=todos` |
| 请假「通过」 | 调用真实 action；行内结果 + toast；刷新待办 | `PUT /teacher/home/todos/:id/action` |
| 请假「驳回」 | 必填理由后调用真实 action；行内结果 + toast | 同上 |
| 通知 todo「转发提醒」 | 微信原生转发 | 不调用假提醒接口 |
| 通知 todo「去提醒」 | 仅有真实通知 ID 时进入回执页 | `08b?id=<notice>&tab=unread&from=02` |
| 成长 todo「去记录」 | 进入写成长记录 | `01-growth-create?from=02` |
| 查看名单 | 打开邀请 sheet 并按需加载真实名单 | `sheet=roster` |
| 复制学号 | 仅真实非空学号可复制；toast 反馈 | 本页 |
| 全部 / 今天 / 本周 | 作品流筛选 | 本页；本周仅统计已加载最新 20 条 |
| 点作品卡 | 进入成长详情 | `06-growth-detail?id=<record>` |
| 点 FAB | 进入写成长记录 | `01-growth-create?from=02` |

## 7. 业务规则

1. **待处理总数**来自 `GET /teacher/home/todos` 实际返回条数，不把 `pending_approvals` 当全部待办。
2. **通知未读提醒**当前为班级级聚合项，`reference_id=null`、`actions=["share"]`；页面不得虚构通知 ID、家长人数或提醒成功。
3. **请假 inline**：通过/驳回在本页 sheet 完成，处理后行内保留结果并刷新真实列表。
4. **邀请名单**复用 `GET /teacher/class/students` 的 `student_no`、`bound_parent_count`、`primary_parent`；禁止前端假名单。
5. **作品流**使用 `GET /teacher/growth/logs` 最新 20 条；今天/本周按服务端业务日筛选。
6. **作品范围**：全班记录显示「全班」；个体记录有真实人数显示「N 位孩子」，否则「个别记录」；不虚构孩子姓名。
7. **缺失班级/角色**使用中性兜底，不出现「小一班/主班老师」等示例值。
8. **A 页面不出现 public/star/points/draft**；不出现「老师已阅」。
9. **成长授权**：未开通时不请求作品流、不展示作品区；`growth_pending` 写待办仅在可写时展示。到期只读仍可读取历史作品，但隐藏写待办。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 概览 | `GET /teacher/home/overview` | `date,teacher_name,class_info,attendance,todo_count` | 已有 |
| 待办 | `GET /teacher/home/todos` | `type,type_name,title,description,reference_id,actions,created_at` | 已有 |
| 处理待办 | `PUT /teacher/home/todos/:id/action` | `action,remark` → `status,message` | 已有 |
| 成长流 | `GET /teacher/growth/logs` | `content,media_preview,performance_tags,comments_count,target_type` | 已有 |
| 班级学生 | `GET /teacher/class/students` | `student_no,bound_parent_count,primary_parent` | 本票补契约与实现 |
| 待确认聚合 | 无直接端点 | — | `[GAP]`，本页不展示假数字 |

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：首屏以今日待办、班级作品流与右下唯一 FAB 为主，不再等权八入口。
- [ ] AC3：缺失班级/角色时显示中性兜底，不出现「小一班/主班老师」。
- [ ] AC4：default/loading/error/empty/todos/invite 六态均有真实证据。
- [ ] AC5：待办与邀请进入互斥 sheet；X/遮罩可关闭，主内容与底栏恢复交互。
- [ ] AC6：请假通过/驳回调用真实 API；驳回理由必填；处理后行内反馈并刷新。
- [ ] AC7：通知聚合 todo 不伪造通知 ID 或提醒成功；真实 `remind` 才进入回执页。
- [ ] AC8：邀请 sheet 只展示真实学号/绑定摘要；缺学号禁用复制；空/错/加载态齐全。
- [ ] AC9：作品卡只使用契约字段；今天/本周按业务日筛选；点击进入真实详情。
- [ ] AC10：DNA/runtime evidence manifest 完成前保持 pending #326，不得 accept。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | 待确认聚合 | 是否恢复待确认通知入口 | overview 补真实通知数/家长数后再展示 |
| Q2 | 作品孩子姓名 | 个体记录卡是否显示姓名 | growth logs 批量补 `related_students` 预览 |
| Q3 | 本周完整性 | 最新 20 条可能不足一周 | 服务端提供日期范围查询 |

## 11. 证据

- DNA/runtime：pending #326；本票不生成、不伪造 accept。
- 静态与构建：`teacher/tests/home-dna.test.mjs`、`teacher/tests/home-behavior.test.mjs`、teacher build、design/token/PRD gates。
- 设计源：`docs/design-previews/2026-11-19-teacher-dna-validation/teacher/02-home-feed/`。
