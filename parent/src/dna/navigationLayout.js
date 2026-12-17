const MIN_TOUCH_HEIGHT_PX = 44

function nonNegativeNumber(value) {
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? number : null
}

function positiveNumber(value) {
  const number = nonNegativeNumber(value)
  return number !== null && number > 0 ? number : null
}

// 微信小程序的 uni 适配层并不总会暴露同步窗口度量。
export function readWechatNavigationMetrics(api = typeof wx === "undefined" ? globalThis.uni : wx) {
  let windowInfo = {}
  let capsule = {}
  try {
    windowInfo = api?.getWindowInfo?.() || api?.getSystemInfoSync?.() || {}
    capsule = api?.getMenuButtonBoundingClientRect?.() || {}
  } catch (error) {
    console.warn("[navigation-layout] 无法读取微信导航度量，回退安全区方案:", error?.message || error)
    return { top: 0, contentHeight: MIN_TOUCH_HEIGHT_PX, height: MIN_TOUCH_HEIGHT_PX, right: 0 }
  }

  const windowWidth = positiveNumber(windowInfo.windowWidth)
  const statusBarHeight = nonNegativeNumber(windowInfo.statusBarHeight) ?? 0
  const capsuleTop = nonNegativeNumber(capsule.top)
  const capsuleHeight = positiveNumber(capsule.height)
  const capsuleLeft = nonNegativeNumber(capsule.left)
  const verticalGap = capsuleTop === null ? 0 : Math.max(0, capsuleTop - statusBarHeight)
  const contentHeight = Math.max(
    MIN_TOUCH_HEIGHT_PX,
    capsuleHeight === null ? MIN_TOUCH_HEIGHT_PX : capsuleHeight + verticalGap * 2
  )

  return {
    top: statusBarHeight,
    contentHeight,
    height: statusBarHeight + contentHeight,
    right: capsuleLeft === null || windowWidth === null ? 0 : Math.max(0, windowWidth - capsuleLeft)
  }
}

export function navigationBarStyle(metrics, { reserveCapsule = false } = {}) {
  const top = nonNegativeNumber(metrics?.top) ?? 0
  const height = positiveNumber(metrics?.height) ?? top + MIN_TOUCH_HEIGHT_PX
  const right = nonNegativeNumber(metrics?.right) ?? 0
  return {
    paddingTop: `${top}px`,
    minHeight: `${height}px`,
    ...(reserveCapsule && right > 0 ? { paddingRight: `${right}px` } : {})
  }
}
