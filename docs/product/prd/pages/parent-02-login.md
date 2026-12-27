# 家长端 · 02 登录

> 设计：`docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/02-login`
> 契约：`backend/api/api-common.md`（登录 / 同意）
> 状态：P2 登录/协议模块；设计基线 `design-v1.0.2` / `eadbf0bd`

## 1. 页面定位

原身份被解除或令牌缺少身份行 ID 时，续期返回 401 后重新登录。重新绑定不能恢复旧会话。共享小程序旧刷新凭证已带身份行 ID、仅缺少 OpenID 指纹时，首次有效续期自动升级。

微信登录返回 40900 表示身份冲突。页面提示联系园所管理员核实，不展示其他账号信息，不自动重试、合并或转移身份。

家长端首屏登录：品牌、价值主张、微信一键登录、三份协议勾选与政策全文入口。v1 只做微信登录；短信登录端点已关闭。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 小程序首次启动 | — | 静默 `wx.login` 前置 |
| 出口 | 勾选协议后登录 | — | 设计固定 → `04-consent` |
| 出口 | 生产分流 | `consent_required` / `roles` | 未同意 → 04；`roles=[]` → 手机号绑定（#167，待补设计）；家长就绪 → 01（已有孩子）或 03（加绑孩子） |
| 出口 | 三份协议链接 | `type=privacy\|minor\|terms` | → `/pages/auth/policy?type=...`；B 原型的 `doc/from` 路由不采用 |
| 出口 | 帮助 | — | 联系园所老师协助绑定 |

## 3. 布局

- 状态栏 `10:20`；品牌 mark + `养成星球 · NURTURE PLANET`。
- 价值主张：`孩子的每一天 / 都值得被看见` + 副文「家园沟通、成长记录与接送，都在这一个地方。」
- 主按钮：`微信一键登录`（点击后「正在唤起微信…」）。
- 协议行：复选框 + 「我已阅读并同意《隐私政策》《未成年人个人信息保护规则》与《用户协议》」，三个书名号是链接。
- 未勾选错误：`请先阅读并同意《隐私政策》《未成年人个人信息保护规则》与《用户协议》`。
- 帮助文案：`遇到问题？请联系园所老师协助绑定`。
- 无手机号/密码/短信登录入口（v1 SMS 端点关闭）。

## 4. 字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 品牌 | 名称/tagline | 养成星球 · NURTURE PLANET | 静态 | 设计 |
| 标题 | 价值主张 | 孩子的每一天 都值得被看见 | 静态 | 设计 |
| 协议 | 三份文档 | 隐私政策 / 未成年人规则 / 用户协议 | `policy_version=v1` | 已有；三份同版 v1，只记一个版本 |
| 协议 | 勾选 | 复选框 | 客户端 | 设计 |
| 登录 | 微信 code | `wx.login()` | `POST /auth/login/wechat` `code` | 已有 |
| 登录 | AppID | `wxdf989efff8796c53` | 请求 `app_id` | 已有 |
| 登录 | 角色 | `parent` | 请求 `role` | 已有 |
| 登录 | 同意状态 | `consent_required` | 登录响应 | 已有 |
| 登录 | 政策版本 | `current_policy_version` | 登录响应 | 已有 |
| 登录 | 用户角色 | `user.roles[]` | 登录响应 | 已有 |

## 5. 状态

| 状态 | 深链 | 表现 | 证据 |
|---|---|---|---|
| 默认 | `index.html` | 勾选框未选；按钮可点；无错误 | `evidence/parent-02-login/default.json` |
| 未勾选错误 | `?state=need-consent` | 协议行标红 + 错误文案；按钮点击被拦截 | `need-consent.json` |
| 唤起中 | 点击后 | 按钮 `正在唤起微信…`、`aria-busy` | 源码 |

> 设计首启固定进 04；生产按登录响应 `consent_required`、`roles` 与绑定状态分流：未同意 → 04，`roles=[]` → 手机号绑定，家长就绪 → 01/03。

## 6. 交互

| 动作 | 结果 | 目标 / 参数 |
|---|---|---|
| 点协议行 | 切换复选框（链接/输入框除外） | 本页 |
| 点政策链接 | 打开政策全文 | `/pages/auth/policy?type=privacy\|minor\|terms`；不传 `doc/from` |
| 点微信登录（未勾选） | 显示错误；聚焦复选框 | 本页 |
| 点微信登录（已勾选） | 唤起微信；600ms 后进同意页 | `04-consent`（设计） |
| 生产登录成功 | 按 `consent_required` / `roles` 分流 | 04 / 03 / 01 |

## 7. 业务规则

1. **先勾选后登录**：三份协议未勾选时不得发起登录；错误要明确指向协议行。
2. **微信登录**：`wx.login()` 取 code → `POST /auth/login/wechat`；家长端 AppID 固定；`role=parent` 只做一致性校验。
3. **同意优先**：`consent_required=true` 时必须先完成 `POST /common/consent`，否则业务接口 403（40301）。
4. **待绑定账号先绑手机号**：登录返回 `roles=[]` 时，待绑定 token 只能访问 `GET|POST /common/consent`、`/common/user/profile`、`/auth/logout`、`/common/user/kindergartens`、`/common/user/bind-parent-phone` 与（老师端）`/common/user/bind-invite`；**不能**调用 `/parent/students/bind`（403/40302）。家长端唯一首跳是 `bind-parent-phone`：用 `wx.getPhoneNumber` 的 `wx_phone_code` 并入园所预创建账号，**绝不新建账号**；待绑定账号登录后不保留深链回跳，先回首页手机号门禁。
5. **v1 不支持短信登录**：`POST /auth/sms/send` 与 `/auth/login/sms` 固定返回不可用；设计不展示。
6. **品牌 mark** 只在登录/账号页出现；不重复贴标。
7. **A 页面不出现公开/积分/星星/排行**；不出现「老师已阅」。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 微信登录 | `POST /auth/login/wechat` | `app_id,code,role` → `token,refresh_token,expires_at,consent_required,current_policy_version,user.roles` | 已有 |
| 刷新 | `POST /auth/refresh` | 新 token / `consent_required` | 已有 |
| 同意查询 | `GET /common/consent` | `policy_version,consented,consented_at` | 已有 |
| 提交同意 | `POST /common/consent` | `policy_version` | 04 使用 |
| 绑定手机 | `POST /common/user/bind-parent-phone` | `wx_phone_code,public_code,kindergarten_id` → `token,user.roles,kindergartens` | 已有（01 首页手机号卡） |
| 绑定孩子 | `POST /parent/students/bind` | `student_no` | 仅家长角色就绪后 |

**缺口**：

- ~~`[GAP]` 三份协议 vs 单 policy_version~~（2026-12-01 已确认）：三份同版 v1、只记一个 `policy_version`；分别存证后置。生产链接先进入内部 `/pages/auth/policy?type=privacy|minor|terms`，再由该页加载官网 `/privacy`、`/minor`、`/terms`；B 原型的 `doc=...&from=login` 仅用于设计预览，不采用。
- `[GAP]` **协议内容来源**：登录页只引用三份文档；契约不提供正文，正文来源/版本需定义。
- `[TBC]` **微信登录失败态**：code 无效/未注册/网络失败未设计。

> 2026-12-01 已收口：登录后分流（`consent_required` / `roles` / 待绑定账号丢弃深链）、首登手机号卡（01 首页 `phone-required`）、同意与绑手机号 `40030/40031`（绑手机号另含 `40032/40033`）按接口映射；`roles=[]` 不进 03。三份协议同版 v1、只记一个版本，登录页三个链接走内部 `type` 路由后加载官网三份文档（G-04）；B 原型 `doc/from` 路由不采用。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：品牌/标题/副文/微信按钮/协议行/帮助文案完整。
- [ ] AC3：未勾选点登录 → 错误文案 + 协议行标红；勾选后错误消失。
- [ ] AC4：三个协议链接 → `/pages/auth/policy?type=privacy|minor|terms`，不传 B 原型的 `doc/from`。
- [ ] AC5：勾选后登录 → 唤起中状态 → 04（设计）；生产按 `consent_required`/`roles` 分流；`roles=[]` 走手机号绑定，不得进 03。
- [ ] AC6：无短信/密码登录入口；无公开/积分/星星/排行；无「老师已阅」。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| ~~Q1~~ | 三协议版本 | 同意记录 | 已确认：三份同 v1、只记一个版本（2026-12-01） |
| Q2 | 登录分流 | 首启链路 | 定义 04/03/01 条件 |
| Q3 | 首登手机号步骤 | 账号链路 | 补 `wx.getPhoneNumber` 设计（#167），03 不作首跳 |
| Q4 | 登录失败态 | 健壮性 | 补 code 无效/网络失败 |
| Q5 | 政策更新 | 合规 | 40030 刷新/重同意流程 |

## 11. 证据

- DOM/状态：`docs/product/evidence/parent-02-login/{default,need-consent}.json`
- 截图：同目录 `*.png`
- 源码：`parent-chosen/02-login/{app.js,index.html}`
- 契约：`backend/api/api-common.md`（登录 / 同意）
