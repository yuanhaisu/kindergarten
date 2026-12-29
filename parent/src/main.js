import { createSSRApp, nextTick } from "vue"
import App from "./App.vue"
import { parentSession } from "./utils/dedicatedSession.mjs"
import { registerSchoolEntry } from "./utils/entryScene.mjs"
import { fetchStudents } from "./api/parent-student"

export function createApp() {
  const app = createSSRApp(App)
  if (parentSession) {
    parentSession.setNextTick(nextTick)
    registerSchoolEntry(fetchStudents)
    // 家长端只接收已核验的任务分享，页面不提供对外转发或朋友圈入口。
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
