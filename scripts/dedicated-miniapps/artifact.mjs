import { lstatSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { check, hash, regular } from './config.mjs'
import { endpoints } from './compile.mjs'
import { entryTitles, inspectDedicatedPages } from './routes.mjs'

const sensitive = /app[_-]?secret|-----BEGIN [A-Z ]*PRIVATE KEY|[?&](?:secret|js_code|access_token|session_key|token)=|(?:secret|token|session[_-]?key|password|api[_-]?key)["']?\s*[:=]\s*["'][\w./+=-]{8,}|Bearer\s+[\w.-]{12,}/i
const docs = new Set(['http://www.w3.org', 'https://uniapp.dcloud.net.cn', 'https://vuejs.org'])

function scanText(name, text, config, hosts) {
  check(!sensitive.test(text), '产物可能含有凭据或敏感请求')
  for (const id of text.match(/wx[a-f0-9]{16}/gi) ?? []) {
    check(id === config.app_id || id === config.peer_app_id, '产物含其他应用标识')
  }
  // 官网的 canonical 来自协议静态文案，运行时 web-view 单独核验 VITE_SITE_URL。
  if (config.role === 'parent' && name === 'common/vendor.js') text = text.replace('siteUrl:"https://www.nurtureplanet.cn"', '')
  for (const origin of text.match(/(?:https?|wss?):\/\/[^/"'<>\\\s)]+/gi) ?? []) {
    check(hosts.has(origin) || docs.has(origin), '产物含未核准域名')
  }
}

export function inspectPackage(directory, config, logoSha, staticFiles = new Map()) {
  const env = endpoints(config.environment)
  const hosts = new Set([new URL(env.VITE_API_BASE_URL).origin, env.VITE_SITE_URL])
  const files = new Map()
  function walk(path, prefix) {
    check(lstatSync(path).isDirectory(), '产物目录不允许链接')
    for (const name of readdirSync(path)) {
      const full = join(path, name)
      const key = prefix + name
      check(!name.startsWith('.') && !/[\r\n\\]/.test(name), '产物含隐藏或异常路径')
      if (lstatSync(full).isDirectory()) {
        walk(full, key + '/')
        continue
      }
      check((/\.(js|json|wxss|wxml|png|css|svg)$/.test(name) || key === 'static/icons/README.md') &&
        !/^(project\.private|design-build|package(-lock)?|manifest)\b/.test(name) &&
        (!key.startsWith('static/dedicated/') || key === 'static/dedicated/logo.png'), '产物含非发行文件')
      const bytes = regular(full, 8 * 1024 * 1024)
      if (!name.endsWith('.png')) scanText(key, new TextDecoder('utf-8', { fatal: true }).decode(bytes), config, hosts)
      files.set(key, bytes)
    }
  }
  walk(directory, '')
  const assets = [...files.keys()].filter(key => key.startsWith('static/') && key !== 'static/dedicated/logo.png')
  check(assets.length === staticFiles.size && assets.every(key => staticFiles.get(key)?.equals(files.get(key))),
    '产物静态资源缺失、多余或与原始提交不符')
  const text = name => {
    check(files.has(name), '发行文件缺失')
    return files.get(name).toString('utf8')
  }
  const project = JSON.parse(text('project.config.json'))
  const app = JSON.parse(text('app.json'))
  inspectDedicatedPages(app, [...files.keys()], config.role)
  const titles = entryTitles(config.role)
  check(app.window?.navigationBarTitleText === titles.window &&
    JSON.parse(text('pages/auth/login.json')).navigationBarTitleText === titles.login,
  '专属包核验前必须使用当前角色的中性标题')
  const targets = config.role === 'teacher' ? [config.peer_app_id] : []
  check(files.has('app.js') && project.appid === config.app_id && project.projectname === config.name &&
    project.setting?.urlCheck === true &&
    !app.embeddedAppIdList && JSON.stringify(app.navigateToMiniProgramAppIdList ?? []) === JSON.stringify(targets),
  '项目标识、名称、域名开关或跳转白名单错误')
  // 压缩器可能省略键的引号或将 1000 打印为 1e3。仅解析静态字面量，绝不执行待验目录中的 JS。
  const literal = text('dedicated.js').match(/Object\.freeze\((\{.*\})\)/)?.[1]
  const normalized = literal?.replace(/"(?:[^"\\]|\\.)*"|([a-z_0-9]+)(?=:)/g, (token, key) => key ? JSON.stringify(key) : token)
  check(normalized && isDeepStrictEqual(JSON.parse(normalized), config) &&
    files.has('static/dedicated/logo.png') && hash(files.get('static/dedicated/logo.png')) === logoSha, '包内品牌、角色或版本不符')
  const compiled = text('config/env.js')
  for (const value of [env.VITE_API_BASE_URL, env.VITE_UPLOAD_URL, env.VITE_SITE_URL, config.app_id, config.release_version]) {
    check(compiled.includes(JSON.stringify(value)), '包内应用、版本或接口配置不符')
  }
  // 逐文件保留原始字节，固定相对路径和排序。指纹清单始终放在上传目录之外。
  return hash([...files.keys()].sort().map(name => hash(files.get(name)) + '  ' + name + '\n').join(''))
}
