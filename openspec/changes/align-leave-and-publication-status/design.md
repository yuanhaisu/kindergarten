## Context
入园和考勤是两条独立记录。
## Goals / Non-Goals
统一展示，不回填、不写签到、不修改审批。
## Decisions
单纯替换未入园文案会遮蔽接送安全状态。复用园长端按日合并，按园、班或孩子过滤。接送额外返回 on_leave 和 attendance_conflict，消息 extra.published_at 仅用于已发布通知。
## Risks / Trade-offs
需先部署考勤核对表及 API。旧端忽略新增字段，新端缺字段时保留原行为。

## 复核记录

原实现将未登记接送显示成唯一状态，消息流按创建时间排序。只替换文案会使接走核验失去依据，只改时间文案会使翻页顺序与显示时间不同。保留接送筛选、授权、逾期提醒和原始时间，按生效考勤附加提示，发布时钟在分页前参与排序。

- 老师班级名单、接送名单及家长今日接送新增 on_leave、attendance_conflict。接送状态仅表示实际交接，未登记人数仍按接送事实统计。家长首页 today_summary.attendance_status 可为 leave，attendance_conflict 单独指示有待核对的签到。园长按天处理，原始请假审批单可继续查阅。
- 消息新增 extra.published_at，仅已发布且有时间时提供。园方列表标明发布或创建，保留创建时间供核对。平台端不提供跨园幼儿明细。
- 独立 MySQL 用例 TestDailyStatusAcrossPortals 验证同一孩子的两端首页、接送、园长统计、独立签到、按日处理与隔园读。TestDailyStatusPublishedOrder 验证先创建后发布的通知排在较早发布的通知之前。管理端构建和组件测试通过。双端实现见草稿 #335。
- 新包尚未在测试站与手机联调。先确认迁移 00023 和对应 API，再用同一测试园核对两端及园方后台。平台仅核对权限边界。本记录不代表正式视觉验收。
