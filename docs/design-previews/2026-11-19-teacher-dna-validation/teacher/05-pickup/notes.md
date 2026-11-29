# 05 接送核验 · 原型说明

## 这一页验证什么

在 390×844 的一屏里验证「**扫码 → 核对孩子和接送人 → 确认接走**」：把产品说的「可核实」落成孩子、授权接送人、时间，以及清楚的通过 / 拒绝状态。目标是在门口排队时，老师一眼能核对，一次点击能放行。

不验证：真实相机与解码、手动登记弹层、例外登记、接送记录列表。

## 状态（`?state=`）

| 状态 | 文件 | 说明 |
| --- | --- | --- |
| `scan`（默认） | `preview.png` | 扫码卡（取景框 + `扫描家长接送码`）+ 今日待接走 12 人；dock `扫码核验` |
| `verified` | `preview-verified.png` | 核验通过卡：乐乐 / 小一班 / 张桂芳（奶奶）/ 138\*\*\*\*8888 / 15:42；dock `确认接走` |
| `confirmed` | `preview-confirmed.png` | 松绿成功条 `已接走 · 15:42` + `下一位`；乐乐在今日列表变 `已接走 · 15:42`，待接走 11 人 |
| `unauthorized` | `preview-unauthorized.png` | 赤陶警告 `未在授权名单`；dock `联系家长` / `取消` |

未知的 `?state=` 回落到 `scan`。

## 交互

1. **扫描家长接送码 / 扫码核验** → `verified`：扫码卡换成核验通过卡。
2. **确认接走** → `confirmed`：出现成功条，乐乐在今日列表变 `已接走 · 15:42`，标题从 12 变 11。
3. **重新扫码**（核验卡底部）→ `scan`。
4. **下一位**（成功条）→ `scan`：成功条消失，计数恢复 12。
5. **今日行**：普通行提示「查看 X 的接送信息」；已接走行提示接送人与时间。
6. **输入孩子姓名 / 查看全部 / 查看接送记录 / 联系家长 / 取消 / 返回 / 更多** → `.demo-toast`，不跳转。
7. **焦点**：状态切换后焦点落到新状态的主按钮（确认接走 / 下一位 / 扫码核验 / 联系家长），避免按钮隐藏后焦点掉回 body。

## API 对齐

生产页 `teacher/src/pages/pickup/index.vue`；契约 `backend/api/api-teacher/07-pickup.md`。

- **`GET /teacher/pickup/overview`** → `total` / `arrived` / `not_picked_up` / `picked_up` / `not_arrived`。示例取 18 / 16 / 12 / 4 / 2；接走一人后 11 / 5。今日列表标题与副行都用这套口径。
- **`GET /teacher/pickup/students?status=not_picked_up`** → 每行的姓名、`authorized_person_list[{name, relation}]`、`pickup_deadline`。今日行就是这三项；`pickup_deadline` 是班级放学时刻，不是预约接送时间。
- **`POST /teacher/pickup/scan`** → `student{id,name,photo}` / `person{name,relation,photo}` / `type_label` / `recorded_at` / `is_authorized`。核验卡的孩子、接送人、关系与 15:42 都来自这里。
- **核验卡上的手机号与班级名不在 scan 响应里**：scan 返回 `record_id`，扫后按它调 `GET /teacher/pickup/records/:record_id`，响应的 `record` 里已有脱敏 `pickup_phone` 与 `student.class_name`；不要再拉授权人列表按姓名匹配（同名接送人会匹配错）。
- **接送码语义**取家长端契约 `GET /parent/pickup/qrcode`：绑「学生 + 今日接走人」，当日过期、一次有效，所以卡上写「接送码当日有效 · 一次有效」。
- 关系码用 `teacher/src/utils/relation.js` 的 9 码映射；`person.name` 已带括号时不再追加关系（示例统一用 `张桂芳（奶奶）`，今日行与核验卡是同一个人）。

## 刻意不做 / 已知差异

1. **「确认接走」是前端确认，不是第二个接口。** `POST /teacher/pickup/scan` 在扫码响应时就已经落库（返回 `record_id` / `recorded_at`）。原型把确认当作放行收口；接生产时要选：保留为一次轻确认（仍然只发一次 scan），或去掉确认直接显示已接走。这是产品决策。
2. **未在授权名单不显示接送人姓名。** scan 失败只返回错误，不返回被扫的接送人；所以警告卡只写「未在名单」。真实原因也可能是凭证过期 / 已使用（`INVALID_QR_CODE`），生产页靠错误文案区分四种情形；本页只验证「未授权」这一种语义。
3. **API 支持例外通道，但本页不暴露。** `POST /teacher/pickup/manual` 有 `is_authorized_override` / `override_name` / `remark`，生产页在核验失败弹层给「标例外登记」。页面简报只要求警告 + 联系家长 / 取消，所以原型没有做例外登记路径；接入时需决定是否把它放到这条路径上。
4. **联系家长没有对应接口。** `POST /teacher/pickup/notify-overdue` 只面向「已到园且超过班级放学时刻仍未接走」的滞留儿童，不能用于未授权核验。这条路径当前只能人工打电话；要留痕需补接口。
5. **取消只 toast，不返回扫码**（按简报）。生产接入应让它回到 `scan`，否则老师只能刷新。
6. 真实相机 / 扫码 / QR 解码没有实现；扫码成功是固定示例。
7. 无加载、网络失败、失败重试态；页面不发请求。
8. **提前接走 / 重复接走需填理由**没有输入框。示例把放学时刻设为 15:30、接走 15:42，避免落入「提前接走」；confirmed 的 dock 用一行提示说明「同日再次接走需填理由」，但原型不收理由。
9. **今日列表在 confirmed 保留已接走行**，标题数字同步减 1。生产 `GET /students?status=not_picked_up` 会把已接走的过滤掉；接入时二选一（保留「刚刚接走」行，或从列表移除）。
10. **滞留信号没有单独呈现。** 示例 15:42 已过 15:30，生产页会给这些孩子加「滞留」高亮；本页把赤陶留给「未授权」，避免一屏两种红。
11. 列表只展示 3 行 + 查看全部；12 人是 `overview.not_picked_up`，不是 3。
12. 状态栏时间用 15:42（其余页面为 10:20），与接走时间一致。

## 设计取舍

- 取景框用松墨 2px 四角 + 发丝虚线，中心是 QR 图标；不画假二维码迷宫。
- `verified` 是白卡 + 鼠尾草 `核验通过` + 鼠尾草浅底授权人块；`unauthorized` 用 14% 赤陶底 + `terracotta-deep` 标题（约 4.9:1），正文松墨。
- 所有卡片无阴影；dock 用共享软阴影，背景跟随提亮画布 `#F4F0E7`。
- 头像首字全部无衬线；只有页标题 22px 衬线。列表、表单里没有展示衬线。

## 验证

- `.claude/runs/teacher-dna/05-pickup/check.mjs`：92 项 DOM 检查全部通过，0 console error；覆盖四态直链、扫描 → 核验 → 确认 → 下一位、重新扫码、每个 toast、焦点落点、无横向溢出、画布色 `rgb(244, 240, 231)`。
- 四张截图均为 390×844、`--dsf 1`；逐张看过：标题衬线、列表无衬线、无卡片阴影、无溢出、赤陶警告对比可读。
