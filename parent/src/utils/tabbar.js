import { getCurrentInstance, onUpdated } from "vue"

// 微信的自定义导航独立于页面渲染，页面内遮罩的 z-index 无法保证盖住它。
// 三个 tab 的抽屉都用 v-if 挂载 .sheet-layer。只在当前页更新后检查，
// 用序号忽略快速开关时晚返回的查询，不跨页面修改其他导航实例。
const sheetObservers = new WeakMap()

function observeSheets(page, tabBar) {
  const instance = getCurrentInstance() || page.$vm?.$
  if (!instance || typeof uni.createSelectorQuery !== "function") return
  let refresh = sheetObservers.get(instance)
  if (!refresh) {
    let revision = 0
    const active = () => {
      const pages = getCurrentPages()
      return pages[pages.length - 1] === page && !instance.isUnmounted
    }
    refresh = () => {
      if (!active()) return
      const current = ++revision
      uni.createSelectorQuery().select(".sheet-layer").boundingClientRect(rect => {
        if (current !== revision || !active()) return
        const sheetOpen = Boolean(rect)
        if (tabBar.data.sheetOpen !== sheetOpen) tabBar.setData({ sheetOpen })
      }).exec()
    }
    sheetObservers.set(instance, refresh)
    onUpdated(refresh, instance)
  }
  refresh()
}

// 原生 custom-tab-bar 的选中态只能由页面主动回写：切 tab 时组件实例不重建，
// 组件内 attached / pageLifetimes.show 拿到的栈顶路由可能还是旧页面，高亮会停在首页。
// uni-app 的页面由 Component 包装，原生页实例挂在 Vue 实例的 $scope 上；getTabBar 是原生页方法。
export function syncTabBar(selected) {
  const pages = getCurrentPages()
  const page = pages[pages.length - 1]
  if (!page) return

  const scope = page.$vm?.$scope
  const tabBar =
    (typeof scope?.getTabBar === "function" && scope.getTabBar()) ||
    (typeof page.getTabBar === "function" && page.getTabBar()) ||
    null
  // 拿不到组件实例时静默跳过：高亮偏差不该阻断页面本身的加载
  if (!tabBar) return
  tabBar.setData({ selected })
  observeSheets(page, tabBar)
}
