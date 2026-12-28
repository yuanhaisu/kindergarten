# 数据库迁移

schema 由 [goose](https://github.com/pressly/goose) 版本化管理；应用启动不再执行
`AutoMigrate`，也不再播种。迁移与种子都是显式命令。

## 新环境首次初始化

```bash
cd server
make migrate    # goose up
make seedbase   # 字典 / 膳食 / 园长角色（幂等）
```

## 日常变更

1. 在 `server/migrations/` 新增 `0000N_<描述>.sql`：

   ```sql
   -- +goose Up
   ALTER TABLE ...;

   -- +goose Down
   ALTER TABLE ...;
   ```

   MySQL 的 DDL 会隐式提交，复杂迁移请在文件顶部加 `-- +goose NO TRANSACTION`。

2. **同步更新下方「版本清单」**：任何新增/删除 `server/migrations/*.sql` 的 PR
   都必须更新该表格。CI 运行 `node scripts/check-migrations-readme.mjs` 比对
   README 表格与目录内文件，漏列/多列时失败并打印缺失或多出的版本号（不依赖数据库）。
3. `make migrate` 执行。
4. 用 `go run ./cmd/dbcheck <table>` 核对索引与行数。
5. 不要修改 `00001_baseline.sql`。它是从开发库导出的历史基线，只用于新建库。

## 版本清单

共 32 个 SQL 版本（00001–00032）。
#317 的通知提醒迁移占用 00018；#319 的老师接送核验迁移占用 00019；
#306 的消息上下文迁移占用 00020；#320 的晨检批量幂等迁移占用 00021。
CI rollback 使用显式版本目标（`down-to 20/18/17/16/15`），不依赖「最新版本号」推断；
`down-to 19` 不进入 CI，仅用于「已先落 00021」环境的手工回退（见下文发布顺序一节）。
`00005` 曾与商业化迁移同号，PR #28 已顺延；
新增迁移前先 `ls server/migrations`，确认版本号未被占用且高于当前最大值（允许为
并行分支预留的缺号）。

| 版本 | 用途 |
| --- | --- |
| 00001 | 初始基线：由开发库导出，只用于新建库，不得手改 |
| 00002 | SaaS 商业化第一期：平台账号、套餐、订单收款、功能授权与分销佣金 |
| 00003 | 为存量园所回填 base 永久授权与 premium 模块 30 天试用 |
| 00004 | 园长账号强制改密标记 + 平台方操作留痕 |
| 00005 | 隐私政策同意记录（用户 × 政策版本，追加不软删） |
| 00006 | 佣金按净额结算：累计冲回金额 + 退款收款关联原收款 |
| 00007 | 收款幂等：同一订单下幂等键唯一 |
| 00008 | 平台控制台审计：目标园所、请求链路标识与检索索引 |
| 00009 | 订单付款到期日 `pay_due_at`：回填老订单后置为 NOT NULL |
| 00010 | 平台账号角色列（当前统一 `platform`，为平台内分权预留） |
| 00011 | 订单信用开通：零收款确认需理由并留痕 |
| 00012 | 小程序客户端注册表（#163）：每个客户端一个微信 AppID |
| 00013 | 一人一账号：`users.phone_active` 唯一 + `user_identities` 拆分（#164） |
| 00014 | 园所入口字段：租户通道、公开入口码、品牌主题色（#177） |
| 00015 | 退役 `users.open_id` / `users.union_id`（#173） |
| 00016 | 亲子任务补交开关 `parent_tasks.allow_late_submission`（#278） |
| 00017 | 提交版本/撤回状态与 append-only `task_checkin_revisions`，含存量回填（#279） |
| 00018 | 通知未读提醒的家长级 24 小时去重与并发幂等（#317） |
| 00019 | 老师接送两阶段核验 `pickup_verifications`：扫码发起、老师确认/取消、过期释放与授权人快照（#319） |
| 00020 | 消息 global/child/unknown 上下文与分孩读取索引，按接送/晨检/任务/相册权威回填（#306） |
| 00021 | 晨检批量点名幂等 `health_check_batches`：请求哈希去重与批次回写（#320） |
| 00022 | 园内学号唯一索引，保留软删除历史号，允许未分配学号 |
| 00023 | 新增 `attendance_resolutions` 和 `attendance:resolve` 权限，按园、学生和日期记录出勤冲突裁决、必填原因及处理人 |
| 00024 | 班内共享逐孩授权审计、照片确认与首次发布边界。仅前向修复，禁止回退到旧版共享读取逻辑。 |
| 00025 | 成长照片点名增加人工确认来源。历史和全班快捷关联默认不授权，禁止回退旧读取逻辑。 |
| 00026 | 专属园双端登记及应用归属。迁移前若已存在启用中的非共享应用则中止，按来源核实归属并处理后重试，不自动认领。仅前向修复，保留客户端和审计。 |
| 00027 | 专属园预录联系方式和号码使用历史。保留全局登录号唯一索引，按园和角色约束有效号码，持久保存授权版本。只允许向前修复。 |
| 00028 | 专属应用核验指纹、不可重用的发行记录、实际服务状态及双端升级期间的计划摘要。结构错误停止，禁止破坏历史的数据库降级。 |
| 00029 | 专属双端单次绑定回执及按身份记录的隐私同意。无历史回填，解绑不级联删除记录。遇到残留表不符时保留原表复核，禁止删除回退。 |
| 00030 | 专属园通知保存发送时的授权与收件范围，用于审核和定时发送前复核。保留历史尝试，不为存量任务推断授权。 |
| 00031 | 文件来源按上传时的授权园、角色和身份版本保存，旧记录保持空值。来源不明确时拒绝在专属园使用。仅前向修复。 |
| 00032 | 新增 `dedicated_user_profiles`，分园分身份保存昵称、性别和头像。禁止从共享账号回填或降级删除。 |

### 00032 专属显示资料

先预演并核实备份。表按园所、用户、端、身份、联系记录、成员版本组成联合主键。存在其他唯一索引可能导致更新命中不同身份，迁移必须停止。旧记录、绑定历史及共享账号不变。出现定义异常保留原表和现场证据，仅允许复核后向前修复。切换服务前须确认所有写入节点都支持该表，旧节点仍可能覆盖全局账号。

若建表已提交而迁移版本仍为 31，先核实全部九列、默认值、排序规则及联合主键的完整顺序。额外的前缀键列、外键、检查约束、函数索引或触发器均会阻止重试。保留各园现有资料，复核并修正结构后执行 `up-to 32`，确认同一账号在不同园的资料仍然独立。

### 00031 专属文件来源

在同版本 MySQL 8 的隔离实例预演并核实备份和恢复方案。评估 `files` 的大小、索引空间和元数据锁等待，避开上传高峰，先迁移再切换服务。五个可空的来源字段和完整的 `file_url` 普通索引必须一起满足迁移定义。若仅有部分结构或类型、默认值、字符集、索引定义不符，停止并核实差异，不可直接删列、认领旧记录或跳过版本。遇到失败保留证据，按复核结果向前修复。回退旧服务会失去读写隔离，禁止恢复旧签发路径。详情见[专属文件访问约定](../../backend/api/dedicated-media.md)。

31、32 均需用能查看目标表触发器的迁移账号执行，期间暂停并发结构变更。31 在扩列前核对上传人、业务用途、文件地址、缩略图、类型和删除时间等原有字段，以及主键和 `user_id → users.id` 外键。更新和删除均须保持 `RESTRICT`。若扩列已提交而版本仍为 30，复核上述结构与存量来源后执行 `up-to 31`，核对历史记录仍为空来源，已写入的来源保持原值。

### 00029 发布前检查与恢复

先停绑定、隐私同意和身份调整写入，核对当前版本为 28，并在隔离副本验证可恢复性。由能查看触发器的数据库负责人检查 `miniapp_bindings` 和 `miniapp_consents`，没有足够元数据可见性时不能据空结果放行。首次升级不应有同名表。中断重试时逐项核实列类型、默认值、字符集、主键和约束，核对已有回执和同意的来源，禁止触发器改写身份。

失败时确认版本仍为 28。保留原表、授权记录和审计，暂停写入，先在副本纠正与预期不符的结构并重放。复核 29 升级前后的记录数量及逐条归属，禁止为继续升级删除旧记录、回填同意、手动修改版本或执行降级。

### 00028 发布前检查与恢复

从 27 的独立备份预演。暂停配对写入，核实没有未纳管的同名表、异常触发器、未核实的历史登记名或待处理的应用归属冲突。升级至 28 后用 dbcheck 核对 `miniapp_verifications` 和 `miniapp_releases`。新登记的发行记录应为 served=0，pending_upgrade_digest 只在双端升级首步至完成或回退之间非空。

异常中止时核实版本仍为 27。MySQL 可能已经保留新建表，保存表结构、原数据和审计后查明差异，特别检查 served 默认值和改写服务状态的触发器。逐条向发行负责人核实实际服务记录，禁止把默认真值当作回退依据。恢复正确结构并在隔离副本复跑，确认旧记录未被改写后重试。不可删除原表、释放 AppID、手工跨过迁移版本或回退到只识别共享应用的服务。

### 00027 发布前检查与恢复

先完成 00026，核实备份与可恢复性，在隔离的同版本 MySQL 8 实例预演，暂停建档、导入及身份变更。检查当前库的 `uk_users_phone_active` 仍为 `users.phone_active` 的单列唯一索引，并检查下列结果是否为零。查询只返回冲突组数。

```sql
SELECT COUNT(*) AS duplicate_memberships FROM (
  SELECT ur.kindergarten_id,ur.user_id,ur.role
  FROM user_roles ur JOIN kindergartens k ON k.id=ur.kindergarten_id
  WHERE k.app_channel='dedicated' AND ur.deleted_at IS NULL
    AND ur.role IN ('teacher','parent')
  GROUP BY ur.kindergarten_id,ur.user_id,ur.role HAVING COUNT(*)>1
) AS conflicts;
```

冲突非零须先据档案核实归属。不得批量认领、删行或复制登录号。迁移不回填历史联系方式，旧成员须通过[园方复核](../../backend/api/api-admin/dedicated-contacts.md)。新成员的预录号码及版本写入 `dedicated_contacts`，号码使用历史写入 `dedicated_contact_history`。同园同角色重新使用旧号码必须经过复核。

未首录成员变更关系、状态或解绑时，在 `dedicated_member_revisions` 按园所、角色和用户保存正整数版本。该表不保存号码，不回填历史成员，不提供登录资格。首次人工确认锁定当前版本，递增后交给 `dedicated_contacts`，同事务移除临时版本行并写审计。失败时版本、号码历史及确认一并回滚。

MySQL DDL 可能部分成功。中断后先核实 goose 版本与三表结构，保留原表和备份。版本仍为 26 且已有表符合迁移要求时，可在原窗口重新执行 `up-to 27`。若同名结构不兼容、出现多余唯一键、外键或约束表达式检查失败，停止并核对实际版本、原始定义及数据来源，禁止手工标记已执行。迁移后复核全局及园内唯一索引、授权版本和历史记录。禁止回退到按全局号码识别专属成员的服务。遇到故障先保持专属入口关闭，由兼容当前结构的版本向前修复。

请使用 `cmd/migrate` 重试。它在执行 27 前先核实[触发器可见权限](#权限)，再检查上述三张表。任一表存在触发器或查询失败时整次升级停止，保留表、触发器、存量数据和迁移记录。核对触发器来源、定义和写入影响后再决定修复方式。直接调用 goose 会跳过此项检查。

### 00022 发布前检查

使用 MySQL 8.0.13 或更高版本。先在独立库验证升级、回退、再升级。实际升级前备份，在停止建档和导入的窗口内只读清点，包含软删历史。以下查询只返回每园冲突组数，不输出幼儿信息。

```sql
SELECT kindergarten_id, COUNT(*) AS conflict_groups
FROM (
  SELECT kindergarten_id, NULLIF(TRIM(student_no), '') AS number_key
  FROM students
  WHERE NULLIF(TRIM(student_no), '') IS NOT NULL
  GROUP BY kindergarten_id, NULLIF(TRIM(student_no), '')
  HAVING COUNT(*) > 1
) conflicts
GROUP BY kindergarten_id;
```

结果非空时先核对原始入园资料和家庭关联，再由园所确认更正。迁移不会自动删行、合并家庭或改号。空值、空字符串和全空格按未分配处理。先升级索引再启用新服务。回退 00022 只移除索引，不改写已分配学号。恢复旧版按人数分号前须暂停建档，否则仍会出现重号。

### ⚠️ 00019 / 00020 / 00021 发布顺序：#319 → #306 → #320

`00020` 只有在 #319 的 `00019_pickup_verifications` **已经应用到目标环境之后**才能执行。

- **原因**：goose 的 `up` 会先检查「低于当前数据库版本的缺失迁移」。若某环境先落 `00020`
  （`goose_db_version` = 20），之后 `00019` 才随 #319 合入并部署，`goose up` 会直接报
  `error: found 1 missing migrations before current version 20: version 19`（goose v3
  `up.go` 的 `findMissingMigrations` 硬失败，`cmd/migrate` 未启用 `allow-missing`），
  而不是补跑 `00019`。
- **发布顺序**：先发布含 `00019` 的版本并确认 `goose status` 到 19，再发布含 `00020`
  的版本；两者的合并 PR 必须同批进入发布窗口，不允许只挑 #306 上线。
- **已经先落了 00020 的环境**：回滚到 18（`go run ./cmd/migrate down-to 18`），
  合入 `00019` 后再 `go run ./cmd/migrate up`，让 19、20 按序执行。不要手写
  `goose_db_version` 伪造顺序。
- **CI 与测试的覆盖边界**：CI 迁移 job 与 `TestMessageContextMigrationBackfillAndDown`
  都从**干净库一次性全量 `up`**（两份迁移同时在场时按版本顺序执行），因此**不覆盖**
  「00020 先于 00019 落地」的跨版本发布顺序；该约束只能靠本节的发布纪律保证。
- **00021（#320）同理**：`00021_health_check_batches` 必须晚于 `00020` 应用；若某环境
  先落 21 再补 20，`goose up` 会报
  `found 1 missing migrations before current version 21: version 20` 并硬失败。
  发布顺序固定为 19 → 20 → 21；已先落 21 的环境回滚到 19（`go run ./cmd/migrate down-to 19`）
  后按序重放。

### 00012–00015：共用 v1 身份与会话底座（#160）

这四个迁移属于 #160「共用 v1 身份与会话底座」：00012 建立客户端注册表，
00013 把「一人一账号 + 多客户端身份」落到唯一键与 `user_identities`，
00014 补齐园所入口字段，00015 删除已被 `user_identities` 取代的旧身份列。
它们依赖 00001–00011 的顺序，不能单独重排。

### 历史：开发库版本补记（仅对 00006/00007，勿照搬）

2026-11-15 曾出现开发库对象已被手工创建、而 `goose_db_version` 只记到 5 的情况，
当时用手写 `INSERT` 补记 6/7。该步骤只适用于那一批开发库，**对当前迁移链
（00001–00021）不再适用**：新环境与正常升级都让 `goose up` 按序执行即可。
若 `migrate status` 与实际 schema 不一致，先确认对象是否存在，再让 `goose up`
执行对应迁移；不要手写 `goose_db_version`。

## 干净库验证

```bash
cd server
cp configs/app.ini.example configs/app.ini
MYSQL_DSN='root:root@tcp(127.0.0.1:3306)/kindergarten_migrate_test?charset=utf8mb4&parseTime=True&loc=Local' \
  go run ./cmd/migrate up
go run ./cmd/migrate status
go run ./cmd/dbcheck user_consents
```

## 防复发

- 新增迁移前先 `ls server/migrations`，确认版本号线性递增。
- 新增/删除迁移的 PR 必须同步「版本清单」；CI 的迁移 README 漂移检查会拦截漏改。
- `server/migrations/**` 是共享文件；并行开发按 `docs/agents/parallel-development.md` 串行修改。
- CI 的「数据库迁移（干净库）」job 会在干净 MySQL 上跑 `goose up`，同号会在 PR 阶段失败。

## 基线是怎么来的

`00001_baseline.sql` 由下面的命令从**已执行完全部 `docs/migrations/` 手工 SQL 的开发库**
导出，不是按 GORM 模型生成的——模型无法完整表达唯一索引、列类型与回填：

```bash
cd server
go run ./cmd/schemadump > migrations/00001_baseline.sql
```

导出只读，不含数据；`AUTO_INCREMENT` 当前值会被剔除。

## 权限

- 迁移账号（DDL）：只给发布流水线的迁移 job 使用。
- 应用账号（DML）：`SELECT / INSERT / UPDATE / DELETE`，应用进程使用。

MySQL 8 会向缺少 `TRIGGER` 权限的账号隐藏触发器。即使能看到主键、外键和检查约束，触发器列表为空也不能证明表上没有触发器。

`cmd/migrate` 在 `up`、`up-to` 或 `up-by-one` 将执行 26 至 32 中的迁移时，先用 `SHOW GRANTS FOR CURRENT_USER` 核实本次涉及的表均具备 `TRIGGER` 权限。状态和版本查询、已到目标版本的重跑以及区间外的迁移不增加此要求。预检不替代各版本的结构检查，直接调用 goose 不经过此命令入口。

遇到 `inconsistent migration history` 时，goose 用于选择下一步的最大版本号与 `version` 报告的已应用版本不一致。按 `id` 倒序核对 `goose_db_version` 中各版本最近一次的 `is_applied`、实际结构及执行记录。例如已有 26 且 27 仅有未应用标记时，单看升级命令可能误判为已完成。保留现场，禁止手工跳过版本。

遇到 `cannot confirm TRIGGER` 时，保留原表及迁移记录，核实实际连接的库和迁移账号的生效授权。优先限定到目标库或本次所有相关表，角色授权需在新连接中生效。不要给应用账号增加权限。确认后重新运行原命令，若仍报告结构冲突，按对应版本的恢复步骤核对后再重试。勿公开账号、完整授权清单或连接串。
