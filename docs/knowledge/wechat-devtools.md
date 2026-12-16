# 微信开发者工具窗口与截图

在仓库根目录使用 PowerShell 7。下面是独立示例，前两条工具命令分别查家长端和最大化老师端。最后一条会连接模拟器，先确认已打开双端测试项目。

```powershell
$env:WECHAT_DEVTOOLS_CLI='D:\Program Files (x86)\微信web开发者工具\cli.bat'
./scripts/dna-run/devtools.ps1 -Side parent
./scripts/dna-run/devtools.ps1 -Side teacher -Action maximize
npm run design:review -- --preflight
```

CLI 路径按安装位置调整。默认 status 仅读取窗口状态及磁盘余量。open 校验测试包后启动自动化，restart 先正常关闭指定项目再打开，操作前保存编辑。只对标题和可执行文件路径唯一匹配的窗口调用 ShowWindow。无匹配先核对桌面会话和运行权限，不强退、不修改屏保。自动化端口家长 9460、老师 9432。

| 现象 | 检查与恢复 |
| --- | --- |
| 原图 381 × 823 或缩放 86% | 重开可能丢失最大化。选 iPhone 12/13 (Pro)、100%，恢复最大化，再查 PNG 头是否 390 × 844。禁止拉伸或裁切补齐。 |
| 窗口在后台或最小化 | 后台可先抽一张。最小化影响未做对照实验，采集前恢复窗口并核实原图。屏保影响操作时保持桌面解锁。 |
| ENOSPC | 同时查 C 盘临时目录与项目盘。先统计再按授权清理。上次只获准清 Go 编译缓存，后续不继承清理权限。 |
| saveFile 配额报错 | 系统磁盘有空间且 savedCount 为 0 仍可能报错。正常重开对应项目，分小批次续跑，保留登录态和证据。 |


核对登录和请求时查[小程序调试](wechat-debugging.md)。截图恢复后回到[取证流程](../runbooks/wechat-dna.md)。
