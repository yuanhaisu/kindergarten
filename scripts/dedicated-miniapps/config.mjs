import { createHash } from 'node:crypto'
import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { crc32, inflateSync } from 'node:zlib'

export class BuildError extends Error {}
export function check(ok, message) {
  if (!ok) throw new BuildError(message)
}
export const hash = bytes => createHash('sha256').update(bytes).digest('hex')

export function regular(file, limit) {
  const info = lstatSync(file)
  check(info.isFile() && info.nlink === 1 && info.size > 0 && info.size <= limit, '文件类型或大小不符')
  return readFileSync(file)
}

// 配置只允许扁平标量。JSON.parse 会吞掉重名键，逐个计算键和值的字符串字面量数。
export function record(file, keys, label = '发行记录') {
  // 保留 BOM 交给 JSON.parse 拒绝。Go 发行目录使用无符号整数，不能让
  // JS 先把小数、指数或精度溢出的编号转换成看似合法的整数。
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(regular(file, 8192))
  const row = JSON.parse(text, (key, value, context) => {
    if (typeof value === 'number') {
      check(Number.isSafeInteger(value) && value >= 0 && context?.source === String(value),
        label + '中的数字须为安全范围内的无符号十进制整数')
    }
    return value
  })
  check(row && Object.getPrototypeOf(row) === Object.prototype &&
    Object.keys(row).length === keys.length && keys.every(key => Object.hasOwn(row, key)) &&
    Object.values(row).every(v => ['string', 'boolean', 'number'].includes(typeof v)) &&
    text.match(/"(?:[^"\\]|\\.)*"/g)?.length === keys.length + Object.values(row).filter(v => typeof v === 'string').length,
  '记录格式不符或有重复、额外字段')
  return Object.fromEntries(keys.map(key => [key, row[key]]))
}

// 只接收无元数据、无交错的 8 位 RGB/RGBA PNG，限制解压后大小并校验每行过滤器。
function logo(file) {
  const bytes = regular(file, 128 * 1024)
  const valid = ok => check(ok, '需要无附加数据的本地 PNG')
  valid(bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a')
  let offset = 8
  function chunk(type) {
    valid(offset + 12 <= bytes.length)
    const length = bytes.readUInt32BE(offset)
    const end = offset + 8 + length
    valid(end + 4 <= bytes.length && bytes.toString('latin1', offset + 4, offset + 8) === type &&
      crc32(bytes.subarray(offset + 4, end)) === bytes.readUInt32BE(end))
    const data = bytes.subarray(offset + 8, end)
    offset = end + 4
    return data
  }
  const header = chunk('IHDR')
  valid(header.length === 13 && header[8] === 8 && [2, 6].includes(header[9]) && header.readUIntBE(10, 3) === 0)
  const size = header.readUInt32BE()
  valid(size >= 1 && size <= 512 && header.readUInt32BE(4) === size)
  const data = []
  do { data.push(chunk('IDAT')) } while (bytes.toString('latin1', offset + 4, offset + 8) === 'IDAT')
  valid(chunk('IEND').length === 0 && offset === bytes.length)
  const compressed = Buffer.concat(data)
  const stride = 1 + size * (header[9] === 2 ? 3 : 4)
  const { engine, buffer } = inflateSync(compressed, { info: true, maxOutputLength: stride * size })
  valid(buffer.length === size * stride && engine.bytesWritten === compressed.length)
  for (let i = 0; i < buffer.length; i += stride) valid(buffer[i] <= 4)
  return bytes
}

// 与 server/internal/service/brand_theme.go 的预设色板一致，首发不开放自定义颜色。
const colors = new Set(['#F97316', '#FF8A3D', '#E8A23A', '#C36540', '#5C7359', '#173220', '#3B82F6'])
const identity = ['kindergarten_id', 'environment', 'teacher_app_id', 'parent_app_id', 'teacher_name', 'parent_name', 'brand_version']
export const pairFields = [...identity, 'revision', 'teacher_version', 'parent_version', 'brand_sha256']
export const roles = ['teacher', 'parent']
export const root = join(import.meta.dirname, '../..')
export const version = v => typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(v) && !v.endsWith('.') && !v.includes('..')

function prefix({ registry, environment, garden }) {
  check(['staging', 'production'].includes(environment) && Number.isSafeInteger(garden) && garden > 0, '环境或园所无效')
  check(lstatSync(registry).isDirectory(), '配置目录无效')
  return join(registry, environment + '-' + garden)
}

function loadBrand(options) {
  const base = prefix(options)
  const brand = record(base + '.brand.json', [...identity, 'theme_version', 'color'])
  const shared = roles.map(role => JSON.parse(readFileSync(join(root, role, 'src/manifest.json')))['mp-weixin'].appid)
  for (const role of roles) {
    const id = brand[role + '_app_id']
    const name = brand[role + '_name']
    check(typeof id === 'string' && /^wx[0-9a-f]{16}$/.test(id) && !shared.includes(id) &&
      brand.teacher_app_id !== brand.parent_app_id, 'AppID 无效、重复或属于共享应用')
    check(typeof name === 'string' && name !== '' && name === name.trim() && [...name].length <= 64 &&
      !/[\p{C}<>/\\]|https?:|wx[0-9a-f]{16}|(?:secret|token|password|session[_-]?key)\s*[:=]/iu.test(name), '应用名称无效')
  }
  check(brand.environment === options.environment && brand.kindergarten_id === options.garden &&
    version(brand.brand_version) && brand.theme_version === 'default-v1' && colors.has(brand.color), '园所、环境、套件或品牌不符')
  const image = logo(base + '.png')
  const logo_sha256 = hash(image)
  const brand_sha256 = hash(JSON.stringify({ ...brand, logo_sha256 }))
  return { brand, image, logo_sha256, brand_sha256 }
}

export function inspectBrand(options) {
  const { logo_sha256, brand_sha256 } = loadBrand(options)
  return { logo_sha256, brand_sha256 }
}

export function preflight(options) {
  const { brand, image, logo_sha256, brand_sha256 } = loadBrand(options)
  const path = prefix(options) + '.pair.json'
  const pair = record(path, pairFields)
  check(Number.isSafeInteger(pair.revision) && pair.revision > 0 &&
    identity.every(k => brand[k] === pair[k]) && brand_sha256 === pair.brand_sha256, '配对或品牌摘要与登记不符')
  for (const file of readdirSync(options.registry)) {
    if (!file.endsWith('.pair.json') || join(options.registry, file) === path) continue
    const other = record(join(options.registry, file), pairFields)
    check(!roles.some(role => [other.teacher_app_id, other.parent_app_id].includes(pair[role + '_app_id'])),
      'AppID 已被其他园所或环境占用')
  }
  for (const role of roles) {
    const release = pair[role + '_version']
    check(version(release) && release === options[role], '申请的发行版本与登记不符')
  }
  return { pair, image, logo_sha256, theme_version: brand.theme_version,
    teacher: application(pair, 'teacher', brand.color), parent: application(pair, 'parent', brand.color) }
}

export function application(pair, role, color) {
  const peer = role === 'teacher' ? 'parent' : 'teacher'
  return Object.freeze({
    kindergarten_id: pair.kindergarten_id, app_id: pair[role + '_app_id'], peer_app_id: pair[peer + '_app_id'],
    role, name: pair[role + '_name'], release_version: pair[role + '_version'], brand_version: pair.brand_version,
    brand_sha256: pair.brand_sha256, environment: pair.environment, logo: '/static/dedicated/logo.png', color
  })
}
