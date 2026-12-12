# 家长端 · 30 消息

> 设计：`docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/30-messages`
> 契约：`backend/api/api-common.md`（消息）、`backend/api/api-parent/01-home.md`
> 状态：P2 档案与设置模块；设计基线 `design-v1.0.2` / `eadbf0bd`

## 1. 页面定位

站内消息收件箱：按当前孩子与真正全局消息展示，支持全部/系统/老师筛选、分孩未读计数、全部已读与完整详情 sheet。`unknown` 消息不进入任何孩子收件箱；任务发布/回应深链 22，其他内部深链是详情关闭后的附加动作。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 31 我的「消息」 | — | nav.js 已接 |
| 出口 | 消息详情「查看相关内容」 | 服务端 `action_path` | 关闭详情后跳转；任务/相册路径带 `student_id` |
| 出口 | 空态「回到首页」 | — | `switchTab` → `pages/index/index` |
| 出口 | consent-required「去同意」 | — | `reLaunch` → `pages/auth/consent` |

## 3. 布局

- 标题「消息」+ 孩子 chip（`乐乐 · 小一班`）+ 当前作用域未读计数。
- 筛选：全部 / 系统 / 老师；本组未读 +「全部已读」。
- 消息列表：类型图标位、标题、`园所/孩子` 上下文徽标、未读点、时间、两行摘要。
- 列表按今天 / 昨天 / 更早分组；触底加载更多。
- 空态：插画 +「暂时没有新消息」+「老师和园所的消息会出现在这里」+「回到首页」。
- 详情 sheet：标题、关闭、上下文/时间、完整正文；有内部 `action_path` 时才显示「查看相关内容」。

## 4. 字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 页头 | 孩子 | 乐乐 · 小一班 | `student_id` + 孩子列表 | 已有 |
| 页头 | 未读总数 | 5 条未读 | `GET /common/messages/unread-count` `total` | 已有 |
| 筛选 | 全部/系统/老师 | 3 项 | `type` 7 类 | 已定义映射 |
| 行 | 类型图标位 | 通知/任务/系统 | `type` | 已有 |
| 行 | 上下文 | 园所/孩子 | `context` | A04 新增 |
| 行 | 时间 | 09:24 / 昨天 16:40 | `created_at` | 已有；客户端格式化 |
| 行 | 摘要 | 提醒你确认… | `title` / `content` | 已有 |
| 详情 | 完整正文 | 多行长文 | `content` | 已有 |
| 详情 | 附加动作 | 查看相关内容 | `action_path` | 已有；详情关闭后执行 |

## 5. 状态

| 状态 | 操作 | 表现 | 证据 |
|---|---|---|---|
| 默认 | 打开页面 | 当前孩子 + global 消息；分孩/全局未读分开计数 | 真实 DevTools evidence pending |
| 空态 | 当前作用域无消息 | 空态插画 + 回到首页 | 真实 DevTools evidence pending |
| 详情 | 点消息行 | 完整正文 sheet；行未读消失，计数同步 | 真实 DevTools evidence pending |
| 孩子切换 | 切换当前孩子或从带 `student_id` 深链进入 | 清空旧列表后按目标孩子重载，请求全程带目标 `student_id`；失败时回滚到原孩子并重新同步服务端当前孩子，不残留目标孩子数据 | 真实 DevTools evidence pending |
| unknown-context | 本地孩子缺失/越权，或消息上下文未知 | 不回退首孩；未知消息不渲染，越权显示明确错误 | 真实 DevTools evidence pending |
| consent-required | 首屏、加载更多、单条/全部已读或切孩任一入口返回 40301 | 页面内显示统一同意阻断态，不自动跳转，不渲染标题/摘要/正文 | 真实 DevTools evidence pending |
| mark-all-refresh-error | 全部已读接口成功但后续刷新失败 | 回滚到操作前未读状态，明确提示“已标记为已读，但刷新失败”，提供重试，不显示成功 toast | 真实 DevTools evidence pending |

## 6. 交互

| 动作 | 结果 | 目标 / 参数 |
|---|---|---|
| 点筛选 | 过滤当前已加载行；更新本组未读 | 本页 |
| 点消息行 | 打开详情并加载完整正文；成功后标已读 | `GET /common/messages/:id?student_id=...` |
| 点「查看相关内容」 | 关闭详情后校验内部路径与孩子，再跳转 | 服务端 `action_path` |
| 点「全部已读」 | 当前孩子 + global 全部标已读，计数归零；成功后刷新失败则回滚未读状态并显示重试 | `PUT /common/messages/read-all?student_id=...` |
| 关闭详情 | 关闭 sheet，回到原列表 | 本页 |
| 点孩子 chip | 打开孩子选择 sheet | 本页 |
| 空态「回到首页」 | 回 01 首页 | `switchTab` |

## 7. 业务规则

1. **当前孩子作用域**：`kindergarten_id` 只取令牌；家长端显式 `student_id` 必须属于当前家长与本园，非法/越权不回退。单孩家庭可由后端解析唯一孩子，多孩省略返回 40001。
2. **上下文**：每条消息返回 `global | child | unknown` 与权威 `kindergarten_id/student_id/context_source`。`type=system` 不代表全局；晨检消息必须按晨检记录派生为 child。旧消息无法可靠派生时保持 unknown，不进入列表、详情或未读统计。
3. **打开即已读**：打开详情或跳转前先 `PUT /common/messages/:id/read?student_id=...`；未读计数同步减少。读取详情本身不自动标记已读。
4. **全部已读**：`PUT /common/messages/read-all?student_id=...`；默认只标当前孩子与 global，可选 `scope=all|global|child` 与 `type`，绝不影响另一个孩子。写成功后先乐观更新当前页；刷新失败必须回滚到操作前状态并给出明确重试，不得假装成功。
5. **筛选映射**：设计「系统」对应 `type=system`；「老师」对应其余类型（含 notice/leave/pickup/growth/album/task）。筛选只改变当前已加载页的展示，不改变接口上下文。
6. **任务卡**：仅按服务端固定标题前缀区分状态：`新亲子任务：` 渲染 pending（待完成），`老师回应了：` 渲染 responded（已回应）；无法识别的任务消息不补默认状态。`taskId` 与 `student_id` 必须来自服务端消息，不得由前端补造。
7. **多孩子**：孩子切换后整个收件箱、未读数与已读操作都切换到目标孩子；不得混展示另一个孩子的消息。切孩或目标孩子加载失败时，回滚本地选择并重新同步原孩子，旧 scope 的迟到响应不得写回目标孩子。
8. **分页**：契约 `page_size=20`，触底加载下一页；`total` 使用接口口径并按 id 去重。
9. **空态 CTA**：「回到首页」使用 `switchTab` 回 `pages/index/index`。
10. **详情优先**：`action_path` 为空或失效时仍能阅读完整正文；内部深链不能替代详情。
11. **consent**：五个消息端点以及孩子列表/切孩入口均在 consent 门禁内；40301 在页面内显示统一阻断态，不自动跳转，不继续请求，不展示任何消息内容。
12. **global 已读对账**：global 消息的已读结果跨孩子作用域有效；旧 scope 的成功响应必须幂等更新当前孩子副本与未读数，不能被切孩丢弃，也不能重复扣减。
13. **A 页面**不出现公开/积分/星星/排行；不出现「老师已阅」。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 消息列表 | `GET /common/messages` | `student_id,type,is_read,page,page_size` → `context{kindergarten_id,current_student_id}` + `list{id,type,context,kindergarten_id,student_id,context_source,title,content,reference_id,action_path,is_read,created_at}` | A04 契约已补 |
| 消息详情 | `GET /common/messages/:id` | `student_id` → 与列表元素相同，`content` 为完整正文 | A04 契约已补 |
| 未读数 | `GET /common/messages/unread-count` | `student_id` → `total,global_unread,child_unread,by_type,global_by_type,child_by_type,context` | A04 契约已补 |
| 单条已读 | `PUT /common/messages/:id/read` | `student_id` → `id,is_read,read_at` | A04 契约已补 |
| 全部已读 | `PUT /common/messages/read-all` | `student_id` + 可选 `type/scope` → 分项 `marked_count` | A04 契约已补 |
| 发送人/头像/徽标 | 无 | — | 不新增契约字段；用 type/标题与中性类型位展示 |
| 详情正文 | `content` 单字段 | — | 完整展示，不编造多段字段 |

**已收敛缺口**：

- 发送人/头像/徽标不扩契约：使用消息类型、标题与中性类型位，不伪造老师身份或业务状态。
- 筛选映射固定为 system / 非 system 两组。
- 详情直接展示完整 `content`，不为原型多段形态新增冗余字段。
- 多孩隔离、分页、空态导航、时间格式与未读口径均按第 7 节执行。
- 真实 DevTools 截图、console/pageerror、点击与 DNA accept evidence 仍 pending，最终由 #325 验收；不得以文档或单测替代。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：默认只展示当前孩子与 global 消息，分项未读计数与接口一致。
- [ ] AC3：筛选全部/系统/老师正确过滤并更新本组未读。
- [ ] AC4：点无语义 href 的消息打开完整详情 sheet，行未读消失、总数减一。
- [ ] AC5：内部深链只在详情关闭后作为附加动作；无效深链不阻止阅读。
- [ ] AC6：全部已读后当前孩子与 global 计数归零、按钮禁用；成功后刷新失败时回滚未读状态并显示明确重试，不显示成功提示。
- [ ] AC7：空态文案完整；生产 CTA 使用 `switchTab` 回 01。
- [ ] AC8：切换孩子后列表、未读和写操作全部使用目标 `student_id`，不混展示；切孩/加载失败回滚原孩子并重新同步服务端当前孩子。
- [ ] AC9：unknown 消息不出现；缺失/越权孩子明确报错且不回退首孩。
- [ ] AC10：consent-required 在首屏、加载更多、已读写操作与切孩入口统一显示阻断态，不自动跳转，不渲染任何标题、摘要或正文。
- [ ] AC11：无公开/积分/星星/排行；无「老师已阅」。
- [ ] AC12：任务消息仅按真实标题前缀渲染 pending/responded，未知任务不显示默认状态。
- [ ] AC13：旧 scope 的 global 已读成功幂等对账当前孩子副本与未读数，不丢失、不重复扣减。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | 真实 DevTools evidence | 发布验收 | 补 390×844 六态截图、console/pageerror、真实点击与 DNA accept，并在 #325 最终验收前保持 pending |

## 11. 证据

- 自动化：`parent/tests/messages-page.test.mjs` 覆盖 default/empty/detail/child-switch/unknown-context/consent-required 与请求参数。
- 真实 DevTools evidence（pending，最终 #325 验收）：`docs/product/evidence/parent-30-messages/` 下六态截图、console/pageerror、真实点击与 DNA accept。
- 设计源：`parent-chosen/30-messages/{app.js,index.html,task-messages.js}`、`_shared/nav.js`。
- 契约：`backend/api/api-common.md`（消息）、`backend/api/api-parent/01-home.md`。
