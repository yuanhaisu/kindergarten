# 家长端 · 31 我的

> 设计：`docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/31-profile`
> 契约：`backend/api/api-common.md`（用户）、`backend/api/api-parent/09-student.md`（孩子）
> 状态：P2 档案与设置模块；设计基线 `design-v1.0.2` / `eadbf0bd`

## 1. 页面定位

切园后丢弃旧会话在途响应。切园资格校验拒绝时保留原园会话，网络中断后不得假定旧刷新凭证仍然有效。

「我的」tab：家长账号、当前孩子、本学期累计数据、我的服务（幼儿信息/班级信息）、设置（消息/通知/隐私/关于）、退出登录。也是 03 绑定孩子的入口。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 底部 tab「我的」 | — | tab 4 |
| 出口 | 幼儿信息 | `student_id` | → `27-student` |
| 出口 | 班级信息 | — | → `25-class` |
| 出口 | 消息 | — | → `30-messages` |
| 出口 | 消息通知 | — | → `29-settings` |
| 出口 | 隐私与协议 | — | → `29-settings` |
| 出口 | 关于养成星球 | — | 底部 sheet |
| 出口 | 切换孩子 → 添加孩子 | — | → `03-bind` |
| 出口 | 退出登录 | — | 设计无 handler |

## 3. 布局

- 状态栏 `10:20`；页头「我的」。
- 账号卡：头像「妈」+ 姓名「李静」+ `138****6721 · 妈妈` +「编辑」。
- 孩子行：头像「乐」+「乐乐」+「小一班 · 阳光幼儿园」+「切换」。
- 累计数据：接送记录 42 / 成长记录 32（两列）。
- 我的服务：幼儿信息、班级信息。
- 设置：消息、消息通知（已开启）、隐私与协议、关于养成星球。
- 退出登录 + 版本 `养成星球 · 家长端 v1.0.0`。
- 底部 tab：首页 / 成长 / 接送 / 我的。
- 选择孩子 sheet：乐乐（小一班·5 岁 2 个月）、朵朵（小二班·4 岁 6 个月）、添加孩子、绑错提示。
- 关于 sheet：品牌、版本、开发主体、联系邮箱、三份政策链接。

## 4. 字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 账号 | 姓名 | 李静 | `GET /common/user/profile` `nickname` | 已有 |
| 账号 | 手机号 | 138****6721 | `phone`（脱敏） | 已有 |
| 账号 | 关系 | 妈妈 | 无 | `[GAP]` |
| 孩子 | 姓名 | 乐乐 | `GET /parent/students` `name` | 已有 |
| 孩子 | 班级/园所 | 小一班 · 阳光幼儿园 | `class_name`；园所来自角色 | 部分 |
| 孩子 | 头像 | 乐 | `avatar` | 已有 |
| 数据 | 接送记录 | 42 | 无 | `[GAP]` |
| 数据 | 成长记录 | 32 | 无 | `[GAP]` |
| 设置 | 消息通知 | 已开启 | `GET /parent/settings` | 部分映射 |
| 关于 | 版本 | v1.0.0 | 无 | `[GAP]` |
| 关于 | 开发主体/邮箱 | 湘潭市… / contact@… | 静态 | 设计 |

## 5. 状态

| 状态 | 深链 | 表现 | 证据 |
|---|---|---|---|
| 默认 | `index.html` | 账号/孩子/两列数据/服务/设置/退出 | `evidence/parent-31-profile/default.json` |
| 切换孩子 | `?state=switch` | 选择孩子 sheet：乐乐/朵朵/添加孩子 | `switch.json` |
| 关于 | `?state=about` | 关于 sheet：品牌/版本/主体/邮箱/政策 | `about.json` |

## 6. 交互

| 动作 | 结果 | 目标 / 参数 |
|---|---|---|
| 点「切换」 | 打开选择孩子 sheet | 本页 |
| 选孩子 | 更新当前孩子与数据；关闭 sheet | `PUT /parent/home/switch-student` |
| 点「添加孩子」 | 进绑定孩子 | `03-bind` |
| 点服务行 | 进 27 / 25 | nav.js |
| 点设置行 | 进 30 / 29 / 29 | nav.js |
| 点「关于」 | 打开关于 sheet | 本页 |
| 点 tab | 切 tab | 01 / 11 / 17 / 31 |
| 点编辑/退出登录 | 设计无 handler | 缺陷 |

## 7. 业务规则

1. **当前孩子**：`GET /parent/students` 用 `is_current` 标识；切换时调用 `PUT /parent/home/switch-student`（`student_id` → `current_student`），设计只在本地改统计，生产必须落服务端并刷新当前孩子上下文。
2. **累计数据**：设计「接送记录 42 / 成长记录 32」是学期累计；契约无对应统计字段。
3. **服务入口**：幼儿信息 → 27，班级信息 → 25；两页都按当前孩子取数。
4. **设置入口**：消息 → 30，消息通知/隐私与协议 → 29；关于是本页 sheet，不跳 29。
5. **添加孩子**：→ 03；03 仅对已有家长角色的账号可用，待绑定账号先走手机号绑定。
6. **v1 边界**：不展示积分、成长报告、反馈入口；数据卡只有接送/成长两列（`statPoints` 代码残留但无 DOM）。
7. **退出登录**：设计按钮无 handler；生产需 `POST /auth/logout` 并清 token 回 02。
8. **编辑账号**：设计「编辑」是 `href="#"` 死控件；生产可用 `PUT /common/user/profile`（昵称/头像），但设计未给表单。
9. **A 页面**不出现公开/积分/星星/排行；不出现「老师已阅」。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 当前用户 | `GET /common/user/profile` | `nickname,phone,avatar,roles[]` | 已有 |
| 孩子列表 | `GET /parent/students` | `id,name,avatar,class_name,relation,is_current` | 已有 |
| 切换当前孩子 | `PUT /parent/home/switch-student` | `student_id` → `current_student` | 已有 |
| 累计数据 | 无 | — | `[GAP]` |
| 设置摘要 | `GET /parent/settings` | — | 部分 |
| 退出登录 | `POST /auth/logout` | — | 已有（UI 未接） |
| 编辑资料 | `PUT /common/user/profile` | `nickname,avatar` | 已有（UI 未接） |

**缺口**：

- `[GAP]` **关系「妈妈」**：用户 profile 无 relation；需从孩子-家长关系带入或补字段。
- `[TBC]` **切换后刷新范围**：切换当前孩子后，01/25/30/27 等页面需按新孩子重新拉取；设计只改本页数据，刷新范围与缓存策略未定义。
- `[GAP]` **累计数据**：接送 42 / 成长 32 无契约字段；`01-home.today_summary` 只有 `new_growth_count`，不是学期累计。
- `[GAP]` **设置摘要「已开启」**：需读 `GET /parent/settings` 并做 2→6 键映射（同 29）。
- `[GAP]` **版本号**：无版本接口；关于 sheet 与页脚版本需构建期注入。
- `[TBC]` **编辑账号**：设计「编辑」是死控件；若不实现应移除。
- `[TBC]` **退出登录**：设计按钮无 handler；生产需接 `POST /auth/logout`。
- `[TBC]` **园所名**：孩子行「阳光幼儿园」来自登录角色或学生列表，需确认字段来源。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：账号卡、孩子行、两列累计数据、服务/设置分组、退出与版本完整。
- [ ] AC3：点「切换」打开选择孩子 sheet；选朵朵更新当前孩子与数据（设计本地）。
- [ ] AC4：「添加孩子」→ 03；幼儿信息→27；班级信息→25；消息→30；通知/隐私→29。
- [ ] AC5：「关于」打开 sheet，含版本、主体、邮箱与三份政策链接。
- [ ] AC6：tab 四项可切换；v1 不出现积分/成长报告/反馈入口。
- [ ] AC7：无公开/积分/星星/排行；无「老师已阅」。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | 切换后刷新 | 多孩链路 | 定义需刷新的页面与缓存失效 |
| Q2 | 累计数据 | 信息完整 | 补统计字段或去掉 |
| Q3 | 关系标签 | 账号卡 | 补字段或改文案 |
| Q4 | 编辑账号 | 死控件 | 补表单或移除 |
| Q5 | 退出登录 | 死控件 | 接 logout |
| Q6 | 版本来源 | 关于 | 构建期注入 |

## 11. 证据

- DOM/状态：`docs/product/evidence/parent-31-profile/{default,switch,about}.json`
- 截图：同目录 `*.png`
- 源码：`parent-chosen/31-profile/{app.js,index.html}`、`_shared/nav.js`
- 契约：`backend/api/api-common.md`、`backend/api/api-parent/09-student.md`、`backend/api/api-parent/11-settings.md`
