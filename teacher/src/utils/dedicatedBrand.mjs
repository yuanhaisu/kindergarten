import { dedicated } from "../dedicated.js"
import { teacherSession } from "./dedicatedSession.mjs"

const accents = new Set(["#F97316", "#FF8A3D", "#E8A23A", "#C36540", "#5C7359", "#173220", "#3B82F6"])

// 仅作本园标志边饰，文字和按钮保持原有 DNA 对比色。
export function teacherBrand(app) {
  if (!app) return null
  if (!accents.has(app.color) || app.logo !== "/static/dedicated/logo.png" || !app.name) {
    throw new Error("本园品牌配置无效")
  }
  return Object.freeze({ name:app.name, logo:app.logo, color:app.color })
}

const brand = teacherBrand(dedicated)
const neutral = Object.freeze({ name:"幼儿园老师端", logo:"/static/logo.png", color:"transparent" })

function visibleBrand() {
  try {
    teacherSession.identity()
    return brand
  } catch {
    return neutral
  }
}

// 首次渲染早于登录回调。错包仍须保持专属入口限制，不能以 null 放回共享切园与邀请。
export const school = brand && Object.freeze({
  get name() { return visibleBrand().name },
  get logo() { return visibleBrand().logo },
  get color() { return visibleBrand().color }
})
