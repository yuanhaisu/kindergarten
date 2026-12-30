import { describe, expect, it } from 'vitest'
import {
  buildPlatformLogQuery,
  formatLogTime,
  moduleLabel,
  actionLabel,
  miniappLogSummary,
  supportLogSummary,
  PLATFORM_LOG_MODULES,
} from '../../utils/platformLogs'

/**
 * 平台审计页的查询参数与展示映射。
 *
 * 契约（backend/api/api-platform/06-audit.md）：
 * - `from` / `to` 为 RFC 3339，时间区间左闭右开 `[from, to)`
 * - 空筛选值不进入查询串，后端把空字符串当筛选值
 * - 页码由调用方重置（筛选变化回第 1 页）
 */

describe('buildPlatformLogQuery', () => {
  it('默认只有分页参数', () => {
    const query = buildPlatformLogQuery({ page: 1, pageSize: 20 })
    expect(query).toEqual({ page: 1, page_size: 20 })
    expect('operator' in query).toBe(false)
    expect('module' in query).toBe(false)
    expect('kindergarten_id' in query).toBe(false)
    expect('from' in query).toBe(false)
    expect('to' in query).toBe(false)
  })

  it('操作人去空白后传递，空操作人不出现', () => {
    expect(buildPlatformLogQuery({ page: 1, pageSize: 20, operator: '  ops ' }).operator).toBe('ops')
    expect('operator' in buildPlatformLogQuery({ page: 1, pageSize: 20, operator: '   ' })).toBe(false)
  })

  it('模块按原值传递，空模块不出现', () => {
    expect(buildPlatformLogQuery({ page: 1, pageSize: 20, module: 'order' }).module).toBe('order')
    expect('module' in buildPlatformLogQuery({ page: 1, pageSize: 20, module: '' })).toBe(false)
  })

  it('园所 ID 有效时才传递', () => {
    expect(buildPlatformLogQuery({ page: 1, pageSize: 20, kindergartenID: 7 }).kindergarten_id).toBe(7)
    expect('kindergarten_id' in buildPlatformLogQuery({ page: 1, pageSize: 20, kindergartenID: 0 })).toBe(false)
    expect('kindergarten_id' in buildPlatformLogQuery({ page: 1, pageSize: 20, kindergartenID: null })).toBe(false)
  })

  it('开始日期是当天零点，结束日期换算成次日零点（右开区间含结束当天）', () => {
    const query = buildPlatformLogQuery({
      page: 1,
      pageSize: 20,
      range: ['2026-11-01', '2026-11-01'],
    })
    expect(query.from).toMatch(/^2026-11-01T00:00:00[+-]\d{2}:\d{2}$/)
    expect(query.to).toMatch(/^2026-11-02T00:00:00[+-]\d{2}:\d{2}$/)
    // 区间长度正好一天：说明 to 是结束日期的次日零点，而不是结束日期零点。
    expect(Date.parse(query.to!) - Date.parse(query.from!)).toBe(24 * 60 * 60 * 1000)
  })

  it('多日区间按起止日期换算', () => {
    const query = buildPlatformLogQuery({
      page: 1,
      pageSize: 20,
      range: ['2026-11-01', '2026-11-05'],
    })
    expect(query.from).toMatch(/^2026-11-01T00:00:00/)
    expect(query.to).toMatch(/^2026-11-06T00:00:00/)
  })

  it('非法日期不出现在查询串中', () => {
    const query = buildPlatformLogQuery({
      page: 1,
      pageSize: 20,
      range: ['not-a-date', '2026-11-05'],
    })
    expect('from' in query).toBe(false)
    expect('to' in query).toBe(false)
  })

  it('起点晚于终点时不传时间筛选', () => {
    const query = buildPlatformLogQuery({
      page: 1,
      pageSize: 20,
      range: ['2026-11-05', '2026-11-01'],
    })
    expect('from' in query).toBe(false)
    expect('to' in query).toBe(false)
  })

  it('保留调用方页码（重置页码由页面负责）', () => {
    expect(buildPlatformLogQuery({ page: 3, pageSize: 20 }).page).toBe(3)
  })
})

describe('formatLogTime', () => {
  it('RFC 3339 转成可读的本地时间文本', () => {
    expect(formatLogTime('2026-11-06T10:00:00+08:00')).toBe('2026-11-06 10:00:00')
  })

  it('空值显示占位符', () => {
    expect(formatLogTime('')).toBe('—')
    expect(formatLogTime(null)).toBe('—')
  })
})

describe('moduleLabel / actionLabel', () => {
  it('专属小程序摘要只展示审计结果、修订号和原因，无法识别的原文不回显', () => {
    expect(miniappLogSummary('{"reason":"紧急处理","result":"failed","revision":7,"debug":"内部"}'))
      .toBe('失败 · 修订号 7 · 紧急处理')
    expect(miniappLogSummary('invalid-details')).toBe('摘要不可用')
    expect(miniappLogSummary('{"reason":"dummy-sensitive-debug","result":"success","revision":8}')).toBe('摘要不可用')
    expect(miniappLogSummary('{"reason":"故障处置","result":"success","revision":8}')).toBe('成功 · 修订号 8 · 故障处置')
  })
  it('身份支持仅展示可核对的掩码，不透出历史号码、明文微信标识或额外字段', () => {
    expect(supportLogSummary('correct_phone', 'phone 138****0123 -> 139****4567')).toBe('138****0123 → 139****4567')
    expect(supportLogSummary('correct_phone', 'phone  -> 139****4567')).toBe('未记录原号 → 139****4567')
    expect(supportLogSummary('unbind_identity', 'app_id=wxaaaaaaaaaaaaaaaa open_id=abcd****efgh')).toContain('abcd****efgh')
    expect(supportLogSummary('correct_phone', 'phone 13800000123 -> 139****4567')).toBe('摘要不可用')
    expect(supportLogSummary('unbind_identity', 'app_id=wxaaaaaaaaaaaaaaaa open_id=dummy-sensitive-debug')).toBe('摘要不可用')
    expect(supportLogSummary('correct_phone', 'phone 138****0123 -> 139****4567 dummy-sensitive-debug')).toBe('摘要不可用')
  })
  it('已知模块与动作使用中文标签', () => {
    expect(moduleLabel('order')).toBe('订单')
    expect(moduleLabel('payment')).toBe('收款')
    expect(moduleLabel('account')).toBe('账号')
    expect(actionLabel('confirm')).toBe('确认订单')
    expect(actionLabel('update_status')).toBe('变更状态')
    expect(actionLabel('enable')).toBe('启用账号')
    expect(actionLabel('disable')).toBe('停用账号')
    expect(actionLabel('reset_password')).toBe('重置密码')
    expect(actionLabel('change_password')).toBe('修改密码')
    expect(actionLabel('replace_tiers')).toBe('更新档位')
  })

  it('模块筛选项与展示标签同源，包含账号模块', () => {
    const values = PLATFORM_LOG_MODULES.map((item) => item.value)
    expect(values).toEqual(['kindergarten', 'order', 'payment', 'plan', 'distributor', 'account', 'miniapps', 'support'])
    expect(moduleLabel('support')).toBe('身份支持')
    expect(actionLabel('unbind_identity')).toBe('解绑微信')
    expect(actionLabel('correct_phone')).toBe('更正手机号')
    expect(actionLabel('suspend/parent')).toBe('停用家长端')
    expect(actionLabel('verify/teacher')).toBe('核验老师端')
    for (const item of PLATFORM_LOG_MODULES) {
      expect(moduleLabel(item.value)).toBe(item.label)
    }
  })

  it('未知值回退到原始代码，空值显示占位符', () => {
    expect(moduleLabel('system')).toBe('system')
    expect(actionLabel('rotate_secret')).toBe('rotate_secret')
    expect(moduleLabel('')).toBe('—')
    expect(actionLabel('')).toBe('—')
  })
})
