# 测试用例目录

> 测试用例 ID 体系: `TC-{MODULE}-{NNNN}`
> 状态: 🔲 未实现 | 🚧 进行中 | ✅ 已通过 | ❌ 失败 | ⛔ 已退役（用例随功能删除）
> 优先级: P0 (必须) | P1 (应该) | P2 (可以)

## 模块缩写

| 缩写 | 模块 | 缩写 | 模块 |
|------|------|------|------|
| ATH | 认证 | ADT | 审核 |
| CLS | 班级 | ADM | 管理员 |
| STD | 学生 | ROL | 角色 |
| TCH | 教师 | SET | 设置 |
| PRN | 家长 | LOG | 日志 |
| ATT | 出勤 | EXP | 导出 |
| LEV | 请假 | DCT | 字典 |
| PKU | 接送 | CAL | 日历 |
| GRW | 成长 | DASH | 看板 |
| TSK | 任务 | COM | 通用 |
| PNT | 积分 | NTC | 通知 |
| ACH | 成就 | ANN | 公告 |
| PERM | 权限强制 | TBL | 课表 |
| ALB | 班级相册 | DES | 设计验收 |
| DIE | 膳食管理 | | |
| DEP | 部署发布 | OPS | 运行运维 |

---

## 认证 (ATH)

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-ATH-001 | 密码登录-成功 | P0 | Unit | 🔲 |
| TC-ATH-002 | 密码登录-用户不存在 | P0 | Unit | 🔲 |
| TC-ATH-003 | 密码登录-密码错误 | P0 | Unit | 🔲 |
| TC-ATH-004 | 密码登录-非管理员 | P0 | Unit | 🔲 |
| TC-ATH-005 | Token 刷新 | P0 | Unit | 🔲 |
| TC-ATH-006 | 手机号脱敏 | P1 | Unit | ✅ |
| TC-NEW-ATH-0001 | 微信登录-老师端首次建号 | P0 | Unit / E2E | 🚧 |
| TC-NEW-ATH-0002 | 微信登录-老师端再次登录命中本端 | P0 | Unit / E2E | 🚧 |
| TC-NEW-ATH-0003 | 微信登录-家长端首次建号 | P0 | Unit / E2E | 🚧 |
| TC-NEW-ATH-0004 | 微信登录-换端登录不命中另一端 | P0 | Unit / E2E | 🚧 |
| TC-NEW-ATH-0005 | 微信登录-该端凭据未配置显式报错 | P0 | Unit | ✅ |
| TC-NEW-ATH-0006 | 微信登录-换取会话被拒透传 errcode | P0 | Unit | ✅ |
| TC-NEW-ATH-0007 | 微信登录-邀请码绑定预创建教师 | P0 | Unit / E2E | 🚧 |
| TC-NEW-ATH-0008 | 微信登录-邀请码无效或已使用 | P0 | Unit / E2E | 🚧 |
| TC-NEW-ATH-0009 | 跨端关联-两端均有 unionid | P1 | Unit | ⛔ 已退役（#173） |
| TC-NEW-ATH-0010 | 跨端关联-两端 unionid 不同判非同人 | P1 | Unit | ⛔ 已退役（#173） |
| TC-NEW-ATH-0011 | 跨端关联-无 unionid 按手机号兜底 | P1 | Unit | ⛔ 已退役（#173） |
| TC-NEW-ATH-0012 | 跨端关联-无 unionid 且手机号不符不关联 | P1 | Unit | ⛔ 已退役（#173） |
| TC-NEW-ATH-0013 | 登录契约-响应结构保持稳定 | P0 | Contract | ✅ |
| TC-NEW-ATH-0014 | 跨端关联-关联不修改账号归属 | P0 | Unit | ⛔ 已退役（#173） |

## 班级 (CLS)

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-CLS-001 | 创建班级-成功 | P0 | Unit | ✅ |
| TC-CLS-002 | 创建班级-未绑定园所 | P0 | Unit | ✅ |
| TC-CLS-003 | 创建班级-无效年级 | P0 | Unit | ✅ |
| TC-CLS-004 | 创建班级-指定教师成功 | P0 | Unit | ✅ |
| TC-CLS-005 | 创建班级-重复教师 | P0 | Unit | ✅ |
| TC-CLS-006 | 创建班级-教师不存在 | P0 | Unit | ✅ |
| TC-CLS-007 | 删除班级-空班级成功 | P0 | Unit | ✅ |
| TC-CLS-008 | 删除班级-有学生拒绝 | P0 | Unit | ✅ |
| TC-CLS-009 | 班级列表-分页 | P0 | Unit | ✅ |
| TC-CLS-010 | 年级校验 | P1 | Unit | ✅ |
| TC-CLS-011 | 教师职称解析 | P1 | Unit | ✅ |
| TC-CLS-012 | 教师职称标签 | P1 | Unit | ✅ |

### 班级家长人数（teacher-class-parent-count）

> 端点 `GET /teacher/class/list` 的 `parent_count`。测试：`server/internal/service/teacher_class_parent_count_test.go`。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-CLS-0001 | 班级列表-多班家长人数一次读取各自正确 | P0 | Unit | ✅ |
| TC-NEW-CLS-0002 | 班级列表-同一家长两个孩子同班只计 1 | P0 | Unit | ✅ |
| TC-NEW-CLS-0003 | 班级列表-无在读学生返回 0 而非 null | P0 | Unit | ✅ |
| TC-NEW-CLS-0004 | 班级列表-非在读/软删学生与软删绑定不计入 | P0 | Unit | ✅ |
| TC-NEW-CLS-0005 | 班级列表-同班互不串数且跨园所隔离 | P0 | Unit | ✅ |

## 接送 (PKU)

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-PKU-001 | 接送概览-正常日期 | P0 | Unit / E2E R8 | 🔲 |
| TC-PKU-002 | 接送概览-无效日期 | P0 | Unit | 🔲 |
| TC-PKU-003 | 扫码接送-有效二维码 | P0 | Unit / E2E R9 | 🔲 |
| TC-PKU-004 | 手动接送-登记成功 | P0 | Unit | 🔲 |
| TC-PKU-005 | 手动接送-重复登记 | P0 | Unit | 🔲 |
| TC-PKU-006 | 异常标记 | P0 | Unit | 🔲 |
| TC-PKU-007 | 授权人审核-通过 | P0 | Unit / E2E | 🔲 |
| TC-PKU-008 | 授权人审核-拒绝 | P0 | Unit | 🔲 |

### 接送托管证据（pickup-custody-evidence）

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-PKU-001 | 家长指定今日接走人-指定成功 | P0 | Unit / E2E | ✅ |
| TC-NEW-PKU-002 | 指定未审核通过者被拒 | P0 | Unit | ✅ |
| TC-NEW-PKU-003 | 指定已撤销或已过期者被拒 | P0 | Unit | ✅ |
| TC-NEW-PKU-004 | 重复指定覆盖旧值 | P0 | Unit | ✅ |
| TC-NEW-PKU-005 | 已接走终态后拒绝指定，并与并发接走串行化 | P0 | Unit | ✅ |
| TC-NEW-PKU-006 | 取码与并发换指定串行化，不残留旧接走人凭证 | P0 | Unit | ✅ |
| TC-NEW-PKU-007 | 并发撤销授权后指定被拒，不写入失效指定 | P0 | Unit | ✅ |
| TC-NEW-PKU-008 | 扫码等待锁期间旧码作废后锁内重读拒绝 | P0 | Unit | ✅ |
| TC-NEW-PKU-009 | 手动接走作废 active 码，返园后不复活旧码 | P0 | Unit | ✅ |
| TC-NEW-PKU-010 | 凭证携带接走人可读信息 | P0 | Unit / E2E | ✅ |
| TC-NEW-PKU-011 | 生成时校验接走人资格 | P0 | Unit | ✅ |
| TC-NEW-PKU-012 | 凭证不泄露可枚举学生标识 | P0 | Unit | ✅ |
| TC-NEW-PKU-013 | 凭证当日过期 | P0 | Unit | ✅ |
| TC-NEW-PKU-014 | 凭证一次有效 | P0 | Unit | ✅ |
| TC-NEW-PKU-020 | 扫码成功并归因到接走人 | P0 | Unit / E2E | ✅ |
| TC-NEW-PKU-021 | 接走人授权在凭证生成后被撤销 | P0 | Unit | ✅ |
| TC-NEW-PKU-022 | 凭证已失效被拒 | P0 | Unit | ✅ |
| TC-NEW-PKU-023 | 接走事务复用连接，单连接池不自死锁 | P0 | Unit | ✅ |
| TC-NEW-PKU-024 | 取码与并发撤销授权串行化，不发 active 无效码 | P0 | Unit | ✅ |
| TC-NEW-PKU-025 | 已加载页 overview 刷新失败显示整页重试 | P1 | Unit | ✅ |
| TC-NEW-PKU-026 | 指定面板旧代际请求结束 loading 并可重试 | P1 | Unit | ✅ |
| TC-NEW-PKU-027 | 正常送入空关系不展示“其他” | P1 | Unit | ✅ |
| TC-NEW-PKU-028 | 多孩家庭有效当前孩子复核后正常返回 | P0 | Unit | ✅ |
| TC-NEW-PKU-029 | 并发硬删旧指定后原子 upsert 不丢行 | P0 | Unit | ✅ |
| TC-NEW-PKU-033 | 指定锁等待后按当前时间校验授权与业务日期 | P0 | Unit | ✅ |
| TC-NEW-PKU-034 | overview 错误态关闭旧指定面板避免遮挡 | P1 | Unit | ✅ |
| TC-NEW-PKU-035 | 接走锁等待后按当前时间拒绝过期授权/凭证 | P0 | Unit | ✅ |
| TC-NEW-PKU-036 | 取码锁等待后按当前时间校验授权与凭证到期 | P0 | Unit | ✅ |
| TC-NEW-PKU-037 | 同孩刷新旧指定快照不得覆盖新更换 | P1 | Unit | ✅ |
| TC-NEW-PKU-038 | 扫码拒绝升级前遗留的旧指定人 active 码 | P0 | Unit | ✅ |
| TC-NEW-PKU-039 | 指定行锁等待后重验授权与业务日期 | P0 | Unit | ✅ |
| TC-NEW-PKU-044 | 扫码指定行锁等待后重验授权/凭证与业务日 | P0 | Unit | ✅ |
| TC-NEW-PKU-045 | 指定提交期间刷新后重拉最新接走人 | P1 | Unit | ✅ |
| TC-NEW-PKU-046 | 已接走刷新失败显示重试而非旧终态 | P1 | Unit | ✅ |
| TC-NEW-PKU-047 | 管理页并行严格 403 清空旧孩数据 | P0 | Unit | ✅ |
| TC-NEW-PKU-048 | 管理页今日未知状态显示错误与重试 | P1 | Unit | ✅ |
| TC-NEW-PKU-049 | 指定预检 403/未知态进入错误重试 | P0 | Unit | ✅ |
| TC-NEW-PKU-054 | designate 409 后显示已接走终态并隐藏 CTA | P0 | Unit | ✅ |
| TC-NEW-PKU-055 | 指定 upsert 复活软删 designation 行 | P0 | Unit | ✅ |
| TC-NEW-PKU-056 | 旧 today 响应不得覆盖指定预检终态 | P1 | Unit | ✅ |
| TC-NEW-PKU-057 | designate 授权失效 40300 保留名单并显示失效 | P1 | Unit | ✅ |
| TC-NEW-PKU-058 | 旧孩子指定错误不得清空新孩子数据 | P1 | Unit | ✅ |
| TC-NEW-PKU-059 | 管理页写操作 403 复核访问并清理失效孩子 | P0 | Unit | ✅ |
| TC-NEW-PKU-064 | 今日页指定 403 清理旧孩数据 | P0 | Unit | ✅ |
| TC-NEW-PKU-065 | 今日页 designate 409 进入已接走终态 | P0 | Unit | ✅ |
| TC-NEW-PKU-066 | clearStudentData 取消在途刷新避免骨架遮挡 | P1 | Unit | ✅ |
| TC-NEW-PKU-043 | 返园后不复用早于手动接走的遗留 active 码 | P0 | Unit | ✅ |
| TC-NEW-PKU-030 | 手动登记-从授权人列表选人 | P0 | Unit | ✅ |
| TC-NEW-PKU-031 | 手动登记-标记为非授权或临时接送 | P0 | Unit | ✅ |
| TC-NEW-PKU-032 | 例外不阻断登记 | P0 | Unit | ✅ |
| TC-NEW-PKU-040 | 同日多次往返可登记 | P0 | Unit | ✅ |
| TC-NEW-PKU-041 | 连续同向被拒 | P0 | Unit | ✅ |
| TC-NEW-PKU-042 | 状态以最后一次转移为准 | P0 | Unit | ✅ |
| TC-NEW-PKU-050 | 首次接走理由可选 | P0 | Unit | ✅ |
| TC-NEW-PKU-051 | 重复接走缺理由被拒 | P0 | Unit | ✅ |
| TC-NEW-PKU-052 | 重复接走带理由成功 | P0 | Unit | ✅ |
| TC-NEW-PKU-053 | 重复送入不强制理由 | P0 | Unit | ✅ |
| TC-NEW-PKU-060 | 提前接走缺理由被拒 | P0 | Unit | ✅ |
| TC-NEW-PKU-061 | 提前接走带理由成功 | P0 | Unit | ✅ |
| TC-NEW-PKU-062 | 放学后接走不要求理由 | P0 | Unit | ✅ |
| TC-NEW-PKU-063 | 放学时刻按班级配置 | P0 | Unit | ✅ |
| TC-NEW-PKU-070 | 送入不记录送托人 | P0 | Unit | ✅ |
| TC-NEW-PKU-071 | 送入不要求理由 | P0 | Unit | ✅ |
| TC-NEW-PKU-072 | 今日页指定抽屉严格 403 清空旧孩数据并关闭面板 | P0 | Unit | ✅ |
| TC-NEW-PKU-073 | 今日页今日状态/指定独立重试忽略迟到旧响应 | P1 | Unit | ✅ |
| TC-NEW-PKU-074 | 手动/扫码登记拒绝未知接送 type | P0 | Unit | ✅ |
| TC-NEW-PKU-075 | designate 数据库异常映射 50000 而非 42200 | P1 | Unit | ✅ |
| TC-NEW-PKU-076 | 班级放学时刻查询错误显式上抛 | P1 | Unit | ✅ |
| TC-NEW-PKU-077 | 未知历史 direction 不得按在园继续取码/指定 | P0 | Unit | ✅ |
| TC-NEW-PKU-078 | 扫码显式送入被拒且不作废凭证 | P0 | Unit | ✅ |
| TC-NEW-PKU-079 | overview 在途切孩不得写回旧孩子 | P0 | Unit | ✅ |
| TC-NEW-PKU-080 | 老师手动标记异常 | P0 | Unit | ✅ |
| TC-NEW-PKU-081 | 老师手动取消异常 | P0 | Unit | ✅ |
| TC-NEW-PKU-082 | 系统不自动置异常 | P0 | Unit | ✅ |
| TC-NEW-PKU-083 | 管理页未知 state 不得借 designated 兼容字段放行 | P0 | Unit | ✅ |
| TC-NEW-PKU-084 | 接送码刷新失败清空旧 active 码并进入错误态 | P0 | Unit | ✅ |
| TC-NEW-PKU-085 | 并发删除授权人后编辑返回 404 | P1 | Unit | ✅ |
| TC-NEW-PKU-086 | 日末发码窗口关闭不得签发已过期 active 码 | P0 | Unit | ✅ |
| TC-NEW-PKU-087 | 管理页同孩刷新指定态期间隐藏指定 CTA | P1 | Unit | ✅ |
| TC-NEW-PKU-088 | 二维码在途刷新返回前 onShow 不得覆盖新状态 | P0 | Unit | ✅ |
| TC-NEW-PKU-089 | 教师侧未知历史 direction 不得按在园统计或继续写入 | P0 | Unit | ✅ |
| TC-NEW-PKU-200 | 指定事务跨午夜重试新业务日 | P0 | Unit | ✅ |
| TC-NEW-PKU-201 | 取码事务跨午夜重试新业务日 | P0 | Unit | ✅ |
| TC-NEW-PKU-202 | 扫码接走跨午夜重试新业务日 | P0 | Unit | ✅ |
| TC-NEW-PKU-203 | 删除授权人跨午夜按锁内业务日级联 | P0 | Unit | ✅ |
| TC-NEW-PKU-204 | active 指定缺少人员或姓名时 fail-closed | P0 | Unit | ✅ |
| TC-NEW-PKU-205 | 教师接送统计学生查询失败不得返回假成功 | P1 | Unit | ✅ |
| TC-NEW-PKU-206 | 切孩 overview 在途时清空旧孩子抬头 | P1 | Unit | ✅ |
| TC-NEW-PKU-207 | designate 409 后不保留矛盾 timeline | P1 | Unit | ✅ |
| TC-NEW-PKU-208 | 二维码页卸载失效在途刷新 | P1 | Unit | ✅ |
| TC-NEW-PKU-209 | 管理页切孩加载期间显示骨架而非空态 | P1 | Unit | ✅ |
| TC-NEW-PKU-210 | 今日页分区 403 清错停止原生下拉刷新 | P1 | Unit | ✅ |
| TC-NEW-PKU-211 | 并发编辑授权人响应返回锁内最新审核状态 | P1 | Unit | ✅ |
| TC-NEW-PKU-212 | 成长请求切孩或代际变化不得导航旧孩子记录/弹旧错误 | P1 | Unit | ✅ |
| TC-NEW-PKU-213 | 扫码 expire_at 等于当前时刻按已过期拒绝 | P0 | Unit | ✅ |
| TC-NEW-PKU-214 | 并发实质编辑已审核通过后旧值回写仍重新触发审核 | P0 | Unit | ✅ |
| TC-NEW-PKU-215 | 教师名单到园时间/授权人 Raw 查询失败必须上抛 | P1 | Unit | ✅ |
| TC-NEW-PKU-216 | 管理员/教师审核按内容 CAS：同毫秒/大小写变化不得批准新快照，NULL 可选字段可审核 | P0 | Unit | ✅ |
| TC-NEW-PKU-217 | 空更新编辑返回最新审核状态 | P1 | Unit | ✅ |
| TC-NEW-PKU-218 | 指定成功同步服务端最新姓名到横幅与名单卡片 | P1 | Unit | ✅ |
| TC-NEW-PKU-219 | 教师审核 CAS 冲突返回 PICKUP_AUTH_NOT_PENDING/40040 | P1 | Unit | ✅ |
| TC-NEW-PKU-220 | 正常送入空接送人使用中性色不标危险异常 | P1 | Unit | ✅ |
| TC-NEW-PKU-221 | 老师扫码 verify 只创建待确认核验，不落接送记录或作废二维码 | P0 | Unit / DB | ✅ |
| TC-NEW-PKU-222 | confirm 原子创建接走记录、作废二维码并关闭核验 | P0 | Unit / DB | ✅ |
| TC-NEW-PKU-223 | 同一 verification_id 重复 confirm 返回同一 record_id | P0 | Unit / DB | ✅ |
| TC-NEW-PKU-224 | cancel 释放待确认占位且拒绝 confirm，可重新 verify | P0 | Unit / DB | ✅ |
| TC-NEW-PKU-225 | 待确认核验过期拒绝 confirm，二维码可重新核验 | P0 | Unit / DB | ✅ |
| TC-NEW-PKU-226 | 未授权核验不返回接送人姓名、关系、手机号或头像 | P0 | Unit / DB | ✅ |
| TC-NEW-PKU-227 | confirm 锁内重验授权，撤销后不落记录或作废二维码 | P0 | Unit / DB | ✅ |
| TC-NEW-PKU-228 | 提前或重复接走理由必填，缺理由保留待确认核验 | P0 | Unit / DB | ✅ |
| TC-NEW-PKU-229 | 并发 confirm 只创建一条接走记录 | P0 | Unit / DB | ✅ |
| TC-NEW-PKU-230 | 旧客户端 /scan 保持扫码立即登记语义 | P0 | Unit / DB | ✅ |
| TC-NEW-PKU-231 | 跨园所 confirm/cancel 核验返回 not found | P0 | Unit / DB | ✅ |
| TC-NEW-PKU-232 | confirm 写记录失败时事务回滚核验、二维码与记录 | P0 | Unit / DB | ✅ |
| TC-NEW-PKU-233 | 老师端 scan/verified/confirmed/unauthorized/error/next 连续核验 | P0 | Unit / MP | ✅ |
| TC-NEW-PKU-234 | 未授权联系只提供明确人工路径，不伪造接口或拨号 | P0 | Unit / MP | ✅ |
| TC-NEW-PKU-235 | 重复 verify 重放同一待确认核验，其他老师核验返回冲突 | P0 | Unit / DB | ✅ |
| TC-NEW-PKU-236 | confirm 重验今日指定人，换指定后不落记录 | P0 | Unit / DB | ✅ |
| TC-NEW-PKU-237 | 并发 verify / confirm 按学生锁串行化，不死锁 | P0 | Unit / DB | ✅ |
| TC-NEW-PKU-238 | 19 接送管理 DNA B tabs/default/empty/detail 与历史可达 | P1 | Unit | ✅ `parent/tests/pickup-authorized-page.test.mjs`；runtime pending #325 |
| TC-NEW-PKU-239 | 19 详情按已通过/待审核/已拒绝/已撤销展示操作并携带 id 编辑 | P0 | Unit | ✅ `parent/tests/pickup-authorized-page.test.mjs` |
| TC-NEW-PKU-240 | 19 删除使用 DNA B 底部确认 sheet，携带 student_id，成功刷新且 403 清空数据并关闭详情 | P0 | Unit / SEC | ✅ `parent/tests/pickup-authorized-page.test.mjs` |
| TC-NEW-PKU-241 | 20 添加授权人 DNA B default/validation/error/submitting | P1 | Unit | ✅ `parent/tests/pickup-authorized-create-page.test.mjs`；runtime pending #325 |
| TC-NEW-PKU-242 | 20 编辑保留脱敏手机号提示，不把掩码写回并按实质变更重审 | P0 | Unit / SEC | ✅ `parent/tests/pickup-authorized-create-page.test.mjs` |
| TC-NEW-PKU-243 | 20 提交失败保留表单可重试，上下文失败可重试 | P1 | Unit | ✅ `parent/tests/pickup-authorized-create-page.test.mjs` |
| TC-NEW-PKU-090 | 老师看到本班滞留名单 | P0 | Unit | ✅ |
| TC-NEW-PKU-091 | 管理员看到全园滞留名单 | P0 | Unit | ✅ |
| TC-NEW-PKU-100 | 一键通知成功投递 | P0 | Unit | ✅ |
| TC-NEW-PKU-101 | 通知留痕可查 | P0 | Unit | ✅ |
| TC-NEW-PKU-110 | 超时未接被计数 | P0 | Unit | ✅ |
| TC-NEW-PKU-111 | 随后被接走不重复计数 | P0 | Unit | ✅ |
| TC-NEW-PKU-120 | 开启通知时推送家长 | P0 | Unit | ✅ |
| TC-NEW-PKU-121 | 关闭通知时不推送 | P0 | Unit | ✅ |
| TC-NEW-PKU-122 | 授权例外的接走也按配置通知 | P0 | Unit | ✅ |
| TC-NEW-PKU-130 | 授权人 valid=1 仅返回有效未过期 | P0 | Unit | ✅ |
| TC-NEW-PKU-131 | 创建授权人支持 expire_at/avatar 且固定待审核 | P0 | Unit | ✅ |
| TC-NEW-PKU-132 | 编辑实质字段重置审核，仅开关不重置 | P0 | Unit | ✅ |
| TC-NEW-PKU-133 | 编辑 expire_at 失效清今日指定并作废凭证 | P0 | Unit | ✅ |
| TC-NEW-PKU-134 | 删除授权人级联硬删当日指定并作废凭证 | P0 | Unit | ✅ |
| TC-NEW-PKU-135 | 未指定接走人返回 not_designated 不发码 | P0 | Unit | ✅ |
| TC-NEW-PKU-136 | 当日已核验返回 verified 不再发码 | P0 | Unit | ✅ |
| TC-NEW-PKU-137 | 同一接走人刷新复用同一张码 | P1 | Unit | ✅ |
| TC-NEW-PKU-140 | 今日接送-未入园 | P0 | Unit | ✅ |
| TC-NEW-PKU-141 | 今日接送-在园中 | P0 | Unit | ✅ |
| TC-NEW-PKU-142 | 今日接送-已接走与在园时长 | P0 | Unit | ✅ |
| TC-NEW-PKU-143 | 今日接送-多次进出锚定首末 | P1 | Unit | ✅ |
| TC-NEW-PKU-144 | 今日接送-脏数据不算在园时长 | P1 | Unit | ✅ |
| TC-NEW-PKU-145 | 放学时刻为空/非法回退 16:00 | P0 | Unit | ✅ |
| TC-NEW-PKU-150 | 多孩子接送严格 student_id 不回退 | P0 | Unit | ✅ |
| TC-NEW-PKU-151 | 创建授权人拒绝无效手机号段且不落库 | P1 | DB | 🚧 已实现；CI `authharness` job 的 pickup authorization DB step 已 fail-closed 执行；本地 pending（未连隔离测试库） |
| TC-NEW-PKU-152 | 编辑授权人拒绝无效手机号且保留原值 | P1 | DB | 🚧 已实现；CI `authharness` job 的 pickup authorization DB step 已 fail-closed 执行；本地 pending（未连隔离测试库） |
| TC-NEW-PKU-153 | 20 页严格解析当前孩子，失效时不显示首孩姓名 | P1 | UI | ✅ `parent/tests/pickup-authorized-create-page.test.mjs` |
| TC-NEW-PKU-154 | 关闭允许接走提示“暂时不能接走”且其他 allow_* 权限独立展示（含看状态） | P2 | UI | ✅ `parent/tests/pickup-authorized-page.test.mjs`；`parent/tests/pickup-authorized-create-page.test.mjs` |
| TC-NEW-PKU-155 | 20 页说明出示接送码与老师扫码核验 | P2 | UI | ✅ `parent/tests/pickup-authorized-create-page.test.mjs` |
| TC-NEW-PKU-156 | 19 页空态/错误态主操作命中区至少 44px | P1 | UI | ✅ `parent/tests/pickup-authorized-page.test.mjs` |
| TC-NEW-PKU-157 | 19 页单页栈返回失败使用 switchTab 回接送 tab | P1 | UI | ✅ `parent/tests/pickup-authorized-page.test.mjs` |
| TC-NEW-PKU-158 | 19 页历史 tab 全局加载/错误回到 people 并显示状态 | P1 | UI | ✅ `parent/tests/pickup-authorized-page.test.mjs` |
| TC-NEW-PKU-162 | 关闭允许接走清空今日指定并作废凭证 | P0 | DB | 🚧 已实现；CI `authharness` job 的 pickup authorization DB step 已 fail-closed 执行；本地 pending（未连隔离测试库） |
| TC-NEW-PKU-163 | 关闭允许接走后教师扫码拒绝且不落接送记录 | P0 | DB | 🚧 已实现；CI `authharness` job 的 pickup authorization DB step 已 fail-closed 执行；本地 pending（未连隔离测试库） |
| TC-NEW-PKU-164 | valid=1 排除 allow_pickup=false 的授权人 | P1 | DB | 🚧 已实现；CI `authharness` job 的 pickup authorization DB step 已 fail-closed 执行；本地 pending（未连隔离测试库） |
| TC-NEW-PKU-244 | 教师选人列表排除 allow_pickup=false 的授权人 | P1 | DB | 🚧 已实现；CI `authharness` job 的 pickup authorization DB step 已 fail-closed 执行；本地 pending（未连隔离测试库） |
| TC-NEW-PKU-160 | 老师端授权人手机号脱敏 | P0 | Unit | ✅ |
| TC-NEW-PKU-161 | 老师端选人列表 SQL 过滤过期授权人 | P0 | Unit | ✅ |
| TC-NEW-PKU-170 | 家长端接送纯逻辑-状态/有效期/提交载荷 | P0 | Unit | ✅ |

## 日历 (CAL)

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-CAL-001 | 日历事件-创建成功 | P0 | Unit | 🔲 |
| TC-CAL-002 | 日历事件-标题为空 | P0 | Unit | 🔲 |
| TC-CAL-003 | 日历事件-日期为空 | P0 | Unit | 🔲 |
| TC-CAL-004 | 日历事件-日期范围查询 | P0 | Unit | 🔲 |
| TC-CAL-005 | 日历事件-单条详情 | P1 | Unit | 🔲 |
| TC-CAL-006 | 日历事件-更新 | P1 | Unit | 🔲 |
| TC-CAL-007 | 日历事件-删除 | P1 | Unit | 🔲 |
| TC-CAL-008 | 日历标记点-按天聚合 | P1 | Unit | 🔲 |

> 本组用例对应 `openspec/changes/align-class-calendar/specs/class-calendar/spec.md` 的 18 个 Scenario；
> 单测见 `server/internal/service/calendar_semantics_test.go` / `dict_calendar_type_test.go` / `garden_calendar_test.go`，
> 端页面与跨端数据流已随组 7/8/10 验收（变更 `align-class-calendar`）。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-CAL-0001 | 类型字典-内置类型按字典渲染 | P0 | Unit / E2E | ✅ |
| TC-NEW-CAL-0002 | 类型字典-园所自定义类型全端生效 | P1 | E2E | ✅ |
| TC-NEW-CAL-0003 | 类型字典-内置类型不可删除 | P1 | Unit | ✅ |
| TC-NEW-CAL-0004 | 受众范围-园级事件全园可见 | P0 | Unit | ✅ |
| TC-NEW-CAL-0005 | 受众范围-班级事件跨班不可见 | P0 | Unit | ✅ |
| TC-NEW-CAL-0006 | 受众范围-老师对园级事件只读 | P0 | Unit | ✅ |
| TC-NEW-CAL-0007 | 发布状态-草稿对家长不可见 | P0 | Unit | ✅ |
| TC-NEW-CAL-0008 | 发布状态-发布后家长可见（含字典标签/颜色） | P0 | Unit | ✅ |
| TC-NEW-CAL-0009 | 发布状态-已发布回退草稿 | P1 | Unit | ✅ |
| TC-NEW-CAL-0010 | 推送-创建时确认通知生成通知并回写记录位 | P0 | Unit | ✅ |
| TC-NEW-CAL-0011 | 推送-选择不通知不生成但事件照常生效 | P0 | Unit | ✅ |
| TC-NEW-CAL-0012 | 推送-园级通知面向全园家长 | P0 | Unit | ✅ |
| TC-NEW-CAL-0013 | 推送-变更保存确认通知（含【变更】标题） | P0 | Unit | ✅ |
| TC-NEW-CAL-0014 | 变更提示-时间变更产生显式要旨 | P0 | Unit | ✅ |
| TC-NEW-CAL-0015 | 变更提示-无变更不提示、已发生不下发 | P1 | Unit | ✅ |
| TC-NEW-CAL-0016 | 园级发布-园长发布成功（scope=kindergarten、class_id 为 NULL） | P0 | Unit | ✅ |
| TC-NEW-CAL-0017 | 园级发布-老师路径仅班级级/园级编辑被拒 | P0 | Unit | ✅ |
| TC-NEW-CAL-0018 | 园级发布-保健医发布体检 | P0 | Unit / E2E | ✅ |
| TC-TCH-CAL-026 | 已发布转草稿-后果确认/取消零写/失败重试 | P0 | Frontend | ✅ |

> TC-TCH-CAL-026 证据：`teacher/tests/calendar-published-draft.test.mjs`，覆盖 default / validation / published-to-draft-confirm / error。

## 课表 (TBL)

> 本组用例对应 `openspec/changes/align-class-calendar/specs/class-timetable/spec.md` 的 10 个 Scenario，
> 实现见 `server/internal/service/timetable_sync_test.go`（全部已覆盖）。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-TBL-0001 | 开关-关闭隐藏课表实例（数据保留）、开启恢复 | P0 | Unit | ✅ |
| TC-NEW-TBL-0002 | 模板-开关开启后可维护并同步 | P0 | Unit | ✅ |
| TC-NEW-TBL-0003 | 模板-年级模板生效到无微调班级 | P0 | Unit | ✅ |
| TC-NEW-TBL-0004 | 微调-班级微调覆盖模板（仅本班） | P0 | Unit | ✅ |
| TC-NEW-TBL-0005 | 物化-课表按窗口出现在两端口历 | P0 | Unit | ✅ |
| TC-NEW-TBL-0006 | 物化-窗口滚动无断档且重跑幂等 | P0 | Unit | ✅ |
| TC-NEW-TBL-0007 | 物化-同步不产生任何通知 | P0 | Unit | ✅ |
| TC-NEW-TBL-0008 | 覆盖-老师调整被保留 | P0 | Unit | ✅ |
| TC-NEW-TBL-0009 | 覆盖-取消不复活（软删行占位） | P0 | Unit | ✅ |
| TC-NEW-TBL-0010 | 覆盖-模板变更只影响未来未覆盖实例 | P0 | Unit | ✅ |

## 通知 (NTC)

> 本组用例对应 `openspec/changes/notice-multitarget/specs/notice-targeting/spec.md` 的 13 个 Scenario，
> 实现见 `server/internal/repository/notice_target_test.go` 与 `server/internal/service/notice_multitarget_test.go`。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-NTC-0001 | 多班发布-老师一次发给两个班 | P0 | Unit | ✅ |
| TC-NEW-NTC-0002 | 多班发布-非任教班被拒 | P0 | Unit | ✅ |
| TC-NEW-NTC-0003 | 多班发布-目标为空被拒 | P0 | Unit | ✅ |
| TC-NEW-NTC-0004 | 年级圈选-快照展开 | P0 | Unit | ✅ |
| TC-NEW-NTC-0005 | 年级圈选-与班级混用去重 | P0 | Unit | ✅ |
| TC-NEW-NTC-0006 | 多孩合并-两孩分属两个目标班只出一条 | P0 | Unit | ✅ |
| TC-NEW-NTC-0007 | 可见范围-仅一孩命中目标也可见 | P0 | Unit | ✅ |
| TC-NEW-NTC-0008 | 可见范围-家长不越界可见 | P0 | Unit | ✅ |
| TC-NEW-NTC-0009 | 可见范围-老师命中任教班可查 | P0 | Unit | ✅ |
| TC-NEW-NTC-0010 | 可见范围-非目标班老师不可见 | P0 | Unit | ✅ |
| TC-NEW-NTC-0011 | 已读率分母-双孩家长计一 | P0 | Unit | ✅ |
| TC-NEW-NTC-0012 | 已读率-两端数值一致 | P0 | Unit | ✅ |
| TC-NEW-NTC-0013 | 迁移-存量单班通知行为等价 | P0 | Unit | ✅ |

### 通知草稿 / 定时 / 附件（对应 OpenSpec 变更 `notice-drafts-attachments`）

> 覆盖 `openspec/changes/notice-drafts-attachments/specs/notice-authoring/spec.md` 的 12 个 Scenario，
> 实现见 `server/internal/service/notice_drafts_test.go`（真实 MySQL，夹具 990201，附件硬删）。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-NOT-0001 | 存草稿-仅标题/仅正文均可，班级可空 | P0 | Unit | ✅ |
| TC-NEW-NOT-0002 | 存草稿-标题正文都为空拒绝 | P0 | Unit | ✅ |
| TC-NEW-NOT-0003 | 草稿可见性-其他老师列表不含他人草稿 | P0 | Unit | ✅ |
| TC-NEW-NOT-0004 | 草稿可见性-其他老师打开详情 404 | P0 | Unit | ✅ |
| TC-NEW-NOT-0005 | 定时发送-过去时间/无时区时间拒绝 | P0 | Unit | ✅ |
| TC-NEW-NOT-0006 | 定时发送-带 +08:00 的 RFC3339 按同一时刻落库 | P0 | Unit | ✅ |
| TC-NEW-NOT-0007 | 状态机-编辑已发布通知被拒且内容不变 | P0 | Unit | ✅ |
| TC-NEW-NOT-0008 | 发布草稿-不完整拒绝并保留草稿，完整则写发布时间 | P0 | Unit | ✅ |
| TC-NEW-NOT-0009 | 附件-3 张落库，详情/列表一致，编辑整体替换 | P0 | Unit | ✅ |
| TC-NEW-NOT-0010 | 附件-超 9 张/非图片/单张超 20MB 整单拒绝，9 张边界通过 | P0 | Unit | ✅ |
| TC-NEW-NOT-0011 | 删除撤回-仅草稿可删、仅已发布可撤回 | P0 | Unit | ✅ |
| TC-NEW-NOT-0012 | 家长确认-仅已发布可确认，草稿/定时/撤回不产生记录 | P0 | Unit | ✅ |

### 通知定时发布（对应 OpenSpec 变更 `notice-scheduled-publish`）

> 覆盖 `openspec/changes/notice-scheduled-publish/specs/notice-scheduling/spec.md` 的 6 个 Scenario，
> 实现见 `server/internal/service/notice_scheduler_test.go`（真实 MySQL，夹具 990201，硬删清理）。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-SCH-0001 | 到点发布-状态 1→2 且写入 published_at | P0 | Unit | ✅ |
| TC-NEW-SCH-0002 | 未到点-预定时间在未来不改变状态 | P0 | Unit | ✅ |
| TC-NEW-SCH-0003 | 幂等-连续两轮扫描不重写 published_at | P0 | Unit | ✅ |
| TC-NEW-SCH-0004 | 并发-两个 goroutine 同扫一条只成功一次 | P0 | Unit | ✅ |
| TC-NEW-SCH-0005 | 失败隔离-单条失败其余仍发布，失败条目下一轮重试 | P0 | Unit | ✅ |
| TC-NEW-SCH-0006 | 状态跳过-草稿/已发布/已撤回/软删均不发布 | P0 | Unit | ✅ |

### 家长确认增强 + 老师回执（W2-2，2026-12-01）

> 契约：`backend/api/api-parent/02-notice.md`、`backend/api/api-teacher/04-notices.md`。
> 实现：`server/internal/service/parent_confirm_enhanced_test.go`、`server/internal/service/teacher_notice_receipt_test.go`
>（真实 MySQL，夹具 990201，硬删清理；并发用例使用独立连接）。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-NTC-0014 | 家长确认-`need_confirm=false` 拒绝且不落任何行 | P0 | Unit | ✅ |
| TC-NEW-NTC-0015 | 家长确认-无读日志时同时写 read_at / confirmed_at | P0 | Unit | ✅ |
| TC-NEW-NTC-0016 | 家长确认-已有读日志时保留首次 read_at | P0 | Unit | ✅ |
| TC-NEW-NTC-0017 | 家长确认-重复确认幂等（同一 confirmed_at、仅一行） | P0 | Unit | ✅ |
| TC-NEW-NTC-0018 | 家长确认-软删读日志复活为一行 | P0 | Unit | ✅ |
| TC-NEW-NTC-0019 | 家长确认-并发双击只保留一行与同一首次时间 | P0 | Unit | ✅ |
| TC-NEW-NTC-0020 | 家长确认-无关班/草稿/跨园拒绝且不落行 | P0 | Unit | ✅ |
| TC-NEW-NTC-0021 | 老师回执-列表/详情 confirmed/unconfirmed 一致；need_confirm=false 归 0 | P0 | Unit | ✅ |
| TC-NEW-NTC-0022 | 老师列表-`status=unconfirmed` 仅已读未确认；category/分页 total 正确 | P0 | Unit | ✅ |
| TC-NEW-NTC-0023 | 老师列表-批量统计无 N+1（1 条 vs 20 条查询数相同） | P0 | Unit | ✅ |
| TC-NEW-NTC-0024 | 读统计-目标范围过滤（无关班/无幼儿用户脏日志不计入） | P0 | Unit | ✅ |
| TC-NEW-NTC-0025 | read-status 四态过滤（默认 unread，read 含 confirmed） | P0 | Unit | ✅ |
| TC-NEW-NTC-0026 | read-status 分页与全量计数、不可见 404、need_confirm=false 空名单 | P0 | Unit | ✅ |
| TC-NEW-NTC-0027 | read-status 多孩按家长去重（最小 student_id 代表） | P0 | Unit | ✅ |
| TC-NEW-NTC-0028 | 家长端 creator 非枚举职务码归一为空、class_name 保留 | P0 | Unit | ✅ |
| TC-NEW-NTC-0029 | 家长确认-写库失败上抛真实错误、不返回假成功且不落行 | P0 | Unit | ✅ |

**W2-1 用例映射（关闭 W2-1 P2-3）**：W2-1 引入的 TC-W2-01..08 未单列编号，实现分布在
`parent_notice_pending_test.go`（01 pending 分页、02 家庭级 counts、03 byline 交集、04 `PUT /read` 越权、
05 详情只读、08 读日志软删复活）与 `parent_home_feed_test.go`（06 首页角标=列表 total、
07 feed 作者真实且查询数恒定）。本切片新增的 TC-NEW-NTC-0014..0028 与它们共同构成通知读/确认链路的回归集。

### 老师通知回执 UI（W2-4，2026-12-02）

> 页面：`teacher/src/pages/notice/index.vue`（08 列表 / 08a 详情 sheet / 08b 同页回执 overlay）。
> 依赖 W2-2 契约：`GET /teacher/notices`（`status=unconfirmed`、`confirmed_count`/`unconfirmed_count`）、
> `GET /teacher/notices/:id`（`read_stats.unconfirmed_count`）、`GET /teacher/notices/:id/read-status`。
> 交互验证不在本切片：状态 🚧 表示代码已落地、待 W2-5/supervisor 在 DevTools 验证。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-NTC-0030 | 08 待确认筛选：请求 `status=unconfirmed` 为字符串（不转数字），与其他状态筛选互斥 | P0 | UI | 🚧 |
| TC-NEW-NTC-0031 | 08 卡片计数：仅 `need_confirm=true`、`status=2`、`unconfirmed_count>0` 显示「N 位待确认」 | P0 | UI | 🚧 |
| TC-NEW-NTC-0032 | 08a 详情：`read_stats.unconfirmed_count` 上屏；`need_confirm=false` 隐藏已确认列；待确认入口仅在 >0 出现 | P0 | UI | 🚧 |
| TC-NEW-NTC-0033 | 08a 回执入口：`status=2/3` 且 `total_count>0` 可打开 overlay；不再渲染「再次提醒」 | P0 | UI | 🚧 |
| TC-NEW-NTC-0034 | 08b overlay：默认未读；`need_confirm=true` 四 tab、false 两 tab；tab 计数取服务端全量且切 tab/翻页不变 | P0 | UI | 🚧 |
| TC-NEW-NTC-0035 | 08b 分页：`page_size=20`，切 tab 重置第 1 页，触底/「加载更多」追加；overlay 打开时不触发列表 loadMore | P0 | UI | 🚧 |
| TC-NEW-NTC-0036 | 08b 错误与竞态：首屏失败显示「回执没有加载出来」+ 重试；切 tab 失败保留上一份名单 + toast；快速切 tab 只应用最后一次响应 | P1 | UI | 🚧 |

### 老师通知 v1 共享契约（#317，2026-12-11）

> 契约：`backend/api/api-teacher/04-notices.md`、`backend/api/api-parent/02-notice.md`。
> 后端实现：`teacher_notice_remind_test.go`、`parent_notice_pending_test.go`、`identity_merge_relations_test.go`；
> 路由/门禁：`router_notice_test.go`、`module_gate_test.go`；页面：`teacher/tests/notice-lifecycle.test.mjs`。
> DB-backed 状态 🚧 表示代码已落地、真实 MySQL 验证待隔离测试库；不得据此宣称 DNA/runtime accept。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-NTC-0037 | 发布预览-多班家长按账号去重、need_confirm 默认 false、预览不落通知；status/scheduled_at 校验与 POST 一致 | P0 | Unit | 🚧 |
| TC-NEW-NTC-0038 | 未读提醒-只发未读、24h 内重复不写消息、满 24h 可再提醒、与家长已读按 notice 行锁线性化 | P0 | Unit | 🚧 |
| TC-NEW-NTC-0039 | 未读提醒-独立连接并发点击只写一次、跨班同一家长只收一条 | P0 | Unit | 🚧 |
| TC-NEW-NTC-0040 | 回执搜索-家长昵称/代表幼儿姓名可搜、全量计数不随 q 改变 | P0 | Unit | 🚧 |
| TC-NEW-NTC-0041 | 通知生命周期-草稿/定时/撤回不提供提醒 | P0 | Unit | 🚧 |
| TC-NEW-NTC-0042 | 家长撤回只读-详情返回正文、列表不返回、read/confirm 不落记录；撤回与写回执按 notice 行锁线性化 | P0 | Unit | 🚧 |
| TC-NEW-NTC-0043 | 提醒事务-消息写失败回滚 24h 窗口、同窗口可重试 | P0 | Unit | 🚧 |
| TC-NEW-NTC-0044 | 路由门禁-preview/remind 已注册、teacher consent 生效、parent 拒绝、通知归 base | P0 | Unit | ✅ |
| TC-NEW-NTC-0045 | 03/03a-默认无需确认、服务端去重预览、确认后才发布、不承诺微信提醒；DNA/runtime pending #326 | P0 | UI | 🚧 |
| TC-NEW-NTC-0046 | 08b-搜索/分享入口/只提醒未读可见入口、A 页面无内部提案口径与删除撤回调用；跨小程序分享 BLOCKED，DNA/runtime pending #326 | P0 | UI | 🚧 |
| TC-NEW-NTC-0047 | 身份合并-notice_reminders 唯一键去重、迁移到正式账号并保留最近 last_reminded_at | P0 | Unit | 🚧 |
| TC-NEW-NTC-0048 | 工作台通知待办-真实 notice_id + 去提醒导航 08b 未读 tab、不直接调用 remind；unread_notices 按通知全量去重，概览与待办共用目标班/已读口径 | P0 | Unit | 🚧 |

## 家长请假（对应 OpenSpec 变更 `parent-leave-details`）

> 覆盖 `openspec/changes/parent-leave-details/specs/parent-leave/spec.md` 的 9 个 Scenario，
> 实现见 `server/internal/service/parent_leave_fields_test.go`（真实 MySQL，夹具 990201，附件与请假硬删）。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-LV-0001 | 请假类型-提交病假，列表与详情显示「病假」 | P0 | Unit | ✅ |
| TC-NEW-LV-0002 | 请假类型-未选择类型按 other 保存并显示「其他」 | P0 | Unit | ✅ |
| TC-NEW-LV-0003 | 请假附件-2 张合法图片按上传顺序返回 | P0 | Unit | ✅ |
| TC-NEW-LV-0004 | 请假附件-4 张整单拒绝，请假不创建 | P0 | Unit | ✅ |
| TC-NEW-LV-0005 | 审批人/班级-已审批详情返回 reviewer.nickname 与 class_name | P0 | Unit | ✅ |
| TC-NEW-LV-0006 | 全量统计-切换 status 筛选后 stats 不变 | P0 | Unit | ✅ |
| TC-NEW-LV-0007 | 撤销守卫-已同意请假撤销返回业务错误且状态不变 | P0 | Unit | ✅ |
| TC-NEW-LV-0008 | 状态标签-已拒绝在列表与详情代码一致、标签为「已拒绝」 | P0 | Unit | ✅ |
| TC-NEW-LV-0009 | 接送人-创建后详情可回显 | P0 | Unit | ✅ |
| TC-NEW-LV-0010 | 家长请假列表 DNA B-default/empty/error；筛选、新建、详情与返回点击 | P1 | UI | 🚧 自动化渲染与交互断言通过；真实 DevTools/DNA runtime evidence 待 #325，保持 pending |
| TC-NEW-LV-0011 | 请假详情真实就医凭证预览、保存、签名刷新与失败重试 | P0 | UI | 🚧 自动化渲染与交互断言通过；真实 DevTools/DNA runtime evidence 待 #325，保持 pending |
| TC-NEW-LV-0012 | 取消态文案、重提预填与列表/详情日期状态同源 | P1 | UI | 🚧 自动化渲染与交互断言通过；真实 DevTools/DNA runtime evidence 待 #325，保持 pending |

> A06 页面 setup + SSR 已通过；真实微信开发者工具点击、390×844 与 console/pageerror evidence 仍 pending，按批准计划延期到 #325。09-leave-create 因共享 leave helper 变化导致 accepted deps 证据漂移，已诚实重开为 pending，待 #325 重新验收。

## 成长 (GRW)

### 数据模型（8 张表）
`GrowthDailyLog` / `GrowthLogStudent` / `GrowthMedia` / `GrowthMediaStudent` / `GrowthComment` / `GrowthLike` / `GrowthReport` / `GrowthReportDimension`

### API 端点
- **老师端**: 10 个 — 列表/详情/创建/编辑/删除/评论(列表+创建)/点赞列表/关联学生/媒体上传
- **管理端**: 5 个 — 日志列表/详情/删除/审核/统计
- **家长端**: 7 个 — 成长时光流/详情/点赞+取消/评论(列表+创建)/相册/报告

### 核心业务逻辑（Service 层）

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-GRW-001 | 创建成长日志-全班模式(target_type=1) | P0 | Unit | 🔲 |
| TC-GRW-002 | 创建成长日志-指定学生(target_type=2) | P0 | Unit | 🔲 |
| TC-GRW-003 | 创建成长日志-标题/内容为空 | P0 | Unit | 🔲 |
| TC-GRW-004 | 创建成长日志-无效日期格式 | P0 | Unit | 🔲 |
| TC-GRW-005 | 编辑成长日志-部分字段更新 | P0 | Unit | ✅ |
| TC-GRW-006 | 编辑成长日志-他人日志拒绝 | P0 | Unit | 🔲 |
| TC-GRW-007 | 删除成长日志-本人日志成功 | P0 | Unit | ✅ |
| TC-GRW-008 | 删除成长日志-他人日志拒绝 | P0 | Unit | ✅ |
| TC-GRW-009 | 成长日志列表-按日期筛选 | P0 | Unit | 🔲 |
| TC-GRW-010 | 成长日志列表-分页正常 | P0 | Unit | 🔲 |
| TC-GRW-011 | 成长日志列表-空数据 | P1 | Unit | 🔲 |
| TC-GRW-012 | 日志详情-含媒体/标签/评分 | P0 | Unit | 🔲 |
| TC-GRW-013 | 日志详情-日志不存在返回错误 | P1 | Unit | 🔲 |

### 评分与标签

| TC-GRW-020 | 用餐评分-有效范围(1-3) | P1 | Unit | ✅ |
| TC-GRW-021 | 用餐评分-无效值拒绝 | P1 | Unit | 🔲 |
| TC-GRW-022 | 睡眠质量-有效范围(1-3) | P1 | Unit | ✅ |
| TC-GRW-023 | 情绪评分-有效范围(1-3) | P1 | Unit | ✅ |
| TC-GRW-024 | 表现标签-空数组合法 | P1 | Unit | 🔲 |
| TC-GRW-025 | 表现标签-超出允许值拒绝 | P1 | Unit | 🔲 |
| TC-GRW-026 | 评分与标签枚举常量正确性 | P1 | Unit | ✅ |

### 纯函数

| TC-GRW-027 | auditStatusString 所有状态 | P1 | Unit | ✅ |
| TC-GRW-028 | growthContentPreview 截断逻辑 | P1 | Unit | ✅ |
| TC-GRW-029 | IsGrowthNotFound 错误判断 | P1 | Unit | ✅ |

### 评论

| TC-GRW-030 | 评论列表-正常加载 | P1 | Unit | 🔲 |
| TC-GRW-031 | 评论列表-包含嵌套回复 | P1 | Unit | 🔲 |
| TC-GRW-032 | 创建评论-一级评论成功 | P1 | Unit | 🔲 |
| TC-GRW-033 | 创建评论-回复评论(parent_id) | P1 | Unit | 🔲 |
| TC-GRW-034 | 创建评论-内容为空拒绝 | P1 | Unit | 🔲 |
| TC-GRW-035 | 创建评论-日志不存在拒绝 | P1 | Unit | 🔲 |

### 点赞

| TC-GRW-040 | 点赞-首次点赞成功 | P1 | Unit | 🔲 |
| TC-GRW-041 | 点赞-重复点赞去重 | P1 | Unit | 🔲 |
| TC-GRW-042 | 取消点赞-成功 | P1 | Unit | 🔲 |
| TC-GRW-043 | 取消点赞-未点赞幂等 | P1 | Unit | 🔲 |
| TC-GRW-044 | 点赞列表-正常加载 | P1 | Unit | 🔲 |

### 审核（管理端）

| TC-GRW-050 | 审核日志-通过(pass) | P0 | Unit | ✅ |
| TC-GRW-051 | 审核日志-驳回(reject) | P0 | Unit | ✅ |
| TC-GRW-052 | 审核日志-无效action拒绝 | P1 | Unit | ✅ |
| TC-GRW-053 | 审核日志-日志不存在 | P1 | Unit | ✅ |

### 统计

| TC-GRW-060 | 成长统计-日期范围正常 | P1 | Unit | 🔲 |
| TC-GRW-061 | 成长统计-空范围回退默认 | P2 | Unit | 🔲 |
| TC-GRW-062 | 成长统计-班级维度数据正确 | P2 | Unit | 🔲 |

### 边界与异常

| TC-GRW-070 | 未绑定园所拒绝操作 | P0 | Unit | ✅ |
| TC-GRW-071 | 不同园所数据隔离 | P0 | Unit | 🔲 |
| TC-GRW-072 | 全班记录 sync_to_feed=false 不在时光流出现 | P1 | Integration | ✅ |
| TC-GRW-073 | Bean数据回填(ensureBootstrap)幂等 | P2 | Integration | 🔲 |
| TC-GRW-074 | 并行点赞/评论不产生竞态 | P2 | Integration | 🔲 |

### E2E（管理端 Round 10, 当前跳过）

| TC ID | 名称 | 状态 |
|-------|------|------|
| TC-GRW-E01 | 成长日志列表-至少10条 | ⏸️ 跳过（老师端未发布数据） |
| TC-GRW-E02 | 成长日志详情-打开5条 | ⏸️ |
| TC-GRW-E03 | 审核日志-至少4条审核通过/驳回 | ⏸️ |
| TC-GRW-E04 | 删除日志-删除1条 | ⏸️ |
| TC-GRW-E05 | 成长统计-与列表量级匹配 | ⏸️ |

---

## 晨检 (HTH)

> 来源：openspec/changes/morning-health-closed-loop/specs/morning-health/spec.md
> 服务端测试见 `server/internal/service/health_check_service_test.go`。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-HTH-0001 | 家长查看本人孩子已完成晨检 | P0 | Unit / E2E | ✅ |
| TC-NEW-HTH-0002 | 家长不可查看他人孩子 | P0 | Unit / E2E | ✅ |
| TC-NEW-HTH-0003 | 待检与跳过不作为结论展示 | P0 | Unit | ✅ |
| TC-NEW-HTH-0004 | 异常项以可读文字呈现 | P1 | Unit / E2E | ✅ |
| TC-NEW-HTH-0005 | 需观察通知全部已绑定家长 | P0 | Unit / E2E | ✅ |
| TC-NEW-HTH-0006 | 劝返且隔离时标题标注紧急 | P1 | Unit | ✅ |
| TC-NEW-HTH-0007 | 健康结论不通知 | P0 | Unit | ✅ |
| TC-NEW-HTH-0008 | 重复提交不产生重复通知 | P0 | Unit | ✅ |
| TC-NEW-HTH-0009 | 通知失败可见且不回滚结论 | P0 | Unit | ✅ |
| TC-NEW-HTH-0010 | 异常部位拍照并关联 | P0 | Unit / E2E | ✅ |
| TC-NEW-HTH-0011 | 跨园所关联照片被拒 | P0 | Unit / E2E | ✅ |
| TC-NEW-HTH-0012 | 晨检详情可读取照片 | P1 | E2E | ✅ |
| TC-NEW-HTH-0013 | 多部位异常产出标签并集 | P0 | Unit | ✅ |
| TC-NEW-HTH-0014 | 体温达到阈值产出发烧标签 | P0 | Unit | ✅ |
| TC-NEW-HTH-0015 | 非法部位取值被拒 | P0 | Unit | ✅ |
| TC-NEW-HTH-0016 | 客户端症状标签不生效 | P0 | Unit / Contract | ✅ |
| TC-NEW-HTH-0017 | 跨园所读取详情被拒 | P0 | Unit / E2E | ✅ |
| TC-NEW-HTH-0018 | 跨园所提交结论被拒 | P0 | Unit / E2E | ✅ |
| TC-NEW-HTH-0019 | 待检队列不含他园记录 | P0 | Unit | ✅ |
| TC-NEW-HTH-0020 | 已完成记录重复提交被拒 | P0 | Unit / E2E | ✅ |
| TC-NEW-HTH-0021 | 劝返不自动标记接送异常 | P0 | Unit | ✅ |
| TC-NEW-HTH-0022 | 健康与需观察不标记接送异常 | P1 | Unit | ✅ |
| TC-NEW-HTH-0023 | 送入队列 LEFT JOIN 虚拟行、统计同口径与脏数据隔离 | P0 | Integration | 🚧 `TestGetQueueWithPolicy_LeftJoinIncludesDropOffWithoutHealthCheck`、`TestGetQueueWithPolicy_ExcludesPickUpAndDirtyTenantLinks`、`TestGetQueueAndStats_ExcludeStudentClassAndHealthCheckDirtyLinks`、`TestGetStats_IncludesDropOffWithoutHealthCheck`（CI authharness selector 已加入，等待 CI 执行） |
| TC-NEW-HTH-0024 | 全班正常只完成待检且不伪造 pickup | P0 | Integration | 🚧 `TestHealthCheckBatch_AllNormalOnlyCompletesPendingAndDoesNotFakePickup`（CI authharness selector 已加入，等待 CI 执行） |
| TC-NEW-HTH-0025 | 批量异常按 H08 触达家长且健康不通知 | P0 | Integration | 🚧 `TestHealthCheckBatch_ExceptionNotifiesParentsAndHealthyDoesNot`（CI authharness selector 已加入，等待 CI 执行） |
| TC-NEW-HTH-0026 | 批量部分失败只重试失败项 | P0 | Integration | 🚧 `TestHealthCheckBatch_PartialFailureRetriesOnlyFailedItems`（CI authharness selector 已加入，等待 CI 执行） |
| TC-NEW-HTH-0027 | 批量幂等键重放不重复通知/落库 | P0 | Integration | 🚧 `TestHealthCheckBatch_DuplicateSubmitReplaysResultWithoutDuplicateMessages`、`TestHealthCheckBatch_IdempotencyKeyConflictAndDuplicateItemsAreRejected`（CI authharness selector 已加入，等待 CI 执行） |
| TC-NEW-HTH-0028 | 批量脏数据预检与跨园隔离 | P0 | Integration | 🚧 `TestHealthCheckBatch_DirtyDataAndCrossTenantAreIsolated`（CI authharness selector 已加入，等待 CI 执行） |
| TC-NEW-HTH-0029 | null 队列行前向创建晨检且幂等 | P0 | Integration | 🚧 `TestHealthCheckEnsure_NullQueueRowCreatesIdempotentPendingCheck`（CI authharness selector 已加入，等待 CI 执行） |
| TC-NEW-HTH-0030 | default/all-normal/exception/partial-failure/retry/duplicate-submit 页面验收 | P0 | Frontend | 🚧 `teacher/tests/health-batch-workflow.test.mjs`（16 项 node 测试，覆盖请求构造、全部/单班文案、症状未选结论阻断、终态失败退出重试、失败项并发完成后退出重试、check_id 回写与页面接线）；微信开发者工具与真机交互验收待 #326，未在本用例声称已做 |
| TC-NEW-HTH-0031 | 无 pickup 学生不入队、不可提交且不伪造接送记录 | P0 | Integration | 🚧 `TestHealthCheckBatch_StudentWithoutPickupIsNotQueuedOrSubmitted`（CI authharness selector 已加入，等待 CI 执行） |

## 体温策略 (HTP)

> 来源：openspec/changes/health-temperature-policy/specs/health-temperature-policy/spec.md
> 服务端测试见 `server/internal/service/settings_service_test.go` 与 `health_check_service_test.go`。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-HTP-0001 | 未配置时使用默认策略（按需测温 / 37.3） | P0 | Unit | ✅ |
| TC-NEW-HTP-0002 | 管理员更新全员必测与阈值 | P0 | Unit / E2E | ✅ |
| TC-NEW-HTP-0003 | 阈值越界被拒 | P0 | Unit | ✅ |
| TC-NEW-HTP-0004 | 按需测温策略随队列下发且页面可见 | P0 | Unit / E2E | ✅ |
| TC-NEW-HTP-0005 | 全员必测策略在医生页可见 | P0 | E2E | ✅ |
| TC-NEW-HTP-0006 | 必填模式下缺体温被拒 | P0 | Unit / E2E | ✅ |
| TC-NEW-HTP-0007 | 必填模式下有体温通过 | P0 | Unit | ✅ |
| TC-NEW-HTP-0008 | 未到园豁免体温 | P0 | Unit | ✅ |
| TC-NEW-HTP-0009 | 按需测温允许不录且存 NULL | P0 | Unit | ✅ |
| TC-NEW-HTP-0010 | 达到园所阈值判为发烧 | P0 | Unit | ✅ |
| TC-NEW-HTP-0011 | 低于园所阈值不判发烧 | P0 | Unit | ✅ |
| TC-NEW-HTP-0012 | 阈值变更不回溯旧记录 | P1 | Unit | ✅ |

---

## 老师端（Teacher Mini-Program）产品测试用例

| TC ID 前缀 | 模块 | 页面 | 用例数 |
|-----------|------|------|--------|
| TC-TCH-HOME | 首页工作台 | `pages/index/index` | 23 |
| TC-TCH-NOTI | 通知管理 | `pages/notice/create` | 36 |
| TC-TCH-LEAV | 请假审批 | `pages/leave/index` | 15 |
| TC-TCH-GRWT | 成长记录 | `pages/growth/*` | 39 |
| TC-TCH-PKUT | 接送管理 | `pages/pickup/*` | 34 |
| TC-TCH-CAL | 班级日历 | `pages/calendar/*` | 26 |
| TC-TCH-CLAS | 班级管理 | `pages/class/index` | 6 |
| TC-TCH-TASK | 亲子任务 | `pages/tasks/index` | 17 |
| TC-TCH-DOCT | 入园晨检 | `pages/doctor/checkin` | 4 |
| TC-TCH-MSG | 消息中心 | `pages/messages/index` | 4 |
| TC-TCH-GLB | 全局通用 | 跨模块 | 17 |
| **合计** | **10 模块** | **20 页面** | **221** |

> 详见 [TEACHER_TEST_CASES.md](./TEACHER_TEST_CASES.md)

## 管理端（Admin Web）产品测试用例

| TC ID 前缀 | 模块 | 用例数 |
|-----------|------|:------:|
| TC-ADM-AUTH | 登录认证 | 8 |
| TC-ADM-DASH | 数据看板 | 6 |
| TC-ADM-CLS | 班级管理 | 8 |
| TC-ADM-STD | 学生管理 | 8 |
| TC-ADM-TCH | 老师管理 | 5 |
| TC-ADM-PRT | 家长管理 | 4 |
| TC-ADM-ATT | 出勤管理 | 3 |
| TC-ADM-LEV | 请假管理 | 4 |
| TC-ADM-PKU | 接送管理 | 5 |
| TC-ADM-GRW | 成长记录 | 6 |
| TC-ADM-TSK | 亲子任务 | 5 |
| TC-ADM-PNT | 积分管理 | 4 |
| TC-ADM-ACH | 成就管理 | 3 |
| TC-ADM-NOT | 通知管理 | 5 |
| TC-ADM-ANN | 园所公告 | 4 |
| TC-ADM-AUD | 内容审核 | 3 |
| TC-ADM-SET | 系统设置 | 6 |
| TC-ADM-ROL | 角色权限 | 4 |
| TC-ADM-ADM | 管理员 | 4 |
| TC-ADM-EXP | 数据导出 | 4 |
| TC-ADM-LOG | 操作日志 | 1 |
| TC-ADM-HTH | 晨检统计 | 1 |
| TC-ADM-RBAC | 权限隔离 | 4 |
| TC-ADM-CROSS | 跨端联动 | 6 |
| **合计** | **24 模块** | **107** |

> 详见 [ADMIN_TEST_CASES.md](./ADMIN_TEST_CASES.md)

## 家长端（Parent Mini-Program）产品测试用例

| TC ID 前缀 | 模块 | 用例数 |
|-----------|------|:------:|
| TC-PRN-AUTH | 登录绑定 | 7 |
| TC-PRN-HOME | 首页 | 9 |
| TC-PRN-NOTI | 通知 | 10 |
| TC-PRN-LEAV | 请假 | 7 |
| TC-PRN-GRW | 成长记录 | 10 |
| TC-PRN-PKU | 接送 | 8 |
| TC-PRN-TSK | 亲子任务 | 6 |
| TC-PRN-PNT | 积分 | 3 |
| TC-PRN-ACH | 成就 | 1 |
| TC-PRN-CLS | 班级 | 2 |
| TC-PRN-STD | 学生 | 3 |
| TC-PRN-FBK | 反馈 | 2 |
| TC-PRN-MSG | 消息 | 1 |
| TC-PRN-SET | 设置 | 1 |
| TC-PRN-PROF | 个人中心 | 2 |
| TC-PRN-GLB | 全局通用 | 8 |
| **合计** | **16 模块** | **80** |

> 详见 [PARENT_TEST_CASES.md](./PARENT_TEST_CASES.md)

---

> 更多模块的测试用例将在后续 Phase 中补充。
> 每个 TC-ID 对应的验收标准详见各模块的 Spec 文档 (`docs/specs/`)。

### 成长时光 feed 呈现（家长端）

> 对应 OpenSpec 变更 `align-parent-growth-feed`。字段溯源见 `docs/growth-feed-field-review.md`。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-GRW-080 | 卡片显示发布者昵称 | P0 | Unit | ✅ |
| TC-GRW-081 | 卡片显示发布时刻 | P0 | Unit | ✅ |
| TC-GRW-082 | 卡片显示正文 | P0 | Unit | ✅ |
| TC-GRW-083 | 有照片的记录显示照片 | P0 | Unit | ✅ |
| TC-GRW-084 | 无照片记录不渲染照片区 | P1 | Unit | ✅ |
| TC-GRW-085 | 点赞态正确反映本人操作 | P0 | Unit | ✅ |
| TC-GRW-086 | 评论数真实 | P1 | Unit | ✅ |
| TC-GRW-087 | 同月记录归入同一分组 | P1 | UI | 🔲 |
| TC-GRW-088 | 跨月记录分组隔离 | P1 | UI | 🔲 |
| TC-GRW-089 | 个体记录列表项不含相关孩子 | P0 | Unit | ✅ |
| TC-GRW-090 | 详情给出相关孩子 | P0 | Integration | 🔲 |
| TC-GRW-091 | 全班记录详情无相关孩子 | P1 | Integration | 🔲 |
| TC-GRW-092 | 列表响应不含冗余字段 | P0 | Unit | ✅ |

### 成长时光孩子卡片统计（家长端）

> 对应 P0（成就徽章止血），详见 `docs/achievement-badge-review.md` §7。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-GRW-093 | 孩子卡片「获得奖章」显示真实累计数 | P1 | Integration | ✅ |
| TC-GRW-094 | 孩子卡片「成长记录」显示真实总数 | P1 | Integration | ✅ |
| TC-GRW-095 | 成就接口失败不影响成长时光列表加载 | P1 | Integration | 🔲 |

### 家长端成长记录可见性（对应 OpenSpec 变更 `fix-growth-visibility-teacher-preview`）

> 规则定义见 `openspec/specs/growth-visibility/spec.md`（归档前为变更内 delta）。
> 0001/0002/0004 由纯函数单测 `server/internal/service/parent_growth_visibility_test.go` 覆盖；
> 其余场景为 DB 行为，待集成验证（TC 类型标注为 Integration 的项）。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-VIS-0001 | 可见性由记录与孩子的关联链决定（条件构造） | P0 | Unit | ✅ |
| TC-NEW-VIS-0002 | 发给其他孩子的个体记录对家长不可见（条件构造） | P0 | Unit | ✅ |
| TC-NEW-VIS-0003 | 非本班记录与媒体不可见 | P0 | Integration | ✅ |
| TC-NEW-VIS-0004 | 首页动态不出现其他孩子被记录的个体记录（条件构造） | P0 | Unit | ✅ |
| TC-NEW-VIS-0005 | 首页收到发给当前孩子的个体记录 | P0 | Integration | 🔲 |
| TC-NEW-VIS-0006 | 相册按月份过滤时仍遵守可见性 | P0 | Integration | ✅ |
| TC-NEW-VIS-0007 | 相册不包含其他孩子的个体记录媒体 | P0 | Integration | ✅ |
| TC-NEW-VIS-0008 | 报告：指定他人孩子 ID 被拒绝 | P0 | Integration | 🔲 |
| TC-NEW-VIS-0009 | 报告：跨园所孩子 ID 被拒绝 | P0 | Integration | 🔲 |
| TC-NEW-VIS-0010 | 报告：未指定孩子时回退当前选中孩子 | P1 | Integration | 🔲 |
| TC-NEW-VIS-0011 | 报告：生成中的报告不可见 | P1 | Integration | 🔲 |
| TC-NEW-VIS-0012 | 报告：已生成报告正常返回 | P1 | Integration | 🔲 |
| TC-NEW-VIS-0014 | 个体记录不受 sync_to_feed 影响 | P0 | Integration | ✅ |
| TC-NEW-VIS-0015 | 个体记录移除旧目标后旧家长不可见 | P0 | Integration | ✅ |
| TC-NEW-VIS-0016 | 学生转班后历史个体记录仍可见 | P1 | Integration | ✅ |
| TC-NEW-VIS-0017 | 创建缺省 sync_to_feed 保持 true | P1 | Integration | ✅ |
| TC-NEW-VIS-0018 | 个体详情排除已移除目标 | P0 | Integration | ✅ |

### 老师端发布与预览（对应 OpenSpec 变更 `fix-growth-visibility-teacher-preview`）

> 规则定义见 `openspec/specs/teacher-growth-authoring/spec.md`。
> 0006/0007 依赖 DB 与页面交互（集成/UI）；其余为响应形状与渲染核对。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-TGR-0001 | 详情呈现发布者与互动统计 | P0 | Integration | 🔲 |
| TC-NEW-TGR-0002 | 列表呈现照片预览与同步状态 | P0 | Integration | 🔲 |
| TC-NEW-TGR-0003 | 列表呈现发布者 | P0 | Integration | 🔲 |
| TC-NEW-TGR-0004 | 不渲染无来源的浏览统计 | P1 | UI | 🔲 |
| TC-NEW-TGR-0005 | 同步状态由 sync_to_feed 驱动 | P1 | UI | 🔲 |
| TC-NEW-TGR-0006 | 编辑提交更新原记录（计数不变） | P0 | Integration | 🔲 |
| TC-NEW-TGR-0007 | 编辑态载入既有内容 | P0 | UI | 🔲 |
| TC-NEW-TGR-0008 | 01 默认路径先照片和一句话，补充观察收起且无语音入口 | P0 | Frontend | 🚧 `teacher/tests/growth-pages.test.mjs` 通过；DNA/runtime pending #326 |
| TC-NEW-TGR-0009 | 01 publishing/success/error 状态机与重试，成功不自动跳走 | P0 | Frontend | 🚧 `teacher/tests/growth-pages.test.mjs` 通过；DNA/runtime pending #326 |
| TC-NEW-TGR-0010 | 01 到期编辑保留历史只读并阻断提交 | P0 | Frontend | 🚧 `teacher/tests/growth-pages.test.mjs` 通过；runtime pending #326 |
| TC-NEW-TGR-0011 | 07 评论加载中不阻塞正文 | P0 | Frontend | 🚧 `teacher/tests/growth-pages.test.mjs` 通过；runtime pending #326 |
| TC-NEW-TGR-0012 | 07 评论失败保留正文且只重试评论 | P0 | Frontend | 🚧 `teacher/tests/growth-pages.test.mjs` 通过；runtime pending #326 |
| TC-NEW-TGR-0013 | 07 正文失败不吞掉已成功评论 | P0 | Frontend | 🚧 `teacher/tests/growth-pages.test.mjs` 通过；runtime pending #326 |
| TC-NEW-TGR-0014 | 07 编辑/评论可用且无删除、语音入口 | P0 | Frontend | 🚧 `teacher/tests/growth-pages.test.mjs` 通过；runtime pending #326 |
| TC-NEW-TGR-0016 | 01 编辑态可把已发布全班记录改为仅内部记录 | P0 | Frontend | 🚧 `teacher/tests/growth-pages.test.mjs` 通过；runtime pending #326 |
| TC-NEW-TGR-0017 | 07 评论 loading 禁发且旧首屏响应不覆盖发帖刷新 | P0 | Frontend | 🚧 `teacher/tests/growth-pages.test.mjs` 通过；runtime pending #326 |
| TC-NEW-TGR-0018 | 01 publishing 冻结提交载荷、范围与徽章快照 | P0 | Frontend | 🚧 `teacher/tests/growth-pages.test.mjs` 通过；DNA/runtime pending #326 |
| TC-NEW-TGR-0019 | 01 纯文本可发布且不标 DNA default | P1 | Frontend | 🚧 `teacher/tests/growth-pages.test.mjs` 通过；DNA/runtime pending #326 |
| TC-NEW-TGR-0020 | 01 到期全班编辑展示真实班级名与补充观察 | P1 | Frontend | 🚧 `teacher/tests/growth-pages.test.mjs` 通过；runtime pending #326 |
| TC-NEW-TGR-0021 | 01 编辑加载中或失败均禁止提交，重试成功后才激活表单 | P1 | Frontend | 🚧 `teacher/tests/growth-pages.test.mjs` 通过；DNA/runtime pending #326 |
| TC-NEW-TGR-0022 | 01 个人改回全班只清个人选择，不隐式重新公开内部记录 | P1 | Frontend | 🚧 `teacher/tests/growth-pages.test.mjs` 通过；DNA/runtime pending #326 |
| TC-NEW-TGR-0023 | 01 午睡小时 chip 写入分钟，创建仍携带 date | P1 | Frontend | 🚧 `teacher/tests/growth-pages.test.mjs` 通过；DNA/runtime pending #326 |
| TC-NEW-TGR-0024 | 01 编辑 PUT 不包含 date | P2 | Frontend | 🚧 `teacher/tests/growth-pages.test.mjs` 通过；DNA/runtime pending #326 |
| TC-NEW-TGR-0025 | 01 发布失败后的范围文案沿用失败载荷快照 | P2 | Frontend | 🚧 `teacher/tests/growth-pages.test.mjs` 通过；DNA/runtime pending #326 |
| TC-NEW-TGR-0026 | 01 到期只读展示照片说明与真实班级，续费后补载标签徽章并可重试班级信息 | P2 | Frontend | 🚧 `teacher/tests/growth-pages.test.mjs` 通过；runtime pending #326 |
| TC-NEW-TGR-0027 | 07 评论 POST 成功后刷新失败保留已加载分页并可重试失败操作 | P1 | Frontend | 🚧 `teacher/tests/growth-pages.test.mjs` 通过；runtime pending #326 |
| TC-NEW-TGR-0028 | 07 评论 POST 成功时 loadSeq 变化仍清空输入并刷新当前记录 | P1 | Frontend | 🚧 `teacher/tests/growth-pages.test.mjs` 通过；runtime pending #326 |
| TC-NEW-TGR-0029 | 07 loadMore 与旧 loadComments 竞态结束后不残留 commentsLoading | P2 | Frontend | 🚧 `teacher/tests/growth-pages.test.mjs` 通过；runtime pending #326 |
| TC-NEW-TGR-0030 | 06 个体记录不因 sync_to_feed=false 显示待处理或未同步 | P2 | Frontend | 🚧 `teacher/tests/growth-pages.test.mjs` 通过；runtime pending #326 |
| TC-NEW-TGR-0031 | 01 既有 60/120/180 分钟记录正确命中午睡小时 chip | P1 | Frontend | 🚧 `teacher/tests/growth-pages.test.mjs` 通过；DNA/runtime pending #326 |
| TC-NEW-TGR-0015 | 06 baseline default/empty/error/expired-readonly（non-DNA） | P1 | Frontend | 🚧 `teacher/tests/growth-pages.test.mjs` 通过；runtime pending #326 |

### 老师端成长记录目标学生选择（对应 OpenSpec 变更 `teacher-growth-student-picker`）

> 规则定义见 `openspec/specs/growth-target-students/spec.md`（归档前为变更内 delta）。
> 0001/0002 的查询口径由 service 层 `classStudentIDs` 承担（集成验证）；
> 0003/0004/0005/0007 为页面交互，走 CDP 真实点击验证。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-TGP-0001 | 候选只列出本班在读学生 | P0 | Integration | 🔲 |
| TC-NEW-TGP-0002 | 非在读学生不出现在候选 | P0 | Integration | 🔲 |
| TC-NEW-TGP-0003 | 点击学生立即高亮 | P0 | UI | 🔲 |
| TC-NEW-TGP-0004 | 再次点击取消选中 | P0 | UI | 🔲 |
| TC-NEW-TGP-0005 | 按姓名过滤候选 | P0 | UI | 🔲 |
| TC-NEW-TGP-0006 | 搜索无结果与空班级的提示区分 | P1 | UI | 🔲 |
| TC-NEW-TGP-0007 | 已选计数随操作更新 | P0 | UI | 🔲 |
| TC-NEW-TGP-0008 | 编辑时回显已选学生 | P0 | Integration | 🔲 |
| TC-NEW-TGP-0009 | 改名次后关联随保存更新 | P0 | Integration | 🔲 |
| TC-NEW-TGP-0010 | 改为全班记录清除学生关联 | P0 | Integration | 🔲 |
| TC-NEW-TGP-0011 | 目标学生关联更新幂等 | P0 | Integration | 🔲 |

### 素材管理基线（对应 `openspec/specs/media-assets/`，架构见 `docs/media-management-design.md`）

> 基线规格：7 需求 / 11 场景。以下 TC 是**跨业务复用的基线验收项**——每个新接入素材的业务都应引用对应 TC 验证，而不是各自新造。
> 0001/0002/0003/0005~0010 在首个接入方（`wire-growth-media-upload`）实现时覆盖；0004（标签字典驱动）与 0011（统一通道）随素材库/各业务接入逐步覆盖。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-MAS-0001 | 同一文件多条引用各有描述 | P0 | Integration | 🔲 |
| TC-NEW-MAS-0002 | 编辑某条引用不影响其他引用 | P1 | Integration | 🔲 |
| TC-NEW-MAS-0003 | 新业务接入不改文件层 | P1 | Integration | 🔲 |
| TC-NEW-MAS-0004 | 标签来自字典 | P1 | Integration | 🔲 |
| TC-NEW-MAS-0005 | 替换后引用指向新文件 | P1 | Integration | 🔲 |
| TC-NEW-MAS-0006 | 移除引用不删文件 | P0 | Integration | 🔲 |
| TC-NEW-MAS-0007 | 有引用的文件不可删除 | P0 | Integration | 🔲 |
| TC-NEW-MAS-0008 | 无引用的文件可删除（软删） | P1 | Integration | 🔲 |
| TC-NEW-MAS-0009 | 跨业务可见性各自生效 | P0 | Integration | 🔲 |
| TC-NEW-MAS-0010 | 文件层不提供可见性开关 | P1 | Unit | 🔲 |
| TC-NEW-MAS-0011 | 新业务复用统一通道 | P0 | Integration | 🔲 |
| TC-NEW-MAS-0012 | 读取返回短期签名 URL | P0 | Integration | 🚧 签名/响应层单测通过；真实 OSS 私有桶待联调 |
| TC-NEW-MAS-0013 | 过期 URL 被拒绝并可重新获取 | P0 | Integration | 🚧 客户端刷新逻辑已接入；真实过期联调待私有桶 |
| TC-NEW-MAS-0014 | 未签名公共 URL 不可访问 | P0 | Integration | 🚧 fake bucket 单测通过；真实桶 ACL 待验证 |

### 成长记录媒体上传（对应 OpenSpec 变更 `wire-growth-media-upload`，首个遵循媒体基线的接入方）

> 规则定义见 `openspec/specs/growth-media-pipeline/spec.md`（归档前为变更内 delta）。
> 0003/0004/0006 的拒绝分支由 `validateGrowthMediaPart` 单测 + API 级验证覆盖；
> 0001/0002/0005/0007~0011 为上传与持久化行为，走 API 级 multipart 直传验证。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-GMP-0001 | 选图后产生服务端可用媒体 | P0 | Integration | 🔲 |
| TC-NEW-GMP-0002 | 上传失败可重试 | P1 | UI | 🔲 |
| TC-NEW-GMP-0003 | 超过单文件上限被拒 | P0 | Integration | 🔲 |
| TC-NEW-GMP-0004 | 不支持的文件格式被拒 | P0 | Integration | 🔲 |
| TC-NEW-GMP-0005 | 发布后照片挂到记录上 | P0 | Integration | 🔲 |
| TC-NEW-GMP-0006 | 发布未上传成功的素材被拒 | P0 | Unit | 🔲 |
| TC-NEW-GMP-0007 | 编辑回显已有照片 | P0 | Integration | 🔲 |
| TC-NEW-GMP-0008 | 追加照片保存后生效 | P0 | Integration | 🔲 |
| TC-NEW-GMP-0009 | 移除照片后从记录中删除 | P0 | Integration | 🔲 |
| TC-NEW-GMP-0010 | 跨记录引用素材被拒 | P0 | Integration | 🔲 |
| TC-NEW-GMP-0011 | 跨班素材被拒 | P0 | Integration | 🔲 |

### 幼儿档案当前孩子隔离与 DNA B（#307）

> 契约：`backend/api/api-parent/09-student.md`；页面：`parent/src/pages/student/index.vue`。
> 服务端严格解析只作用于幼儿档案链路，不改变其他 parent 接口的兼容语义。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-STU-0001 | 显式孩子必须属于当前家长/园所；跨孩子、未绑定、软删与跨园均失败关闭，不回退首孩 | P0 | Integration | ✅ `TestResolveStudentProfileContext_ExplicitChildNeverFallsBack`、`TestResolveStudentProfileContext_RejectsMissingRoleAndInvisibleChild` |
| TC-NEW-STU-0002 | 非法/0/多孩缺省 `student_id` 返回 422；单孩缺省可自动解析 | P0 | Integration | ✅ `TestResolveStudentProfileContext_*`、`TestParentStudentProfile_RejectsMalformedQueryBeforeService` |
| TC-NEW-STU-0003 | PUT 的 query/body 孩子上下文不一致时返回 422 且不触达写库 | P0 | Integration | ✅ `TestParentUpdateStudentProfile_RejectsQueryBodyDriftBeforeService` |
| TC-NEW-STU-0004 | 更新 B 孩子健康备注只写 B，A 保持原值；非法备注不落库 | P0 | Integration | ✅ `TestUpdateStudentProfile_ChildBIsolation`、`TestUpdateStudentProfile_RejectsInvalidHealthNoteWithoutWrite`、`TestParentUpdateStudentProfile_BodyChildBUpdatesOnlyB` |
| TC-NEW-STU-0005 | 紧急联系人只展示当前孩子真实脱敏数据；无数据为中性不可用，无拨号/维护入口 | P0 | Integration / UI | ✅ `TestGetStudentProfile_ReturnsRealMaskedContacts`、`student-page.test.mjs` |
| TC-NEW-STU-0006 | 路由孩子优先于本地选择；非法/未绑定/多孩无选择失败关闭；保存复用同一孩子上下文 | P0 | Logic / UI | 🚧 逻辑测试通过；UI 真机交互待验收 |
| TC-NEW-STU-0007 | 27-student default / health-edit / contact-loading / error 按批准 DNA B 验收 | P1 | UI | 🚧 自动化渲染、contact-loading/error 与 token 守卫通过；微信开发者工具真机交互/截图待复核；导航标题统一为「幼儿信息」留 #325 真实验收时处理 |

## 成就授予（ACH）— 老师端授予徽章

> 对应 OpenSpec 变更 `add-achievement-grant`。产品决策见 `docs/achievement-badge-review.md` §5。
> 授予者=老师手动（Q1）· 关联=`StudentAchievement.LogID` 见证记录（Q2）· 口径=累计数（Q3）。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-ACH-001 | 授予成功（本班学生+本园启用徽章） | P0 | Integration | ✅ |
| TC-ACH-002 | 徽章不存在/未启用被拒 | P0 | Integration | ✅ |
| TC-ACH-003 | 跨园所/跨班授予被拒 | P0 | Integration | ✅ |
| TC-ACH-004 | 重复授予被拒（409 非 500） | P0 | Integration | ✅ |
| TC-ACH-005 | 绑定见证记录 | P0 | Integration | ✅ |
| TC-ACH-006 | 不绑定见证记录 | P1 | Integration | ✅ |
| TC-ACH-007 | 见证记录学生不可见被拒 | P0 | Integration | ✅ |
| TC-ACH-008 | 获得数随授予累计 | P1 | Integration | ✅ |
| TC-ACH-009 | 未授予时获得数为零 | P1 | Integration | 🔲 |

### 成长卡片获奖徽章（家长端）

> 对应 OpenSpec 变更 `add-achievement-grant`。设计依据见 `docs/achievement-badge-review.md` §1.1。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-GRW-096 | 见证记录卡片显示徽章 | P0 | Integration | ✅ |
| TC-GRW-097 | 非见证记录不显示徽章 | P0 | Unit | ✅ |
| TC-GRW-098 | 无见证徽章不出现在任何卡片 | P1 | Unit | ✅ |

### 成长时光两模式范围（家长端，对应 OpenSpec 变更 `add-parent-growth-feed-scope`）

> 规则见 `openspec/specs/growth-feed/spec.md`（变更 `add-parent-growth-feed-scope` 已归档）。
> 099~101 为 service 纯函数/组装单测；102~104 为家长端运行时验证。
> 2026-10-20 测试环境实测：102/103/104 全部通过。103 使用新增 R6 fixture（log `991000522`，media `991000522`/`991000523`，仅前者确认到学生 27）；在新 IDE 实例用真实鼠标点击切到只看孩子，截图 `docs/design-previews/2026-10-20-parent-growth-two-modes/runtime-child.png` 仅显示 1 张照片并出现「还有 1 张班级照片…」，`runtime-all.png` 显示 2 张照片。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-GRW-099 | 个体记录列表条目返回 individual scope | P0 | Unit | ✅ |
| TC-GRW-100 | 全班记录列表条目返回 class scope | P0 | Unit | ✅ |
| TC-GRW-101 | scope 不由照片点名推导 | P0 | Unit | ✅ |
| TC-GRW-102 | 个体记录未点名照片在只看孩子仍显示 | P0 | UI | ✅ |
| TC-GRW-103 | 全班记录只显示孩子相关照片并提示 | P0 | UI | ✅ |
| TC-GRW-104 | 全班记录无孩子照片时只看孩子隐藏、看全部可见 | P1 | UI | ✅ |

### 成长报告四格统计（家长端，对应 OpenSpec 变更 `growth-report-stats`）

> 规则见 `openspec/changes/growth-report-stats/specs/growth-report/spec.md`。
> 四格为 `GetGrowthReport` 的实时聚合（不写 `growth_reports`），由 `server/internal/service/parent_growth_report_test.go` 覆盖；夹具用 `Unscoped()` 硬删。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-GRP-0001 | 无报告行仍返回四格统计 | P0 | Integration | ✅ |
| TC-NEW-GRP-0002 | 有报告行返回正文、维度与四格 | P0 | Integration | ✅ |
| TC-NEW-GRP-0003 | 出勤率按班级考勤天数计算（迟到算出席、请假进分母不进分子） | P0 | Integration | ✅ |
| TC-NEW-GRP-0004 | 获得积分只计正向流水 | P0 | Integration | ✅ |
| TC-NEW-GRP-0005 | 完成任务按已打卡/周期内任务条数计算 | P0 | Integration | ✅ |
| TC-NEW-GRP-0006 | 成长记录只计可见记录 | P0 | Integration | ✅ |
| TC-NEW-GRP-0007 | 非法周期/日期与 term 无学年配置返回参数错误 | P1 | Integration | ✅ |
| TC-NEW-GRP-0008 | 统计按当前孩子隔离 | P0 | Integration | ✅ |
| TC-NEW-GRP-0009 | 无数据周期返回零值 | P1 | Integration | ✅ |

## 管理端权限强制（PERM）— 角色权限端到端生效

> 对应 OpenSpec 变更 `wire-admin-permissions`。行为规格见 `openspec/changes/wire-admin-permissions/specs/admin-rbac/spec.md`。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-PERM-0001 | 权限码解析-角色关联优先 | P0 | Unit | ✅ |
| TC-NEW-PERM-0002 | 权限码解析-super_admin 通配 | P0 | Unit | ✅ |
| TC-NEW-PERM-0003 | 权限码解析-空集拒绝 | P0 | Unit | ✅ |
| TC-NEW-PERM-0004 | 服务端强制-有码放行 | P0 | Unit | ✅ |
| TC-NEW-PERM-0005 | 服务端强制-缺管理码 403 | P0 | Unit | ✅ |
| TC-NEW-PERM-0006 | 服务端强制-未登记接口拒绝并留痕 | P0 | Unit | ✅ |
| TC-NEW-PERM-0007 | 登记表缺口使启动失败 | P0 | Unit | ✅ |
| TC-NEW-PERM-0008 | profile 下发权限码 | P0 | Integration | ✅ |
| TC-NEW-PERM-0009 | 菜单按权限过滤 | P0 | E2E | ✅ |
| TC-NEW-PERM-0010 | 通配账号显示全部菜单 | P1 | E2E | ✅ |
| TC-NEW-PERM-0011 | 越权直达重定向首个可访问页 | P0 | E2E | ✅ |
| TC-NEW-PERM-0012 | 零权限账号进入无权限页 | P0 | E2E | ✅ |
| TC-NEW-PERM-0013 | 园所管理员名下保持全量访问 | P0 | Integration | ✅ |
| TC-NEW-PERM-0014 | 教学主任按配置收紧 | P0 | Integration | ✅ |
| TC-NEW-PERM-0015 | 角色页不再显示未生效警告 | P1 | E2E | ✅ |

## 照片点名（PTG）— 照片与孩子的关联

> 对应 OpenSpec 变更 `photo-tagging-face-recognition`。行为规格见 `openspec/changes/photo-tagging-face-recognition/specs/photo-tagging/spec.md`。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-PTG-0001 | 点名后关系持久化（重建语义/复活软删行） | P0 | Unit / Integration | ✅ |
| TC-NEW-PTG-0002 | 不点名不影响发布 | P0 | Unit / Integration | ✅ |
| TC-NEW-PTG-0003 | 批量点名一次完成（追加语义） | P0 | E2E | ✅ |
| TC-NEW-PTG-0004 | 重复批量点名不叠加 | P0 | Unit | ✅ |
| TC-NEW-PTG-0005 | 单张追加点名 | P0 | Unit / Integration / E2E | ✅ |
| TC-NEW-PTG-0006 | 单张移除点名 | P0 | Unit / Integration | ✅ |
| TC-NEW-PTG-0007 | 未确认的建议不影响家长端出参 | P0 | Unit | ✅ |
| TC-NEW-PTG-0008 | 确认建议后生效（0→1） | P0 | Unit | ✅ |
| TC-NEW-PTG-0009 | 拒绝建议后消失（0→2） | P0 | Unit | ✅ |
| TC-NEW-PTG-0010 | 全班记录默认只看我的孩子 | P0 | E2E | ✅ |
| TC-NEW-PTG-0011 | 切换看全部 | P0 | E2E | ✅ |
| TC-NEW-PTG-0012 | 无孩子被点名的空态引导 | P1 | E2E | ✅ |
| TC-NEW-PTG-0013 | 个体记录不做筛选 | P0 | E2E | ✅ |
| TC-NEW-PTG-0014 | 跨班点名被拒（白名单越界） | P0 | Unit | ✅ |
| TC-NEW-PTG-0015 | 一键确认只作用于高置信（低置信保留） | P0 | Unit / E2E | ✅ |
| TC-NEW-PTG-0016 | 列表中可见待确认建议数 | P1 | Unit / E2E | ✅ |
| TC-NEW-PTG-0017 | 无待确认不呈现角标 | P2 | E2E | ✅ |
| TC-NEW-PTG-0018 | 大合影不产逐人建议，呈现「大合影 · 一键全班」入口 | P0 | Unit / E2E | ✅ |
| TC-NEW-PTG-0019 | 一键全班只含当日到场（请假/缺勤者排除） | P0 | Unit / E2E | ✅ |
| TC-NEW-PTG-0020 | 全班是默认值而非锁定：可再对个别孩子增减 | P0 | Unit / E2E | ✅ |
| TC-NEW-PTG-0021 | 个体记录的大合影保留建议（仅目标孩子；分型仅对全班记录生效） | P1 | Unit | ✅ |

## 人脸底库（FRG）— 学生人脸照片注册

> 对应 OpenSpec 变更 `photo-tagging-face-recognition`。行为规格见 `openspec/changes/photo-tagging-face-recognition/specs/student-face-registry/spec.md`。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-FRG-0001 | 录入照片并完成注册（1-5 张） | P0 | Unit / Integration | ✅ |
| TC-NEW-FRG-0002 | 客户端不接触人脸服务凭证（密钥只在后端） | P0 | 审查 | ✅ |
| TC-NEW-FRG-0003 | 注册状态可视化（未录入/已注册/失败） | P0 | Unit | ✅ |
| TC-NEW-FRG-0004 | 失败可重试且重试后转已注册 | P0 | Unit | ✅ |
| TC-NEW-FRG-0005 | 底库按园隔离（跨园不匹配） | P0 | Unit / 实测 | ✅ |
| TC-NEW-FRG-0006 | 底库变更不影响既有记录与点名 | P0 | Unit | ✅ |

## 识别队列（RCQ）— 异步识别与配额护栏

> 对应 OpenSpec 变更 `photo-tagging-face-recognition`。行为规格见 `openspec/changes/photo-tagging-face-recognition/specs/growth-recognition-queue/spec.md`。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-RCQ-0001 | 发布不被识别阻塞（事务后入队） | P0 | Integration | ✅ |
| TC-NEW-RCQ-0002 | 识别完成后建议可见（tagging-status） | P0 | Integration | ✅ |
| TC-NEW-RCQ-0003 | 速率受限（令牌桶节流） | P0 | Unit | ✅ |
| TC-NEW-RCQ-0004 | 预算触顶暂停且任务保留 | P0 | Unit | ✅ |
| TC-NEW-RCQ-0005 | 小园不被大园饿死（按园轮转认领） | P0 | Unit | ✅ |
| TC-NEW-RCQ-0006 | 服务故障不阻断主流程（发布/点名可用） | P0 | Unit / Integration | ✅ |
| TC-NEW-RCQ-0007 | 失败任务可诊断（上限重试后落 failed） | P0 | Unit | ✅ |
| TC-NEW-RCQ-0008 | 灰度开关生效（未开启不建任务） | P0 | Unit | ✅ |
| TC-NEW-RCQ-0009 | 建议按记录范围过滤（跨班/范围外命中不产建议） | P0 | Unit / Integration | ✅ |
| TC-NEW-RCQ-0011 | 建议轮询瞬时失败后自愈（退避重试，建议最终可见） | P2 | E2E | ✅ |

## 亲子任务闭环（TSK-LOOP）

> 对应 OpenSpec 变更 `2026-10-20-redesign-parent-task-loop`。行为规格见 `openspec/changes/2026-10-20-redesign-parent-task-loop/specs/parent-task-loop/spec.md`。
> A 切片状态：2026-10-21 已按 A 切片执行 API 级核心链路；B1（2026-10-22）：3.5 补充回应 + 3.6 家长反馈后端落地。✅ = 实测通过，⚠️ = 仅覆盖主路径，⏸ = B/C 切片未实现或不在 A 范围。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-TSK-0101 | 班级任务对本班家庭可见 | P0 | FUNC | ✅ |
| TC-NEW-TSK-0102 | 个体任务仅目标家庭可见 | P0 | FUNC | ✅ |
| TC-NEW-TSK-0103 | 多孩家庭按当前孩子隔离 | P0 | FUNC | ✅ |
| TC-NEW-TSK-0104 | 一键完成提交 | P0 | FUNC | ✅ |
| TC-NEW-TSK-0105 | 文字或照片提交 | P0 | FUNC | ✅ |
| TC-NEW-TSK-0106 | 未开始或已结束不可提交 | P0 | FUNC | ✅ |
| TC-NEW-TSK-0107 | 每日/每周/一次性频率 | P0 | FUNC | ✅ |
| TC-NEW-TSK-0108 | 待回应只在老师端可见 | P0 | FUNC | ✅ |
| TC-NEW-TSK-0109 | 单条回应闭环 | P0 | FUNC | ✅ |
| TC-NEW-TSK-0110 | 周期汇总回应 | P0 | FUNC | ✅ |
| TC-NEW-TSK-0111 | 批量回应部分失败可见 | P1 | FUNC | ⚠️ 并发路径已验证，写入失败路径未构造 |
| TC-NEW-TSK-0112 | 家长一键反馈 | P1 | FUNC | ⚠️ 后端已验证（`task_response_supplement_test.go`：三种取值、同家长 upsert、co-parent 可反馈、无绑定 403、多家庭各占一行、软删行可复活、反馈按家长隔离）；家长端 UI 待 10.5 |
| TC-NEW-TSK-0113 | 反馈覆盖率与正向率 | P1 | FUNC | ⏸ 指标聚合属 7.2；聚合落地时需补断言「补充回应的反馈不进入主回应指标」 |
| TC-NEW-TSK-0114 | 贴纸回应 | P0 | FUNC | ✅ |
| TC-NEW-TSK-0115 | 语音回应 | P0 | FUNC | ✅ |
| TC-NEW-TSK-0116 | 班级星星回应 | P0 | FUNC | ✅ |
| TC-NEW-TSK-0117 | 星星罐按任务/按班级 | P0 | FUNC | ⏸ |
| TC-NEW-TSK-0118 | 只有主回应班级星星计入 | P0 | FUNC | ⏸ |
| TC-NEW-TSK-0119 | 公开默认私密 | P0 | FUNC | ⚠️ 后端已验证（`task_public_test.go`：未申请时本家庭与其他家庭都看不到）；家长端 UI 待 10.3 |
| TC-NEW-TSK-0120 | 申请后老师审核可见 | P0 | FUNC | ⚠️ 后端已验证（`task_public_test.go`：未勾确认 422、留痕 approved_by/at、批准后本班可见/跨班不可见）；老师端审核 UI 待 9.3 |
| TC-NEW-TSK-0121 | 撤回与个体任务不可公开 | P0 | FUNC | ⚠️ 后端已验证（`task_public_test.go`：老师撤回与家长取消都清空确认/审核人/批准并写 revoked_at、立即不可见；个体任务申请与审核均 422；`TestTaskCheckinC5T4WithdrawnCannotRequestOrApprovePublic` / `TestTaskCheckinC5T4WithdrawnStaysOutOfPublicReads`：withdrawn 不能重新送审/批准，公开墙与管理端当前公开列表排除，历史保留且 public_visible=false，租户/孩子/班级边界不回退）；UI 待 9.3/10.3 |
| TC-NEW-TSK-0122 | 提交不产生积分 | P0 | FUNC | ✅ |
| TC-NEW-TSK-0123 | 任务契约与规则无积分 | P0 | FUNC | ✅ |
| TC-NEW-TSK-0124 | 发布通知与 action_path | P0 | FUNC | ⚠️ 后端已验证（`task_notify_test.go`：班级按家长去重、同一家长两个孩子只收一条且深链取 id 最小的孩子、个体任务只通知目标家庭、action_path 带 student_id 且只允许内部 `/pages/`）；家长端消息跳转 UI 待 10.6 |
| TC-NEW-TSK-0125 | 回应按家长聚合 | P0 | FUNC | ⚠️ 后端已验证（`task_notify_test.go`：一次汇总回应覆盖同一家长多条提交只发一条、`reference_id=response_id`、深链取第一个被覆盖的提交、补充回应不通知、通知失败不回滚回应）；家长端回应 UI 待 10.3 |
| TC-NEW-TSK-0126 | 家长端小程序码 | P1 | FUNC | ⚠️ 部分验证：`wechat_test.go` 断言走家长端凭据并带 `code_env_version`、非法版本报错；`GenerateTaskShareCard` 有服务层实现。真机扫码（含体验版/开发版）待 12.6，老师端保存/转发 UI 待 9.5 |
| TC-NEW-TSK-0127 | 多班活动创建 | P0 | FUNC | ⏸ |
| TC-NEW-TSK-0128 | 参与与回应统计 | P0 | FUNC | ✅ `TestTeacherTaskStatsParticipantVsSubmission` / `TestTaskCheckinC5T5WithdrawnLeavesCurrentQueuesAndStats` / `TestTaskCheckinC5T5ModifiedCountsOnceAndReresponseStartsClean` / `TestTaskCheckinC5T5StatsShareReadSnapshotOnWithdraw`：真实 MySQL 覆盖行数/去重人数、撤回排除、修改仍计一条、旧回应不计当前已回应；统计读取与并发撤回交错时仍返回同一 RR 快照 |
| TC-NEW-TSK-0129 | 非法媒体被拒 | P0 | FUNC | ✅ |
| TC-NEW-TSK-0130 | 删除任务级联 | P0 | FUNC | ✅ |
| TC-NEW-TSK-0131 | 学习关联必填 | P0 | FUNC | ✅ |
| TC-NEW-TSK-0132 | 要求列表逐条展示 | P1 | FUNC | ✅ |
| TC-NEW-TSK-0133 | 首页待办按孩子与周期统计 | P0 | FUNC | ✅ |
| TC-NEW-TSK-0134 | 取消后再次申请必须重新审核 | P0 | FUNC | ⚠️ 后端已验证（`task_public_test.go`：取消后再次申请回到 pending、不沿用旧批准/旧确认、未重新确认不能批准）；UI 待 10.3 |
| TC-NEW-TSK-0135 | 汇总后个别补充回应 | P1 | FUNC | ⚠️ 后端已验证（汇总后贴纸/语音可追加、`response_id` 不变、pending 拒绝、`class_star` 拒绝、默认贴纸不继承任务仪式、跨班/跨园所拒绝、媒体归属校验、仪式载体必填、家长端只看到本孩子的补充、period 回应不重复、删任务不留孤儿）；老师端 UI 待 9.3 |
| TC-NEW-TSK-0136 | 给孩子看展示态 | P1 | FUNC | ⏸ |
| TC-NEW-TSK-0137 | 班级星星罐目标独立于任务 | P0 | FUNC | ⏸ |
| TC-NEW-TSK-0138 | 按活动批量编辑与统计 | P0 | FUNC | ⏸ |
| TC-NEW-TSK-0139 | 多班活动事务与跨园所校验 | P0 | FUNC | ⏸ |
| TC-NEW-TSK-0140 | 补充回应未读与读标记 | P1 | FUNC | ⚠️ 后端已验证（`task_notify_test.go`：首次未读、同秒 `>=` 不漏判、软删读标记复活、并发 upsert 不 500、多家长/多孩隔离、不可见任务 404；C5-T4 起已结束任务也可清除未读）；家长端红点与打开清除 UI 待 10.2/10.3 |
| TC-NEW-TSK-0141 | 独立任务不能自设活动分组 | P0 | FUNC | ⏸ |
| TC-NEW-TSK-0142 | 有提交后结构字段只读 | P0 | FUNC | ✅ |
| TC-NEW-TSK-0143 | 关闭任务公开开关 | P0 | FUNC | ⚠️ 后端已验证（`TestTeacherUpdateTaskClosingPublicRevokes` 走真实编辑路径：开关落库 false、申请/确认/批准/审核人清空、写撤回时间、墙上消失；从未申请的提交不被盖章；重开不恢复旧批准）；管理端 UI 待 11.1 |
| TC-NEW-TSK-0144 | 跨班公开墙不可见 | P0 | FUNC | ⚠️ 后端已验证（`task_public_test.go`：两个班互相看不到对方公开内容；任务结束/关闭/软删后不展示）；家长端 UI 待 10.x |
| TC-NEW-TSK-0145 | 更新为个体任务强制关闭公开 | P0 | FUNC | ⚠️ 部分验证：有提交后 `assertTaskEditable` 会直接拒绝改 `target_student_id`，所以「班级任务→个体任务」的转换路径当前**不可达**；已验证的是公开墙侧排除个体任务（即使残留 `allow_public=true` 也不展示，`TestPublicWallNeverShowsIndividualTask`） |
| TC-NEW-TSK-0146 | 更新个体任务目标跨班被拒 | P0 | FUNC | ✅ |
| TC-NEW-TSK-0147 | 补交开关全链字段与默认值 | P0 | FUNC | ✅ `task_c5_t1_test.go`：老师/管理端创建编辑、老师/家长/管理端列表详情、默认 false |
| TC-NEW-TSK-0148 | 有效结束与补交规则一致 | P0 | FUNC | ✅ `task_c5_t1_test.go`：截止前/后、允许补交、个体/班级、上海午夜边界、管理端结束后拒绝；公开墙原行为不变 |
| TC-NEW-TSK-0149 | 管理端结束优先于补交开关 | P0 | FUNC | ✅ `TestTaskC5T1AllowLateSubmissionRoundTrip`：复用既有状态更新结束，切换补交开关不重开 |
| TC-NEW-TSK-0150 | 有提交后结构冻结与安全字段可改 | P0 | FUNC | ✅ `TestTaskC5T1TeacherEditFreeze` / `TestTaskC5T1AdminEditFreeze`：标题/学习关联/频率/日期/目标拒绝，说明/要求/公开/补交可改，软删提交不冻结 |
| TC-NEW-TSK-0151 | 补交字段迁移与 CI 真库门禁 | P0 | FUNC | ✅ `00016` 本地真实 MySQL Up/Down/Up；CI 新增 `^TestTaskC5T1` selector，skip/零测试失败 |
| TC-NEW-TSK-0152 | late daily/weekly 周期锚点跨端一致 | P0 | FUNC | ✅ `TestTaskC5T1LatePeriodAnchorAcrossEndpoints`：家长提交 date、家长当前周期、老师 period/pending 与周期汇总回应一致 |
| TC-NEW-TSK-0153 | 管理端 requirements 省略保留/空数组清空 | P0 | FUNC | ✅ `TestTaskC5T1AdminRequirementsPointerSemantics`：提交前后均可改，空白项 422，结构字段仍冻结 |
| TC-NEW-TSK-0154 | 老师结构编辑与家长首次提交竞态 | P0 | FUNC | ✅ `TestTaskC5T1TeacherStructuralEditRacesFirstSubmission`：真实 MySQL 行锁下首条提交落地后结构编辑必须拒绝 |
| TC-NEW-TSK-0155 | 活动仅结束不误触结构冻结 | P0 | FUNC | ✅ `TestTaskC5T1ActivityEndIgnoresUnchangedStructure`：有提交 + 未变标题/学习关联 + status=0 可整组结束 |
| TC-NEW-TSK-0156 | 老师更新契约最小安全字段 | P0 | FUNC | ✅ `TestTaskC5T1TeacherUpdateMinimalSafeFields` + HTTP binding：省略标题/学习关联/目标幼儿保留原值，显式 0 才改班级任务 |
| TC-NEW-TSK-0157 | 管理端标题/学习关联锁定态 | P0 | FUNC | ✅ `lockedFieldsForTask`：独立任务有提交、活动有/无提交分别锁定并给出准确文案；模板输入框同步禁用 |
| TC-NEW-TSK-0158 | 汇总回应锁内重算周期 | P0 | FUNC | ✅ `TestTaskC5T1BatchRespondRecomputesPeriodAfterTaskLock`：管理端结束与汇总回应并发时按锁后 end_date 周期处理 |
| TC-NEW-TSK-0159 | once 截止后补交读侧一致 | P0 | FUNC | ✅ `TestTaskC5T1OnceLateSubmissionVisibleAcrossParentSurfaces`：家长列表/详情/首页不再误报待提交，老师 pending 可见 |
| TC-NEW-TSK-0160 | 历史空白不误触结构冻结 | P0 | FUNC | ✅ `TestTaskC5T1AdminHistoricalWhitespaceDoesNotLockSafeUpdates`：已有提交时仅改说明/结束成功，标题/学习关联历史原值保留 |
| TC-NEW-TSK-0161 | admin 任务类型与请求体字段同步 | P0 | Contract | ✅ `taskUpdateBody.test.ts`：创建/更新/活动体均支持 requirements 与 allow_late_submission，TaskItem/TaskDetail 返回双字段；管理端表单快照与差异请求体同步 |
| TC-NEW-TSK-0162 | 个体任务历史目标失效不挡安全更新 | P0 | FUNC | ✅ `TestTaskC5T1TeacherMinimalUpdateAllowsInactiveHistoricalTarget`：已有提交 + 目标离园 + 省略 target_student_id，更新成功且目标不变 |
| TC-NEW-TSK-0163 | 省略标题/学习关联不误触结构锁 | P0 | FUNC | ✅ `TestTaskC5T1TeacherOmittedTitleAndLinkPreserveHistoricalWhitespace` / admin 空 learning_link：已有提交时仅更新显式变化字段 |
| TC-NEW-TSK-0164 | 老师更新锁冲突映射 503 | P0 | FUNC | ✅ `TestTaskC5T1TeacherUpdateMapsLockConflict`：真实 MySQL 1205 映射为 ErrTaskBusy |
| TC-NEW-TSK-0165 | 活动整组状态跨页派生 | P0 | FUNC | ✅ `activityFormStateFromDetails`：整组班级、混合状态、初始状态与公开基线均来自 details |
| TC-NEW-TSK-0166 | 管理端结束历史目标失效的个体补交任务 | P0 | FUNC | ✅ `TestTaskC5T1AdminEndIndividualLateTaskWithInactiveTarget`：已有提交 + 目标离园 + 省略 target_student_id + status=0 更新成功 |
| TC-NEW-TSK-0167 | 活动混合状态文案覆盖整组 | P0 | FUNC | ✅ `ACTIVITY_STATUS_MIXED_MESSAGE`：明确本活动各班级状态不一致，修改对整组所有班级生效 |
| TC-NEW-TSK-0168 | 首次提交写版本一与 submitted 历史 | P0 | FUNC | ✅ `TestTaskCheckinC5T2InitialSubmissionCreatesRevision`：真实 MySQL 验证 version=1、操作者/时间/内容与 submitted 事件同事务写入 |
| TC-NEW-TSK-0169 | 家长/老师历史分页与升序 | P0 | FUNC | ✅ `TestTaskCheckinC5T2HistoryPagination`：total 与分页元数据正确，家长/老师复用同一历史形状 |
| TC-NEW-TSK-0170 | 历史权限按园所/任务/孩子/角色收窄 | P0 | SEC | ✅ `TestTaskCheckinC5T2HistoryPermissionFiltering`：跨孩子、转班、跨园、别班老师与任务不匹配均拒绝 |
| TC-NEW-TSK-0171 | 历史回应快照与当前补充隔离 | P0 | FUNC | ✅ `TestTaskCheckinC5T2ResponseSnapshotIsolation`：modified 历史保留旧主回应/旧补充；同毫秒旧补充按严格响应 id 边界排除，不混入新版本 |
| TC-NEW-TSK-0172 | 历史不可覆盖 | P0 | FUNC | ✅ `TestTaskCheckinC5T2RevisionIsAppendOnly` / `TestTaskCheckinC5T2RevisionRejectsDeleteAndReplace`：MySQL 触发器拒绝 UPDATE/DELETE/REPLACE，原历史内容不变；`TestTaskCheckinC5T2ParentHardDeleteRejectsHistoryLoss`：直接硬删 checkin/task 被 RESTRICT 外键拒绝且历史保留；`TestTaskCheckinC5T2SoftDeleteKeepsRevision`：正常软删不级联历史 |
| TC-NEW-TSK-0173 | 当前提交与历史同事务回滚 | P0 | FUNC | ✅ `TestTaskCheckinC5T2RevisionTransactionRollback`：事务失败后 version/content 与历史全部回滚 |
| TC-NEW-TSK-0174 | 并发重复版本唯一 | P0 | FUNC | ✅ `TestTaskCheckinC5T2RevisionUniqueUnderConcurrency`：并发写同版本只留一条历史且不返回 5xx |
| TC-NEW-TSK-0175 | 00017 干净库回填与 Up/Down | P0 | FUNC | ✅ `TestTaskCheckinC5T2MigrationBackfillAndDown`：存量 version=1/submitted、actor/event_at/response_id 与快照正确；同毫秒旧补充不混入回填；软删不回填；重复 Up 不写双历史 |
| TC-NEW-TSK-0176 | 任务删除级联历史 | P0 | FUNC | ✅ `TestTaskCheckinC5T2TaskDeleteCascadesRevisions`：任务删除后 revision 硬删、提交保持软删 |
| TC-NEW-TSK-0177 | 历史事件与快照语义校验 | P0 | FUNC | ✅ `TestTaskCheckinC5T2RevisionRejectsInvalidEventSnapshot`：submitted 携带旧回应、modified/withdrawn 在 ResponseID>0 且缺主回应或补充快照、未知事件均拒绝且不落库 |
| TC-NEW-TSK-0178 | 账号合并迁移历史操作者 | P0 | SEC | ✅ `TestIdentityMerge_LeavesNoOrphanReferences` / `TestIdentityMerge_RollsBackWhenLaterStepFails`：actor_user_id 同事务迁移到正式账号，失败整体回滚，无 pending 孤儿引用 |
| TC-NEW-TSK-0179 | C5 写接口仅记录型且 legacy POST 不变 | P0 | FUNC | ✅ `TestTaskCheckinC5T3RejectsPublicAndLegacyTasksWithoutChangingLegacyPost`：public/voice/class_star/class_scope 的改/撤/重交均 409；旧 POST 仍接受语音等内容 |
| TC-NEW-TSK-0180 | 修改媒体三态与严格内容校验 | P0 | FUNC | ✅ `TestTaskCheckinC5T3UpdateMediaSemanticsAndStrictValidation` / `TestTaskCheckinC5T3RejectsPreservedLegacyAudioOnModifyAndResubmit`：省略保留/0 清空/正数替换；空提交、201 字（含空白绕过）、音频、非当前家长、错误 biz_type、软删媒体均 422 且不写历史；共同家长可保留原家长有效图片 |
| TC-NEW-TSK-0181 | 修改版本冲突与旧回应转历史 | P0 | FUNC | ✅ `TestTaskCheckinC5T3UpdatePreservesMediaAndMovesResponseToHistory` / `TestTaskCheckinC5T3VersionAndEffectiveEndConflicts`：版本加一、response_id=0、首次日期不变、旧主/补充回应快照与真实 actor 同事务写入 |
| TC-NEW-TSK-0182 | 撤回快照、幂等与 stale retry | P0 | FUNC | ✅ `TestTaskCheckinC5T3WithdrawSnapshotsResponseAndIsIdempotentAfterEnd` / `TestTaskCheckinC5T3ResubmitReusesRowAndRejectsStaleWithdraw`：首次撤回写快照/withdrawn_at/版本；结束后低版本重试幂等；重交后旧 DELETE 409 |
| TC-NEW-TSK-0183 | 同周期重交复用原行 | P0 | FUNC | ✅ `TestTaskCheckinC5T3ResubmitReusesRowAndRejectsStaleWithdraw`：版本加一、清撤回/response、保留首次 date、不插新行、resubmitted revision 不携带旧回应 |
| TC-NEW-TSK-0184 | daily/weekly/once 周期与补交结束边界 | P0 | FUNC | ✅ `TestTaskCheckinC5T3ResubmitPeriodBoundaries`：daily 同日、weekly 滚动 7 天、once 有效周期；跨周期 409，允许补交可重交，管理端 status=0 优先 |
| TC-NEW-TSK-0185 | 共同家长操作者与租户/孩子/任务权限 | P0 | SEC | ✅ `TestTaskCheckinC5T3CoParentActorAndPermissionBoundaries` / `TestTaskCheckinC5T3CrossTenantCheckinIsNotFound`：共同家长可改/撤/重交并记录 actor_user_id；跨孩子 403，真实跨园提交与转班不可见统一 404，不泄露租户存在性 |
| TC-NEW-TSK-0186 | 写接口并发一致性 | P0 | FUNC | ✅ `TestTaskCheckinC5T3Concurrent*` / `TestTaskCheckinC5T3SnapshotUsesCurrentReadAfterConcurrentResponse`：双击撤回幂等、并发修改只赢一个版本、重交与旧 DELETE 竞态不撤新版本、修改与老师回应无孤儿/重复历史；RR 旧快照下仍用锁定当前读取到刚提交的主/补充回应 |
| TC-NEW-TSK-0187 | revision 失败完整回滚 | P0 | FUNC | ✅ `TestTaskCheckinC5T3RevisionFailureRollsBackCurrentState`：MySQL trigger 令 modified/withdrawn/resubmitted 插入失败，当前内容/版本/撤回状态与历史全部回滚 |
| TC-NEW-TSK-0188 | 老师写路径拒绝 withdrawn | P0 | FUNC | ✅ `TestTaskCheckinC5T3TeacherWritesRejectWithdrawn` / `TestTaskCheckinC5T3BatchRespondSkipsWithdrawnSubmission` / `TestTaskCheckinC5T3CurrentReadsExcludeHistoricalSupplements`：单条/补充/仅撤回批量均 409，混合批量只回应有效提交；旧补充只留在 revision 快照，不重新挂到新主回应 |
| TC-NEW-TSK-0189 | 家长列表/详情读字段与写入口布尔 | P0 | FUNC | ✅ `TestTaskCheckinC5T4ListAndDetailReadFields`：creator、current_checkin 摘要、首次/最近时间、version/withdrawn、can_modify/can_withdraw、history_summary/history_total；列表不返回完整历史/回应 |
| TC-NEW-TSK-0190 | 主回应未读兼容存量与同秒边界 | P0 | FUNC | ✅ `TestTaskCheckinC5T4UnreadUsesCurrentResponseIDForLegacyRows` / `TestTaskCheckinC5T4UnreadIsolationSameSecondAndEndedTask` / `TestTaskCheckinC5T4ConcurrentReadMarksNeverMoveBackward`：直接读当前 response_id、`created_at >= last_read_at`、共同家长/多孩独立、已结束可清除；并发旧请求不使 `last_read_at` 回退或让已读回应重新变红 |
| TC-NEW-TSK-0191 | 撤回/重交后当前读状态 | P0 | FUNC | ✅ `TestTaskCheckinC5T4WithdrawnAndResubmittedReadState` / `TestTaskCheckinC5T4WithdrawReadSnapshotIsConsistent` / `TestTaskCheckinC5T4OnceWithdrawnIsNotSubmitted`：撤回三项布尔 false、不恢复修改/撤回入口、旧主/补充仅历史快照；重交版本递增且当前回应从空开始；daily/weekly/once 的周期提交与 current_checkin 同快照，撤回竞态不返回矛盾状态；once 撤回行仍保留但明确不计入已提交 |
| TC-NEW-TSK-0192 | 家长版本历史分页与快照 | P0 | FUNC | ✅ `TestTaskCheckinC5T4HistoryPaginationSnapshotsAndPermissions`：版本升序分页、total、旧主/补充快照、家长操作者仅“我/另一位家长” |
| TC-NEW-TSK-0193 | 家长版本历史权限与 HTTP 映射 | P0 | SEC | ✅ `TestTaskCheckinC5T4HistoryPaginationSnapshotsAndPermissions` / `TestParentTaskCheckinHistoryErrorMapsReadConflicts`：跨孩子 403，跨园/转班/不可见 404；新 GET 路由注册 |
| TC-NEW-TSK-0194 | 家长详情无 N+1 与 CI 真库门禁 | P0 | FUNC | ✅ `TestParentTaskDetailTeacherNicknameNoNPlusOne` 保持 10 次常数查询；`TestTaskCheckinC5T4TaskRulesShareCheckinSnapshot` / `TestTaskCheckinC5T4BusinessDateUsesFirstReadSnapshot` 用真实 MySQL 竞态钉住任务规则、业务日期与提交同快照（含首个一致性读前跨午夜）；CI 新增 C5-T4 selector，skip/零测试/关键用例缺失均失败 |
| TC-NEW-TSK-0195 | 老师提交列表展示版本与修改痕迹 | P0 | FUNC | ✅ `TestTaskCheckinC5T5TeacherCheckinsExposeRevisionTrace` / `TestTaskCheckinC5T5TeacherResponsesPreserveParentUpdatedAt`：真实 MySQL 验证 updated_at/version/withdrawn_at/history_summary/history_total；修改后旧主/补充只在历史，当前 supplements 为空；老师单条/批量/补充回应不刷新家长痕迹时间，家长真实修改仍刷新 |
| TC-NEW-TSK-0196 | 老师版本历史分页与快照 | P0 | FUNC | ✅ `TestTaskCheckinC5T5TeacherHistoryPaginationAndPermissions` / `TestTaskCheckinC5T5TeacherHistoryPageSizeLimit`：版本升序分页、total、操作者展示名、modified 旧主/补充快照；已结束任务仍可读；page_size 最大 50 |
| TC-NEW-TSK-0197 | 老师历史权限与 HTTP 映射 | P0 | SEC | ✅ `TestTaskCheckinC5T5TeacherHistoryPaginationAndPermissions` / `TestTaskCheckinC5T5TeacherHistoryRejectsCrossTenantAndDeleted` / `TestTeacherTaskCheckinHistoryErrorMapsReadConflicts`：别班、跨园、任务/提交不匹配、已删除均 404；403/422/500 映射明确，新 GET 路由注册 |
| TC-NEW-TSK-0198 | 撤回移出当前队列与统计 | P0 | FUNC | ✅ `TestTaskCheckinC5T5WithdrawnLeavesCurrentQueuesAndStats`：submission/participant/responded/pending 与列表 pending 均为 0，撤回孩子计入 unsubmitted；pending/responded 队列为空，全部列表保留撤回痕迹 |
| TC-NEW-TSK-0199 | 修改计一条并重新回应后清空当前补充 | P0 | FUNC | ✅ `TestTaskCheckinC5T5ModifiedCountsOnceAndReresponseStartsClean`：修改后 submission=1、participant=1、pending=1、responded=0；重新回应后只展示新主/新补充，旧补充仅历史 |
| TC-NEW-TSK-0200 | 老师统计范围不回归 | P0 | FUNC | ✅ `TestTaskCheckinC5T5StatsScopeIndividualTransferActivityEnded`：班级/个体/活动/已结束任务口径正确；转班孩子退出当前分母但保留有效历史参与，个体目标失效返回 0 |
| TC-NEW-TSK-0201 | 撤回与老师单条回应并发一致 | P0 | FUNC | ✅ `TestTaskCheckinC5T5ConcurrentWithdrawAndTeacherResponse`：真实 MySQL 行锁竞态下撤回成功、回应最多成功一次，current response_id=0、version=2、历史仅一条 withdrawn，统计排除 |
| TC-NEW-TSK-0202 | 撤回与批量回应并发一致 | P0 | FUNC | ✅ `TestTaskCheckinC5T5ConcurrentBatchResponseSkipsWithdrawn`：批量只回应有效孩子，撤回孩子 response_id=0，统计为 1 提交/1 回应/1 未提交 |
| TC-NEW-TSK-0203 | 老师反馈统计排除撤回 | P0 | FUNC | ✅ `TestTaskCheckinC5T5FeedbackSummaryExcludesWithdrawn`：撤回后旧回应不进入当前反馈分母与按孩子统计 |
| TC-NEW-TSK-0204 | C5-T5 CI fail-closed 真库门禁 | P0 | FUNC | ✅ CI 新增 `^(TestTaskCheckinC5T5|TestTeacherTaskCheckinHistoryErrorMapsReadConflicts)` selector；skip、零测试、关键用例缺失均失败 |
| TC-NEW-TSK-0205 | 老师提交列表共享读快照 | P0 | FUNC | ✅ `TestTaskCheckinC5T5CheckinsShareReadSnapshot`：真实 MySQL 在提交查询后并发撤回，返回的 version/content/history_total/history_summary 仍来自同一 RR 快照 |
| TC-NEW-TSK-0206 | 老师提交列表历史摘要与主回应无 N+1 | P0 | FUNC | ✅ `TestTaskCheckinC5T5CheckinsLoadHistoryInOneQuery`：整页最近历史与总数通过一次 ROW_NUMBER 窗口查询加载，主回应通过一次 IN 批量查询加载；已回应字段与内容保持不变 |
| TC-NEW-TSK-0207 | 老师列表服务端筛选与完整 stats | P0 | FUNC | ✅ `TestTeacherTaskC5T6BListFiltersAndStats`：真实 MySQL 覆盖 all/active/pending/todo/ended/completed、未知值回落、分页 total 与 pending_responses 提交数口径；pending/todo 可交叉 |
| TC-NEW-TSK-0208 | 修改与撤回的列表统计一致 | P0 | FUNC | ✅ `TestTeacherTaskC5T6BWithdrawnAndModifiedListMetrics`：修改仍计一次参与并回待回应；撤回移出参与/待回应/本周期并计入未提交；重交恢复一条待回应 |
| TC-NEW-TSK-0209 | 转班、未绑定与租户边界 | P0 | SEC | ✅ `TestTeacherTaskC5T6BTransferUnboundAndTenantScope`：列表与详情 stats 的当前参与/转班拆分、未提交与未绑定拆分、失效个体目标、别园任务与 stats 不泄漏 |
| TC-NEW-TSK-0210 | 活动身份与 legacy 兼容 | P0 | FUNC | ✅ `TestTeacherTaskC5T6BActivityIdentityVisibleForEditLock` / `TestTeacherTaskC5T6BRecordOnlyKeepsLegacyAPCompatible`：详情/列表返回 activity_id；record_only 仅影响 A 页面子集，默认 API 保留 legacy |
| TC-NEW-TSK-0211 | C5-T6b CI 与 A 页面静态门禁 | P0 | FUNC | ✅ CI 新增 `^TestTeacherTaskC5T6B` fail-closed selector；`teacher/tests/task-record-ui.test.mjs` 覆盖记录型判别、有效结束、编辑冻结、请求体、历史标签与 A 页面禁用能力/导航 |
| TC-NEW-TSK-0212 | 老师列表与汇总共享 RR 快照 | P0 | FUNC | ✅ `TestTeacherTaskC5T6BListReadSnapshotSurvivesConcurrentWithdraw`：真实 MySQL 在列表指标读后、stats 指标读前并发撤回，卡片待回应与 stats 始终一致 |
| TC-NEW-TSK-0213 | 撤回后编辑冻结与失效目标保存 | P0 | FUNC | ✅ `TestTeacherTaskC5T6BSubmissionHistorySurvivesWithdraw` / `TestTeacherTaskC5T6BInactiveTargetWithoutHistoryAllowsSafeUpdate`：历史计数包含撤回；无历史目标转班可保留原目标改说明，新目标仍校验归属 |
| TC-NEW-TSK-0214 | 上海业务日与详情返回刷新 | P0 | FUNC | ✅ `teacher/tests/task-record-ui.test.mjs` 覆盖 Asia/Shanghai 午夜边界、服务端 business_date 优先、10 `onShow` 刷新与 10a 失效目标保留 |
| TC-NEW-TSK-0215 | 旧回应提示与原型字体资产 | P0 | FUNC | ✅ `TestTeacherTaskC5T6BPriorResponseFlagRequiresActualResponse` / UI 测试：回应前修改为 false，旧回应挤出最近三条后仍为 true；字体引用全部为仓库内资产且无外链 |
| TC-NEW-TSK-0216 | 老师 09 DNA 与 G9 v1 页集门禁 | P1 | FUNC | ✅ #318 静态：09/10/10a 使用批准 DNA token、无 legacy 品牌渐变/暖阴影；10 排除状态不在 v1 manifest/gallery/shots，10a `late` 纳入 v1；runtime / 视觉证据 pending #326，未 accept |
| TC-NEW-TSK-0217 | 老师 10 DNA 单条/补充/历史 | P1 | FUNC | ✅ #318 静态：10 保留单条回应、补充回应、append-only 分页历史，且无名单、邀请提醒、选中批量、部分失败、语音与手动结束/撤回；真实点击 pending #326 |
| TC-NEW-TSK-0218 | 老师 10a DNA 补交创建/编辑 | P1 | FUNC | ✅ #318 静态：10a 创建与锁定编辑均发送 `allow_late_submission`，活动任务禁用；`state=late` 为 v1；真实点击与 390×844 视觉 pending #326 |

### 园方任务统计分页

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-ATS-0001 | 活动与独立任务保持服务端顺序，翻页可访问全部指标 | P1 | UI | ✅ Vitest 与 Chromium |
| TC-NEW-ATS-0002 | 标题搜索覆盖全量结果，缩小或清除筛选时回到第一页 | P1 | UI | ✅ Vitest 与 Chromium |
| TC-NEW-ATS-0003 | 单独显示任务统计加载，区分空结果、掉线与重试 | P1 | UI | ✅ Vitest 与 Chromium |

### 家长消息作用域与详情（A04 / #306）

> 行为与验收以 #290 / #306 为准；接口形状见 `backend/api/api-common.md` 消息段。
> 页面验收绑定既有 `TC-PRN-MSG-001`；晨检通知去重继续绑定 `TC-NEW-HTH-0008`。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-MSG-0001 | 消息五个端点显式经过 consent，未同意 40301 且无标题/正文 | P0 | SEC | ✅ `TestRouterMessageRoutesRequireConsent` / `TestRouterMessageRoutesRegistered` |
| TC-NEW-MSG-0002 | global / child / unknown 显式契约，system 晨检按 child 回填 | P0 | SEC | ✅ `TestMessageServiceSystemHealthCheckCountsAsChild` / `TestMessageContextMigrationBackfillAndDown` / 既有 writer 回归 |
| TC-NEW-MSG-0003 | 旧消息只按权威业务记录回填，无法派生保持 unknown 且排除 | P0 | Integration | ✅ `TestMessageServiceListExcludesUnknownLegacyRows` / `TestMessageContextMigrationBackfillAndDown` |
| TC-NEW-MSG-0004 | 列表/详情/未读/单条已读/全部已读共用当前孩子作用域 | P0 | Integration | ✅ `TestMessageServiceScopeAcrossListDetailUnreadAndReadAll` |
| TC-NEW-MSG-0005 | global 与 child 分开计数，read-all 不影响另一个孩子 | P0 | Integration | ✅ `TestMessageServiceScopeAcrossListDetailUnreadAndReadAll` / `TestMessageServiceReadAllScopeCanTargetGlobalOrChild` |
| TC-NEW-MSG-0006 | 无 action_path 消息可读完整详情，读取不自动已读 | P1 | Integration | ✅ `TestMessageServiceScopeAcrossListDetailUnreadAndReadAll` |
| TC-NEW-MSG-0007 | 00020 迁移干净库 Up/Down/Up 与回填幂等 | P0 | Integration | ✅ `TestMessageContextMigrationBackfillAndDown`；`dbcheck messages` 索引正确、夹具 0 残留 |
| TC-NEW-MSG-0008 | 家长 30 页 default/empty/detail/child-switch/unknown/consent 状态 | P1 | Frontend | PENDING：`parent/tests/messages-page.test.mjs` 已覆盖；390×844 六态真实 DevTools/DNA evidence 待 #325 验收 |

## 班级相册（ALB）— 老师端班级相册

> 对应 OpenSpec 变更 `class-album-parent-sharing`（旧 B20 切片 `class-album` 已并入）。
> 规格见 `openspec/changes/class-album-parent-sharing/specs/class-album/spec.md`；
> 契约见 `backend/api/api-teacher/10-album.md`。B20（2026-10-30）落地创建/列表/详情，
> OS-ALB-2（2026-11-01）落地发布状态机、编辑/软删/审计与照片-幼儿关联。
> 状态：✅ = 服务层用真实 MySQL 夹具验证（`server/internal/service/teacher_album_test.go`，9960xx 夹具，硬删 0 残留）。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-ALB-0001 | 创建含 3 张照片的相册且照片按提交顺序保存 | P0 | Unit | ✅ `TestTeacherAlbumCreateThreePhotos` |
| TC-NEW-ALB-0002 | 没有照片时拒绝创建 | P0 | Unit | ✅ `TestTeacherAlbumCreateRejectsNoPhotos` |
| TC-NEW-ALB-0003 | 统计跨月：本月新增只算本月 album_date，软删/别班不计 | P0 | Unit | ✅ `TestTeacherAlbumStatsAcrossMonths` |
| TC-NEW-ALB-0004 | 分类筛选只返回该分类，日期倒序；非法筛选值 422 | P0 | Unit | ✅ `TestTeacherAlbumListFilterByCategory` |
| TC-NEW-ALB-0005 | 详情返回全部照片且顺序与创建时一致 | P0 | Unit | ✅ `TestTeacherAlbumDetailPhotoOrder` |
| TC-NEW-ALB-0006 | 跨班/跨园读取 404，创建只能落在当前班 | P0 | Unit | ✅ `TestTeacherAlbumIsolation` |
| TC-NEW-ALB-0007 | 非法分类拒绝创建 | P0 | Unit | ✅ `TestTeacherAlbumCreateRejectsInvalidCategory` |
| TC-NEW-ALB-0008 | 新建相册默认草稿，家长视图（只查 published）不可见；状态筛选与非法状态 422 | P0 | Unit | ✅ `TestTeacherAlbumCreateDefaultsToDraft` |
| TC-NEW-ALB-0009 | 统计只算已发布：草稿/下架/软删都不计入 | P0 | Unit | ✅ `TestTeacherAlbumStatsOnlyPublished` |
| TC-NEW-ALB-0010 | 发布草稿落库 published_at/by 并对家长视图可见；重复发布与无照片发布 422 | P0 | Unit | ✅ `TestTeacherAlbumPublish` |
| TC-NEW-ALB-0011 | 下架后家长视图立即不可见；非法转换 422；可重新上架 | P0 | Unit | ✅ `TestTeacherAlbumUnpublishAndInvalidTransitions` |
| TC-NEW-ALB-0012 | 同班任一老师可发布/编辑并写审计（操作人、动作、标题与状态） | P0 | Unit | ✅ `TestTeacherAlbumAnyTeacherCanOperateAndAudit` |
| TC-NEW-ALB-0013 | G1 班内共享常开：旧 opt-out 与相册级兜底均不再产生未授权照片计数，兼容字段恒为 0 | P0 | Unit | ✅ `TestTeacherAlbumUnauthorizedPhotoCountStaysZeroForLegacyOptOut`、`TestTeacherAlbumUnauthorizedCountIgnoresLegacyGuardianOptOut` |
| TC-NEW-ALB-0014 | 编辑已发布相册立即生效：照片 ID 保留、未提交照片硬删、photo_count/cover_url 重算、幂等 | P0 | Unit | ✅ `TestTeacherAlbumEditRecalculatesAndKeepsPhotoIDs` |
| TC-NEW-ALB-0015 | 软删后老师详情 404、家长视图不可见、统计清零；重复删除 404 | P0 | Unit | ✅ `TestTeacherAlbumSoftDeleteHidesEverywhere` |
| TC-NEW-ALB-0016 | 从成长记录选图自动带出关联幼儿并回填 file_id | P0 | Unit | ✅ `TestTeacherAlbumGrowthMediaAutoLinksStudents` |
| TC-NEW-ALB-0017 | 显式 student_ids 覆盖自动值；关联回读；越权 file_id/媒体/跨班幼儿拒绝 | P0 | Unit | ✅ `TestTeacherAlbumExplicitStudentsOverrideAndRejectForeignInputs` |
| TC-NEW-ALB-0018 | 园长只读查看本园相册并下架：列表园所隔离/筛选/分页、详情照片与参与者、下架后状态与审计、重复下架幂等、草稿 422、跨园/软删 404 | P0 | Unit | ✅ `TestAdminAlbumListIsolationAndFilters`、`TestAdminAlbumListPaginationAndOrder`、`TestAdminAlbumDetailPhotosAndParticipants`、`TestAdminAlbumUnpublishWritesAuditAndHidesFromParent`、`TestAdminAlbumUnpublishIdempotentAndRejectsDraft` |
| TC-NEW-ALB-0019 | 园长不能编辑相册：真实路由表无创建/编辑/删除端点 | P0 | Unit | ✅ `TestAdminAlbumRoutesHaveNoEditEndpoint` |
| TC-NEW-ALB-0020 | 毕业后保留 90 天只读：90 天整在窗口内、超过 1ns 拒绝；窗口起点由状态变更写入 | P0 | Unit | ✅ 读取端 `TestParentClassAlbumGraduationWindow`（OS-ALB-4）；写入端 `TestStudentStatusChangedAtOnStatusUpdate`（1→2 写 now、2→1 清空、2→2 不刷新） |
| TC-NEW-ALB-0021 | 毕业 >90 天 / 退学转园 / 历史无 `status_changed_at`：列表空、详情 404；退学写入时间 | P0 | Unit | ✅ 读取端 `TestParentClassAlbumRetentionDenied`（OS-ALB-4）；写入端 `TestStudentStatusChangedAtOnLeaveAndHistoricalRows` |
| TC-NEW-ALB-0022 | 软删相册满 180 天清理：只删到期的，最近软删/未删除保留，关联全删、审计保留、幂等 | P0 | Unit | ✅ `TestAlbumRetentionCleanupExpiresAfter180Days`；守卫 `TestAlbumRetentionDryRunDeletesNothing`、`TestAlbumRetentionCleanupInBatches` |
| TC-NEW-ALB-0023 | 老师相册 default/empty/expired 状态：到期保留大图浏览，授权未 ready 或到期时上传/编辑/发布/下架/删除/重试/提交零调用 | P0 | Frontend | ✅ `teacher/tests/album-page.test.mjs` |
| TC-NEW-ALB-0024 | 编辑已发布相册时常驻“保存后家长端立即生效”告警，草稿不显示 | P0 | Frontend | ✅ `teacher/tests/album-page.test.mjs` |
| TC-NEW-ALB-0025 | 大图签名错误只刷新当前相册详情并保留索引，不退化刷新列表 | P0 | Frontend | ✅ `teacher/tests/album-page.test.mjs` |

### OS-ALB-2 执行记录（2026-11-01）

- 状态机：创建即 `draft`；`publish` 允许 draft/unpublished → published；`unpublish` 仅 published → unpublished；非法转换 422；编辑不改变状态；软删保留行。
- 统计口径：`Stats` 只统计 `status=published` 且未软删；软删由 GORM `deleted_at` 自动排除。
- 照片-幼儿关联：`album_students`（相册级）+ `album_photo_students`（照片级）；从 `growth_media` 选图按 `growth_log_students` 自动带出，显式 `student_ids` 覆盖；`file_id` 经 `files` 校验上传者在本园拥有老师角色（`files` 无园所列，无法绕过角色判断）。
- 审计：`operation_logs` 写 `module=albums`、`action=publish|unpublish|edit|delete`、`target_type=album`，detail 含标题与状态。
- 测试：`cd server && go test ./internal/service/ -run 'TestTeacherAlbum' -count=1 -timeout 600s` → ok（22 个 Test 函数 = TC 0001–0017 + 5 个守卫用例）；夹具 9960xx 全部硬删，0 残留。
- 未覆盖（留给后续切片）：家长端班级相册与照片级隐私过滤（5.x）、管理端只读/下架（6.x）、老师端页面（7.x）、`albumretention` 清理命令（10.1）。

### OS-ALB-5 执行记录（2026-11-01）

- 端点：`GET /admin/albums`、`GET /admin/albums/:id`、`POST /admin/albums/:id/unpublish`；契约 `backend/api/api-admin/22-albums.md`。
- 只读与下架：列表按当前管理员园所收敛（`middleware.GetKindergartenID`，0 → 403），可按 `class_id/status/category` 筛选，`album_date DESC, id DESC`；详情返回照片 + 照片级幼儿 + 相册级参与者；草稿/已下架园长可读，跨园/软删/不存在 404。
- 下架：仅 `published` 可迁移；重复下架幂等成功（`changed=false`，不重复写审计）；草稿 422；审计写 `module=albums`、`action=unpublish`、`target_type=album`，detail 含标题/班级/状态迁移 + 操作人/时间/IP/UA。家长端只查 `status=published`，下架后立即不可见。
- 禁止编辑：albums 组只注册上述 3 条路由，无 `POST /admin/albums`、无 `PUT/PATCH/DELETE`；`TestAdminAlbumRoutesHaveNoEditEndpoint` 对真实路由表断言。
- 权限登记：新增 admin 路由必须在 `server/internal/middleware/admin_perm.go` 登记权限码（`NewRouter` 启动自检）。经主会话批准补 3 条：列表/详情 → `growth:view`，下架 → `growth:manage`（相册内容归成长记录权限域，不新增 `album:*` 码；与 `leaves → attendance:view` 的近似处理一致）。
- 测试：`cd server && go test ./internal/service/ -run 'TestAdminAlbum' -count=1 -timeout 600s` → ok（7 个 Test 函数）；`go test ./internal/app/ -run TestAdminPermissionRegistryCoversAllRoutes` → ok；夹具 9981xx 全部硬删，0 残留。

### OS-ALB-9 执行记录（2026-11-01）

- 清理服务：`AlbumRetentionService.CleanupExpiredAlbums(ctx, now, batchSize)` 只处理 `deleted_at IS NOT NULL AND deleted_at <= now-180d`；每批一个事务，顺序为「照片级关联 → 照片 → 相册级关联 → 相册」，每条删除都重复到期条件（批内相册若被并发恢复，其内容不被连带硬删）；`batch-size<=0` 回落 100；失败向上返回，不静默跳过。
- 审计保留：`operation_logs` 不在清理范围内，相册行删除后仍可按 `target_type=album,target_id` 追查。
- 命令：`go run ./cmd/albumretention [-dry-run] [-batch-size 100]`；读 `configs/app.ini`（`CONFIG_PATH` 可覆盖），输出只有截止时间/计数/耗时，不打印 DSN；连接错误里的 DSN 也会被替换为 `<dsn>`。
- 命令实测（测试夹具 9969xx，执行后已硬删）：插入 1 本软删 181 天、2 张照片的相册 → `-dry-run` 输出「相册 1、照片 2、照片级关联 2、相册级参与者 1，未删除任何数据」且库中行仍在 → `-batch-size 1` 输出「已清理 1 本」→ 复查 `albums=0 / album_photos=0 / album_students=0 / album_photo_students=0 / audit_logs=1`。验收前确认开发库无其它到期软删相册（`albums` 表为空），未触碰真实内容。
- 学生状态时间：`UpdateStudentStatus` 在状态真实变化时写 `status_changed_at=now`（2/3）或清空（0/1），同状态不刷新窗口起点，历史 2/3 空值不回填；`UpdateStudent` 请求不含状态，整行 Save 原样保留已有时间戳（编辑不延长留存窗口）。
- 指标：Phase 1 只写结构化 slog（`album_publish` / `album_parent_view` / `album_opt_out`），字段仅 ID/计数/role；`album_photo_save`、`album_complaint` 属客户端行为，Phase 1 由前端 `uni.reportAnalytics` 记录，本切片不新增后端端点。指标不是行为验收，不单列 TC。
- 指标调用点（经主会话批准补 3 个文件）：发布成功写 `album_publish`（`teacher_album_service.go`，照片数取实际照片）；家长详情成功返回写 `album_parent_view`（`parent_album_service.go`，张数与响应 `visible_photo_count` 一致，404 不记）；设置真实「开 → 关」写 `album_opt_out`（`parent_portal_service.go`，落库成功后、重复关闭与重新开启都不记）。
- 测试：`cd server && go test ./internal/service/ -run 'TestAlbumRetention|TestAlbumMetric|TestStudentStatusChangedAt|Test.*EmitsMetricEvent' -count=1 -timeout 600s` → ok（10 个 Test 函数，含 3 个调用点用例）；`go build ./...`、`go vet ./internal/... ./cmd/albumretention/`、`golangci-lint run` 通过；夹具 9962xx/9963xx 全部硬删，0 残留。
- 未覆盖：`PUT /admin/students/:id` 契约不含 `status`，编辑路径不触发状态迁移（只保证不覆盖已有 `status_changed_at`）。

## 家长隐私设置（PPS）— 班内共享 / 园外分享 / 老师端联系方式

> **历史口径**：以下 PPS-0003/0004 的班内共享撤回语义已由 G1（#88/#291）supersede；
> A03 验收以文末「媒体严格 resolver 与家长相册（MEDIA）」为准。

> 对应 OpenSpec 变更 `class-album-parent-sharing` 的任务 4.1–4.4。
> 规格见 `openspec/changes/class-album-parent-sharing/specs/parent-privacy-settings/spec.md`；
> 契约见 `backend/api/api-parent/11-settings.md` 与 `backend/api/api-teacher/09-class-and-tasks.md`。
> 状态：✅ = 服务层用真实 MySQL 夹具验证；⏸ = 依赖后续切片（家长相册 / 设置页 UI）。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-PPS-0001 | 无设置行时班内共享开、园外分享关、向老师展示手机号开 | P0 | Unit | ✅ `TestParentSettings_DefaultBeforeAnyWrite` |
| TC-NEW-PPS-0002 | 已有设置保留旧 `allow_growth_share` 的值作为班内共享，园外分享不被改成开启 | P0 | Unit | ✅ `TestParentSettings_MigratedLegacyValuePreserved` |
| TC-NEW-PPS-0003 | 历史：关闭班内共享后其他家长看不到合影（已由 G1 supersede） | P0 | Unit | ✅ 当前语义：存量 `false` 视为开启，`TestParentClassAlbumLegacyOptOutDoesNotHideSharedPhoto` |
| TC-NEW-PPS-0004 | 历史：重新开启班内共享后照片恢复可见（已由 G1 supersede） | P0 | Unit | ✅ 当前语义：G1 常开，`TestParentClassAlbumLegacyOptOutKeepsGroupPhotos` |
| TC-NEW-PPS-0005 | Phase 1 设置页只展示班内共享，不出现可用的园外分享开关 | P1 | FUNC | ⏸ 待家长端设置页（8.4） |
| TC-NEW-PPS-0006 | 家长关闭 `show_phone_to_teacher` 时，老师端详情不返回该家长手机号（键缺省） | P0 | Unit | ✅ `TestTeacherClassStudentParentsPhoneFiltering` |
| TC-NEW-PPS-0007 | 家长开启时，老师端详情返回脱敏手机号 | P0 | Unit | ✅ `TestTeacherClassStudentParentsPhoneFiltering` |
| TC-NEW-PPS-0008 | 多家长逐个过滤：只隐藏关闭者的手机号；无设置行默认展示 | P0 | Unit | ✅ `TestTeacherClassStudentParentsPhoneFiltering` |

> 旧键入参兼容（`allow_growth_share` 映射到班内共享、新旧同传以新键为准、旧列镜像）
> 由守卫用例 `TestParentSettings_LegacyKeyMapsToClassShare` 覆盖，不单列 TC。
> 老师端无绑定幼儿返回 `[]`、跨班/跨园 404 由 `TestTeacherClassStudentParentsEmptyWhenNoBindings`
> 与 `TestTeacherClassStudentParentsIsolation` 守卫。

### OS-ALB-3 执行记录（2026-11-01）

- 设置读写：`parentSettings` 改用 `AllowClassShare` / `AllowExternalShare`；`asResponse` 不再返回旧键；upsert 列含两个新列，并把班内共享值镜像写入旧列 `allow_growth_share`（回滚一致性）。
- 旧键兼容：`privacy.allow_growth_share` 仅在写入边界映射到 `allow_class_share`；新旧键同传时新键优先，结果与 map 遍历顺序无关。
- 老师端联系方式：`GET /teacher/class/students/:id` 返回 `student` + `parents[]`；手机号按每个家长在当前园所的 `show_phone_to_teacher` 逐个过滤，关闭时键缺省；无 User 行的绑定跳过；手机号复用 `maskPhone` 脱敏。
- 测试：`cd server && go test ./internal/service/ -run 'TestParentSettings|TestTeacherClassStudentParents' -count=1 -timeout 600s` → ok；夹具 99200000x / 9930xx 全部硬删，0 残留。

## 家长端班级相册（PCA）— 已发布可见 / 我的孩子 / 班内共享 / 留存

> **历史口径**：PCA-0005/0006 的 opt-out 整张隐藏已由 G1 supersede；A03 验收以文末
> 「媒体严格 resolver 与家长相册（MEDIA）」为准。

> 对应 OpenSpec 变更 `class-album-parent-sharing` 的任务 5.1–5.6。
> 规格见 `openspec/changes/class-album-parent-sharing/specs/parent-class-album/spec.md`；
> 契约见 `backend/api/api-parent/13-class-albums.md`（`12` 已被 `12-health.md` 占用，
> 按任务 5.5「或项目现有编号的下一个」落为 13）。
> 状态：✅ = 服务层用真实 MySQL 夹具验证（`server/internal/service/parent_class_album_test.go`，9971xx 夹具，硬删 0 残留）。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-PCA-0001 | 已发布相册在列表与详情可见，列表只给元信息与 `visible_photo_count` | P0 | Unit | ✅ `TestParentClassAlbumPublishedVisible` |
| TC-NEW-PCA-0002 | 草稿/下架/软删相册不在列表、详情 404；空相册只给元信息 | P0 | Unit | ✅ `TestParentClassAlbumOnlyPublishedVisible` |
| TC-NEW-PCA-0003 | 「我的孩子」照片级过滤：不含自己孩子的照片不可见 | P0 | Unit | ✅ `TestParentClassAlbumFiltersByMyChild` |
| TC-NEW-PCA-0004 | 未逐张标记的照片按相册级参与者兜底 | P0 | Unit | ✅ `TestParentClassAlbumAlbumLevelFallback` |
| TC-NEW-PCA-0005 | G1 班内共享常开：存量 `allow_class_share=false` 不隐藏含其他孩子的合影 | P0 | Unit | ✅ `TestParentClassAlbumLegacyOptOutDoesNotHideSharedPhoto`、`TestParentClassAlbumLegacyOptOutKeepsGroupPhotos` |
| TC-NEW-PCA-0006 | 关闭共享的幼儿自己的家长仍只看到包含自己孩子的照片 | P0 | Unit | ✅ `TestParentClassAlbumOptOutOwnParentStillSees` |
| TC-NEW-PCA-0007 | 跨园/未关联班级相册 404；列表包含当前班级与明确关联当前孩子的历史班级相册 | P0 | Unit | ✅ `TestParentClassAlbumIsolation`、`TestParentClassAlbumTransferKeepsHistoricalResourceAccess` |
| TC-NEW-PCA-0008 | 12 张里 5 张可见，过滤后保持老师创建顺序 | P0 | Unit | ✅ `TestParentClassAlbumDetailKeepsOrder` |
| TC-NEW-PCA-0009 | 毕业 90 天内只读可访问；90 天整在窗口内、超过 1ns 立即拒绝 | P0 | Unit | ✅ `TestParentClassAlbumGraduationWindow` |
| TC-NEW-PCA-0010 | 毕业 >90 天、退学/转园、无 `status_changed_at`：列表空、详情 404 | P0 | Unit | ✅ `TestParentClassAlbumRetentionDenied` |

> 守卫用例（不单列 TC）：多监护人存量 `false` 设置不再影响班内共享
> （`TestParentClassAlbumLegacyMultiGuardianSettingsIgnored`）、自己的孩子仍按当前孩子过滤
> （`TestParentClassAlbumCurrentChildFilterIndependentOfLegacySettings`）、多孩按当前孩子
> （`TestParentClassAlbumMultiChildUsesCurrentChild`）、列表查询最多 5 / 详情最多 4、无 N+1
> （`TestParentClassAlbumList_NoNPlusOne`）、清理后 0 残留（`TestParentClassAlbum_CleanupLeavesNoResidue`）。

### OS-ALB-4 执行记录（2026-11-01）

- 端点：`GET /parent/class-albums`、`GET /parent/class-albums/:id`；契约 `backend/api/api-parent/13-class-albums.md`。
- 可见性：只查 `status=published` 且未软删的相册；照片级关联优先、相册级参与者兜底；G1 起班内共享常开，旧 opt-out 与园所开关均视为开启。`cover_urls` 只取**可见照片**前 3 张，避免列表泄露不可见照片。
- 留存：毕业按 `status_changed_at` 起算 90 天（`<= 90d` 放行）；无时间戳按已过期（不用 `updated_at` 猜）；`status=3` 立即拒绝。
- 性能：列表最多 5 条查询、详情最多 4 条；`TestParentClassAlbumList_NoNPlusOne` 同时断言整页与单条列表查询数一致。
- 反事实验证：`testPCALAlbumOptOut` 三张照片都把查看者 A 直接关联——`{A,C}`、`{A,E}`、对照 `{A}`。G1 后 `TestParentClassAlbumLegacyOptOutKeepsGroupPhotos` 与 `TestParentClassAlbumLegacyMultiGuardianSettingsIgnored` 仍要求三张都可见，防止旧 opt-out 过滤回归。
- 错误映射：`parent_portal.go` 抽出 `writeParentClassAlbumError`，`TestWriteParentClassAlbumErrorMapsSentinels` 覆盖 404/403/500；401 属统一鉴权中间件，不在 handler 层重复测。
- 测试：`cd server && go test ./internal/service/ -run 'TestParentClassAlbum' -count=1 -timeout 600s`；夹具 9971xx 全部硬删，0 残留。

## 班级相册全班视图（CAW）— Phase 2-A

> **历史口径**：G1 起班内共享常开，旧园所开关与 opt-out 不再限制家长端；A03 验收以文末
> 「媒体严格 resolver 与家长相册（MEDIA）」为准。

> 对应 OpenSpec 变更 `class-album-classwide` 的任务 1.1–3.4。
> 规格见 `openspec/changes/class-album-classwide/specs/class-album-classwide/spec.md`；
> 契约见 `backend/api/api-parent/13-class-albums.md`（`scope` / `classwide_enabled`）与
> `backend/api/api-admin/18-settings.md`（`album.classwide_enabled`）。
> 服务层用例打真实 MySQL（9912xx / 9971xx 夹具，硬删 0 残留）。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-CAW-0001 | 管理端兼容开关未配置时默认 `false`；家长端仍按 G1 视为开启 | P0 | Unit | ✅ `TestSettingsClasswideDefaultsFalse` |
| TC-NEW-CAW-0002 | 管理员开启/关闭落库并写审计；只改其它块时开关保持 | P0 | Unit | ✅ `TestSettingsClasswideUpdateAndAudit` |
| TC-NEW-CAW-0003 | 不传 scope 与显式 `mine` 等价；兼容字段恒为 `true` | P0 | Unit | ✅ `TestParentClassAlbumScopeDefaultsToMine` |
| TC-NEW-CAW-0004 | `scope=all` 返回当前班级全班照片，不应用存量 opt-out；`mine` 不回归 | P0 | Unit | ✅ `TestParentClassAlbumClasswideAll` |
| TC-NEW-CAW-0005 | 无设置行 / 显式 `false` 均视为开启，`scope=all` 不返回 403 | P0 | Unit | ✅ `TestParentClassAlbumLegacyClasswideFalseTreatedAsOpen` |
| TC-NEW-CAW-0006 | 全班视图不应用存量 opt-out，返回相册全部照片 | P0 | Unit | ✅ `TestParentClassAlbumClasswideIgnoresLegacyOptOut` |
| TC-NEW-CAW-0007 | 自己的孩子关闭共享时，全班视图仍返回全部照片 | P0 | Unit | ✅ `TestParentClassAlbumClasswideOwnChildVisible` |
| TC-NEW-CAW-0008 | 有权限管理员仍可读取/更新兼容开关，但家长端 G1 行为不随其关闭 | P0 | E2E | ✅ 后端 + 管理端构建；⏳ 真实管理端交互（无管理员凭据） |
| TC-NEW-CAW-0009 | 无设置权限的管理员不能修改开关 | P1 | Integration | ⏳ 复用现有 RBAC（`PUT /admin/settings` → `system:kindergarten`），无独立自动化 |
| TC-NEW-CAW-0010 | G1 起全班切换不再受园所开关控制 | P0 | DevTools | ⏳ 待 DevTools 真实点击（逻辑由 `TestParentClassAlbumListClasswideFlag` 覆盖） |
| TC-NEW-CAW-0011 | G1 起全班切换不受兼容开关影响，按 `scope=all` 重取 | P0 | DevTools + Unit | ✅ 列表 flag 单测 `TestParentClassAlbumListClasswideFlag`；⏳ 端上切换待真实后端 E2E |

> 守卫用例（不单列 TC）：非法 scope 拒绝与跨班隔离
> （`TestParentClassAlbumScopeValidationAndIsolation`）、handler 错误映射
> （`TestWriteParentClassAlbumErrorMapsSentinels`，含 422）、清理后 0 残留
> （`TestParentClassAlbum_CleanupLeavesNoResidue`）。

## 媒体严格 resolver 与家长相册（MEDIA）— A03 / #305

> 行为来源：#290「当前孩子与媒体隐私」、H01/#291、H12/#302。
> 后端用例打真实 MySQL；页面逻辑用例走 Vue SFC 编译与 SSR 行为断言。
> 微信 DevTools 的 390×844 / console / 真实点击证据未采集前，DNA 状态保持 pending，不冒充 accepted。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-MEDIA-0001 | 显式非法 / 0 / 越权 / 跨园 ID 不回退首孩；多孩省略 fail closed；单孩可自动解析 | P0 | Unit + Integration | ✅ `TestResolveMediaContext_ExplicitChildNeverFallsBack`、`TestResolveMediaContext_SingleChildCanOmitID`、`TestParentMediaHandlers_RejectMalformedStudentIDBeforeService` |
| TC-NEW-MEDIA-0002 | 转班保留历史资源访问；转园 / 解绑 / 退学 / 毕业超窗拒绝 | P0 | Integration | ✅ `TestResolveMediaContext_TransferKeepsResourceHistoryAccess`、`TestResolveMediaContext_LifecycleWindow`、`TestParentClassAlbumTransferKeepsHistoricalResourceAccess`、`TestParentGrowthAlbum_TransferKeepsIndividualHistory` |
| TC-NEW-MEDIA-0003 | 全班成长记录媒体只在已确认点名当前孩子时进入相册；AI 建议不生效 | P0 | Integration | ✅ `TestParentGrowthAlbum_ClasswideMediaRequiresConfirmedCurrentChild` |
| TC-NEW-MEDIA-0004 | 成长相册聚合班级相册照片，返回学期 `album_summary`，按文件 URL 去重 | P0 | Integration | ✅ `TestParentGrowthAlbum_AggregatesClassAlbumPhotosAndSemesterSummary`、`TestParentGrowthAlbum_DedupesSharedFileURL`、`TestParentGrowthAlbum_MonthQueryKeepsSemesterSummary`、`TestParentGrowthAlbum_LegacyMonthOutsideCurrentSemesterStillWorks` |
| TC-NEW-MEDIA-0005 | G1 班内共享常开；旧 `allow_class_share=false` 与园所 `classwide_enabled=false` 均视为开启 | P0 | Integration | ✅ `TestParentClassAlbumLegacyOptOutDoesNotHideSharedPhoto`、`TestParentClassAlbumLegacyClasswideFalseTreatedAsOpen`、`TestParentClassAlbumListClasswideFlag` |
| TC-NEW-MEDIA-0006 | 13 DNA B：默认 / filter / month / empty / child-invalid / transfer-history；URL 签名与视频时长来自契约 | P1 | FUNC | ✅ 逻辑 `parent/tests/album-pages.test.mjs`；⏳ DevTools 视觉与真实交互 |
| TC-NEW-MEDIA-0007 | 15 DNA B：default / empty / expired-readonly；到期读允许、未购买锁定、续费恢复 | P1 | FUNC | ✅ 逻辑 `parent/tests/album-pages.test.mjs`；⏳ DevTools 真实点击与续费恢复 |
| TC-NEW-MEDIA-0008 | 16 DNA B：default / media-error / signature-refresh；刷新当前照片签名且保留预览索引 | P1 | FUNC | ✅ 逻辑 `parent/tests/album-pages.test.mjs`；⏳ DevTools 真实媒体错误与签名刷新 |
| TC-NEW-MEDIA-0009 | 旧客户端月度查询与响应字段兼容；回滚不丢数据；窗口期满后执行弃用复核 | P1 | Compatibility | 📋 契约已定义；生产发布后第 90 天执行 |

> 旧客户端兼容：保留 `/parent/growth/album?year&month` 与 `/parent/class-albums` 原响应字段；
> 新增 `album_summary` / `source` / `album_id` / `duration` 为增量字段。旧客户端在多孩场景省略
> `student_id` 会收到 422，不得回退首孩。回滚时只需回退页面与 resolver；照片级关联与历史相册查询
> 不依赖新 schema，可随时关闭聚合读取而不丢失数据。
>
> **TC-NEW-MEDIA-0009 步骤与窗口**：
> 1. 旧客户端携带合法 `student_id` 与 `year` / `month` 请求 `/parent/growth/album`，仍返回 `groups` / `total` / `year` / `month`；`/parent/class-albums` 原字段不变。
> 2. 多孩旧客户端省略 `student_id` 返回 422；单孩省略仍可自动解析。不得为兼容恢复首孩回退。
> 3. 回滚家长端页面与 resolver 后，成长记录媒体与班级相册历史查询仍可用；不回滚 schema、不清除照片级关联。
> 4. 兼容窗口为 A03 生产发布后 90 天，且不早于 2027-04-01；窗口结束仍有旧客户端流量则顺延。移除 `year` / `month` 或旧字段前必须再次发布评审，并至少提前 30 天公告。

## 班级相册发布通知（ALBMSG）— Phase 2-B

> 对应 OpenSpec 变更 `class-album-publish-notice` 的任务 1.1–3.3。
> 规格见 `openspec/changes/class-album-publish-notice/specs/class-album-notify/spec.md`；
> 契约见 `backend/api/api-common.md`（`type=album`）与 `backend/api/api-teacher/10-album.md`
> （发布副作用）。服务层用例打真实 MySQL（9960xx 夹具，硬删 0 残留）。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-ALBMSG-0001 | 发布成功后参与者家长收到一条 `type=album` 消息，reference_id 为相册 ID | P0 | Unit + E2E | ✅ `TestAlbumPublishNotifiesEligibleGuardians` + 真实后端 |
| TC-NEW-ALBMSG-0002 | 消息仓库未接线/写入失败时发布仍成功 | P0 | Unit | ✅ `TestAlbumPublishWithoutMessageRepoStillSucceeds` |
| TC-NEW-ALBMSG-0003 | G1 班内共享常开：旧 `allow_class_share=false` 的参与者监护人仍收消息 | P0 | Unit + E2E | ✅ `TestAlbumPublishNotifiesEligibleGuardians`；⏳ 真实后端重验 |
| TC-NEW-ALBMSG-0004 | 同一孩子另一位监护人照收；一个家长多个参与孩子只收一条 | P0 | Unit | ✅ `TestAlbumPublishNotifiesEligibleGuardians` |
| TC-NEW-ALBMSG-0005 | 非参与者家庭不收 | P0 | Unit | ✅ `TestAlbumPublishNotifiesEligibleGuardians` |
| TC-NEW-ALBMSG-0006 | 下架后重新发布不重复发 | P0 | Unit + E2E | ✅ `TestAlbumRepublishDoesNotDuplicateMessage` + 真实后端 |
| TC-NEW-ALBMSG-0007 | 消息中心渲染「相册」并点击进入相册详情、标记已读 | P0 | DevTools | ✅ 真实点击（消息→详情 200，DB `is_read=1`） |

> 守卫用例（不单列 TC）：action_path 必须为内部 `/pages/` 路径（由
> `sendMessageToRecipients` 统一校验）、清理后 0 残留（`cleanupTALData`）。
- 未覆盖（留给后续切片）：家长端页面与入口（8.x）、DevTools 双端真实点击（11.3）、留存清理命令（10.1）。

### B20 执行记录（2026-10-30）

- 契约先行：新建 `backend/api/api-teacher/10-album.md`（stats/list/detail/create 四端点、分类四值、校验规则）。
- 迁移：`app/provider.go` 登记 `Album` / `AlbumPhoto` AutoMigrate；`go run ./cmd/dbcheck albums` 与 `dbcheck album_photos` 均输出索引且行数 0。
- 测试：`go test ./internal/service/ -run 'TestTeacherAlbum' -count=1` → ok（9 个用例 / 10 个校验子用例）。
- 说明：本切片不改老师端页面；家长端相册复用、编辑/删除、视频、管理端相册均不在本期范围。

### A 切片执行记录（2026-10-21）

环境：本机 Go 后端 `:8080` + 开发库（kindergarten 4）；老师 61（class 6）、老师 65（class 4）、家长 11（孩子 4）、家长 20（孩子 1）、家长 61（孩子 27/32）、家长 12（孩子 21，异班）。证据为 curl 实测，非仅 MCP 导航。

**实测通过（A）**：0101–0110、0114–0116、0119、0122–0123、0129–0133、0142–0143、0145–0146。

**并发互斥补测（对应 0107 频率约束 + `task_check_ins` 唯一键，不是 0111）**：同一任务 / 同一孩子 / 同一天 10 个并发提交，只成功 1 次（201×1 / 422×9，无 5xx），打卡历史仅 1 条，列表 `submitted_current_period=true`、`checkin_count=1`。脚本为本机一次性脚本（未入库，文件名沿用当时误记的任务号）。

**0111「批量回应部分失败可见」现状（2026-10-21 修复后）**：并发竞争路径已实测——两次并发「一键送星（本周期）」，赢家 `responded_count=2`，输家返回 `responded_count=0 / id=0` 且**不留孤儿回应**，DB 中只有一条 `task_responses`（`period`，`period_start=period_end=当天`）。写入失败（DB 报错）路径未构造；该路径现在返回 500（提交保持待回应），`failed_ids` 只在部分成功时可见。

**执行中发现并修复的缺陷**：
1. `parent_portal_service.go` 更新频率状态用了不存在的列 `last_checkin_date`（实际列 `last_check_in_date`），任何打卡都 500 → 已修，并同步修正 `docs/migrations/2026-10-21-task-checkin-state-nullable.sql` 与 handoff。
2. 家长端任务接口在 `student_id` 不属于该家长时静默回退到第一个孩子 → 新增 `parentTaskCtx`：任务链路 `student_id` 必填且必须归属当前家长（列表/详情/提交/历史统一 422/403），并同步前端首页与任务页先落盘当前孩子。
3. `CheckinHistory` 只按 `task_id + student_id` 查询，未套任务可见范围：请求别的孩子的个体任务历史会返回 200 空列表 → 已改为先过 `taskScopeQuery`，跨家庭直接访问返回 404。
4. 本地缓存的孩子被解绑后，任务页一次 403 后停住（无重试、无错误态），详情页仍渲染提交入口 → 任务列表/详情在 403 时刷新 overview 并重试一次（现统一走 `withStudentScope`）；详情增加错误态，无任务数据时不渲染提交入口。
5. 任务列表用 `onLoad` 拉数据，从详情页提交后返回不重跑，卡片一直停在「待完成 / 0+N次」直到手动下拉刷新 → 改为 `onShow`（`parent/src/pages/tasks/index.vue`），返回即刷新。
6. 老师端任务列表同样用 `onLoad`，详情页回应后返回「待回应 N」不刷新；别处创建的任务也不会出现（本页 `addTask` 创建后会主动重拉，不受影响）→ 改为 `onLoad(loadStudents)` + `onShow(loadTasks)`（`teacher/src/pages/tasks/index.vue`），学生列表仍只取一次。

**未执行/未实现（⏸）**：
- 0124–0125 通知聚合、0126 小程序码、0136 给孩子看、0140 读标记（B 切片剩余）
- 0117/0118 星星罐进度、0127/0128 活动、0137 班级罐目标、0138/0139 多班活动、0141 活动分组（C 切片）

> 0112/0113、0120/0121、0134、0135、0144 已于 B1/B2 补齐后端验证，见上表 ⚠️ 行（UI 仍未做，原因见各行的「待 9.x/10.x」）。

**UI 交互验证（2026-10-21，家长端，微信开发者工具）**：`parent/dist/dev/mp-weixin`（dev watcher 构建）+ 微信开发者工具模拟器（appid `wxdf989efff8796c53`，家长 61 / 孩子 27，中二班），通过 CDP 在渲染层派发真实鼠标事件驱动，页面文案与状态均取自渲染 DOM（非接口回读）：

1. 首页「今晚一件事」卡片 → 点击进入 `pages/tasks/detail`，详情渲染标题、学习关联（和幼儿园学习相关 / 本周班级主题是「我会整理」）、今日提交与打卡历史。
2. 点「今天完成了（一键提交）」→ 页面切为「打卡历史 2026-10-21 已提交」，提交入口消失；服务端 `task_check_ins` 新增 1 条（id 16）。
3. 返回首页 →「今晚一件事」换成另一条任务（onShow 刷新生效）。
4. 任务列表点「去提交」→ 详情 → 一键提交 → 返回列表，「进行中」不再出现该任务（缺陷 5 的 `onShow` 修复在真机渲染层复验通过）。
5. 详情页在文本框输入「微信端文字提交验证」→ 点「打卡」→ 打卡历史渲染该文字；服务端 `task_check_ins` id 18 的 `content` 一致。
6. 老师 API 回应后重新进入详情 → 渲染「老师回应 / 贴纸 / 今天收得很认真，继续加油！」。

工具备注：`wechat_automator` 的 `page_data` / `element_info` / `screenshot` 与 `wechat_navigate` 在本机 daemon 上持续 90–120s 超时（`system_info`、`evaluate` 正常），改用 `_verify/wx_cdp.mjs`（CDP `Runtime.evaluate` + `Input.dispatchMouseEvent`）读取渲染文案并派发真实点击。派发触摸事件不触发 tap，鼠标事件才有效。

**UI 交互验证（2026-10-21，老师端，微信开发者工具）**：`teacher/dist/dev/mp-weixin`（appid `wxbfb5f81a87f73a61`，登录老师 11 王小明妈妈 / 小一班），同样用 CDP 真实鼠标事件驱动：

1. 工作台点「亲子任务」→ 列表渲染创建表单（范围/频率/日期/回应仪式/星星罐/公开开关）与任务卡片，待回应数与服务端一致（1 / 2 / 0）。
2. 进入任务详情 → 编辑区、待回应/已回应分栏、贴纸（star/heart/thumb）与录音入口、幼儿姓名与家长提交内容均正常渲染。
3. 点贴纸 `star` → 待回应清空；服务端 `task_responses` 生成 `single` / `sticker` / `star`（id 9）。
4. 当时的「一键全部送星」→ 两个家庭的提交同时转为已回应；服务端两条提交共享同一 `response_id=10`（`response_type=period`）。
   **注意**：该次点击发生在**一次性任务**（task 34）上，且当时尚未写入 `period_start/period_end`（两列为 NULL）。此后的修复已要求「只有每日/每周的班级任务」才显示汇总入口，once/个体任务会被拒绝（422），因此这条证据只证明「按钮有响应」，不证明「本周期」语义。周期语义的现行证据是 API 级：daily 任务 36 批量后 `task_responses.id=11`，`period_start=period_end=2026-10-21`，两条提交共享该回应。
5. 返回列表：修复前仍显示旧计数且新任务不出现（缺陷 6），改 `onShow` 后计数与列表即时正确。

**仍未覆盖**：
- 照片提交的选图流程（`wx.chooseMedia` 会拉起系统文件对话框，未自动化）；上传口径由 API 层用例覆盖。
- 真机（非模拟器）渲染差异。
- 老师端创建表单的逐项填写与提交（字段已渲染并确认，数据由 API 层创建）、语音回应（需录音设备）、公开申请/审核链路（B 切片未实现）。
- 数据库旧列已清理：`docs/migrations/2026-10-21-drop-task-points-columns.sql` 已执行，`parent_tasks.points`、`task_check_ins.points`、`task_check_ins.image_url` 已不存在；执行前后行数不变（17 / 10，2026-10-21 迁移当天快照，非当前行数）。

**批量回应并发与周期边界（2026-10-21 已修复并实测）**：

- `BatchRespondTask` / `RespondTask` 改为事务内 `SELECT ... FOR UPDATE` 锁定待回应行，并检查 `RowsAffected`；一条都没抢到时回滚，不产生孤儿 `task_responses`。
- 周期汇总按频率取区间（每日=当天、每周=滚动 7 天，锚点取 `min(今天, 任务结束日)`，已结束任务仍能关闭最后一个周期），只关闭区间内提交，并写入 `PeriodStart` / `PeriodEnd`。
- **一次性任务与个体任务拒绝汇总回应**（422「一次性任务与个体任务需逐条回应」），前端对应隐藏批量按钮并给出提示。
- 全部写入失败返回 500（提交保持待回应），不再伪装成「没有待回应」；只有读取阶段无候选时才返回 **200** + 空操作 `id=0`。
- `task_check_ins` 增加 `(task_id, response_id, date)` 复合索引（`AutoMigrate` 已建，`docs/migrations/2026-10-21-task-checkin-response-date-index.sql` 供已有库），避免 `FOR UPDATE` 锁住整个任务的提交行。
- 任务详情返回 `period_start` / `period_end`；老师端把区间外的待回应标注为「旧周期 · 请逐条回应」，避免「计数不减 / 按钮点了 no-op」的死循环感。
- 任务**列表**同样返回 `pending_period` / `period_start` / `period_end`：`pending_responses` 是全量（含旧周期），`pending_period` 是**本周期内**的待回应条数（与批量接口的筛选条件逐字相同：`task_id = ? AND response_id = 0 AND date >= ? AND date <= ?`）。两者不等时列表显示「待回应 N（本周期 M）」。对不支持汇总回应的任务（一次性、个体、以及 `frequency` 脏数据）`pending_period` 恒等于 `pending_responses`——这些任务调用批量接口会 422，所以列表**不能**把它读成「可以一键关闭」。三个 COUNT（total / 全量待回应 / 本周期待回应）失败时整个列表返回错误，由前端错误卡提示重试；不回退成 0，也不回退成全量（回退值看起来与正常态一模一样）。
- **API 实测（2026-10-21 当日快照，复跑会因日期不同得到不同区间）**：
  - 等值路径：daily / once 各建一条当日任务 + 今日提交 → `pending=1 period=1`，daily 区间 `period_start=period_end=当天`。
  - **错位路径**：daily 任务（task 53，起点 10 天前、终点当天）+ 今日真实提交 + 一条 10 天前的探针提交（一次性 Go 程序直插）→ 列表 `pending=2 / period=1`；批量 `closed=1`（只关本周期）；之后 `pending=1 / period=0`。
  - 被测任务（49/50/51/52/53）验证后都已 `DELETE /teacher/tasks/:id`：`ParentTask` / `TaskCheckIn` 走软删除，`task_response_supplements` / `task_response_reactions` / `task_check_in_states` / `task_read_marks` 是 `Unscoped()` 硬删除，按 id 复查查不到，证据以脚本输出为准。
  - 两个脚本都**未入库**：`_verify/pending_period_mismatch.mjs` 依赖已删除的一次性探针程序，重跑前需按同样逻辑重建（插一条 `date` 为 10 天前的 `TaskCheckIn`）。
- 老师端「一键送星」加 `batchBusy` 门闩：请求进行中（**含随后的列表刷新**，刷新最长等 3 秒，避免 `uni.request` 无 timeout 时门闩锁死 60s）的重复点击被拦住，不会紧跟一条 `responded_count=0` 的提示被误读成失败；0 条文案改为「本周期已无待回应提交」。
- 任务详情 `load()` 加请求序号：切「待回应/已回应」会并发两次加载，后返回的旧请求不再覆盖当前页签的列表。
- **老师端 UI 交互复验（2026-10-21，微信开发者工具 `teacher/dist/dev/mp-weixin`，CDP 派发真实鼠标事件，文案取自渲染 DOM）**：
  1. 列表三种分支：`daily · 待回应 2（本周期 1）`（有旧周期遗留）、`once · 待回应 1`（不支持汇总，无括号）、`daily · 待回应 1`（等值，无括号）。
  2. 详情：今日提交与旧周期行并列，后者标「旧周期 · 请逐条回应」；点「一键送星」后今日行消失、旧行保留；接口复核 `pending=1 / period=0`。
  3. 返回列表（`onShow` 刷新）：自动变为 `待回应 1（本周期 0）`，无需下拉。
  4. `once` 任务详情：无批量按钮，显示「一次性任务与个体任务需逐条回应」。
  5. 停掉后端后返回列表：「网络异常」+「显示的是上次拉取的结果，点击重试」，旧数据保留；点错误卡后列表重新加载、错误卡消失。
  **未覆盖**：toast 文案（小程序原生 UI，不在 DOM 内，无法读取）；批量按钮的连点门闩只能通过「第二次点击后接口状态不变」间接确认（单条回应的门闩在 2026-10-22 用请求计数做了直接测量，见下条）。
- **老师端 UI 复验（2026-10-22，改后代码：`loadSeq` + 刷新 3 秒封顶）**：
  1. 登录后工作台日期 `2026年10月22日 星期四`，跨日后显示正常。
  2. 列表：`once · 待回应 1`、`daily · 待回应 1`。
  3. 详情点「一键送星」→ 待回应变「暂无提交」、批量按钮消失；切「已回应」显示该条与「已回应」标记；切回「待回应」仍为空（无过期请求覆盖）。
  4. 重新进入列表：`daily · 待回应 0`，与 `GET /teacher/tasks` 一致。
  **未复验**：旧周期行与加载失败错误卡（代码未变，沿用 10-21 的证据）；连点门闩的中间态仍不可观测。
  **工具备注**：本轮遇到 `navigateTo:fail timeout`——详情 pageframe 建好但空白、导航被回滚，重试一次即成功。失败的 pageframe 会残留在 CDP target 列表**首位**，导致 `wx_cdp.mjs` 默认选错目标读到空 DOM；脚本已支持 `WX_TARGET=pages/xxx` 指定页面。另：`wx.navigateBack` 连续执行会多弹一层，读页面栈前先确认。
- **单条「贴纸」回应门闩（2026-10-22 修复并做对照实验）**：`respond()` 原先没有门闩，贴纸是并排小按钮，连点两下会真发两次请求，第二次必落 409，用户看到「回应失败」——而第一次其实已经成功。
  实现：`respondingIds` 记「正在回应的提交行 id」，**按行加闩**（不是全页开关），成功后等列表刷新落地再解锁（3 秒封顶）；`.actions` 加 `busy` 0.6 透明度让锁定可见。
  **为什么按行**：全页单闩会把「A 在飞时去回应 B」这种正常操作一起挡掉，且请求挂住时（`uni.request` 默认 60s）整页贴纸都点不动。
  **与批量的互斥**：`respond()` 检查 `batchBusy`，`batchRespond()` 检查 `respondingIds.length`——两条路径并发必然撞上同一行，撞出来的就是「已回应 1 条，1 条失败」这种假失败。
  **测量方法**：请求由 appservice（worker）发出、元素在 pageframe（renderer），所以同时连两个 CDP target——在 appservice 上开 `Network` 监听请求，在 pageframe 上派发真实鼠标事件。
  **结果**：
  - 同一行背靠背两次点击 → **1 次** `POST .../checkins/:id/response`（对照组：临时摘掉门闩重编译后再点 → **2 次**同一 URL，第二次 409。只差门闩本身，说明测法能抓到缺陷，不是空转）。
  - 跨行：点第一行后 60ms 点第二行 → **2 次**、两个不同 checkin id，证明按行加闩没有误伤其他学生。
  - 中间态直接测量（渲染数据 `data.y[].i`）：飞行中 `[{k:A,i:1},{k:B,i:""}]`——只有被点的那一行变暗。
  **测量前提**：页面内合成的 `TouchEvent` 到不了 uni 的 tap 处理（实测 0 次请求，会**假通过**），必须用 CDP `Input.dispatchMouseEvent`。
  **一个会读错的坑**：详情页栈里残留旧实例时，`getCurrentPages()` 取到的和 pageframe 实际渲染的可能不是同一个页面，曾据此读出「两行同时变暗」的假象。测量前先 `wx.reLaunch` 清栈。
- **详情页补下拉刷新（2026-10-22）**：409 的文案是「请刷新后重试」，但这一页原先既没有 `onShow` 也没开下拉刷新——撞上「该提交已被其他回应关闭」只能退出重进，那条陈旧行还会一直留在屏幕上，再点仍是 409。现 `pages.json` 给 `pages/tasks/detail` 开 `enablePullDownRefresh`，`onPullDownRefresh` 里 `Promise.all([loadTask(), load()])` 后 `stopPullDownRefresh()`。
  **验证**：CDP 派发真实下拉手势（touchStart 120 → 多次 touchMove 至 400 → touchEnd）后，Network 上出现 `GET /teacher/tasks/74` ×2 + `GET /teacher/tasks/74/checkins?status=pending` ×1，即页面按手势重新拉了数据。
- **刷新封顶的收尾**：`refreshWithCap()` 在 3 秒封顶命中时把 `loading` 一并收回。原先封顶后门闩已开、按钮可点，屏幕却还挂着「加载中...」，两处状态互相矛盾。
  脚本 `_verify/latch_scope.mjs`、`latch_matrix.mjs`、`seed_two_rows.mjs`，均未入库；被测任务 62–63、64–74 已 `DELETE`（均 http=200）。
- 业务日期与进程时区：`CreateTask` / `UpdateTask` 原用 `time.Local` 解析 `start_date` / `end_date`，与 `taskPeriodRange` 不同源；现统一用 `shanghaiLoc()`。但仅改解析还不够——MySQL DSN 是 `loc=Local`，驱动在写 DATE 列前执行 `t.In(time.Local)`，服务器 `TZ=UTC` 时「2026-10-21 00:00 +08」会被格式化成前一天。因此 `timezone.go` 的 `init()` 把 `time.Local` 对齐到 `Asia/Shanghai`，让解析、计算、落库共用同一墙钟；`teacherPortalDay` 也改用 `shanghaiLoc()`。`_ "time/tzdata"` 随两者移入该文件。
  **证据等级**：`TestProcessTimezoneAlignedWithBusiness` 断言 `time.Local` 已指向 `Asia/Shanghai` 且业务日期经 `t.In(Local)` 后日历日不变；**但 `TZ=UTC` 的写库场景无法在本机复现**——实测 Windows 上 Go 忽略 `TZ` 环境变量（`time.Local` 始终 +08），所以这条只证明了初始化生效，没证明跨时区落库。
 **前提与代价**（审查补充）：
 - 修复成立的前提是 **DSN 的 `loc` 与进程时区一致**。`MYSQL_DSN` 环境变量会整体替换配置，漏写 `loc` 时驱动默认 UTC，`init` 对驱动无效、DATE 仍会差一天。已在 `ProvideGorm` 启动时检测并 `slog.Warn`（不自动改写 DSN——那会把既有 DATETIME 的解释一起改掉）。
 - **告警比偏移、不比名字**：`loc=PRC` / `Asia/Chongqing` / `Asia/Harbin` 是 +08 的链接名，按名字比较会把完全正确的配置判成「DATE 可能差一天」。一条会说谎的启动告警，等于让真正漏写 `loc` 的那次被当噪音忽略。现在取冬夏两个时刻各比一次偏移（冬夏都测，是为了覆盖 DST 时区：只看一个时刻，UTC 与 Europe/London 在冬季会相等而漏报）。`TestDSNLocIssue` 钉住了 PRC / Chongqing（不报）与 UTC / Asia/Urumqi（报）。
 - **这道闸偏软**：`slog.Warn` 受日志级别约束，`[log] level = error` 时检查静默消失；也从不阻断启动。当前 `app.ini` 是 `debug`，无影响，但别把它当成硬保证。
 - **`ListTasks` 的三条错误路径没有测试覆盖**：全量 `go test ./internal/service/` 通过只说明没碰坏别的，不说明这三条分支被测过（`grep ListTasks *_test.go` 为空）。改动前的 500 只有响应体、没有服务端日志，现在三条 COUNT 失败都会先 `log.L(ctx).Error(...)` 再返回，排障时能从日志看出是超时、连接池还是哪个任务。
 - 若某次部署曾以 `TZ=UTC` + `loc=Local` 运行，`created_at` 等 **DATETIME** 列存的是 UTC 墙钟；对齐到 +08 后这些历史行会被按 +08 解析，显示偏移 8 小时。**DATE 列只取日期部分，不受影响**。当前部署本来就是 +08，无影响。
 - `cmd/*` 下的独立二进制多数不导入 `service`，不会继承这次对齐（`initcheck` 导入，会继承）。非 +08 机器上 seed/refreshtasks 与 API 的日期口径会分叉。
- 实测：并发批量 → 赢家 `responded_count=2`、输家 `0`，DB 仅一条 `period` 回应；并发单条 → 一次 **201**、一次 **409**「该提交已被其他回应关闭，请刷新后重试」，无重复回应。
- 周期边界实测用的是**直插库的探针行**（task 36，date=2026-10-11，非真实家长提交）：批量后该行保持 `response_id=0`；随后单条并发用例把它作为目标关闭为 `response_id=12`，所以现在查库看到的是 12，不是回归。

**代码审查新增的已知缺口（2026-10-21，未修复）**：

- `parentTaskCtx` 把 `ResolveContext` 的任何错误都映射成 403，数据库故障会伪装成「未绑定孩子信息」。
- 打卡成功后详情页整页重载；重载失败会把已经提交成功的页面打成错误态。

### B2 执行记录（2026-10-22，公开申请 + 老师审核 + 公开墙 + 管理端撤回）

起点：`393a3e3`（B1 收口）。按仓库铁律先改契约，再实现后端；**本次无界面**，全部为 API/服务层验证。

**落地端点**（契约：`backend/api/api-parent/06-task.md`、`api-teacher/09-class-and-tasks.md`、`api-admin/10-tasks.md`）：

| 端 | 端点 | 语义 |
| --- | --- | --- |
| 家长 | `POST /parent/tasks/checkins/:checkin_id/public-request` | 申请公开；清空旧批准/旧确认/旧撤回时间 |
| 家长 | `DELETE /parent/tasks/checkins/:checkin_id/public-request` | 取消/撤下；清空确认+批准+审核人并写 `public_revoked_at` |
| 家长 | `GET /parent/tasks/public-wall` | 本班公开墙，逐字按 D7 九条件过滤 |
| 老师 | `PUT /teacher/tasks/:id/checkins/:checkin_id/public` | `{approve, scope_confirmed}`；批准必须勾确认 |
| 管理端 | `PUT /admin/tasks/checkins/:checkin_id/public` | 只接受 `{revoke:true}`，写操作日志 |

读路径同步补 `public_*` / `public_status` / `public_visible`（`checkin-history`、老师端 `checkins`），`public_visible` 由服务端按公开墙同一套条件算出，客户端不得自己拼。

**测试**：`server/internal/service/task_public_test.go`（真实 MySQL，固定夹具 992701–992711，`Unscoped` 清理）。47 个用例覆盖：申请允许/任务未开公开/个体任务/跨家庭/已结束任务/转班后拒绝、幂等（已批准不被打回）、取消清空（含任务关公开或结束后仍可撤回、从未申请不写撤回时间）、老师必须勾确认、必须处于待审核、留痕审核人、拒绝清空、跨班 404、提交与任务不匹配 422、公开墙九条件逐条、跨班隔离、只带提交者孩子、重新申请需重新审核、取消后老师批准 409、管理端撤回与跨园所 404/空操作不写日志、学生记录软删后的 `public_visible`/批准/撤回边界。

**变异验证（28 项，全部 detected）**：逐条删掉公开墙的 `is_public_requested` / `public_scope_confirmed` / `allow_public` / `status` / `target_student_id` / `end_date` / 任务 `deleted_at` / 提交 `deleted_at` / 班级 / 提交者班级=任务班级 / `public_approved_at IS NOT NULL` / `public_revoked_at IS NULL` 条件与排序，以及申请的有效期检查、申请幂等保护、取消清 `approved_at`、审核 `scope_confirmed` 必填、审核待审核状态、锁内复核 `allow_public`、关闭公开走真实编辑路径、转班后审核与老师端 public_visible、关闭公开时只撤销仍有公开状态的行、学生记录软删后的可见性判定、撤回对缺失学生的容忍、转班后申请公开的状态码——每次只改一处，对应测试都会变红，改后 `go build ./...` 通过。脚本 `_verify/mutate_b2.py`（未入库，`_verify/` 已在 `.gitignore`）。

> 「老师审核锁内再校验园所/班级」属 TOCTOU 兜底，串行测试观测不到（需要并发改派任务），未做变异，代码保留。

**限制性对抗性审查（2026-10-22）发现并修复**：

1. **转班后撤回入口锁死（CONFIRMED）**：取消路径原本套 `taskScopeQuery`，孩子转班后原班级任务不再匹配 → 家长撤不回来，而内容仍留在原班级墙上。已改为「锁任务行只按 `id + kindergarten_id`，归属由提交的孩子判定」；「任务是否可见」只在**申请**时校验。
2. **转班/改派让内容出现在不属于它的班级墙上**：公开墙补 `st.class_id = t.class_id`——孩子转班后原班级墙不再展示；管理员把任务改派到别的班时（7.1 结构字段锁定落地前可达），原班孩子的照片/文字也不会漏到新班家长面前。
3. **老师审核锁内缺班级/园所条件（TOCTOU）**：预检有、锁定读没有，任务在老师点确认前被改派时旧班老师仍能操作。已在锁定读补上同样条件。
4. **编辑不公开任务会反复盖撤回时间**：`UpdateTask` 原本在「任务不公开」时无条件 `revokePublicForTask`，把从未申请的提交洗成「已撤回」，且时间随每次无关编辑漂移。已改为只在 `allow_public` 真发生 true→false 或班级任务改个体时撤销。
5. **测试守卫缺口**：补上 `public_approved_at IS NOT NULL`、`c.deleted_at`、排序、转班/改派、编辑不盖时间五条独立用例（对应变异全部 detected）。

第二轮（针对修复本身）再发现 3 个问题，已修：

6. **关闭公开开关的真实编辑路径没有被测**（只有 helper 级用例，spec 0143 可静默回归）：补 `TestTeacherUpdateTaskClosingPublicRevokes`。
7. **`public_visible` 在老师/管理端按「不校验班级」计算**，与契约「等价于公开墙」不符：`locateCheckin` 带出学生当前班级，四处统一；补 `TestTeacherCheckinsPublicVisibleFollowsStudentClass`。
8. **提交者已转班仍可批准**，造出永远不上墙的「已公开」：批准时校验提交者班级，撤回仍可用；补 `TestTeacherApproveRejectedAfterStudentLeavesClass`。

另按同轮审查建议收窄 `revokePublicForTask`：只撤销**仍有公开状态**的提交，不再给从未申请的行盖 `public_revoked_at`（D7 的「清空」在这些行上本就是空操作），并加 `TestEditingTaskDoesNotRefreshRevokedAt` 守住撤回时间不被无关编辑刷新。

第三轮（换切入面：契约逐字对齐 + RBAC/路由接线 + `public_visible` 与公开墙 SQL 的逐条等价）再发现 2 个 CONFIRMED、1 个契约分歧、3 处文档漂移，已修：

9. **学生记录软删后 `public_visible` 仍报 true（CONFIRMED）**：`submitterClassID=0` 被当成「跳过班级校验」，而公开墙的 `st.class_id = t.class_id` 会把该行排除——违反契约「`public_visible` 等价于公开墙会不会返回它」。已改为 0 一律判不可见，补 `TestTeacherCheckinsPublicVisibleHidesDeletedStudent`。
10. **同一状态下老师撤回被 422（CONFIRMED）**：提交者载入失败被当成参数错误，违反契约「撤回永远可用」。已改为只在查库真出错时中断（学生缺失时班级为 0，批准自然被拒、撤回照常），补 `TestTeacherRevokeWorksAfterStudentDeleted`。
11. **转班后申请公开返回 404，契约要求 422**：`taskAccessibleToChild` 失败统一映射成 `ErrParentNotFound`。已把「班级不再匹配」单独映射为 `ErrTaskPublicNotAllowed`（422），个体任务指向别的孩子仍按 404 处理。
12. **契约与实现的四处漂移**：家长 `public_status=approved` 原本被定义为「已批准且可见」（任务结束后并非如此）→ 改为「审核状态，是否在墙只以 `public_visible` 为准」；老师审核响应补 `task_id`；家长申请/取消补 503 与「学生记录已删除」；老师 checkins 列表补 `response` 对象说明（B1 遗留字段）。

**复核确认无问题**：Casbin `keyMatch2` + `/api/v1/{parent,teacher,admin}/*` 覆盖 5 条新路由（真加载 policy 跑过 Enforce，跨角色拒绝）；路由无参数名冲突（`NewRouter` 构建通过）；`end_date` 两种比较口径等价；学生 `status` 两侧都不过滤（行为一致）；公开墙不排除读者自己孩子的提交（D7 未要求）。

**状态机语义决定（后续不要改错）**：

- **取消/撤回不受任务状态限制**：任务关了公开或已结束，家长仍必须能撤回自己的内容；只有「申请」要求 `allow_public=true`、非个体任务、任务在有效期内。
- **重复申请不降级**：已批准且未撤回时再点申请是幂等空操作，避免手滑把墙上的记录打回待审核。
- **空操作不写时间戳**：从未申请时取消不写 `public_revoked_at`；管理端撤回空操作不写操作日志。
- **个体任务三重拒绝**：申请 422、审核 422、公开墙查询侧再排除一次（即使 2.9 回归留下 `allow_public=true` 也不会漏出）。
- **归按「自己孩子」**：`student_id` 决定提交归属，同一孩子的另一位家长（有绑定）也能申请/取消——与 3.6 反馈权限口径一致，不是「必须本人提交」。

**本次未覆盖**：

- 老师端审核 UI（9.3）、家长端申请开关与公开墙页面（10.3/10.x）、管理端撤回入口（11.4）——B2 无界面可点。
- 「内容中只有提交者孩子」只能由老师勾选确认，服务端无法自动识别图片/语音里出现了谁。
- 任务列表/详情（`GET /parent/tasks`、`GET /parent/tasks/:id`）尚未返回 `public_*`；家长端要展示某条提交的公开状态目前走 `checkin-history`。字段补齐归契约任务 8.1。

## 膳食管理（DIE）

> 对应 OpenSpec 变更 `add-quantified-recipe` 的任务 7.1。
> 规格见 `openspec/changes/add-quantified-recipe/specs/` 下 `diet-meal-config`、`diet-food-library`、
> `diet-meal-plan`、`diet-nutrition-analysis`；契约见 `backend/api/api-admin/23-diet.md`。
> 单测分布在 AQR-S2–S7（service 层，真实 MySQL 夹具）；页面交互由 AQR-S10b 的 E2E 覆盖。
> 状态列中的 S10b 指 `AQR-S10b` 的端到端验收切片。
> `add-diet-group-objects`（DGO-S6）补充 TC-NEW-DIE-0065..0077：后端单测见
> `diet_group_object_service_test.go` / `diet_plan_test.go`，页面交互由 DGO-S6 的 Playwright E2E 覆盖。
> DGO-S6 校准：fallback 权重 26.7%/32.6%/40.8%/0 的能量目标为 **1485.95** 千卡（`diet_plan_test.go` 断言）；
> `diet_analysis_test.go` 的 1484.26 是对参考产品黄金样本的复刻，不走 fallback 计算，两者口径不同。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-DIE-0001 | 首次读取返回默认配置（日托、5 餐、市品重量） | P0 | 单测 | ✅ `TestDietMealConfig_TC0001_FirstReadReturnsDefault` |
| TC-NEW-DIE-0002 | 标准模式保存餐次时间与默认比例后读取一致 | P0 | 单测 | ✅ `TestDietMealConfig_TC0002_SaveStandardAndReadBack` |
| TC-NEW-DIE-0003 | 餐次时间顺序错误被拒绝且配置不变 | P0 | 单测 | ✅ `TestDietMealConfig_TC0003_RejectsTimeOutOfOrder` |
| TC-NEW-DIE-0004 | 自定模式相邻餐次占比超限被拒绝 | P0 | 单测 | ✅ `TestDietMealConfig_TC0004_RejectsCustomAdjacentCap` |
| TC-NEW-DIE-0005 | 五餐配置折算系数 0.95 | P0 | 单测 | ✅ `TestDietMealConfig_TC0005_StandardCoefficient95` |
| TC-NEW-DIE-0006 | 停用晚餐后折算系数变为 0.70 | P0 | 单测 | ✅ `TestDietMealConfig_TC0006_DisableDinnerCoefficient70` |
| TC-NEW-DIE-0007 | 保存可食重量口径被拒绝 | P0 | 单测 | ✅ `TestDietMealConfig_TC0007_RejectsEdibleWeight` |
| TC-NEW-DIE-0008 | 调整比例后旧食谱按创建时快照计算 | P0 | 单测 | ✅ `TestDietMealConfig_TC0008_SnapshotNotRetroactive` |
| TC-NEW-DIE-0009 | 新园可见平台预置食物 | P0 | 单测 | ✅ `TestDietSeedCopiesPresetFoods` + `TestDietSeedGlobals` |
| TC-NEW-DIE-0010 | 修改园所食物副本不影响他园与预置源 | P1 | 单测 | ✅ `TestDietFood_UpdateCopyIsolation` |
| TC-NEW-DIE-0011 | 缺失营养项存 NULL、读取显示占位符 | P0 | 单测 | ✅ `TestDietFood_DetailPreservesNullNutrients` |
| TC-NEW-DIE-0012 | 缺失营养项不按 0 计入合计 | P0 | 单测 | ✅ `TestDietAnalysis_NullNutrientSkipped` |
| TC-NEW-DIE-0013 | 按一级/二级分类与名称片段检索食物 | P1 | 单测 | ✅ `TestDietFood_ListFiltersByCategoryAndKeyword` |
| TC-NEW-DIE-0014 | 删除被菜谱引用的食物被拒绝 | P0 | 单测 | ✅ `TestDietFood_DeleteReferencedByRecipeRejected` |
| TC-NEW-DIE-0015 | 删除仅被历史食谱引用的食物成功且历史不变 | P0 | 单测 | ✅ `TestDietFood_DeleteReferencedOnlyByMealPlanAllowed` |
| TC-NEW-DIE-0016 | 预置库升级跳过园所已修改行并报告冲突 | P1 | 单测 | 🚧 `TestDietFood_UpdatePresetCopyMarksCustomized` 只覆盖标记位；升级命令冲突报告待 S5 命令验证 |
| TC-NEW-DIE-0017 | 同名菜谱不能并存 | P0 | 单测 | ✅ `TestDietRecipe_DuplicateNameWithoutReplaceConflict` |
| TC-NEW-DIE-0018 | 新名称保存为新菜谱 | P0 | 单测 | ✅ `TestDietRecipe_SaveNewNameCreatesRecipe` |
| TC-NEW-DIE-0019 | 重名选择「替换」覆盖原配方 | P0 | 单测 | ✅ `TestDietRecipe_ReplaceOverwritesFormula` |
| TC-NEW-DIE-0020 | 重名选择「仅限本次使用」不写入菜谱库 | P0 | E2E | 🔲 前端分支，S10b E2E |
| TC-NEW-DIE-0021 | 同菜内同一种食物合并为一行、克数相加 | P0 | 单测 | ✅ `TestDietRecipe_DuplicateFoodRowsMergeGrams` + `TestDietPlanSaveMergesSameFoodInSameRecipe` |
| TC-NEW-DIE-0022 | 输入菜名触发名称/拼音码联想 | P1 | 单测 | ✅ `TestDietRecipe_SuggestMatchesNameAndSpellPrefix` |
| TC-NEW-DIE-0023 | 选中联想候选载入菜谱配方 | P1 | E2E | 🔲 编辑器交互，S10b E2E |
| TC-NEW-DIE-0024 | 菜谱改名后库与联想更新、历史食谱不变 | P0 | 单测 | ✅ `TestDietRecipe_UpdateRenameAndFormulaKeepsHistory` |
| TC-NEW-DIE-0025 | 菜谱删除后库不再返回、历史食谱不变 | P0 | 单测 | ✅ `TestDietRecipe_DeleteSoftDeletesAndAllowsRecreate` |
| TC-NEW-DIE-0026 | 合并重复菜谱时同种食物克数累加并删除源菜谱 | P1 | 单测 | ✅ `TestDietRecipe_MergeSumsGramsAndDeletesSource` |
| TC-NEW-DIE-0027 | 修改菜谱配料后历史周食谱与报表不变 | P1 | 单测 | ✅ `TestDietRecipe_UpdateRenameAndFormulaKeepsHistory` |
| TC-NEW-DIE-0028 | 新建后列表显示周次与周一至周日区间 | P0 | 单测 | ✅ `TestDietPlanCreateCustomAndList` |
| TC-NEW-DIE-0029 | 同一学年内重名周食谱被拒绝 | P0 | 单测 | ✅ `TestDietPlanCreateRejectsDuplicateNameInAcademicYear` |
| TC-NEW-DIE-0030 | 自定义方式新建空白周食谱 | P0 | 单测 | ✅ `TestDietPlanCreateCustomAndList` |
| TC-NEW-DIE-0031 | 选用模板新建周食谱 | P0 | 单测 | ✅ `TestDietPlanCreateFromTemplateCopiesItems` |
| TC-NEW-DIE-0032 | 复制历史新建周食谱 | P0 | 单测 | ✅ `TestDietPlanCopyMapsWeekdayAndRecomputesSnapshot` |
| TC-NEW-DIE-0033 | 修改模板生成结果不影响模板本身 | P1 | 单测 | 🚧 `TestDietPlanCreateFromTemplateCopiesItems` 证明条目独立复制；「改结果不动模板」无独立断言 |
| TC-NEW-DIE-0034 | 跨周复制按星期几映射并重算营养快照 | P0 | 单测 | ✅ `TestDietPlanCopyMapsWeekdayAndRecomputesSnapshot` |
| TC-NEW-DIE-0035 | 网格编辑器添加菜谱、食物与克数 | P0 | E2E | 🚧 后端保存覆盖 `TestDietPlanSaveAddsRemovesAndClearsItems`；网格交互待 S10b E2E |
| TC-NEW-DIE-0036 | 移除菜谱或食物后明细与小计同步减少 | P1 | E2E | 🚧 后端移除覆盖 `TestDietPlanSaveAddsRemovesAndClearsItems`；UI 小计联动待 S10b E2E |
| TC-NEW-DIE-0037 | 空克数或 0 克阻止保存并定位到单元格 | P0 | 单测 | ✅ `TestDietPlanSaveValidatesCells` |
| TC-NEW-DIE-0038 | 同类替换后克数不变、营养按新食物重算 | P1 | E2E | 🔲 编辑器交互，S10b E2E（候选接口见 `TestDietFood_ReplaceCandidatesUseRootCategory`） |
| TC-NEW-DIE-0039 | 调整菜谱顺序后保存并重新打开保持一致 | P1 | 单测 | ✅ `TestDietPlanSavePersistsArrayOrder` |
| TC-NEW-DIE-0040 | 保存后立即可被列表与营养分析读取 | P0 | 单测 | ✅ `TestDietPlanSaveImmediatelyReadable` |
| TC-NEW-DIE-0041 | 清空食谱明细后食谱本身保留 | P0 | 单测 | ✅ `TestDietPlanClearKeepsPlan` |
| TC-NEW-DIE-0042 | 删除周食谱后列表与营养分析不再返回 | P0 | 单测 | ✅ `TestDietPlanDeleteSoftDeletes` |
| TC-NEW-DIE-0043 | 修改克数后餐次与当日营养小计立即更新 | P1 | E2E | 🔲 编辑器交互，S10b E2E |
| TC-NEW-DIE-0044 | 两条明细按食部折算后营养合计 | P0 | 单测 | ✅ `TestDietAnalysis_TwoItemsNutritionSum` |
| TC-NEW-DIE-0045 | NULL 营养项不参与求和 | P0 | 单测 | ✅ `TestDietAnalysis_NullNutrientSkipped` |
| TC-NEW-DIE-0046 | 五餐 0.95 的显示值与比较%（DRIs 不缩放） | P0 | 单测 | ✅ `TestDietAnalysis_ZeroNineFiveDisplay` |
| TC-NEW-DIE-0047 | 折算系数变为 0.70 后显示值与比较% 重算 | P0 | 单测 | ✅ `TestDietAnalysis_CoefficientChange` |
| TC-NEW-DIE-0048 | 按 3/4/5/6 岁班级人数权重算出 11 项 DRIs 目标值 | P0 | 单测 | ✅ `TestDietAnalysis_DriTargetsFromSnapshot` + `TestDietPlanSnapshotWeightsByGradeStudents` + `TestDietPlanSnapshotFallbackWeightsWithoutStudents` |
| TC-NEW-DIE-0049 | 评价阈值 ±20% 闭区间边界 | P0 | 单测 | ✅ `TestDietAnalysis_EvaluationBoundaries` |
| TC-NEW-DIE-0050 | 低于 80% 判「低」、高于 120% 判「高」 | P0 | 单测 | ✅ `TestDietAnalysis_EvaluationLowHigh` |
| TC-NEW-DIE-0051 | 营养分析表 14 列（视黄醇当量复用维生素A、胡萝卜素「-」） | P0 | 单测 + E2E | 🚧 后端 `TestDietAnalysis_NutritionGoldenSample`；14 列页面渲染待 S10b E2E |
| TC-NEW-DIE-0052 | 三大营养素供能四行与分母口径 | P0 | 单测 | ✅ `TestDietAnalysis_MacroEnergy` |
| TC-NEW-DIE-0053 | 三餐供能比按 6 个餐次展示 | P0 | 单测 | ✅ `TestDietAnalysis_MealEnergy` |
| TC-NEW-DIE-0054 | 膳食构成接口 16 类、页面只渲染 10 类 | P0 | 单测 + E2E | 🚧 后端 `TestDietAnalysis_Composition16Groups`；页面渲染待 S10b E2E |
| TC-NEW-DIE-0055 | 钙三来源不互斥（126%）、铁两来源互斥（100%） | P0 | 单测 | ✅ `TestDietAnalysis_CalciumIron` |
| TC-NEW-DIE-0056 | 蛋白质来源只统计动物+豆类，三项合计不等于总蛋白 | P0 | 单测 | ✅ `TestDietAnalysis_ProteinSource` |
| TC-NEW-DIE-0057 | 脂肪来源返回 3 项、页面只渲染动物性/植物性 | P1 | 单测 | ✅ `TestDietAnalysis_FatSource` |
| TC-NEW-DIE-0058 | 同一报表三个能量总量并存、不做统一 | P0 | 单测 | ✅ `TestDietAnalysis_NutritionGoldenSample` |
| TC-NEW-DIE-0059 | 营养表列渲染复用：视黄醇当量=维生素A、胡萝卜素「-」 | P0 | 单测 + E2E | 🚧 后端 `TestDietAnalysis_NoRetinolCarotinInResponse`；页面复用列待 S10b E2E |
| TC-NEW-DIE-0060 | 三餐供能比合计 85.88% 不归一化 | P0 | 单测 | ✅ `TestDietAnalysis_MealEnergy` |
| TC-NEW-DIE-0061 | 钙偏低触发固定建议话术 | P0 | 单测 | ✅ `TestDietAnalysis_ConclusionCalciumLowSuggestion` |
| TC-NEW-DIE-0062 | 「合格」营养素不触发建议 | P0 | 单测 | ✅ `TestDietAnalysis_ConclusionNoSuggestionForOK` |
| TC-NEW-DIE-0063 | 修改食物库后历史报表 7 组不变 | P0 | 单测 | ✅ `TestDietAnalysis_SnapshotUnaffectedByFoodChanges` |
| TC-NEW-DIE-0064 | 导出 Excel 5 个 sheet，数值与页面一致 | P0 | 单测 | ✅ `TestDietAnalysisExportWorkbook` |
| TC-NEW-DIE-0065 | 学年没有对象时返回空列表、不自动创建 | P1 | 单测 | ✅ `TestDietGroupObjectService_TC0065_ListEmptyAndFilter` |
| TC-NEW-DIE-0066 | 新增集体对象成功并出现在列表 | P0 | 单测 + E2E | ✅ `TestDietGroupObjectService_TC0066_TC0074_CreateDefaultAndDetail`；DGO-S6 E2E 真实点击新增 |
| TC-NEW-DIE-0067 | 同学年重名被拒绝 | P0 | 单测 | ✅ `TestDietGroupObjectService_TC0067_RejectsDuplicateName` |
| TC-NEW-DIE-0068 | 未选择就餐班级被拒绝 | P0 | 单测 | ✅ `TestDietGroupObjectService_TC0068_RejectsNoClass` |
| TC-NEW-DIE-0069 | 修改就餐班级只影响新食谱 | P0 | 单测 | ✅ `TestDietPlanDriWeightsFollowGroupObjectClasses` |
| TC-NEW-DIE-0070 | 制定食谱携带对象与学年进入新建向导 | P0 | E2E | ✅ DGO-S6 E2E：基本参数页点击「制定食谱」→ 周食谱页向导自动打开且对象预选 |
| TC-NEW-DIE-0071 | 未指定集体对象被拒绝 | P0 | 单测 | ✅ `TestDietPlanCreateRequiresGroupObject`（缺少集体对象） |
| TC-NEW-DIE-0072 | 跨学年或跨园对象被拒绝 | P0 | 单测 | ✅ `TestDietPlanCreateRequiresGroupObject`（对象不存在/他园/其他学年，均不落库） |
| TC-NEW-DIE-0073 | 列表与详情显示集体对象 | P0 | 单测 + E2E | ✅ `TestDietPlanListAndDetailReturnGroupObject`；DGO-S6 E2E 计划列表与详情头显示对象名 |
| TC-NEW-DIE-0074 | 详情展示完整配置 | P0 | 单测 + E2E | ✅ `TestDietGroupObjectService_TC0066_TC0074_CreateDefaultAndDetail`；DGO-S6 E2E 详情含 DRIs2000 与系数 0.95 |
| TC-NEW-DIE-0075 | 对象改名后旧食谱仍显示原名 | P0 | 单测 | ✅ `TestDietPlanDetailKeepsSnapshotObjectNameAfterRename` |
| TC-NEW-DIE-0076 | DRIs 只统计集体对象内的班级 | P0 | 单测 | ✅ `TestDietPlanDriWeightsFollowGroupObjectClasses` |
| TC-NEW-DIE-0077 | 就餐班级选项来自班级列表（按年级分组/全选） | P0 | E2E | ✅ DGO-S6 E2E：新增对话框按小班/中班/大班分组，年级全选生效 |

---

## 部署与运行（DEP / OPS）

> 来源：`openspec/changes/establish-deployment-pipeline/specs/release-pipeline/spec.md`、
> `specs/runtime-operations/spec.md`、`specs/media-assets/spec.md`。
> 状态说明：🔲 未验证 · 🚧 代码/单测已覆盖、真实环境待联调 · ✅ 已验证。

### 发布流水线（DEP）

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-DEP-0001 | tag 触发构建并产出唯一版本 | P0 | Integration | 🔲 待首次 tag 发布 |
| TC-NEW-DEP-0002 | 重复 tag 被拒绝/不覆盖 | P0 | Integration | 🔲 待首次 tag 发布 |
| TC-NEW-DEP-0003 | tag 构建成功后自动部署预发 | P0 | Integration | 🔲 待 staging 资源 |
| TC-NEW-DEP-0004 | 未批准不进入生产 | P0 | Integration | 🔲 待 GitHub Environment |
| TC-NEW-DEP-0005 | `/ready` 失败自动回滚 | P0 | Integration | 🚧 `deploy.sh` 已实现回滚分支；待 staging 演练 |
| TC-NEW-DEP-0006 | 回滚后旧版本可服务 | P0 | Integration | 🚧 同上 |
| TC-NEW-DEP-0007 | 旧版小程序调用新后端仍可用 | P0 | Integration | 🔲 待兼容性测试 |
| TC-NEW-DEP-0008 | 破坏性变更拆两次发布 | P0 | Review | 🔲 契约评审门 |
| TC-NEW-DEP-0009 | 快照失败中止发布 | P0 | Integration | 🚧 `snapshot-rds.sh` 失败即退出；待真实 RDS |
| TC-NEW-DEP-0010 | 快照成功后继续 | P0 | Integration | 🚧 同上 |

### 运行与恢复（OPS）

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|--------|------|------|
| TC-NEW-OPS-0001 | 依赖不可用时 `/ready` 失败、`/health` 存活 | P0 | Unit | ✅ `health_test.go` |
| TC-NEW-OPS-0002 | 依赖恢复后 `/ready` 成功 | P0 | Unit | ✅ `health_test.go` |
| TC-NEW-OPS-0003 | SIGTERM 后在途请求完成 | P0 | Unit | ✅ `server_test.go` |
| TC-NEW-OPS-0004 | 超时后强制退出 | P0 | Unit | ✅ `server_test.go` |
| TC-NEW-OPS-0005 | 迁移失败中止发布 | P0 | Integration | 🚧 `migrate` 失败返回非零；流水线断言待 staging |
| TC-NEW-OPS-0006 | 启动期不执行 AutoMigrate/种子 | P0 | Integration | ✅ DML-only 账号启动 + `/ready` 200，无 DDL 日志 |
| TC-NEW-OPS-0007 | 请求日志带 request_id | P1 | Unit | 🚧 中间件已挂载；待 SLS 检索 |
| TC-NEW-OPS-0008 | 日志敏感信息脱敏 | P0 | Unit | ✅ `log_test.go` |
| TC-NEW-OPS-0009 | 单实例部署 | P1 | Config | 🚧 compose 单副本；无自动化检查 |
| TC-NEW-OPS-0010 | 阻止水平扩展 | P1 | Config | 🔲 发布检查待实现 |
| TC-NEW-OPS-0011 | 每日备份存在 | P0 | Ops | 🔲 待 RDS 配置 |
| TC-NEW-OPS-0012 | 季度恢复演练通过 | P0 | Ops | 🔲 待首次演练 |

---
## 商业化（变更 `add-saas-commercial-layer`）

| 缩写 | 模块 |
|---|---|
| PLT | 平台运营 |
| CAT | 套餐目录 |
| ORD | 订单收款 |
| ENT | 功能授权 |
| DST | 分销佣金 |

### 平台运营 (PLT)

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|---|---|---|---|---|
| TC-NEW-PLT-0001 | 园所凭证调用平台接口被拒 | P0 | Unit / Contract | ✅ (`TestPlatformAuthRejectsTenantToken`) |
| TC-NEW-PLT-0002 | 平台凭证调用园所接口被拒 | P0 | Unit / Contract | ✅ (`TestAuthJWTRejectsPlatformToken`) |
| TC-NEW-PLT-0003 | 开通后园长可登录 | P0 | Unit / Contract | ✅ (`TestPlatformService_LoginAndOnboard`) |
| TC-NEW-PLT-0004 | 重复手机号被拒 | P0 | Unit / Contract | ✅ (`TestPlatformService_LoginAndOnboard`) |
| TC-NEW-PLT-0005 | 停用后园所管理员无法登录 | P0 | Unit / Contract | 🔲 未验证：由后续 change 按 ADR-0018 停用只读语义重写 |
| TC-NEW-PLT-0006 | 重新启用后恢复 | P0 | Unit / Contract | 🔲 未验证：由后续 change 按 ADR-0018 停用只读语义重写 |
| TC-NEW-PLT-0007 | 两所园所都出现在平台列表 | P0 | Unit / Contract | ✅ (`TestPlatformService_LoginAndOnboard`) |
| TC-NEW-PLT-0008 | 停用操作可追溯 | P0 | Unit / Contract | ✅ (`TestPlatformAudit_StrongRowsCarryKindergartenAndRequestID`) |
| TC-NEW-PLT-0009 | 新建平台账号可登录 | P0 | Unit / Contract | ✅ (`TestPlatformAccount_CreateThenLoginAndList`) |
| TC-NEW-PLT-0010 | 停用自己被拒 | P0 | Unit / Contract | ✅ (`TestPlatformAccount_DisableSelfRejected`) |
| TC-NEW-PLT-0011 | 访问凭证失效前可续期 | P0 | Unit / Contract | ✅ (`TestPlatformRefreshRotatesAndConsumesOldToken`) |
| TC-NEW-PLT-0012 | 登录尝试超限被拒 | P0 | Unit / Contract | ✅ (`TestPlatformAuthLoginRateLimitRejectsBurst`；真实 API 冒烟 429) |
| TC-NEW-PLT-0013 | 概览覆盖全部园所 | P0 | Unit / Contract | ✅ (`TestPlatformService_Dashboard_CoversAllKindergartens`) |
| TC-NEW-PLT-0014 | 审计写入失败阻断财务操作 | P0 | Unit / Contract | ✅ (`TestPlatformAudit_StrongWritesRollBackOnAuditFailure`) |
| TC-NEW-PLT-0015 | 按园所与时间检索审计 | P0 | Unit / Contract | ✅ (`TestPlatformAudit_QueryFiltersAndRequestID`) |
| TC-NEW-PLT-0016 | 按未清余额检索订单 | P0 | Unit / Contract | ✅ (`TestOrderRepo_ListAggregatesPaidAndFilters`) |
| TC-NEW-PLT-0017 | 按分销商与月份检索佣金 | P0 | Unit / Contract | 🔲 未验证：暂无自动化用例；UI CDP 仅 mock，真实后端佣金筛选未跑 |
| TC-NEW-PLT-0018 | 改密后旧凭证失效 | P0 | Unit / Contract | ✅ (`TestPlatformAccount_ChangeOwnPassword` + middleware epoch 拒绝) |
| TC-NEW-PLT-0019 | 停用平台账号后请求被拒 | P0 | Unit / Contract | ✅ (`TestPlatformAccount_InvalidStatusAndNotFound` + middleware epoch 拒绝) |
| TC-NEW-PLT-0020 | 停用最后一个可用账号被拒 | P0 | Unit / Contract | ✅ (`TestPlatformAccount_LastAvailableGuard`) |
| TC-NEW-PLT-0021 | 概览金额与明细一致 | P0 | Unit / Contract | ✅ (`TestPlatformService_Dashboard_AmountsMatchDetails`) |
| TC-NEW-PLT-0022 | 重置平台账号密码可追溯 | P0 | Unit / Contract | ✅ (`TestPlatformAccount_ResetPassword`) |
| TC-NEW-PLT-0023 | 停用后旧续期凭证被拒 | P0 | Unit / Contract | ✅ (`TestPlatformRefreshRejectsDisabledAccount`) |
| TC-NEW-PLT-0024 | 退出登录后续期凭证失效 | P0 | Unit / Contract | ✅ (`TestPlatformLogoutRevokesPlatformRefresh`；真实 API 冒烟登出后 refresh 401) |
| TC-NEW-PLT-0025 | 未打开台账页也计入待结算佣金 | P0 | Unit / Contract | ✅ (`TestPlatformService_Dashboard_DerivesSettleableCommissions`) |

> **本轮阻塞（2026-11-19）**：隔离 worktree 内没有 `server/configs/app.ini`，本地 MySQL（3316）无监听，所有数据库用例统一 SKIP（输出「跳过：本地无可用 DB 配置」）。上表只把**实际运行并通过**的用例标为 ✅；SKIP 的用例保持未验证，不按「测试存在」冒充通过。数据库恢复后重跑：
>
> ```bash
> cd server
> go test ./internal/service ./internal/repository -run "Platform|Order|Billing" -timeout 600s -v
> ```
>
> 按结果把对应行改为 ✅ 并附测试名。PLT-0017 尚无自动化用例，需先补佣金月份筛选测试。

### 套餐目录 (CAT)

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|---|---|---|---|---|
| TC-NEW-CAT-0001 | 新建套餐引用已注册模块 | P0 | Unit / Contract | ✅ (`TestBillingFlow_SnapshotPaymentsAndCancel`) |
| TC-NEW-CAT-0002 | 引用未注册模块被拒 | P0 | Unit / Contract | ✅ (`TestPlan_RejectsUnknownModule`) |
| TC-NEW-CAT-0003 | 套餐新增模块后老园所不获得 | P0 | Unit / Contract | ✅ (`TestCommercialCloseout_PlanChangeAfterConfirmKeepsSnapshot`) |
| TC-NEW-CAT-0004 | 套餐调价后老订单金额不变 | P0 | Unit / Contract | ✅ (`TestBillingFlow_SnapshotPaymentsAndCancel`) |
| TC-NEW-CAT-0005 | 改价后新订单使用新价 | P0 | Unit / Contract | ✅ (`TestOrder_NewOrdersUseCurrentPrice`) |
| TC-NEW-CAT-0006 | 按幼儿数落入对应档位 | P0 | Unit / Contract | ✅ (`TestOrder_TierByStudentCountAndFrozen`) |
| TC-NEW-CAT-0007 | 学期中人数变动不改档位 | P0 | Unit / Contract | ✅ (`TestOrder_TierByStudentCountAndFrozen`) |
| TC-NEW-CAT-0008 | 可查询可售模块清单 | P0 | Unit / Contract | 🔲 |
| TC-NEW-CAT-0009 | 档位区间必须连续且最高档开口 | P0 | Unit / Contract | ✅ (`TestPlanTier_RejectsCoverageGapOrOverlap`) |
| TC-NEW-CAT-0010 | 历史配置落不到档时拒绝建单 | P0 | Unit / Contract | ✅ (`TestOrder_UnresolvedTierReturnsError`) |
| TC-NEW-CAT-0011 | 只统计在读幼儿数 | P0 | Unit / Contract | ✅ (`TestCommercialCloseout_OnlyActiveStudentsDriveTier`) |

### 订单收款 (ORD)

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|---|---|---|---|---|
| TC-NEW-ORD-0001 | 确认后目录变更不影响订单 | P0 | Unit / Contract | ✅ (`TestCommercialCloseout_PlanChangeAfterConfirmKeepsSnapshot`) |
| TC-NEW-ORD-0002 | 首付后进入部分收款 | P0 | Unit / Contract | ✅ (`TestBillingFlow_SnapshotPaymentsAndCancel`) |
| TC-NEW-ORD-0003 | 收清后进入已收清 | P0 | Unit / Contract | ✅ (`TestBillingFlow_SnapshotPaymentsAndCancel`) |
| TC-NEW-ORD-0004 | 退款后已收金额回落 | P0 | Unit / Contract | ✅ (`TestBillingFlow_SnapshotPaymentsAndCancel`) |
| TC-NEW-ORD-0005 | 退款冲回佣金 | P0 | Unit / Contract | ✅ (`TestBillingFlow_SnapshotPaymentsAndCancel`) |
| TC-NEW-ORD-0006 | 订单生效即发放授权 | P0 | Unit / Contract | ✅ (`TestBillingFlow_SnapshotPaymentsAndCancel`) |
| TC-NEW-ORD-0007 | 取消订单后授权失效 | P0 | Unit / Contract | ✅ (`TestBillingFlow_SnapshotPaymentsAndCancel`) |
| TC-NEW-ORD-0008 | 保存开票信息 | P0 | Unit / Contract | ✅ (`TestOrder_InvoiceInfoRoundTrip`) |
| TC-NEW-ORD-0009 | 退款后满三十天净额归零 | P0 | Unit / Contract | ✅ (`TestCommercialCloseout_RefundNetZeroAfter30Days`) |
| TC-NEW-ORD-0010 | 有未退款收款时取消被拒 | P0 | Unit / Contract | ✅ (`TestCommercialCloseout_CancelGuardThenRefundThenCancel`) |
| TC-NEW-ORD-0011 | 重复幂等键只落一条收款 | P0 | Unit / Contract | ✅ (`TestCommercialCloseout_PaymentIdempotencyAndCaps`) |
| TC-NEW-ORD-0012 | 超额收款与超额退款被拒 | P0 | Unit / Contract | ✅ (`TestCommercialCloseout_PaymentIdempotencyAndCaps`) |
| TC-NEW-ORD-0013 | 未来收款时间被拒 | P0 | Unit / Contract | ✅ (`TestCommercialCloseout_PaymentIdempotencyAndCaps`) |
| TC-NEW-ORD-0014 | 付款到期日判逾期 | P0 | Unit / Contract | ✅ (`TestDeriveOrderStatus_PayDueAt`；`TestOrderListAndDetail_ExpiredByPayDueAt` 已通过) |
| TC-NEW-ORD-0015 | 零收款确认缺理由被拒 | P0 | Unit / Contract | ✅ (`TestBillingCreditGrant_ZeroPaidConfirmRequiresReason`) |
| TC-NEW-ORD-0016 | 服务期变更不改付款到期日 | P0 | Unit / Contract | ✅ (`TestOrder_PayDueAtIndependentOfServicePeriod`) |
| TC-NEW-ORD-0017 | 信用开通计入未收余额并留痕 | P0 | Unit / Contract | ✅ (`TestBillingCreditGrant_ConfirmRecordsCreditAndAudit`) |
| TC-NEW-ORD-0018 | 未指定到期日取服务起始日 | P0 | Unit / Contract | ✅ (`TestOrderCreate_DefaultsPayDueAtToStartsAt`) |

### 功能授权 (ENT)

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|---|---|---|---|---|
| TC-NEW-ENT-0001 | 一模块在期另一模块已过期 | P0 | Unit / Contract | ✅ (`TestEntitlement_DecideGraceAndReadOnly`) |
| TC-NEW-ENT-0002 | 同一模块叠加时取并集 | P0 | Unit / Contract | ✅ (`TestEntitlement_UnionOfOverlappingGrants`) |
| TC-NEW-ENT-0003 | 未购模块接口被拒 | P0 | Unit / Contract | 🔲 |
| TC-NEW-ENT-0004 | base 模块始终可用 | P0 | Unit / Contract | 🔲 |
| TC-NEW-ENT-0005 | 未购模块入口不可见 | P0 | Unit / Contract | 🔲 |
| TC-NEW-ENT-0006 | 授权变更后入口即时更新 | P0 | Unit / Contract | 🔲 |
| TC-NEW-ENT-0007 | 宽限期内仍可写入 | P0 | Unit / Contract | ✅ (`TestEntitlement_DecideGraceAndReadOnly`) |
| TC-NEW-ENT-0008 | 降级后新增被拒 | P0 | Unit / Contract | ✅ (`TestEntitlement_DecideGraceAndReadOnly`) |
| TC-NEW-ENT-0009 | 降级后历史仍可读 | P0 | Unit / Contract | ✅ (`TestEntitlement_DecideGraceAndReadOnly`) |
| TC-NEW-ENT-0010 | 收款后立刻可写 | P0 | Unit / Contract | ✅ (`TestCommercialCloseout_PaymentThenConfirmRestoresWrite`) |
| TC-NEW-ENT-0011 | 新开通园所获得试用 | P0 | Unit / Contract | ✅ (`TestPlatformService_LoginAndOnboard`) |
| TC-NEW-ENT-0012 | 试用结束后数据保留 | P0 | Unit / Contract | ✅ (`TestEntitlement_TrialExpiryKeepsData`) |
| TC-NEW-ENT-0013 | 超限后既有业务不受影响 | P0 | Unit / Contract | ✅ (`TestCommercialCloseout_OverLimitDoesNotBlockExistingBusiness`) |
| TC-NEW-ENT-0014 | 到期提示：空值与非法日期不提示 | P1 | Unit / Frontend | ✅ (`teacher/tests/expiry-hint.test.mjs`「空值与非法日期不显示」; `parent/tests/expiry-hint.test.mjs` 同名) |
| TC-NEW-ENT-0015 | 到期提示：超 30 天不提示 | P1 | Unit / Frontend | ✅ (`teacher/tests/expiry-hint.test.mjs`「超过 30 天不显示」; `parent/tests/expiry-hint.test.mjs` 同名) |
| TC-NEW-ENT-0016 | 到期提示：恰好 30 天提示 | P1 | Unit / Frontend | ✅ (`teacher/tests/expiry-hint.test.mjs`「恰好 30 天显示提示」; `parent/tests/expiry-hint.test.mjs` 同名) |
| TC-NEW-ENT-0017 | 到期提示：剩余不足一天仍显示在期 | P1 | Unit / Frontend | ✅ (`teacher/tests/expiry-hint.test.mjs`「剩余不足一天仍显示在期提示」; `parent/tests/expiry-hint.test.mjs` 同名) |
| TC-NEW-ENT-0018 | 到期提示：过期 1 分钟显示已到期 | P1 | Unit / Frontend | ✅ (`teacher/tests/expiry-hint.test.mjs`「已过期 1 分钟必须显示已到期」; `parent/tests/expiry-hint.test.mjs` 同名) |
| TC-NEW-ENT-0019 | 到期提示：过期 1 天显示已到期 | P1 | Unit / Frontend | ✅ (`teacher/tests/expiry-hint.test.mjs`「已过期 1 天显示已到期」; `parent/tests/expiry-hint.test.mjs` 同名) |
| TC-NEW-ENT-0020 | 登出清空登录态并清理授权缓存 | P1 | Unit / Frontend | ✅ (`teacher/tests/auth-cache-wiring.test.mjs`「clearAuth 清理登录态与授权缓存」; `parent/tests/auth-cache-wiring.test.mjs` 同名) |
| TC-NEW-ENT-0021 | 清理递增缓存代数，旧在途响应不得写回 | P1 | Unit / Frontend | ✅ (`teacher/tests/entitlement-cache.test.mjs`「清理一次递增缓存代数」「连续清理按次数递增缓存代数」; `parent/tests/entitlement-cache.test.mjs` 同名。在途响应写回抑制在 `utils/entitlements.js` 的 epoch 校验，为代码审查结论) |
| TC-NEW-ENT-0022 | 存储异常不阻断清理 | P1 | Unit / Frontend | ✅ (`teacher/tests/entitlement-cache.test.mjs`「存储异常不阻断清理流程且留下告警」; `parent/tests/entitlement-cache.test.mjs` 同名) |
| TC-NEW-ENT-0023 | 到期提示：全部授权越过宽限期仍返回到期日 | P1 | Unit / Contract | ✅ (`TestEntitlementModules_ExpiredFallback`) |
| TC-NEW-ENT-0024 | 缓存命中后时钟越过 expiry/grace 边界：写拒绝、读允许 | P0 | Unit / Contract | ✅ (`TestEntitlementCache_RecomputesAcrossBoundaries`) |
| TC-NEW-ENT-0025 | 授权契约逐模块返回 active/grace/expired/unpurchased 与 read_only | P0 | Contract | ✅ (`TestEntitlementSnapshot_ModuleStatesAndContract`) |
| TC-NEW-ENT-0026 | 缓存命中后续费失效并立即恢复写入口 | P0 | Unit / Contract | ✅ (`TestEntitlementCache_RenewalRestoresWriteImmediately`) |
| TC-NEW-ENT-0027 | Redis 读写故障降级到真实授权数据 | P1 | Unit / Contract | ✅ (`TestEntitlementCache_FailureFallsBackToDatabase`) |
| TC-NEW-ENT-0028 | 两端缓存越界本地降级、历史可读、未购锁定、刷新后恢复 | P0 | Unit / Frontend | ✅ (`teacher/tests/entitlement-state.test.mjs`; `parent/tests/entitlement-state.test.mjs`; 两端成长页只读渲染测试) |
| TC-NEW-ENT-0029 | 可见页面按最近 expiry/grace 边界唤醒，到期瞬间本地降级 | P0 | Unit / Frontend | ✅ (`teacher/tests/entitlement-state.test.mjs`; `parent/tests/entitlement-state.test.mjs`; 页面 `watchModuleBoundary` 接线) |
| TC-NEW-ENT-0030 | 老师成长/相册与家长成长页 onShow 强制刷新，续费后写入口恢复 | P0 | Unit / Frontend | ✅ (`teacher/tests/entitlement-page-wiring.test.mjs`; `parent/tests/growth-page.test.mjs`; `parent/tests/growth-detail-page.test.mjs`) |
| TC-NEW-ENT-0031 | 授权剩余时间超过小程序定时器上限时分段排程，不溢出为 1ms 忙循环 | P1 | Unit / Frontend | ✅ (`teacher/tests/entitlement-state.test.mjs`「teacher 长间隔到期不溢出为 1ms 忙循环」; `parent/tests/entitlement-state.test.mjs`「parent 长间隔到期不溢出为 1ms 忙循环」) |
| TC-NEW-ENT-0032 | 老师授徽章入口仅 active；服务 enforcement=1 时 active-only，enforcement=0 时记录 would_deny 并放行 | P0 | Unit / Contract / Frontend | ✅ (`teacher/tests/entitlement-page-wiring.test.mjs`「teacher growth create/detail 授徽章入口与调用仅 active 放行」; `TestAchievementGrantRequiresActiveGrowthEntitlement`; `TestAchievementGrantCacheCannotBypassExpiryBoundaries`; `TestAchievementGrantHonorsBillingShadowMode`) |
| TC-NEW-ENT-0033 | force refresh 绕过旧 inflight，旧响应不得覆盖续费后的新缓存 | P0 | Unit / Frontend | ✅ (`teacher/tests/entitlement-state.test.mjs`; `parent/tests/entitlement-state.test.mjs`「强制刷新绕过旧 inflight，旧响应不能覆盖续费结果」) |
| TC-NEW-ENT-0034 | 订单确认/取消提交后缓存失效脱离请求取消；Redis 失效失败显式记日志 | P1 | Unit / Contract | ✅ (`TestOrderEntitlementInvalidationSurvivesCanceledRequestContext`; `TestOrderConfirmLogsEntitlementInvalidationFailure`) |
| TC-NEW-ENT-0035 | premium 素材上传在 OSS/files 写入前按 biz_type 做写授权；base 业务不受授权查询阻断 | P0 | Unit / Contract | ✅ (`TestCommonUploadRejectsPremiumBizTypesBeforeStorage`; `TestCommonBatchUploadRejectsPremiumBeforeAnyStorage`; `TestCommonUploadAllowsBaseBizTypesWithoutEntitlementLookup`; `TestCommonUploadAllowsPremiumWithWriteEntitlement`; `TestCommonUploadAuthorizationFailureWritesNothing`) |

### 存量 trial 延长 (TNT)

> 前置：独立 scratch 库 `kindergarten_extendtrials_test_<PID>`（`go test ./cmd/extendtrials` 自动建库并跑 goose 迁移，按进程 PID 隔离并发），不碰共享开发库；`CONFIG_PATH` 需传绝对路径，否则数据库用例会静默 skip。
> 步骤：按名称执行对应命令或调用命令级入口；预期：名称后半句。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|---|---|---|---|---|
| TC-NEW-TNT-0001 | dry-run 输出清单且数据库不变 | P0 | Command | ✅ (`TestRunDryRunWritesManifestAndLeavesDBUnchanged`) |
| TC-NEW-TNT-0002 | apply 后清单内 trial 行延至 2027-01-31 23:59:59 | P0 | Command | ✅ (`TestRunApplyExtendsOnlyManifestRows`, `TestRunApplyCountsDistinctKindergartens`) |
| TC-NEW-TNT-0003 | 重复 apply 影响行数为 0 | P0 | Command | ✅ (`TestRunApplyIsIdempotent`) |
| TC-NEW-TNT-0004 | revert 按清单恢复原始到期日 | P0 | Command | ✅ (`TestRunRevertRestoresManifestOriginalExpiries`) |
| TC-NEW-TNT-0005 | 政策日后开通的园所被排除 | P0 | Command | ✅ (`TestBuildPlanExcludesPaidAndReportsLegacyRows`) |
| TC-NEW-TNT-0006 | 存在在期订单/在期订阅的园所被排除（订单 `status<>'cancelled' AND expires_at>now`，含未来起算；订阅 `starts_at<=now AND expires_at>now`） | P0 | Command | ✅ (`TestBuildPlanExcludesPaidAndReportsLegacyRows`, `TestBuildPlanExcludesFutureOrdersAndInactiveKindergartens`) |
| TC-NEW-TNT-0007 | 失败时事务回滚不留部分更新 | P0 | Command | ✅ (`TestRunApplyRollsBackWhenLogWriteFails`) |
| TC-NEW-TNT-0008 | manifest 逐条授权固定 schema、UTF-8、SHA256 | P0 | Command | ✅ (`TestWriteManifestHasFixedSchemaAndSHA`) |
| TC-NEW-TNT-0009 | created_at 为空的遗留行单独报告 | P0 | Command | ✅ (`TestBuildPlanExcludesPaidAndReportsLegacyRows`) |
| TC-NEW-TNT-0010 | 空结果不生成 manifest | P1 | Command | ✅ (`TestRunEmptyPlanWritesNoManifest`) |
| TC-NEW-TNT-0011 | 未指定 -apply/-revert 时保持只读 | P0 | Command | ✅ (`TestRunDryRunWritesManifestAndLeavesDBUnchanged`) |
| TC-NEW-TNT-0012 | 同园到期日不同仍逐条记录可精确回滚 | P0 | Command | ✅ (`TestBuildPlanRecordsPerEntitlementRowsForExactRollback`) |
| TC-NEW-TNT-0013 | 园所汇总另存（name/trial_count） | P1 | Command | ✅ (`TestWriteSummaryListsKindergartenTotals`) |
| TC-NEW-TNT-0014 | apply 只处理 manifest 内授权，清单外数据不变 | P0 | Command | ✅ (`TestRunApplyExtendsOnlyManifestRows`) |
| TC-NEW-TNT-0015 | apply 只延长不回退（已更晚的行跳过） | P0 | Command | ✅ (`TestRunApplyNeverShortensRowsBeyondTarget`) |
| TC-NEW-TNT-0016 | revert 拒绝覆盖 apply 后的合法变更，且整体拒绝 | P0 | Command | ✅ (`TestRunRevertRefusesWhenRowChangedAfterApply`) |
| TC-NEW-TNT-0017 | manifest 版本行/SHA256 不匹配时拒绝写库 | P0 | Command | ✅ (`TestRunApplyRejectsTamperedManifest`, `TestRunApplyRejectsUnknownManifestVersion`) |
| TC-NEW-TNT-0018 | apply/revert 需 EXTENDTRIALS_ALLOW=1 | P0 | Command | ✅ (`TestRunWriteRequiresExplicitOptIn`) |
| TC-NEW-TNT-0019 | 写操作需 -operator；-apply/-revert 互斥 | P1 | Command | ✅ (`TestRunWriteRequiresOperator`, `TestRunRejectsApplyAndRevertTogether`) |
| TC-NEW-TNT-0020 | manifest 缺失/空/仅表头时拒绝 | P0 | Command | ✅ (`TestRunWriteRejectsMissingOrEmptyManifest`) |
| TC-NEW-TNT-0021 | apply 写 platform_operation_logs（操作人/园所数/行数） | P0 | Command | ✅ (`TestRunApplyWritesPlatformOperationLog`) |
| TC-NEW-TNT-0022 | 重复 revert 为 no-op（0 行） | P1 | Command | ✅ (`TestRunRevertIsIdempotent`) |
| TC-NEW-TNT-0023 | BuildPlan 选中存量 trial 并在只读路径上不写库 | P0 | Command | ✅ (`TestBuildPlanSelectsLegacyTrialsAndDoesNotWrite`) |
| TC-NEW-TNT-0024 | 空计划不落 manifest（避免伪造可执行清单） | P0 | Command | ✅ (`TestWriteManifestRefusesEmptyPlan`) |
| TC-NEW-TNT-0025 | 缺少 -manifest 时拒绝执行 | P0 | Command | ✅ (`TestRunRequiresManifestPath`) |
| TC-NEW-TNT-0026 | 未来起算订单同样排除；订单/订阅到期边界为严格大于 | P0 | Command | ✅ (`TestBuildPlanExcludesFutureOrdersAndInactiveKindergartens`) |
| TC-NEW-TNT-0027 | 非 active 状态的园所被排除 | P0 | Command | ✅ (`TestBuildPlanExcludesFutureOrdersAndInactiveKindergartens`) |
| TC-NEW-TNT-0028 | 孤儿 trial 授权（园所不存在/已删除）单独报告 | P1 | Command | ✅ (`TestBuildPlanReportsOrphanTrials`) |
| TC-NEW-TNT-0029 | apply 写事务内复核口径：新增在期订单（含未来起算）/在期订阅/停用/删除均整体拒绝并点名园所 | P0 | Command | ✅ (`TestRunApplyRevalidatesEligibility`) |
| TC-NEW-TNT-0030 | revert 不受 apply 后新增订单影响（回滚不参与口径复核） | P0 | Command | ✅ (`TestRunRevertIgnoresNewOrdersAfterApply`) |
| TC-NEW-TNT-0031 | dry-run 默认拒绝覆盖已存在 manifest，-force 才允许 | P1 | Command | ✅ (`TestRunDryRunRefusesToOverwriteExistingManifest`) |
| TC-NEW-TNT-0032 | 空计划不落盘时不触发防覆盖（apply 后重跑 dry-run 可用） | P1 | Command | ✅ (`TestRunEmptyPlanIgnoresExistingManifest`) |
| TC-NEW-TNT-0033 | apply/revert 提交后失效对应园所授权缓存；dry-run 不失效；Redis 失效失败显式报错 | P0 | Command | ✅ (`TestRunWriteInvalidatesEntitlementCacheAfterCommit`; `TestRunDryRunDoesNotInvalidateEntitlementCache`; `TestRunWriteReportsEntitlementCacheInvalidationFailure`) |

### 分销佣金 (DST)

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|---|---|---|---|---|
| TC-NEW-DST-0001 | 订单确认后改归因被拒 | P0 | Unit / Contract | ✅ (`TestOrder_AttributionFrozen`) |
| TC-NEW-DST-0002 | 分销商无登录入口 | P0 | Unit / Contract | 🔲 |
| TC-NEW-DST-0003 | 部分收款只按已收部分计佣 | P0 | Unit / Contract | ✅ (`TestBillingFlow_SnapshotPaymentsAndCancel`) |
| TC-NEW-DST-0004 | 收款退款后佣金冲回 | P0 | Unit / Contract | ✅ (`TestBillingFlow_SnapshotPaymentsAndCancel`) |
| TC-NEW-DST-0005 | 未满三十天不可结算 | P0 | Unit / Contract | ✅ (`TestBillingFlow_SnapshotPaymentsAndCancel`) |
| TC-NEW-DST-0006 | 满三十天后可结算 | P0 | Unit / Contract | ✅ (`TestCommission_PromotedAfter30Days`) |
| TC-NEW-DST-0007 | 台账金额不可手工改写 | P0 | Unit / Contract | 🔲 |
| TC-NEW-DST-0008 | 部分退款后剩余净额可结算 | P0 | Unit / Contract | ✅ (`TestCommissionNet_PartialRefundKeepsRemainingNetSettleable`) |
| TC-NEW-DST-0009 | 冲回精确关联被退收款 | P0 | Unit / Contract | ✅ (`TestCommissionNet_RefundLinksExactPaymentCommission`) |
| TC-NEW-DST-0010 | 冲回行合计与累计冲回一致 | P0 | Unit / Contract | ✅ (`TestCommissionNet_ReversalRowsSumToAccumulated`) |
| TC-NEW-DST-0011 | 已退款佣金不计入可结算 | P0 | Unit / Contract | ✅ (`TestCommercialCloseout_RefundNetZeroAfter30Days`) |

### 隐私政策同意 (CNS)

> 前置：`server/migrations/00005_user_consents.sql` 已执行；测试账号可登录；`[consent] enforce` 按场景设置。
> 步骤：按名称调用对应端点或进入对应页面；预期：名称后半句。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|---|---|---|---|---|
| TC-NEW-CNS-0001 | 首次同意写入记录 | P0 | Unit / API | ✅ |
| TC-NEW-CNS-0002 | 重复同意保持幂等 | P0 | Unit / API | ✅ |
| TC-NEW-CNS-0003 | 未同意用户登录标记 consent_required | P0 | Unit | ✅ |
| TC-NEW-CNS-0004 | 已同意用户登录不再要求同意 | P0 | Unit | ✅ |
| TC-NEW-CNS-0005 | 未同意访问业务接口返回 403/40301 | P0 | Unit / API | ✅ |
| TC-NEW-CNS-0006 | 同意后恢复业务访问 | P0 | Unit / API | ✅ |
| TC-NEW-CNS-0007 | 同意与登出不被门禁拦截 | P0 | Unit | ✅ |
| TC-NEW-CNS-0008 | 政策版本升级后要求重新同意 | P0 | Unit | ✅ |
| TC-NEW-CNS-0009 | 旧版本同意记录保留 | P1 | Unit / Repo | ✅ |
| TC-NEW-CNS-0010 | 家长端静默登录缺同意进入阻断页 | P0 | E2E | ✅（403 兜底路径实测） |
| TC-NEW-CNS-0011 | 老师端静默登录缺同意进入阻断页 | P0 | E2E | ✅（403 兜底路径实测） |
| TC-NEW-CNS-0012 | 管理端登录缺同意进入阻断页 | P0 | E2E | ✅（Playwright） |
| TC-NEW-CNS-0013 | 同意后进入首页/工作台/后台 | P0 | E2E | ✅（三端） |
| TC-NEW-CNS-0014 | 暂不同意不写记录且无法进入业务页 | P0 | E2E | ✅（admin 完整；家长/老师端原生弹窗确认未自动化） |
| TC-NEW-CNS-0015 | 多角色用户按实际端记录来源 | P0 | Unit / API | ✅（Unit + API：61→parent、11→teacher；非法 header 400；缺省回退） |

### 操作日志脱敏 (LGR)

> 前置：`operation_logs` 表存在；测试库可写；回填用例使用独立临时表。
> 步骤：按名称执行对应写入或回填；预期：名称后半句。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|---|---|---|---|---|
| TC-NEW-LGR-0001 | 创建账号日志不含完整手机号 | P0 | Unit / Repo | ✅ |
| TC-NEW-LGR-0002 | 学生日志不含完整学号 | P0 | Unit / Repo | ✅ |
| TC-NEW-LGR-0003 | 自由文本中的身份证号被脱敏 | P0 | Unit | ✅ |
| TC-NEW-LGR-0004 | 新建家长昵称被掩码 | P0 | Unit | ✅ |
| TC-NEW-LGR-0005 | 幼儿姓名被掩码 | P0 | Unit | ✅ |
| TC-NEW-LGR-0006 | 重复脱敏结果不变 | P0 | Unit | ✅ |
| TC-NEW-LGR-0007 | 非个人信息保持不变 | P0 | Unit | ✅ |
| TC-NEW-LGR-0008 | 回填 dry-run 不写库 | P0 | Command | ✅ |
| TC-NEW-LGR-0009 | 执行后历史手机号被掩码 | P0 | Command | ✅ |
| TC-NEW-LGR-0010 | 回填可重复执行 | P0 | Command | ✅ |
| TC-NEW-LGR-0011 | 后台日志列表不展示完整手机号 | P0 | API | 🚧 |

### 设计验收机制 (DES)

> A01 / #303 只交付机制与合成夹具；真实页面证据由 #325/#326 验收。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|-------|------|------|------|------|
| TC-NEW-DES-0001 | Gate checkpoint 必须包含 H01–H12 CLOSED 与批准证据 hash | P0 | Unit | ✅ |
| TC-NEW-DES-0002 | evidence manifest 拒绝缺字段、陈旧证据与 PASS+P1 | P0 | Unit | ✅ |
| TC-NEW-DES-0003 | evidence 文件校验拒绝缺失、hash 不匹配、尺寸错误与路径逃逸 | P0 | Unit | ✅ |
| TC-NEW-DES-0004 | parent page/state accept 必须绑定完整 evidence 与 query | P0 | Integration | ✅ |
| TC-NEW-DES-0005 | accepted 32 不得保留空 route/source/code/deps | P0 | Unit | ✅ |
| TC-NEW-DES-0006 | accept --shared 必须显式 --reopen-affected，不能静默保留 accepted | P0 | Integration | ✅ |
| TC-NEW-DES-0007 | teacher 生产清单固定 6 v1 routes/8 faces、5 baseline routes/7 faces、14 NO_DNA，并以独立身份契约拒绝同数量替换 | P0 | Contract | ✅ |
| TC-NEW-DES-0008 | parent final gate 夹具验证 29/4/13/0、32 与 hidden/signup guard 缺失失败 | P0 | Unit | ✅ |
| TC-NEW-DES-0009 | teacher final gate 夹具验证 08/08a/08b 独立、baseline/NO_DNA 不误计与 inventory 身份契约 | P0 | Unit | ✅ |
| TC-NEW-DES-0010 | semantic gate 拒绝 token alias 解析到 legacy 色 | P0 | Unit | ✅ |
| TC-NEW-DES-0011 | semantic gate 拒绝动态 inline style 注入 legacy 色 | P0 | Unit | ✅ |
| TC-NEW-DES-0012 | semantic gate 拒绝共享组件 legacy 默认 gradient/shadow | P0 | Unit | ✅ |
| TC-NEW-DES-0013 | reference image 同时绑定 designSha 与 screenshot hash | P0 | Unit | ✅ |
| TC-NEW-DES-0014 | A01 CI 只跑机制/夹具测试，不提前开启真实 strict final gate | P0 | Contract | ✅ |
| TC-NEW-DES-0015 | build/screenshots/reviewer/vision/semantic 逐组件 maxAge 与 build/design/source/dirty 时间绑定，旧证据不能仅刷新 generatedAt | P0 | Unit | ✅ |
| TC-NEW-DES-0016 | Gate checkpoint 重算 H01–H12 批准内容 hash 并核验用户批准标记 | P0 | Unit | ✅ |
| TC-NEW-DES-0017 | evidence 必须匹配当前 semantic policy hash 与 surface | P0 | Unit | ✅ |
| TC-NEW-DES-0018 | 必需 shared/token/build/design 文件缺失或目录为空时指纹计算失败 | P0 | Unit | ✅ |
| TC-NEW-DES-0019 | evidence:check 与 final gate 按 production inventory/lock 构造 expected 并精确比对 route/source/指纹 | P0 | Unit | ✅ |
| TC-NEW-DES-0020 | signup-guard 必须绑定 variant=signup query 与真实守卫 source/route | P0 | Unit | ✅ |
| TC-NEW-DES-0021 | parent shared-ui/components/themes.css/token 漂移纳入 check/accept 与显式 reopen | P0 | Integration | ✅ |
| TC-NEW-DES-0022 | raw reviewer/vision/semantic 与 manifest 交叉核验 console、overflow、截图、policy 与时间 | P0 | Unit | ✅ |
| TC-NEW-DES-0023 | build evidence 绑定 HEAD/tree/dirty/source 内容与 target 指纹，拒绝旧 dist 配新源码 | P0 | Unit | ✅ |
| TC-NEW-DES-0024 | loadTarget 校验 manifest header/generatedAt/targets 唯一性与 lock 头信息 | P0 | Unit | ✅ |
| TC-NEW-DES-0025 | decisionSnapshot 嵌入批准 spec 并重算 raw SHA256 | P0 | Unit | ✅ |
| TC-NEW-DES-0026 | parent state lock 的 route/source/query/file 与 inventory 精确同步与校验 | P0 | Unit | ✅ |
| TC-NEW-DES-0027 | 批准 attention orange 仅能经批准 token path/alias 放行，同值 legacy inline 仍拒绝 | P0 | Unit | ✅ |
| TC-NEW-DES-0028 | teacher evidence:check 拒绝 baseline/NO_DNA accepted/ALIGNED，只计 functional-pass/follow-up | P0 | Unit | ✅ |
| TC-NEW-DES-0029 | git 状态/时间读取失败与空源码目录 fail closed，不返回可接受基线 | P0 | Unit | ✅ |
| TC-NEW-DES-0030 | dirty design 使用目录内文件 mtime 与内容 hash 绑定，目录 mtime 不变也能失效 | P0 | Unit | ✅ |
| TC-NEW-DES-0031 | referenceImage 空对象/缺 hash 与空/不可解析 computed 必须失败 | P0 | Unit | ✅ |
| TC-NEW-DES-0032 | 条件色按 CSS 属性来源与组件 role/variant 判定，primary CTA 禁止 orange | P0 | Unit | ✅ |
| TC-NEW-DES-0033 | raw findings 与 manifest 精确一致，JSON evidence hash 跨 CRLF 稳定 | P0 | Unit | ✅ |
| TC-NEW-DES-0034 | teacher baseline 仅接受规范 functional-pending/functional-pass，未知/大小写变体失败 | P0 | Unit | ✅ |
| TC-NEW-DES-0035 | guard evidence 校验 header、target 唯一性与 manifest 内容 hash | P0 | Unit | ✅ |
| TC-NEW-DES-0036 | design:build:stamp 提供生产 target 指纹盖章入口 | P1 | Command | ✅ |
| TC-NEW-DES-0037 | raw semantic elements/computed/referenceImage 与 manifest/target 全链一致，32 default/return-home 逐图复核 | P0 | Unit | ✅ |
| TC-NEW-DES-0038 | teacher baseline functional-pass 不依赖未批准的 DNA semantic policy | P0 | Integration | ✅ |
| TC-NEW-DES-0039 | guard 独立 design/stamp 契约绑定 route/source/query/design hash | P0 | Contract | ✅ |
| TC-NEW-DES-0040 | source/design/token/policy/checkpoint/inventory 使用 canonical hash，构建配置纳入 dirty 内容 hash | P0 | Unit | ✅ |
| TC-NEW-DES-0041 | evidence artifacts 默认放 repo 本地隔离 cache，accept/final 拒绝 repo 外 manifest/source | P0 | Integration | ✅ |
| TC-NEW-DES-0042 | 条件色 role/variant 与逐属性来源缺失时 fail closed，border/background 格式不可解析拒绝 | P0 | Unit | ✅ |
| TC-NEW-DES-0043 | raw semantic 按当前 policy/tokens 实际重算，空元素/legacy inline 不得靠 raw PASS 通过 | P0 | Unit | ✅ |
| TC-NEW-DES-0044 | reference image 校验实物存在、390×844 尺寸与 artifact hash | P0 | Unit | ✅ |
| TC-NEW-DES-0045 | guard contract 绑定完整 guards/route/source/query 内容 hash | P0 | Contract | ✅ |
| TC-NEW-DES-0046 | pending 32 生产 stamp 支持显式真实 route/source，guard/32 均可盖章 | P0 | Command | ✅ |
| TC-NEW-DES-0047 | 32 每张截图独立 reviewer/vision/semantic，并纳入完整时序校验 | P0 | Unit | ✅ |
| TC-NEW-DES-0048 | 未知/缺 component 或 variant 默认拒绝，颜色比较包含 alpha | P0 | Unit | ✅ |
| TC-NEW-DES-0049 | expected 绑定 designRef，CLI 默认 artifacts 与库一致 | P0 | Contract | ✅ |
| TC-NEW-DES-0050 | interaction raw 解析 action/ok，vision raw 交叉核验 model | P0 | Unit | ✅ |
| TC-NEW-DES-0051 | manifest/source realpath 校验拒绝 repo 内 symlink 逃逸 | P0 | Unit | ✅ |
| TC-NEW-DES-0052 | 生产 dist/build/mp-weixin 首次 stamp 必须先有有效 build session，再初始化基础 manifest | P0 | Command | ✅ |
| TC-NEW-DES-0053 | package-lock、.env.* 与 semantic/guard policy 纳入 dirty/build source/design 指纹 | P0 | Unit | ✅ |
| TC-NEW-DES-0054 | build session 由真实 build 过程生成前后快照 attestation，record-only 仅限机制夹具；旧 dist/production-dev 歧义不得盖章 | P0 | Integration | ✅ |
| TC-NEW-DES-0055 | primary CTA 背景固定 pine、前景固定 bone，terracotta/warning/白色前景均不可过 | P0 | Unit | ✅ |
| TC-NEW-DES-0056 | reference image 使用独立 artifact URI，并绑定目标 designRef/design hash 与对应截图 | P0 | Unit | ✅ |
| TC-NEW-DES-0057 | 32 default/return-home 必须恰好两态，截图/reviewer/vision/semantic/reference URI 与 hash 跨态唯一 | P0 | Unit | ✅ |
| TC-NEW-DES-0058 | fontSize/borderRadius 仅接受完整 canonical px 数字，shadow 必须精确匹配批准 token 与逐属性来源 | P0 | Unit | ✅ |
| TC-NEW-DES-0059 | raw synthetic:true 证据在生产 accept/final 拒绝，仅显式机制夹具可用 | P0 | Unit | ✅ |
| TC-NEW-DES-0060 | interaction 绑定 target/route/build/screenshot/timestamp，并参与 maxAge、notBefore 与先后校验 | P0 | Unit | ✅ |
| TC-NEW-DES-0061 | checkpoint.verifiedAt ≤ target.generatedAt ≤ manifest.generatedAt，逆向时序 fail closed | P0 | Unit | ✅ |
| TC-NEW-DES-0062 | guard expected set 从 inventory 独立推导，guard evidence 完整覆盖契约且 realpath 不得逃逸 repo | P0 | Contract | ✅ |
| TC-NEW-DES-0063 | parent evidence:check 比对非空 state.file，集成测试使用相对时钟避免固定日期过期 | P1 | Integration | ✅ |
| TC-NEW-DES-0064 | reference image 校验实物存在、390×844 尺寸、artifact hash 与截图绑定 | P0 | Unit | ✅ |
| TC-NEW-DES-0065 | prebuild 重写 generated SCSS 时间戳不改变语义 dirty/内容指纹，真实内容变化仍失效 | P0 | Integration | ✅ |
| TC-NEW-DES-0066 | checkpoint H01–H12 精确映射 issue #291–#302，拒绝重复 issue、future closedAt/verifiedAt | P0 | Unit | ✅ |
| TC-NEW-DES-0067 | state targetId 必须为 `<slug>:<state>` 且绑定对应状态截图 | P0 | Unit | ✅ |
| TC-NEW-DES-0068 | parent/teacher DNA lock 读写拒绝 repo 外 symlink/junction 逃逸 | P0 | Integration | ✅ |
| TC-NEW-DES-0069 | build attestation 在 accept 元数据写入与后续 commit 后仍保持有效 | P0 | Integration | ✅ |
| TC-NEW-DES-0070 | parent design hash 递归覆盖批准入口加载的 CSS/JS，单文件漂移使 check 失败 | P0 | Integration | ✅ |
| TC-NEW-DES-0071 | semantic policy 校准 production DNA 的 hair/数值/渐变/DnaCard/danger，并保留 legacy 负例 | P0 | Unit | ✅ |
| TC-NEW-DES-0072 | guard 证据强制 route/source/query、redirect、截图、reviewer、vision，但不要求 semantic/reference | P0 | Contract | ✅ |
| TC-NEW-DES-0073 | reference image 以 design/screenshot hash 与独立 URI 绑定，不再要求像素近似或来源 inode 独立 | P1 | Unit | ✅ |
| TC-NEW-DES-0074 | design-sync CI 安装 token 依赖，miniprogram CI 通过真实 build session 执行 uni build | P0 | Contract | ✅ |
| TC-NEW-DES-0075 | static 副本保留 source mtime 可通过，修改副本与非静态陈旧产物仍失败 | P0 | Integration | ✅ |
| TC-NEW-DES-0076 | semantic token 按 parent/teacher override 解析，shared-only 旧值不得假阳性通过 | P0 | Unit | ✅ |
| TC-NEW-DES-0077 | approved numeric literal 不得覆盖声明 tokenPath 与实际值不一致的证据 | P0 | Unit | ✅ |
| TC-NEW-DES-0078 | semantic policy 仅保留真实组件 identity/variant，StatusPill 使用生产 badge 字号/圆角 alias 与 surface 语义色 | P0 | Unit | ✅ |
| TC-NEW-DES-0079 | dirty source build 提交相同内容后 final 仍稳定，陈旧/外部修改检测保留 | P0 | Integration | ✅ |
| TC-NEW-DES-0080 | 32 reviews schema 与 validator 同样要求逐态 semanticGate | P0 | Contract | ✅ |
| TC-NEW-DES-0081 | build manifest commit/tree/dirty provenance 必须与 trusted session 一致 | P0 | Unit | ✅ |
| TC-NEW-DES-0082 | accepted state 在 check/accept/final 强制完整 evidence/code/deps，手改残缺状态失败 | P0 | Integration | ✅ |
| TC-NEW-DES-0083 | page/design-surface 必须包含 default 截图，state 必须绑定矩阵对应状态 | P0 | Contract | ✅ |
| TC-NEW-DES-0084 | teacher 08/08a/08b 及所有 design-face 的截图/reviewer/vision/semantic/reference/interaction 不得跨 target 或跨证据角色复用 | P0 | Contract | ✅ |
| TC-NEW-DES-0085 | hashVersion 迁移保留原基线，发现 accepted code/deps 或 support/shared/token 漂移时明确失败 | P0 | Integration | ✅ |
| TC-NEW-DES-0086 | parent/teacher designSha 与 build fingerprint 追踪并 hash 实际引用的 shared SVG/字体等资产 | P0 | Integration | ✅ |
| TC-NEW-DES-0087 | StatusPill 正例使用生产 component badge 字号/圆角 token 与 alias，parent 解析为 12px | P0 | Unit | ✅ |
| TC-NEW-DES-0088 | AppButton 仅批准真实 primary/ghost variant，policy variant 必须存在于生产组件源码 | P0 | Contract | ✅ |
| TC-NEW-DES-0089 | 未知 numeric token alias 必须 fail closed，不得降级走 approved literal fallback | P0 | Unit | ✅ |
| TC-NEW-DES-0090 | accepted state check/accept 实际读取 evidence manifest、校验 hash/陈旧/target/state/query 与文件，缺失或手改即失败 | P0 | Integration | ✅ |
| TC-NEW-DES-0091 | teacher v1 accepted 与 baseline functional-pass 不接受空 evidence，必须实际验证完整引用与证据文件 | P0 | Integration | ✅ |
| TC-NEW-DES-0092 | tokenAliases/tokenPaths 非数组或数组元素非字符串时 fail closed，不得降级 literal fallback | P0 | Unit | ✅ |
| TC-NEW-DES-0093 | parent page 与 teacher v1/baseline design-face 按 #290 矩阵强制 default 与关键状态截图，05-policy 覆盖 loading/error/retry/unavailable | P0 | Contract | ✅ |
| TC-NEW-DES-0094 | 每张截图包括 default 必须绑定 reviewer/vision/semantic，多状态 target 提供完整逐图 reviews；baseline/guard 的 semantic 按条件可选 | P0 | Contract | ✅ |
| TC-NEW-DES-0095 | teacher baseline 源码/code/deps/build 漂移使 functional-pass 检查失败，不得继续保留有效证据 | P0 | Integration | ✅ |
| TC-NEW-DES-0096 | hashVersion 迁移比较旧/新 designSha，accepted 页或状态设计漂移时拒绝更新 lock | P0 | Integration | ✅ |
| TC-NEW-DES-0097 | PNG 证据校验完整 chunk/CRC/IEND 并解压 IDAT，24 字节截断头不能通过 | P0 | Unit | ✅ |
| TC-NEW-DES-0098 | checkpoint issueBodySha256 必须同时匹配嵌入批准内容与可选 live issue body，当前值已修正 | P0 | Contract | ✅ |
| TC-NEW-DES-0099 | .design-synthetic-fixture 不再旁路生产保护；synthetic raw/build session 仅可通过显式 test-only API 使用 | P0 | Security | ✅ |
| TC-NEW-DES-0100 | 目标重新 accept 与 --shared --reopen-affected 先于旧 accepted evidence 全量预检，可恢复失效状态 | P0 | Integration | ✅ |
| TC-NEW-DES-0101 | teacher baseline 按 #290 强制 validation/preview/publish/error、晨检与接送等关键状态，不得 default-only | P0 | Contract | ✅ |
| TC-NEW-DES-0102 | teacher 08b 强制 receipts-unread，parent 22-tasks-detail 强制 ended-answered | P0 | Contract | ✅ |
| TC-NEW-DES-0103 | hashVersion 迁移同时比较 accepted state code/deps，源码漂移时拒绝更新 lock | P0 | Integration | ✅ |
| TC-NEW-DES-0104 | Adam7 PNG 逐 pass 校验解压长度与 filter 结构，截断数据不得通过 | P0 | Unit | ✅ |
| TC-NEW-DES-0105 | evidence schema 按 targetType/tier 条件要求 review.semanticGate，与 baseline/guard runtime 一致 | P0 | Contract | ✅ |
| TC-NEW-DES-0106 | teacher NO_DNA lock 必须精确匹配 inventory route/source/tier，check/final/evidence-check 均拒绝漂移 | P0 | Contract | ✅ |

### 多园手动切园 (KGS)

> A12 / #314：legacy 功能例外，不补入 DNA B inventory，不计 DNA 完成。E2E 使用家长端真实构建与 WeChat DevTools CDP 9222 + Electron native-dialog DOM；原生弹窗按钮通过 CDP `Input.dispatchMouseEvent` 点击并记录 `isTrusted=true`。成功路径走真实 `GET /common/user/kindergartens` + `POST /auth/switch-kindergarten`，失败路径使用请求故障注入。

| TC ID | 名称 | 优先级 | 类型 | 状态 |
|---|---|---|---|---|
| TC-NEW-KGS-0001 | 「我的」展示「我的园所」入口与当前园所名，点击用 navigateTo 进入园所页 | P1 | Unit / E2E | ✅ `parent/tests/profile-page.test.mjs`；DevTools 真实点击 |
| TC-NEW-KGS-0002 | 园所页覆盖加载、默认、空、无权错误；错误/空态提供重试或返回「我的」，深链返回失败回退 switchTab | P1 | Unit | ✅ `parent/tests/kindergartens-page.test.mjs`；A12 E2E 仅覆盖 default，loading/empty/403 仅 Unit |
| TC-NEW-KGS-0003 | 切换前弹确认，取消不调用切园 API；确认弹窗打开期间防重复打开 | P1 | Unit / E2E | ✅ `parent/tests/kindergartens-page.test.mjs`；DevTools 原生弹窗取消 |
| TC-NEW-KGS-0004 | 切园请求与 toast→switchTab 跳转全程保持锁，重复点击只发起一次切换 | P0 | Unit / E2E | ✅ `parent/tests/kindergartens-page.test.mjs` |
| TC-NEW-KGS-0005 | 确认成功后切园 API 换发双 token、更新当前园所角色并 switchTab 回首页 | P0 | Unit / API / E2E | ✅ `parent/tests/http-session.test.mjs`；DevTools 真实 API + 点击 |
| TC-NEW-KGS-0006 | 切园失败保留当前页，显示服务端错误与「返回我的」，不误跳首页 | P1 | Unit / E2E | ✅ `parent/tests/kindergartens-page.test.mjs`；DevTools 故障注入 + 点击 |
| TC-NEW-KGS-0007 | 「我的」页脚仅保留「技术支持：养成星球」小字，不显示平台 logo/版本 | P2 | Unit / E2E | ✅ `parent/tests/profile-page.test.mjs`；DevTools DOM/截图 |
| TC-NEW-KGS-0008 | 切园 API 成功但 switchTab 失败时更新当前园所，明确提示“已切换、返回首页失败”并提供返回首页 | P1 | Unit | ✅ `parent/tests/kindergartens-page.test.mjs` |

> A12 证据包：[`docs/design-evidence/a12-kindergarten-switch/manifest.json`](../design-evidence/a12-kindergarten-switch/manifest.json)（脱敏截图、reviewer、mcp-vision 复核与 SHA-256）；原始未脱敏截图不入库。
