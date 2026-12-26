import assert from 'node:assert/strict'

// Inject only into disposable test builds, after the final timestamp.
// Input is a small list of structural counts / flags. Never serialize a record.
export function labShape(growth, list, flag, total) {
  if (!Array.isArray(list) || typeof flag !== 'boolean' ||
      (growth && (!Number.isSafeInteger(total) || total < list.length))) return null
  const shape = [Number(growth), Number(flag), list.length]
  if (growth) shape.push(total)
  for (const item of list) {
    if (!growth) {
      if (!item?.type) return null
      shape.push(Number(item.type === 'notice'))
    } else {
      if (!item?.scope || (item.media != null && !Array.isArray(item.media))) return null
      const media = item.media || []
      shape.push(Number(item.scope === 'individual'), media.length,
                 media.filter(m => m?.file_type === 'video').length)
    }
  }
  let h = 2166136261
  for (const char of shape.join(',')) h = Math.imul(h ^ char.charCodeAt(0), 16777619)
  return [h >>> 16, h & 65535]
}

export function labVersion(api) {
  try {
    const v = api.getAppBaseInfo().SDKVersion
    if (typeof v !== 'string' || !/^[1-9]\d{0,2}\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,4})$/.test(v)) return null
    const [major, minor, patch] = v.split('.').map(Number)
    if (major <= 255 && minor <= 255 && patch <= 65535) return [major * 256 + minor, patch]
  } catch { /* Missing SDK metadata invalidates the sample. */ }
  return null
}

export function runtimePatches(page) {
  assert(['index','growth'].includes(page))
  const growth = page === 'growth'
  const start = '['+(growth ? '\n    ' : '')+'line(167,'
  const end = growth ? 'line(196,vue,wxTick)\n   ]' : 'line(184,ready,tap)]'
  const height = growth ? '6px' : '12px'
  const size = growth ? '5px' : '8px'
  const inputs = growth ? 'true,feeds.value,readOnly.value,total.value' : 'false,feeds.value,Boolean(todayTask.value)'
  return [
    ['const labRows=labRef([])', labShape.toString()+'\n'+(growth ? '' : labVersion.toString()+'\n')+'const labRows=labRef([])'],
    ['labRows.value='+start, 'const labOutput='+start],
    [end, end+'\n   const labSnapshot=labShape('+inputs+')\n   if(!labSnapshot)return\n'+
      (growth ? '' : '   const labSDK=labVersion(wx)\n   if(!labSDK)return\n   labOutput.push(line(209,labSDK[0],labSDK[1]))\n')+
      '   labOutput.push(line(210,labSnapshot[0],labSnapshot[1]))\n   labRows.value=labOutput'],
    ['display:flex;height:'+height+';width:100vw','display:flex;height:'+size+';width:100vw'],
    ['width:1.5625vw;height:'+height,'width:1.5625vw;height:'+size]
  ]
}
