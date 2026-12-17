## Why
解决 D1、D2、T1–T3。并发建档、家庭解绑与会话切换需要稳定的业务身份。
## What Changes
- 单建和导入在同一园所下串行分号，数据库约束非空学号唯一。
- BREAKING 解绑路径参数统一为幼儿 ID。恢复已解绑的关系。
- BREAKING 小程序旧版无身份版本的续期凭证需要重新登录。切园业务拒绝保留原续期资格。
- 两端丢弃已切换会话的在途响应。
## Capabilities
### New Capabilities
- `student-session-scope` 幼儿及客户端身份边界。
### Modified Capabilities
无。
## Impact
server 迁移、service、auth、接口文档、家长与教师请求层及测试。管理端、大屏和权限路由无契约变更。
