import { dedicated } from "../dedicated.js"

// 与发行工具使用同一套七色预设。品牌色只作装饰，正文与按钮始终使用已审批的 DNA 对比色。
const accents = new Set(["#F97316", "#FF8A3D", "#E8A23A", "#C36540", "#5C7359", "#173220", "#3B82F6"])

export function parentBrand(app) {
  if (!app) return null
  if (!accents.has(app.color) || app.logo !== "/static/dedicated/logo.png" || !app.name) {
    throw new Error("本园品牌配置无效")
  }
  return Object.freeze({ name: app.name, logo: app.logo, color: app.color, version: app.release_version })
}

export const school = parentBrand(dedicated)
