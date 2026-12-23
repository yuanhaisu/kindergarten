import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

// 只在首次发布当天显式执行。普通构建和后续部署不按系统时间重写协议。
export function stampFirstRelease(source, now) {
  const date = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(now)
  const marker = "policyEffectiveDate: '待定'"
  if (!source.includes("policyVersion: 'v2'") || !source.includes('legalDraft: false') ||
      source.split(marker).length !== 2) {
    throw Error('仅允许为已终审且尚未登记日期的 v2 填写一次生效日')
  }
  return source.replace(marker, "policyEffectiveDate: '" + date + "'")
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3 || process.argv[2] !== '--first-release-today') {
    throw Error('仅在首次正式上线当日使用 --first-release-today')
  }
  const file = new URL('../website/content/site.ts', import.meta.url)
  const result = stampFirstRelease(readFileSync(file, 'utf8'), new Date())
  writeFileSync(file, result)
  console.log(result.match(/policyEffectiveDate: '[^']+'/)[0])
}
