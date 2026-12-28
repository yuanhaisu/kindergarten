## Why

桃园样板需要用连续的成长故事展示家庭互动，保持标准园及联动模板可重复使用。

## What Changes

- 本地演示新增独立 taoyuan 模板。故事、整日请假、班级通知与家庭任务共用原有业务逻辑。
- 仅使用虚构身份，园名标出演示用途。原始品牌图、真实视频及园所照片不入库或提交。V1 的本机隔离预览可通过已有园所设置登记已核验园标的回环地址。

## Impact

仅影响演示生成器、启动脚本及平台演示说明。无生产迁移、接口变更或正式主题变更。

## 第二阶段

桃园额外使用最近三个可用的已结束教学周、两个班和四个家庭。每月独立准备一对任务。平台响应新增可选 Rehearsal 字段，报告成长记录完整性、两户可见的合成插图数和本月指定提交的状态。照片沿用教师手动点名服务，不改家长访问判定。仅对登记归属明确、仍为旧生成标题的本周食谱修正名称。既有手工改名、内容、历史周与七日故事保留。真实小程序登录依赖独立测试绑定。

## Repeatable local preview
The initial rehearsal left five classes empty, had no solo illustration for K6 and could not restore a teacher reply after it was consumed. Add bounded maintenance actions and versioned, reviewed inputs. Separate local read-only readiness from the platform-owned application and release gates. No new theme, issuer, login, external delivery or cross-garden reset mechanism is introduced. Rollback retains the previous preview database and original source pack separately.

## 新园内容复用

新增仅供电脑试讲的情境编排与校验。匿名编号、虚构情境、班级与家庭关系均独立于运行身份。输出分版本的本机讲稿，保持既有业务开通、品牌配置及发行职责。

## 离线家庭任务回放

在内部试讲册之外，提供单一家庭的可重复练习。独立临时库运行既有业务服务，从已核对的合成素材与原稿生成可切换视角的本地文件，核对单题三个时间点的计数。无运行时接口、登录变更、发行配置或常驻实例写入。停用时沿用原册，原有演示库和微信验收状态均保留。

## 桃园家庭可见照片

合成画面以原稿出镜表为准。只靠工作台事后提醒无法保护已保存的漏点记录。将合影从教师端删去又会破坏点名演练和历史编号。保留原稿与教师操作，仅在演示构建中逐张收紧家庭可见范围，同时核对缩略图与工作台计数。保持正式应用的权限规则、身份和数据结构不变。旧安装从新版本启动前重新构建演示 API，编译失败不得静默启动旧版。
