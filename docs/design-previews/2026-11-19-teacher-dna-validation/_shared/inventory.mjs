/**
 * 老师端 DNA 验证画廊的唯一页集清单（ticket #230 / spec #229）。
 *
 * - v1：本轮验收对象，共 8 页，画廊与 README 的 8/8 只数这些。
 * - baseline：旧批次保留页，共 7 页；继续可打开、不计入 8/8，
 *   由 inventory-check 的存在性 + hash 锁做 smoke，防止被顺手改坏。
 *
 * 页面目录均在 `teacher/<dir>/`，heading 必须与 index.html 的 <h2> 一致。
 */
export const PAGES = [
  { dir: "01-growth-create", heading: "01 · 写成长记录", tier: "v1" },
  { dir: "02-home-feed", heading: "02 · 工作台 · 学生作品流", tier: "v1" },
  { dir: "03-notice-create", heading: "03 · 通知发布", tier: "baseline" },
  { dir: "03a-notice-preview", heading: "03a · 通知预览", tier: "baseline" },
  { dir: "03b-notice-templates", heading: "03b · 通知模板", tier: "baseline" },
  { dir: "04-checkin", heading: "04 · 晨检点名", tier: "baseline" },
  { dir: "05-pickup", heading: "05 · 接送核验", tier: "baseline" },
  { dir: "06-growth-index", heading: "06 · 成长记录列表", tier: "baseline" },
  { dir: "07-growth-detail", heading: "07 · 成长记录详情", tier: "baseline" },
  { dir: "08-notice-index", heading: "08 · 通知列表", tier: "v1" },
  { dir: "08a-notice-detail", heading: "08a · 通知详情", tier: "v1" },
  { dir: "08b-notice-receipts", heading: "08b · 查看回执", tier: "v1" },
  { dir: "09-tasks-index", heading: "09 · 亲子任务", tier: "v1" },
  { dir: "10-tasks-detail", heading: "10 · 亲子任务详情", tier: "v1" },
  { dir: "10a-tasks-create", heading: "10a · 亲子任务创建 / 编辑", tier: "v1" },
];

export const V1 = PAGES.filter((page) => page.tier === "v1");
export const BASELINE = PAGES.filter((page) => page.tier === "baseline");
export const EXPECTED = { v1: 8, baseline: 7 };

export default { pages: PAGES, v1: V1, baseline: BASELINE, expected: EXPECTED };
