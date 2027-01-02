import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { BuildError, check, regular, roles, root } from './config.mjs'
import { configureDedicatedPages, entryTitles } from './routes.mjs'
import { protectBusinessPages } from './page-guard.mjs'

const sourcePaths = [
  'shared-ui', 'website/content/site.ts', 'scripts/sync-ui.js',
  'scripts/check-miniapp-endpoints.mjs', 'scripts/ensure-urlcheck.mjs', 'scripts/check-wechat-async.mjs',
  ...['package.json', 'package-lock.json', 'sd.config.js', 'tokens.json', 'theme.js', 'themes.json',
    'tokens-parent.css', 'tokens-teacher.css', 'tokens-parent.scss', 'tokens-teacher.scss'].map(f => 'shared-design-tokens/' + f),
  ...roles.flatMap(role => ['src', 'package.json', 'package-lock.json', 'vite.config.js'].map(file => role + '/' + file))
]

function git(args, input) {
  return execFileSync('git', args, { cwd: root, input, env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1' },
    maxBuffer: 32 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] })
}

function *sourceFiles(commit, paths) {
  const rows = git(['ls-tree', '-rz', commit + '^{commit}', '--', ...paths]).toString().split('\0').filter(Boolean)
  const files = rows.map(row => {
    const match = /^100(?:644|755) blob ([a-f0-9]+)\t([^\r\n\t\\]+)$/.exec(row)
    check(match && !match[2].split('/').some(part => part.startsWith('.')), '不允许链接或隐藏源文件')
    return { id: match[1], name: match[2] }
  })
  const raw = git(['cat-file', '--batch'], files.map(f => f.id).join('\n') + '\n')
  let pos = 0
  for (const { id, name } of files) {
    const end = raw.indexOf(10, pos)
    const [oid, type, size] = raw.toString('ascii', pos, end).split(' ')
    check(oid === id && type === 'blob', '无法读取固定提交的构建输入')
    pos = end + 1
    yield [name, raw.subarray(pos, pos + Number(size))]
    pos += Number(size) + 1
  }
}

// 复验时坚持使用候选自己的提交，不读取当前工作区，也不回写历史包。
export function staticSources(commit) {
  const assets = { teacher: new Map(), parent: new Map() }
  check(/^[a-f0-9]{40}$/.test(commit), '静态资源来源提交无效')
  try {
    for (const [name, data] of sourceFiles(commit, roles.map(role => role + '/src/static/'))) {
      const role = name.split('/')[0]
      const path = name.slice((role + '/src/').length)
      check(path.startsWith('static/') && !path.startsWith('static/dedicated/'), '静态资源目录异常')
      assets[role].set(path, data)
    }
  } catch (error) {
    if (error instanceof BuildError) throw error
    throw new BuildError('需要候选原始提交以核对静态资源')
  }
  check(roles.every(role => assets[role].size), '双端静态资源清单不完整')
  return assets
}

// 固定到同一提交的原始字节，不读取工作区里未跟踪的 .env、静态文件或历史 dist。
function checkout(dest) {
  const commit = git(['rev-parse', 'HEAD']).toString().trim()
  check(!git(['status', '--porcelain', '--', 'scripts/dedicated-miniapps', ...sourcePaths]).length,
    '构建输入或工具有本地差异，需先核对并提交')
  for (const [name, bytes] of sourceFiles(commit, sourcePaths)) {
    const file = join(dest, name)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, bytes, { flag: 'wx' })
  }
  return commit
}

function linkOrCopy(source, dest) {
  try {
    symlinkSync(source, dest, 'junction')
  } catch (err) {
    if (err.code !== 'EPERM') throw err
    cpSync(source, dest, { recursive: true })
  }
}

const json = file => JSON.parse(readFileSync(file))
function dependencies(temp, project) {
  const origin = join(root, project, 'node_modules')
  const dest = join(temp, project, 'node_modules')
  const expected = json(join(temp, project, 'package-lock.json')).packages
  const installed = json(join(origin, '.package-lock.json')).packages
  check(Object.entries(installed).every(([k, v]) => expected[k] &&
    v.integrity === expected[k].integrity && v.version === expected[k].version) &&
    Object.entries(expected).every(([k, v]) => !k || v.optional || installed[k]), '本地依赖和锁文件不一致')
  mkdirSync(dest)
  for (const entry of readdirSync(origin, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === 'kindergarten-design-tokens' ||
      (entry.name.startsWith('.') && entry.name !== '.bin')) continue
    linkOrCopy(join(origin, entry.name), join(dest, entry.name))
  }
  if (project !== 'shared-design-tokens') {
    const tokens = join(temp, 'shared-design-tokens')
    const target = join(dest, 'kindergarten-design-tokens')
    // 无链接权限时只复制本次重建后的 Token，不使用宿主目录里的旧版。
    cpSync(tokens, target, { recursive: true, filter: path => path !== join(tokens, 'node_modules') })
  }
}

export function endpoints(environment) {
  const staging = environment === 'staging'
  const prefix = staging ? 'test-' : ''
  const api = 'https://' + prefix + 'api.nurtureplanet.cn/api/v1'
  return { VITE_ENV: staging ? 'test' : 'production', VITE_API_BASE_URL: api, VITE_UPLOAD_URL: api + '/common/upload',
    VITE_SITE_URL: 'https://' + prefix + 'www.nurtureplanet.cn' }
}

function prepare(project, config, image, sharedParent) {
  const src = join(project, 'src')
  const manifest = json(join(src, 'manifest.json'))
  const weixin = manifest['mp-weixin']
  manifest.name = config.name
  manifest.versionName = config.release_version
  weixin.appid = config.app_id
  weixin.setting.urlCheck = true
  if (config.role === 'teacher') {
    weixin.navigateToMiniProgramAppIdList = [config.peer_app_id]
    const file = join(src, 'utils/task-share.mjs')
    const source = readFileSync(file, 'utf8')
    writeFileSync(file, source.replace('"' + sharedParent + '"', '"' + config.peer_app_id + '"'))
  } else {
    delete weixin.navigateToMiniProgramAppIdList
  }
  writeFileSync(join(src, 'manifest.json'), JSON.stringify(manifest))
  const pages = json(join(src, 'pages.json'))
  configureDedicatedPages(src, pages, config.role)
  protectBusinessPages(src, pages, config.role)
  pages.globalStyle.navigationBarTitleText = entryTitles(config.role).window
  writeFileSync(join(src, 'pages.json'), JSON.stringify(pages))
  const entry = join(src, 'dedicated.js')
  check(readFileSync(entry, 'utf8').trim() === 'export const dedicated = null', '共享源码出现专属配置')
  writeFileSync(entry, 'export const dedicated = Object.freeze(' + JSON.stringify(config) + ')\n')
  mkdirSync(join(src, 'static/dedicated'))
  writeFileSync(join(src, config.logo), image, { flag: 'wx' })
}

function run(cwd, command, args, env, label) {
  const result = spawnSync(command, args, { cwd, env, windowsHide: true, maxBuffer: 20 * 1024 * 1024 })
  // 编译器错误可能带源码、环境值或绝对路径。只报告受控阶段名。
  check(result.status === 0, label + '失败')
}

// uni:copy 的文件监听器可能吞掉单个复制错误。只向本次待归档副本补入缺失的原始字节。
export function completeStatic(directory, assets, logo) {
  const missing = []
  const directories = new Set()
  check(lstatSync(directory).isDirectory(), '待归档目录无效')
  for (const [name, bytes] of [...assets, ['static/dedicated/logo.png', logo]]) {
    const parts = name.split('/')
    check(parts[0] === 'static' && parts.every(p => p && !p.startsWith('.') && !/[\\:]/.test(p)), '静态资源路径无效')
    let dir = directory
    for (const part of parts.slice(0, -1)) {
      dir = join(dir, part)
      if (directories.has(dir)) continue
      const entry = lstatSync(dir, { throwIfNoEntry: false })
      if (entry) check(entry.isDirectory(), '静态资源目录不允许链接')
      else mkdirSync(dir)
      directories.add(dir)
    }
    const file = join(directory, name)
    if (lstatSync(file, { throwIfNoEntry: false })) {
      check(regular(file, 8 * 1024 * 1024).equals(bytes), '编译静态资源与受控输入不符')
    } else {
      writeFileSync(file, bytes, { flag: 'wx' })
      missing.push(name)
    }
  }
  return missing
}

export function compile(plan, target) {
  const temp = mkdtempSync(join(tmpdir(), 'dmp-'))
  try {
    const commit = checkout(temp)
    const assets = staticSources(commit)
    const env = { CI: 'true', npm_config_offline: 'true', npm_config_update_notifier: 'false',
      npm_config_cache: join(temp, 'npm'), TEMP: temp, TMP: temp, TMPDIR: temp, HOME: temp, USERPROFILE: temp }
    for (const key of ['PATH', 'SystemRoot', 'ComSpec', 'PATHEXT']) if (process.env[key]) env[key] = process.env[key]
    const sharedParent = json(join(temp, 'parent/src/manifest.json'))['mp-weixin'].appid
    dependencies(temp, 'shared-design-tokens')
    run(join(temp, 'shared-design-tokens'), process.execPath, ['sd.config.js'], env, '生成共享 Token')
    for (const role of roles) {
      const config = plan[role]
      const project = join(temp, role)
      prepare(project, config, plan.image, sharedParent)
      dependencies(temp, role)
      const buildEnv = { ...env, ...endpoints(config.environment), VITE_APP_ID: config.app_id, VITE_CLIENT_VERSION: config.release_version }
      const windows = process.platform === 'win32'
      run(project, windows ? env.ComSpec : 'npm', windows ? ['/d', '/s', '/c', 'npm run build:mp-weixin'] :
        ['run', 'build:mp-weixin'], buildEnv, role + ' 微信编译或域名检查')
      cpSync(join(project, 'dist/build/mp-weixin'), join(target, role), { recursive: true })
      const restored = completeStatic(join(target, role), assets[role], plan.image)
      if (restored.length) console.error(JSON.stringify({ event: 'dedicated-static-restored', role, commit, restored }))
    }
    return commit
  } finally {
    rmSync(temp, { recursive: true, force: true, maxRetries: 3 })
  }
}
