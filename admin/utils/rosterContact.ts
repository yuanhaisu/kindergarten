import type { RosterContact } from '~/types/api'

/** 历史成员首次登记前也可能已经撤权。版本只作并发校验，不代表已有本园号码。 */
export function needsFirstContact(detail: { contact?: RosterContact; phone: string } | null) {
  return detail?.contact?.confirmed === false && typeof detail.phone === 'string' && detail.phone.trim() === ''
}

/** 与服务端专属园的预录规则一致，传给旧接口的仍是 11 位数字。 */
export function rosterPhone(value: string): string {
  const match = /^(?:\+86[ -]?)?(1[3-9]\d)[ -]?(\d{4})[ -]?(\d{4})$/.exec(value.trim())
  return match ? match.slice(1).join('') : ''
}

export const sharedTeacherGuidance = '换号前请先在老师详情解绑原微信。若该账号在本园兼任家长，请由同时具有老师和家长管理权限的人员分别解绑，再在家长详情更正号码。'

/** 仅展示约定的业务提示，避免把未知错误中的手机号、临时凭据或地址带到页面。 */
const guidance = new Map([
  ['手机号信息已过期，请重新打开编辑页核对后再保存。', '手机号信息已过期，请重新打开编辑页核对后再保存。'],
  ['该账号的手机号需单独核实，请联系有权限的管理员更正。', '请先核实账号归属。' + sharedTeacherGuidance],
  ['该账号已绑定微信，请先核实并解除原绑定，再更正手机号。', '该账号已绑定微信，请先核实并解除原绑定，再更正手机号。'],
  ['该手机号已被使用，请核对后再保存。', '该手机号已被使用，请核对后再保存。'],
  ['请输入有效的老师手机号。', '请输入有效的老师手机号。'],
  ['请先解绑原微信身份，再复核或更正手机号', '请先在详情中解绑原微信，再复核或更正号码。'],
  ['名册状态已变更，请重新打开详情后核实', '名册状态已变更，请重新打开详情后核实。'],
  ['请核实本园成员身份及关系，历史身份冲突请联系平台复核', '请核实本园成员身份及关系。历史身份冲突请联系平台复核。'],
  ['本园该角色已登记此号码，请核实原档案', '本园该角色已登记此号码，请核实原档案。'],
  ['新手机号已被其他账号占用', '号码已被使用，请核实原档案。'],
  ['请选择当面核实或核对园方资料', '请选择当面核实或核对园方资料。'],
  ['手机号格式不正确', '请核对 11 位手机号。'],
])

export function rosterError(error: unknown, fallback: string) {
  const { status, message } = (error || {}) as { status?: number; message?: string }
  if (status === 401) return '登录已失效，请重新登录。'
  if (status === 403) return '没有操作权限，请联系园长。'
  if (status === 404) return '未找到本园成员或微信身份，请刷新名册。'
  if (message && guidance.has(message)) return guidance.get(message)!
  if (status === 409) return '请在详情中核实本园关系、联系方式和原微信绑定。历史身份冲突请联系平台复核。'
  if (status === 422) return '请核对必填资料、手机号和复核方式。'
  return fallback
}
