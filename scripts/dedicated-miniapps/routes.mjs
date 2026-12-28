import { copyFileSync, lstatSync } from 'node:fs'
import { join } from 'node:path'
import { check } from './config.mjs'

const shared = ['pages/kindergartens/index', 'pages/auth/bind']
const common = ['pages/index/index', 'pages/auth/login', 'pages/profile/index']

// 微信可能在运行时校验 AppID 之前先绘制全局标题。两个原生入口标题只标示角色。
export function entryTitles(role) {
  check(role === 'teacher' || role === 'parent', '未知小程序角色')
  const name = role === 'teacher' ? '老师' : '家长'
  return { window: name + '端', login: name + '登录' }
}

function requirements(role) {
  check(role === 'teacher' || role === 'parent', '未知小程序角色')
  return role === 'teacher' ? [...common, 'pages/tasks/detail', 'pages/tasks/create', 'pages/more/index'] : common
}

function verifyRoutes(config, paths, role) {
  const required = requirements(role)
  const all = new Set(paths)
  check(paths.length === all.size && paths[0] === required[0] && required.every(p => all.has(p)),
    '专属首屏、登录、个人页或老师业务入口配置异常')
  for (const key of ['subPackages', 'subpackages']) {
    for (const group of config[key] ?? []) {
      for (const page of group.pages) {
        const path = typeof page === 'string' ? page : page.path
        all.add(group.root.replace(/\/$/, '') + '/' + path)
      }
    }
  }
  check(shared.every(p => !all.has(p)) && (config.tabBar?.list ?? []).every(tab => all.has(tab.pagePath)),
    '专属包不能挂载共享切园、学号绑定或无效底栏入口')
}

// 只对本次 Git 检出的临时副本操作。原路由和 tabBar 索引保持不变。
export function configureDedicatedPages(src, config, role = 'parent') {
  const remove = role === 'parent' ? shared : [shared[0]]
  const pages = config.pages.filter(page => !remove.includes(page.path))
  check(remove.every(path => config.pages.filter(p => p.path === path).length === 1),
    '共享入口发生变化，请复核专属路由')
  verifyRoutes(config, pages.map(p => p.path), role)
  if (role === 'parent') installParentProfile(src)
  config.pages = pages
}

function installParentProfile(src) {
  const view = join(src, 'pages/profile')
  const source = join(view, 'dedicated.vue')
  const destination = join(view, 'index.vue')
  check([source, destination].every(p => lstatSync(p).isFile() && lstatSync(p).size > 0), '家长端个人页无效')
  copyFileSync(source, destination)
}

export function inspectDedicatedPages(app, names, role = 'parent') {
  verifyRoutes(app, app.pages, role)
  const required = requirements(role)
  const files = new Set(names)
  check(required.every(p => files.has(p + '.js') && files.has(p + '.wxml')) &&
    !names.some(name => shared.some(p => name.startsWith(p + '.'))), '编译后的专属端入口异常')
}
