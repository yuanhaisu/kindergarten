// Offline specimen policy. No dynamic code, remote assets, real clients or storage.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { normalizeBrandColor } from '../../../parent/src/utils/kindergartenBrand.mjs'

const shared = JSON.parse(readFileSync(new URL('../../../shared-design-tokens/tokens.json', import.meta.url))).shared
const dna = shared.color.identity.dna

export const aliases = {
  paper: 'bone', surface: 'card', soft: 'cardSoft', ink: 'pine', body: 'pineSoft', meta: 'inkBone',
  dim: 'inkCard', active: 'sageSoft', meadow: 'sagePale', leaf: 'sageDeep', canopy: 'sage',
  seed: 'marigold', sun: 'marigoldSoft', clay: 'terracotta', edge: 'hairStrong',
  hair: 'hair', unread: 'orangeText', alert: 'danger', emphasis: 'terracottaText'
}
const colors = Object.fromEntries(Object.entries(aliases).map(([key,name]) => [key, dna[name].value]))

export function ratio(a, b) {
  function luminance(hex) {
    assert.match(hex, /^#[a-f\d]{6}$/i)
    const [r,g,b] = hex.slice(1).match(/../g).map(x => Number.parseInt(x,16)/255)
      .map(x => x <= 0.04045 ? x/12.92 : ((x+0.055)/1.055)**2.4)
    return 0.2126*r + 0.7152*g + 0.0722*b
  }
  const [x,y] = [luminance(a),luminance(b)].sort((x,y)=>x-y)
  return (y+.05)/(x+.05)
}

function brandTone(input) {
  const color = typeof input === 'string' && normalizeBrandColor(input)
  if (!color) return 'malformed'
  const [r,g,b] = color.slice(1).match(/../g).map(x=>parseInt(x,16))
  const high = Math.max(r,g,b), low = Math.min(r,g,b)
  // Conservative fixture screening; this is not a product palette or a perception test.
  if (r > 1.2*g && r > 1.2*b) return 'reserved-red'
  if (high-low > 200) return 'review-saturation'
  if (ratio(color,colors.surface)<4.5) return 'low-contrast'
  return 'approved-sample'
}

export function tokenSheet() {
  const output = {...colors}
  for (const [prefix,scale] of Object.entries({
    space:shared.spacing, radius:shared.borderRadius, type:shared.typography.fontSize
  })) {
    for (const [key,{value}] of Object.entries(scale)) output[prefix+'-'+key] = value+'px'
  }
  for (const k of ['base','serif']) output['font-'+k]=shared.typography.fontFamily[k].value.join(', ')
  for (const [k,{value}] of Object.entries(shared.typography.fontWeight)) output['weight-'+k]=value
  return ':root{\n'+Object.entries(output).map(([key,v])=>'  --'+key+': '+v+';').join('\n')+'\n}\n'
}

// Dimensions concern the supplied test drawing, not the box allocated by a browser.
export const art = Object.freeze({
  acorn: {purpose:'logo',width:64,height:64},
  landscape: {purpose:'logo',width:180,height:56},
  portrait: {purpose:'logo',width:56,height:144},
  grove: {purpose:'cover',width:960,height:360},
  thumbnail: {purpose:'cover',width:80,height:44},
  damaged: {purpose:'logo',width:0,height:0},
  sliver: {purpose:'logo',width:960,height:10},
  expired: {purpose:'cover',width:960,height:360,revoked:true},
  restricted: {purpose:'cover',width:960,height:360,private:true}
})

function image(id, purpose) {
  const item = typeof id==='string' && Object.hasOwn(art,id) && art[id]
  if (!id) return 'missing'
  if (!item || item.purpose!==purpose || item.private || item.revoked) return 'blocked'
  const {width:w,height:h}=item
  if (!w || !h || Math.max(w/h,h/w)>4 || (purpose==='cover' && (w<780 || h<240))) return 'needs-review'
  return id
}

export function specimenBrand(profile) {
  if (profile === null) return null
  assert.equal(Object.getPrototypeOf(profile),Object.prototype)
  assert.deepEqual(Object.keys(profile).sort(), ['cover','logo','name','primary'])
  const { name, primary, logo, cover } = profile
  assert(typeof name==='string' && name.trim() && !/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/u.test(name), 'invalid fixture name')
  assert([logo,cover].every(v => v == null || typeof v === 'string'), 'invalid asset reference')
  const reason = brandTone(primary)
  const tone = reason === 'approved-sample' ? normalizeBrandColor(primary) : colors.ink
  const check = {logo:image(logo,'logo'),cover:image(cover,'cover'),reason}
  const picked = id => Object.hasOwn(art,id) ? id : null
  return {name:name.trim(), tone, logo:picked(check.logo), cover:picked(check.cover), check}
}

export const sample = { name:'松果溪幼儿园', primary:'#315E48', logo:'acorn', cover:'grove' }
export const longName = '青岚市滨河森林儿童自然教育实验幼儿园第二附属园区向日葵分园'
export const pressures = {
  'BP-01': ['标准园所',{}],
  'BP-02': ['超长园名',{name:longName}],
  'BP-03': ['浅色',{primary:'#F4FFF3'}],
  'BP-04': ['高饱和色',{primary:'#0000FF'}],
  'BP-05': ['危险色冲突',{primary:'#9B121F'}],
  'BP-06': ['横版标志',{logo:'landscape'}],
  'BP-07': ['竖版标志',{logo:'portrait'}],
  'BP-08': ['缺少标志',{logo:null}],
  'BP-09': ['没有园景',{cover:null}],
  'BP-10': ['低清封面',{cover:'thumbnail'}],
  'BP-11': ['没有动态',{}],
  'BP-12': ['密集数据',{}],
  'BP-13': ['模块未开放',{}],
  noPhotos: ['成长记录没有照片',{}],
  noTask: ['没有今晚任务',{}],
  overflow: ['角标上限',{}],
  combined: ['长园名和缺图',{name:longName,primary:'#FFFEE1',logo:'damaged',cover:null}],
  invalid: ['越界素材',{logo:'sliver',cover:'restricted'}],
  revoked: ['封面撤销',{cover:'expired'}],
  readOnly: ['到期只读',{}],
  error: ['加载失败',{}],
  loading: ['加载中',{}],
  two: ['同园双孩',{}],
  leave: ['请假核对',{}],
  guide: ['待绑定孩子',{}],
  alternate: ['同套件第二园',{name:'白栎湾幼儿园',primary:'#58427F',logo:'portrait',cover:null}]
}
