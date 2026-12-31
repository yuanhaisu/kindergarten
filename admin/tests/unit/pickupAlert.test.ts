import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import { getPickupOverdue } from '~/api/pickup'
import { usePickupAlertStore } from '~/stores/pickupAlert'

describe('园方壳层实时滞留摘要', () => {
  const get = vi.fn()
  const can = vi.fn()

  beforeEach(() => {
    setActivePinia(createPinia())
    get.mockReset()
    can.mockReset().mockReturnValue(true)
    vi.useFakeTimers()
    vi.stubGlobal('ref', ref)
    vi.stubGlobal('computed', computed)
    vi.stubGlobal('useHttp', () => ({ get }))
    vi.stubGlobal('usePermissionStore', () => ({ can }))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  })

  afterEach(() => {
    usePickupAlertStore().stop()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('慢网时等待结果，读取旧服务完整名单中的同一人数', async () => {
    get.mockImplementation(() => new Promise((resolve) => {
      setTimeout(() => resolve({ date: '2026-12-31', overdue_total: 300, by_class: [{}] }), 1500)
    }))

    const store = usePickupAlertStore()
    store.start()

    expect(get).toHaveBeenCalledExactlyOnceWith('/admin/pickup/overdue', {
      params: { summary_only: true },
    })
    await vi.advanceTimersByTimeAsync(1499)
    expect(store.status).toBe('idle')
    await vi.advanceTimersByTimeAsync(1)
    expect(store.status).toBe('ok')
    expect(store.count).toBe(300)
    expect(store.showUrgencyBanner).toBe(true)
  })

  it('接送页的名单请求仍带着原有日期', async () => {
    const list = { date: '2026-12-31', overdue_total: 1, by_class: [{ students: [{}] }] }
    get.mockResolvedValueOnce(list)

    expect(await getPickupOverdue({ date: '2026-12-31' })).toEqual(list)
    expect(get).toHaveBeenCalledExactlyOnceWith('/admin/pickup/overdue', {
      params: { date: '2026-12-31' },
    })
  })

  it('断网保留最后一次人数，下一次轮询恢复后清除错误', async () => {
    get.mockResolvedValueOnce({ date: '2026-12-31', overdue_total: 3 })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ date: '2026-12-31', overdue_total: 0 })

    const store = usePickupAlertStore()
    store.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(store.count).toBe(3)

    await vi.advanceTimersByTimeAsync(30_000)
    expect(store.status).toBe('error')
    expect(store.count).toBe(3)
    expect(store.showErrorBanner).toBe(true)

    await vi.advanceTimersByTimeAsync(30_000)
    expect(store.status).toBe('ok')
    expect(store.count).toBe(0)
    expect(store.showErrorBanner).toBe(false)
    expect(store.showUrgencyBanner).toBe(false)
    expect(get).toHaveBeenCalledTimes(3)
  })

  it('缺少接送查看权限时跳过请求，服务端返回 403 时关闭信号', async () => {
    const store = usePickupAlertStore()
    can.mockReturnValue(false)
    store.start()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(can).toHaveBeenCalledWith('pickup:view')
    expect(get).not.toHaveBeenCalled()
    expect(store.status).toBe('forbidden')

    can.mockReturnValue(true)
    get.mockResolvedValueOnce({ date: '2026-12-31', overdue_total: 3 })
      .mockRejectedValueOnce(Object.assign(new Error('forbidden'), { status: 403 }))
    store.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(store.count).toBe(3)

    await vi.advanceTimersByTimeAsync(30_000)
    expect(store.status).toBe('forbidden')
    expect(store.count).toBe(0)
    expect(store.showUrgencyBanner).toBe(false)
    expect(store.showErrorBanner).toBe(false)
  })
})
