import { createSSRApp } from "vue"
import App from "./App.vue"
import { onLaunch, onShow } from "@dcloudio/uni-app"
import { fetchCurrentUser } from "./api/auth"
import { teacherSession } from "./utils/dedicatedSession.mjs"
import { createTeacherLifecycle } from "./utils/dedicatedLifecycle.mjs"

function setupSchoolApp() {
  const lifecycle = createTeacherLifecycle(teacherSession, uni, fetchCurrentUser)
  onLaunch(options => {
    lifecycle.launch(options || uni.getLaunchOptionsSync())
    uni.onNetworkStatusChange?.(lifecycle.network)
  })
  onShow(lifecycle.show)
}

export function createApp() {
  // 共用 App.vue 的样式。专属生命周期独立处理匿名中转，绝不运行共享登录。
  const app = createSSRApp(teacherSession ? { ...App, setup: setupSchoolApp } : App)
  if (teacherSession) {
    app.mixin({
      onShow() {
        // #ifdef MP-WEIXIN
        wx.hideShareMenu?.({ menus: ["shareAppMessage", "shareTimeline"] })
        // #endif
      }
    })
  }
  return {
    app
  }
}
