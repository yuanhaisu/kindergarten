# 一园双端发行证据

适用[配对变更接口](dedicated-miniapps.md)。服务端按环境挂载独立只读目录。密钥目录与发行目录分开，应用服务不可写。平台只能选择版本，不能上传本目录中的文件、指定路径或直接将审核标为完成。所有字段必填，JSON 文件使用 UTF-8。拒绝未知字段、重复键、嵌套、空值、软链接和超过 8 KiB 的文件。

## 记录来源

| 文件 | 负责方 | 内容 |
| --- | --- | --- |
| `brand-<园ID>-<品牌版本>.json` | 发行负责人核对园方批准的品牌与登记信息后提供 | kindergarten_id、environment、teacher_app_id、parent_app_id、brand_version、brand_sha256 |
| `<当前应用ID>.<发行版本>.json` | 发行负责人复核微信审核及实际发布记录、下载包指纹后提供 | kindergarten_id、environment、app_id、peer_app_id、role、name、release_version、brand_version、brand_sha256、build_sha256、review_ref、published_at |
| `compat-<老师包摘要>-<家长包摘要>.json` | 验收人逐组检查两端后记录 | kindergarten_id、environment、teacher_build_sha256、parent_build_sha256、checked_at、evidence_ref、compatible |
| `upgrade-<候选包摘要>.json` | 发行负责人指定升级涉及的现行与目标两对构建 | kindergarten_id、environment、teacher_before、teacher_after、parent_before、parent_after |

园 ID 是正整数。环境只接受 staging 或 production。应用 ID 和同园另一端 ID 必须与原子登记一致。名称来自对应端登记。发行版本、品牌版本及两类证据引用由 1–64 个 ASCII 字母、数字、点、中横线或下划线组成，首字符为字母或数字，不含连续点或末尾点。时间采用 RFC 3339，不能在将来。摘要为小写 SHA-256 十六进制文本，版本号不能替代摘要。审核引用和兼容引用只指向有权限的人员可核实的记录编号，不含路径、网址、口令或个人资料。

## 操作与恢复

1. 空园只可登记和逐端核验。任何一端缺凭据、审核凭证或实际发布记录，均不得开放业务。对已审核但尚未发布的端，保持发行版本为空。
2. 首发时依次登记两端版本。第二端需要两端实测兼容记录。开放时再次核对两端凭据、已发布内容与品牌。服务端对已采信的记录保存摘要，修改原记录不能改变已开放内容。
3. 计划双端升级先验旧旧、新旧、旧新、新新四组。同一计划分别按两个候选包摘要提供。未变更的端在前后两列填写同一摘要。任一组合失败或缺失则保持现状。两端可以分先后操作，每次重新读取园所修订，禁止并发抢写。升级过渡期间旧端的危险操作由服务端拒绝，客户端提示更新。
4. 回退前核实微信可服务版本，仅选择该端此前实际服务过的版本，复核其与当前另一端的兼容记录。首发无旧版时关闭业务，保留两端登记、审计和业务数据。不得降级到共享专用服务。
5. 验收环境演练只能使用隔离数据。测试生成的模拟记录不能进入生产。此处校验证据来源于受控运维目录，无法替代微信平台的实际审核或真机复验。
