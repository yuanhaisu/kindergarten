const hiddenPages = new Set([
  "pages/growth/report",
  "pages/tasks/wall",
  "pages/points/index",
  "pages/feedback/index"
])

export function isHiddenPage(path) {
  return hiddenPages.has(path)
}

// 替换当前栈顶，避免返回时再次进入受限页。深链冷启动也能直接访问这些路由。
export function redirectUnavailable() {
  const url = "/pages/unavailable/index"
  uni.redirectTo({
    url,
    fail(error) {
      console.warn("[unavailable] redirectTo failed", error?.errMsg)
      uni.reLaunch({ url })
    }
  })
}
