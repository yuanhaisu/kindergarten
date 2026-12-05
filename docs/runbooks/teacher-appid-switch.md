# 老师端 AppID 预发布硬切换 Runbook

- 日期：2026-12-05
- 旧老师端 AppID：`wxbfb5f81a87f73a61`（个人号）
- 新老师端 AppID：`wxdeb4de82650bc2a9`（非个人号）
- 家长端 AppID 不变：`wxdf989efff8796c53`
- 既有证据：C5-T6c 已在新 AppID 下完成老师真实登录与点击；本 runbook 不重新实现双 AppID 运行时兼容。

## 1. 切换性质与影响

这是**预发布硬切换**，不是双 AppID 兼容窗口：

- 前端构建、后端 `wechat.teacher_app_id` / `wechat.teacher_secret`、客户端注册表必须一起切到新 AppID。
- 身份唯一键是 `(app_id, open_id)`。新 AppID 下同一微信用户会拿到不同 openid，旧 `user_identities` 行保留但不能再用于新客户端登录。
- 启动同步会把同角色旧 enabled 客户端置为 `disabled`，新客户端首次插入为 `enabled`；旧客户端的登录与 refresh 都会失败。
- 新身份首次登录是待绑定账号，不会自动继承旧身份的角色。必须按现有老师邀请/绑定流程关联到正确账号，不能假设手机号会自动合并。
- 切换期间老师需要重新登录；已安装旧二进制的老师不能通过改配置继续使用。

## 2. 预发布检查

1. 确认生产尚未依赖旧老师端二进制；若已有存量安装，先公告重新登录与升级安排。
2. 备份 `clients`、`user_identities` 和本次发布配置，记录旧 AppID 对应行与启用状态。
3. 在微信后台确认新 AppID 的主体、类目、隐私指引、request/uploadFile/downloadFile 合法域名与开发者权限均已配置。
4. 确认新 AppID 的 secret 只存放在部署密钥或环境变量中，不写进仓库、工单或日志。

## 3. 后端与注册表切换

1. 将 `[wechat] teacher_app_id` 设为 `wxdeb4de82650bc2a9`，`teacher_secret` 配对该 AppID；如使用环境变量，设置 `WECHAT_TEACHER_APP_ID` / `WECHAT_TEACHER_SECRET`。
2. 清除部署环境中残留的旧 `WECHAT_APP_ID` / `WECHAT_SECRET` 覆盖，避免回滚变量干扰；显式 teacher 配置优先。
3. 部署后端并观察启动日志中的客户端同步结果。
4. 执行 `go run ./cmd/clientdiag -json`，确认：
   - 新老师端 AppID 为 `enabled`，角色为 `teacher`，作用域为 `shared`；
   - 旧老师端 AppID 为 `disabled`；
   - 家长端 AppID 仍为 `enabled`，角色为 `parent`。
5. 注册表 `status` 以数据库为准，配置同步不会把 disabled 行重新启用；异常时按数据库变更流程修正，不要靠改配置猜测生效。

## 4. 前端重建与发布

1. 确认 `teacher/src/manifest.json` 的 `mp-weixin.appid`、`teacher/src/config/env.js` 的 fallback、三份 `.env` 的 `VITE_APP_ID` 均为 `wxdeb4de82650bc2a9`。
2. 在干净依赖目录执行：

   ```bash
   cd teacher
   npm ci
   npm run build:mp-weixin:prod
   ```

3. 检查 `teacher/dist/build/mp-weixin/project.config.json` 的 appid 为新值，并确认包内登录上报的 `app_id` 与 client 版本一致。
4. 通过正常的小程序发布流程提交审核/发布；不要用旧包或旧 IDE 缓存产物验收。

## 5. 登录、绑定与功能复验

至少用真实老师微信完成以下检查，而不是只验证接口 200：

1. `wx.login` → 后端 code2session → 新客户端登录成功，token 的 `app_id` 为新 AppID。
2. 新身份按老师邀请/绑定流程关联到正确用户、园所与班级；角色不是 pending，工作台能看到本班数据。
3. 点击进入任务列表、任务详情、创建/编辑、成长记录与消息，确认无 JS/pageerror。
4. 发布一条记录型任务，家长端可见；老师回应后家长端可见，验证跨端数据流未受 AppID 切换影响。
5. 上传/查看一张图片，确认上传域名与 OSS 链路正常。
6. 退出后重新登录、refresh token，确认新客户端会话稳定；旧 AppID 登录/refresh 按预期被拒绝。

## 6. 回滚

回滚必须是后端、注册表、前端三者的协调回滚：

1. 公告回滚窗口，暂停新老师绑定与发布。
2. 后端恢复旧 `teacher_app_id` / `teacher_secret`，重新部署旧前端构建。
3. 在备份与变更审批下，把旧老师端客户端行重新设为 `enabled`，新行设为 `disabled`，再用 `clientdiag -json` 确认同角色只有一条 enabled。
4. 重新验证旧 AppID 的登录、绑定与 refresh。新 AppID 下已创建的待绑定/已绑定身份保留，不删除、不自动合并。
5. 若回滚前已有老师完成新绑定，必须逐人确认其账号归属，再决定是否重新走旧身份绑定；不得批量按手机号猜测合并。

## 7. 后续硬规则

**上线后不得再无兼容窗口更换 AppID。** 本次切换是预发布的一次性硬切；未来任何 AppID 变更都必须先给出兼容窗口、身份迁移/重新绑定方案、客户端最低版本与回滚预案，并经发布评审批准。不得再次只改前端 AppID 或只改后端凭据。
