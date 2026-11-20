# 老师端 DNA 验证批次 · 契约与 mock 数据索引

面向 `docs/design-previews/2026-11-19-teacher-dna-validation/` 的 06–23 页。接口形状以 `backend/api/` 为唯一真相源；本文件只做「页面 → 端点 / 字段 / 缺口」索引，不新增接口字段。共用数据见同目录 `mock-data.json`，完整性检查见 `check-contract-index.mjs`。

## 使用约定

- 路由均指 `teacher/src/pages/` 下的路径；原型均指本批次目录下待建的 `teacher/<编号>-<slug>/`。
- `Field:` 只列页面渲染需要的契约字段；`Gap:` 中列出的字段**不得**当作已存在字段实现。
- `mock-data.json` 的 `students` / `class` / `teacher` 是跨页规范实体，不是任一接口的原样响应；`prototype_only` 下的内容只用于原型演示。
- 金额、已读回执、到期只读等契约无法表达的状态，统一在 `Gap:` 与 `prototype_only` 中标注。
- 日期统一 `2026-11-20`（周五），班级「小一班」28 名幼儿 / 28 位家长，教师「王老师」，园所「阳光幼儿园」。

## 页面总表

| 编号 | slug | 路由 | 原型 | Wave |
| --- | --- | --- | --- | --- |
| 06 | growth-index | `pages/growth/index` | `teacher/06-growth-index/` | 1 |
| 07 | growth-detail | `pages/growth/detail?id=101` | `teacher/07-growth-detail/` | 1 |
| 08 | notice-index | `pages/notice/index` | `teacher/08-notice-index/` | 1 |
| 09 | tasks-index | `pages/tasks/index` | `teacher/09-tasks-index/` | 1 |
| 10 | tasks-detail | `pages/tasks/detail?id=301` | `teacher/10-tasks-detail/` | 1 |
| 11 | calendar-index | `pages/calendar/index` | `teacher/11-calendar-index/` | 1 |
| 12 | calendar-create | `pages/calendar/create` | `teacher/12-calendar-create/` | 1 |
| 13 | calendar-detail | `pages/calendar/detail?id=601` | `teacher/13-calendar-detail/` | 1 |
| 14 | leave-index | `pages/leave/index` | `teacher/14-leave-index/` | 2 |
| 15 | pickup-records | `pages/pickup/records` | `teacher/15-pickup-records/` | 2 |
| 16 | auth-login | `pages/auth/login` | `teacher/16-auth-login/` | 2 |
| 17 | auth-consent | `pages/auth/consent` | `teacher/17-auth-consent/` | 2 |
| 18 | class-index | `pages/class/index` | `teacher/18-class-index/` | 2 |
| 19 | album-index | `pages/album/index` | `teacher/19-album-index/` | 2 |
| 20 | messages-index | `pages/messages/index` | `teacher/20-messages-index/` | 2 |
| 21 | more-index | `pages/more/index` | `teacher/21-more-index/` | 3 |
| 22 | profile-index | `pages/profile/index` | `teacher/22-profile-index/` | 3 |
| 23 | doctor-calendar | `pages/doctor/calendar` | `teacher/23-doctor-calendar/` | 3 |

---

## 06 growth-index

- Route: `pages/growth/index`
- Prototype: `teacher/06-growth-index/`
- States: default（有记录）/ empty（当天无记录）/ loading / error / load-more
- Endpoint: `GET /teacher/growth/logs`
- Endpoint: `GET /teacher/class/list`
- Endpoint: `GET /teacher/class/info`
- Field: `logs[].id,date,content,performance_tags,media_preview[].thumb_url,media_preview[].type,likes_count,comments_count,related_students_count,pending_suggestions_count,sync_to_feed,target_type,creator.id,creator.nickname,creator.avatar,created_at`；顶层 `total`；`class/list[].class_id,class_name,title,title_label,parent_count`；`class/info.name,title,title_label`
- Gap: `GET /teacher/growth/logs` 无 `read_count` / `read_total`，02 主稿与 01 发布回执的「已读 18/28」只能作为 `prototype_only`；列表无幼儿筛选参数（生产页做本地筛选），也无 `related_students[]` 姓名，只有 `related_students_count`；`class/info` 无 `parent_count`，需用 `class/list` 的 `parent_count`；`GET /teacher/growth/logs` 顶层只有 `total`，无 `page` / `page_size`。

## 07 growth-detail

- Route: `pages/growth/detail?id=101`
- Prototype: `teacher/07-growth-detail/`
- States: default / comments-empty / comment-sending / likes-loading / deleted / error
- Endpoint: `GET /teacher/growth/logs/:id`
- Endpoint: `GET /teacher/growth/logs/:id/comments`
- Endpoint: `POST /teacher/growth/logs/:id/comments`
- Endpoint: `POST /teacher/growth/comments/:id/like`
- Endpoint: `DELETE /teacher/growth/comments/:id/like`
- Endpoint: `GET /teacher/growth/logs/:id/likes`
- Endpoint: `GET /teacher/growth/logs/:id/tagging-status`
- Endpoint: `POST /teacher/growth/logs/:id/suggestions/confirm-high`
- Endpoint: `PUT /teacher/growth/media/:id/students/:sid`
- Endpoint: `GET /teacher/class/present-students`
- Endpoint: `GET /teacher/achievements`
- Endpoint: `POST /teacher/achievements/:id/grant`
- Field: 详情 `id,date,breakfast_rating,lunch_rating,dinner_rating,nap_duration,sleep_quality,morning_mood,afternoon_mood,performance_tags,content,media[].id,file_url,thumb_url,file_type,file_name,file_size,duration,ref_desc,student_ids,student_suggestions[].student_id,name,avatar,confidence,tier,related_students[].id,name,avatar,related_students_count,likes_count,comments_count,creator,created_at`；评论 `id,user.id,user.nickname,user.avatar,user.relation,user.student_name,content,parent_id,likes_count,liked,replies[],created_at`，顶层 `total,root_total,has_more`
- Gap: 详情无家长已读回执；`GET /teacher/growth/logs/:id/likes` 只给点赞列表，不区分家长/教师；`present-students` 只返回 ids 与 total，不含姓名；成长记录的「已读」与「家长未读提醒」没有契约支撑；评论无删除/举报接口。

## 08 notice-index

- Route: `pages/notice/index`
- Prototype: `teacher/08-notice-index/`
- States: default / filter-empty / detail-sheet / read-status-sheet / remind-success / error
- Endpoint: `GET /teacher/notices`
- Endpoint: `GET /teacher/notices/:id`
- Endpoint: `GET /teacher/notices/:id/read-status`
- Endpoint: `POST /teacher/notices/:id/remind`
- Field: 列表 `id,category,category_label,title,content,class_names,need_confirm,status,status_label,read_count,total_count,read_rate,attachments_count,published_at,created_at`；详情 `read_stats.read_count,unread_count,confirmed_count,total_count,read_rate`、`attachments[].id,file_url,file_type,file_name,file_size`、`scheduled_at`、`creator`；已读名单 `user_id,parent_name,avatar,student_name,relation,is_read,read_at,is_confirmed,confirmed_at`，顶层 `total,read_count,unread_count,confirmed_count`
- Gap: 列表不含 `creator` / `confirmed_count` / `scheduled_at`，详情才返回；已读名单没有家长手机号；`POST /:id/remind` 不返回实际提醒人数；`read_rate` 是带 `%` 的字符串，排序需前端转数值；模板列表接口未纳入本页映射。

## 09 tasks-index

- Route: `pages/tasks/index`
- Prototype: `teacher/09-tasks-index/`
- States: default / empty / ended / star-jar-unconfigured / star-jar-over-goal / error
- Endpoint: `GET /teacher/tasks`
- Endpoint: `GET /teacher/class/star-jar`
- Endpoint: `PUT /teacher/class/star-jar`
- Field: `list[].id,title,description,intro,learning_link,target_student_id,frequency,start_date,end_date,status,allow_public,recognition_ritual,star_scope,star_goal,star_count,participant_count,pending_responses,pending_period,period_start,period_end,created_at`；顶层 `stats.all,stats.active,stats.ended`；星星罐 `class_id,term,term_start,term_end,goal,configured,updated_at,stars,progress,over_goal`
- Gap: 列表无目标幼儿姓名（`target_student_id` 为 0 表示全班），也无待回应家庭名单；`pending_responses` 与 `pending_period` 语义重叠，UI 只能二选一；`star_count` 可能为空，需回退 0；`PUT /teacher/class/star-jar` 只返回目标字段，改完必须重新 GET 才能拿到 `stars/progress`；任务无删除后的回收站。

## 10 tasks-detail

- Route: `pages/tasks/detail?id=301`
- Prototype: `teacher/10-tasks-detail/`
- States: default / checkins-pending / public-pending / submitted / feedback-summary / share-card / error
- Endpoint: `GET /teacher/tasks/:id`
- Endpoint: `GET /teacher/tasks/:id/stats`
- Endpoint: `GET /teacher/tasks/:id/checkins`
- Endpoint: `GET /teacher/tasks/:id/feedback-summary`
- Endpoint: `POST /teacher/tasks/:id/checkins/:checkin_id/response`
- Endpoint: `POST /teacher/tasks/:id/batch-response`
- Endpoint: `POST /teacher/tasks/:id/checkins/:checkin_id/supplement`
- Endpoint: `PUT /teacher/tasks/:id/checkins/:checkin_id/public`
- Endpoint: `GET /teacher/tasks/:id/share-card`
- Field: 任务 `id,title,description,intro,learning_link,target_student_id,frequency,start_date,end_date,allow_public,recognition_ritual,star_scope,star_goal,star_count,status,period_start,period_end,created_at`；统计 `task_id,total_students,submission_count,participant_count,responded_count,pending_count`；打卡 `id,student_id,student.id,name,avatar,date,content,media_file_id,media_url,is_public_requested,public_scope_confirmed,public_approved_at,public_revoked_at,public_status,public_visible,response_id,response,supplements[].id,checkin_id,ritual,sticker_key,content,media_url,created_at`；反馈 `feedback_coverage,child_happy_rate,ack_rate,feedback_counts.pairs,child_happy,received,thanks,notify_baseline_missing,unattributed_feedback,children[].student_id,student_name,child_happy,received,thanks`；分享卡 `task_id,page,scene,env_version,image_base64`
- Gap: 批准公开必须同时传 `approve:true` 与 `scope_confirmed:true`，只传一个会失败；`share-card` 返回 `image_base64` 而非图片 URL，小程序需写临时文件；打卡列表无家长提交时间排序参数；反馈汇总的「收到/感谢」依赖家长侧操作，教师端无法补录。

## 11 calendar-index

- Route: `pages/calendar/index`
- Prototype: `teacher/11-calendar-index/`
- States: default / empty / month-switch / scope-kindergarten-readonly / error
- Endpoint: `GET /teacher/calendar/events`
- Endpoint: `GET /teacher/calendar/dots`
- Endpoint: `GET /teacher/dicts/calendar_event_type`
- Field: 事件 `id,title,description,event_type,event_type_label,scope,status,event_date,start_time,end_time,location,is_all_day,color`；字典 `item_key,item_label,extra.color`；圆点 `dots[date][]=event_type`
- Gap: 事件无 `creator` / `editable` / `updated_at`，园级事件只能按 `scope` 判断只读；`GET /teacher/dicts/calendar_event_type` 的响应形状只在 `api-teacher/08-calendar.md` 正文提及，未作为正式契约表格记录；契约示例色 `#3B82F6` / `#10B981` 不属于 DNA 色板，原型只使用字典返回的批准色；月视图跨月请求需前端自行拼接 `start` / `end`。

## 12 calendar-create

- Route: `pages/calendar/create`
- Prototype: `teacher/12-calendar-create/`
- States: default / all-day / draft / validation-error / submitting / success
- Endpoint: `GET /teacher/dicts/calendar_event_type`
- Endpoint: `POST /teacher/calendar/events`
- Endpoint: `PUT /teacher/calendar/events/:id`
- Field: 请求 `title,description,event_type,event_date,start_time,end_time,location,is_all_day,status,notify`；创建响应 `id,created_at`；更新响应 `id`
- Gap: 无接收人预览 / 通知人数返回值，`notify` 只是布尔开关；无班级选择器（教师创建的班级事件固定本班）；无时间冲突校验；`status` 同时承担草稿/发布，创建与更新共用一套字段；无重复事件 / 周期规则。

## 13 calendar-detail

- Route: `pages/calendar/detail?id=601`
- Prototype: `teacher/13-calendar-detail/`
- States: default / draft / kindergarten-readonly / delete-confirm / deleted / error
- Endpoint: `GET /teacher/calendar/events/detail/:id`
- Endpoint: `DELETE /teacher/calendar/events/:id`
- Field: `event.id,title,description,event_type,event_type_label,scope,status,event_date,start_time,end_time,location,is_all_day,color`
- Gap: 详情无 `creator` / `editable` / `updated_at`，无法显示「谁创建、我能否编辑」；无变更摘要；无通知人数 / 通知结果；园级事件只读靠 `scope` 推断；`DELETE` 返回空对象，无撤回通知结果。

## 14 leave-index

- Route: `pages/leave/index`
- Prototype: `teacher/14-leave-index/`
- States: default / pending / approved / rejected / reject-reason / empty / error
- Endpoint: `GET /teacher/leaves`
- Endpoint: `GET /teacher/leaves/stats`
- Endpoint: `GET /teacher/leaves/:id`
- Endpoint: `PUT /teacher/leaves/:id/approve`
- Endpoint: `PUT /teacher/leaves/:id/reject`
- Field: 列表 `id,student.id,name,avatar,applicant.id,nickname,relation,reason,start_date,end_date,days,status,status_label,created_at`；统计 `pending,approved,rejected,monthly_total`；详情 `student.class_name,applicant.avatar,applicant.phone,attachments[],emergency_contact,reviewer,reviewed_at,review_remark`；审批 `remark`
- Gap: 列表不含 `reviewer` / `reviewed_at` / `review_remark`，生产页却直接读取，需改为打开详情或后端补列表字段；`reject` 的 `remark` 必填，前端必须先弹原因输入；列表无分页参数记录；无请假撤回 / 撤销审批接口。

## 15 pickup-records

- Route: `pages/pickup/records`
- Prototype: `teacher/15-pickup-records/`
- States: default / empty / abnormal / detail-sheet / notify-overdue-success / error
- Endpoint: `GET /teacher/pickup/overview`
- Endpoint: `GET /teacher/pickup/records`
- Endpoint: `GET /teacher/pickup/records/:id`
- Endpoint: `PUT /teacher/pickup/records/:id/abnormal`
- Endpoint: `POST /teacher/pickup/notify-overdue`
- Endpoint: `GET /teacher/class/info`
- Field: 概览 `date,total,arrived,picked_up,not_picked_up,not_arrived,overdue_not_picked,abnormal`；记录列表 `id,student.id,name,avatar,type,type_label,method,method_label,pickup_name,pickup_relation,operator.id,nickname,is_abnormal,recorded_at`；记录详情 `record.student.class_name,date,pickup_phone,operator.title,abnormal_reason,is_authorized_override,remark`
- Gap: 列表不含 `is_authorized_override` / `abnormal_reason` / `remark` / `pickup_phone` / `class_name`，生产页直接用列表行渲染这些字段且未调用详情；`PUT /:id/abnormal` 契约要求 `is_abnormal,abnormal_reason`，生产 API 封装只发 `{reason}`；05 既有概览口径为 total 18，与 28 人名单不一致（见 `prototype_only.pickup_baseline_05`），15 统一用 28；`notify-overdue` 不返回实际通知人数。

## 16 auth-login

- Route: `pages/auth/login`
- Prototype: `teacher/16-auth-login/`
- States: silent-login / consent-required / invite-code / network-error / retry
- Endpoint: `POST /auth/login/wechat`
- Endpoint: `POST /auth/refresh`
- Field: `token,refresh_token,expires_at,consent_required,current_policy_version,user.id,user.phone,user.nickname,user.avatar,user.gender,user.roles[].role,kindergarten_id,kindergarten_name,class_id,class_name,title`
- Gap: 登录响应 `roles[]` 无 `title_label`（`GET /common/user/profile` 才有）；`invite_code` 请求字段、`/common/user/bind-invite`、错误码 40020 / 40021 / 40002 未写入 `api-common.md`；老师端是个人号，不支持 `<web-view>`，隐私 / 协议只能复制官网链接；静默登录失败无图形验证码 / 密码兜底。

## 17 auth-consent

- Route: `pages/auth/consent`
- Prototype: `teacher/17-auth-consent/`
- States: pending / consented / recording / error-40030 / error-40301
- Endpoint: `GET /common/consent`
- Endpoint: `POST /common/consent`
- Field: `policy_version,consented,consented_at`；请求 `policy_version`；请求头 `terminal_from: teacher`；错误码 `40030,40031,40301`
- Gap: 契约不返回隐私政策正文 / 分节 / 历史版本，页面三个信息块只能静态文案；`terminal_from` 必须由客户端显式带，漏带会被拒；`POST` 成功后无服务端回执详情，只能重新 GET；未同意时业务接口统一 403 + 40301，需在拦截器统一跳转。

## 18 class-index

- Route: `pages/class/index`
- Prototype: `teacher/18-class-index/`
- States: default / students-many / student-detail / phone-hidden / pickup-summary / error
- Endpoint: `GET /teacher/class/info`
- Endpoint: `GET /teacher/class/students`
- Endpoint: `GET /teacher/class/students/:id`
- Endpoint: `GET /teacher/pickup/overview`
- Endpoint: `GET /teacher/notices`
- Field: 班级 `id,name,grade,academic_year,capacity,student_count,teachers[].id,nickname,avatar,title,title_label`；学生 `student_id,name,avatar,authorized_persons,arrive_time,pickup_status,is_overdue,pickup_deadline,last_remark,is_authorized_override`；学生详情 `student`、`parents[].name,relation,relation_label,phone`；接送概览字段同 15；通知列表字段同 08
- Gap: 契约是 `teachers[]`，生产页读 `info.teacher.teacher_name/title_label`，且契约无 `kindergarten_name`；`class/students` 无 `authorized_person_list`；家长 `phone` 仅在 `show_phone_to_teacher=true` 时返回；`class/info` 无 `parent_count`（用 `class/list`）且示例 `student_count` 为 30，mock 用 28；班级通知只取列表前 2 条，无「本班专属」过滤参数。

## 19 album-index

- Route: `pages/album/index`
- Prototype: `teacher/19-album-index/`
- States: default / empty / draft / publish-preview / unpublished / upload-progress / error
- Endpoint: `GET /teacher/albums/stats`
- Endpoint: `GET /teacher/albums`
- Endpoint: `GET /teacher/albums/:id`
- Endpoint: `POST /teacher/albums`
- Endpoint: `PUT /teacher/albums/:id`
- Endpoint: `POST /teacher/albums/:id/publish`
- Endpoint: `POST /teacher/albums/:id/unpublish`
- Endpoint: `DELETE /teacher/albums/:id`
- Endpoint: `POST /common/upload`
- Field: 统计 `total_photos,monthly_new,album_count`；列表 `id,title,category,category_label,album_date,photo_count,cover_url,cover_urls[],status,published_at,published_by`；详情 `album_students[].id,name,avatar`、`photos[].id,file_id,file_url,thumb_url,width,height,students[].id,name,avatar`、`unauthorized_photo_count`；写入 `participants`、`photos[].file_id,source_media_id,width,height,file_url,thumb_url,student_ids`
- Gap: 列表无 `unauthorized_photo_count` / 参与人数 / 创建者，发布预览必须打开详情；无 `created_at` / `updated_at`；发布接口不返回通知人数；ADR-0003 的 `allow_class_share` 由家长控制，教师端不可见也不可覆盖，发布预览只提示「含撤回同意的照片对其他家长整张隐藏」；无 `audience` 字段；上传成功后还需用返回的 `file_id` 组装相册。

## 20 messages-index

- Route: `pages/messages/index`
- Prototype: `teacher/20-messages-index/`
- States: default / unread-filter / notice / leave / system / read-all-success / empty / error
- Endpoint: `GET /teacher/messages`
- Endpoint: `PUT /teacher/messages/:id/read`
- Endpoint: `PUT /teacher/messages/read-all`
- Field: `list[].type,title,content,reference_id,extra,is_read,created_at`；顶层 `unread_count,total,page,page_size`；notice extra `category,category_label,status,status_label,read_count,total_count,read_rate`；leave extra `student_name,applicant_name,leave_dates,status,status_label`；system extra `{}`；已读请求 `type`
- Gap: 无 `action_path` / 深链，notice / leave / system 的跳转只能前端按 `type + reference_id` 硬编码；无按类型分组的未读数；`reference_id` 同时充当已读接口的 `:id`，语义混用；system 消息没有详情页；已读后列表不会自动移除，需前端本地更新。

## 21 more-index

- Route: `pages/more/index`
- Prototype: `teacher/21-more-index/`
- States: default / premium-locked / expired-readonly / doctor-role / error
- Endpoint: `GET /common/entitlements`
- Field: `modules[],expires_at`
- Gap: `GET /common/entitlements` 只返回可用模块，无法区分「未购买」与「已到期只读」，停写保读状态只能原型演示（见 `prototype_only.expired_read_only`）；无模块展示名 / 图标 / 排序 / 分组字段，只能前端硬编码；无教师设置 / 通知偏好接口；保健组入口仅 `doctor` 角色可见，但 Casbin 中普通 teacher 无 `/api/v1/doctor/*` 权限；entitlements 缓存缺失时生产代码默认放行所有模块。

## 22 profile-index

- Route: `pages/profile/index`
- Prototype: `teacher/22-profile-index/`
- States: default / no-class / logout-confirm / error
- Endpoint: `GET /teacher/home/overview`
- Endpoint: `GET /common/user/profile`
- Endpoint: `POST /auth/logout`
- Field: 概况 `class_info.id,name,title,title_label,attendance.present,attendance.leave,pending_approvals,unread_notices`；个人信息 `id,phone,nickname,avatar,gender,roles[].role,kindergarten_id,kindergarten_name,class_id,class_name,title,title_label,created_at`；登出请求 `refresh_token?`，响应 `{}`
- Gap: `GET /teacher/home/overview` 无 `student_count`，生产页却读 `overview.student_count`，还兜底 `overview.class_name`（契约无顶层 `class_name`）；登录响应 `roles[]` 无 `title_label`，需改调 `GET /common/user/profile`；无教师设置 / 通知偏好 / 隐私设置接口；无头像上传外的个人资料编辑页（`PUT /common/user/avatar` 未在本页映射）。

## 23 doctor-calendar

- Route: `pages/doctor/calendar`
- Prototype: `teacher/23-doctor-calendar/`
- States: default / empty / create / edit / delete-confirm / no-permission / error
- Endpoint: `GET /doctor/calendar/events`
- Endpoint: `POST /doctor/calendar/events`
- Endpoint: `PUT /doctor/calendar/events/:id`
- Endpoint: `DELETE /doctor/calendar/events/:id`
- Endpoint: `GET /teacher/dicts/calendar_event_type`
- Field: 事件字段同 11；创建 `title,description,event_type,event_date,start_time,end_time,location,is_all_day,status,notify`
- Gap: 页面在老师端内，但 `/doctor/*` 契约要求 `role=doctor`，普通 teacher 的 Casbin 无该组权限，入口只能对保健医角色显示；无 `/doctor/dicts/:type`，保健医账号调 `/teacher/dicts/*` 可能 403；医生端事件全部 `scope=kindergarten`，不能按班级定向；无 `creator` / 通知人数 / 发布结果；无晨检名单，日历不承担点名；默认事件类型 `checkup/notice/activity/holiday/meeting` 为前端本地常量，需与字典对齐。

---

## 汇总缺口

1. **已读回执**：成长记录无 `read_count` / `read_total`，01 发布回执与 02 feed 的「已读 x/28」均无契约支撑（06 / 07）。通知有已读统计，但列表缺 `confirmed_count`、`scheduled_at`、`creator`（08）。
2. **班级信息形状漂移**：`GET /teacher/class/info` 返回 `teachers[]` 且无 `kindergarten_name`，生产页读 `info.teacher.teacher_name/title_label/kindergarten_name`；`GET /teacher/home/overview` 无 `student_count`，生产页直接读取（18 / 22）。
3. **列表字段不足**：接送记录列表缺 `is_authorized_override` / `abnormal_reason` / `remark` / `pickup_phone`，生产页却直接用列表行渲染且不调详情（15）；请假列表缺 `reviewer` / `reviewed_at` / `review_remark`（14）；相册列表缺 `unauthorized_photo_count` / 参与者（19）。
4. **接送口径冲突**：05 既有 overview 为 total 18，28 人名单为 28；15 以 28 为准，05 不改，见 `prototype_only.pickup_baseline_05`。
5. **健康检查 / 医生日历权限**：老师端内嵌 `doctor/calendar` 与 `doctor/checkin`，但 `/doctor/*` 要求 `role=doctor`，普通 teacher 无 Casbin 权限；且无 `/doctor/dicts/*`（23）。
6. **权益到期不可表达**：`GET /common/entitlements` 只返回可用模块，无法区分「未购买」与「到期只读」，停写保读只能原型演示（21，亦影响 06 / 07 / 19）。
7. **邀请码与登录错误码**：`invite_code` 请求字段、`/common/user/bind-invite`、40020 / 40021 / 40002 未入 `api-common.md`；登录 role 无 `title_label`（16 / 22）。
8. **字典契约未正式化**：`GET /teacher/dicts/calendar_event_type` 的响应形状只在 `api-teacher/08-calendar.md` 正文提及，未作为正式表格记录；医生端无对应字典（11 / 12 / 23）。
9. **日历事件元信息**：事件无 `creator` / `editable` / `updated_at` / 变更摘要 / 通知人数，只读与可编辑只能靠 `scope` 推断（11 / 12 / 13）。
10. **通知触达结果**：`POST /teacher/notices/:id/remind`、相册发布、日历 `notify` 均不返回实际触达人数（08 / 12 / 19）。
11. **成长筛选与名单**：成长列表无幼儿筛选参数、无 `related_students[]` 姓名；`present-students` 只返回 ids（06 / 07）。
12. **评论能力**：成长评论无删除 / 举报 / 分页 cursor；`likes` 列表不区分家长与教师（07）。
13. **任务回执**：任务列表无目标幼儿姓名与待回应家庭名单；`pending_responses` 与 `pending_period` 语义重叠；`share-card` 返回 base64 而非 URL（09 / 10）。
14. **相册隐私**：ADR-0003 的 `allow_class_share` / `allow_external_share` 由家长控制，教师端不可见、不可覆盖，也无 `audience` 字段；发布预览只能提示「对其他家长整张隐藏」（19）。
15. **消息深链**：消息无 `action_path`，notice / leave / system 跳转靠 `type + reference_id` 硬编码；无按类型未读数（20）。
16. **设置类接口缺失**：无教师通知偏好、隐私设置、个人资料编辑（头像除外）接口（21 / 22）。
17. **契约示例值与 mock 差异**：`class/info` 示例 `student_count:30`、公共登录示例教师「李老师」，本批次 mock 统一为 28 与「王老师」；契约示例日历色 `#3B82F6` / `#10B981` 不属于 DNA 色板，原型只用字典返回的批准色。
18. **生产 API 封装漂移**：`markTeacherPickupAbnormal` 只发 `{reason}`，契约要求 `{is_abnormal,abnormal_reason}`；`auth.js` 发 `invite_code` 并调 `/common/user/bind-invite`，两者未入 common 契约（15 / 16）。
