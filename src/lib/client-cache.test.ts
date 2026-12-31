// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearClientCache,
  dedupeFetch,
  getCached,
  invalidateCache,
  resetMemoryCacheForTest,
  setCached,
} from './client-cache'

describe('client-cache sessionStorage SWR backing', () => {
  beforeEach(() => {
    clearClientCache()
    window.sessionStorage.clear()
  })

  it('persists entries to sessionStorage and rehydrates after an in-memory reset (simulated reload)', () => {
    setCached('board:b1:u1', { name: 'WingCo', count: 12 })
    expect(window.sessionStorage.getItem('wingkanban.swr.v1:board:b1:u1')).toBeTruthy()

    // Simulate full page reload clearing JS RAM
    resetMemoryCacheForTest()

    const hydrated = getCached<{ name: string; count: number }>('board:b1:u1', 60_000)
    expect(hydrated).toEqual({
      data: { name: 'WingCo', count: 12 },
      fresh: true,
    })
  })

  it('never writes memory-only keys or persist:false entries to sessionStorage', () => {
    setCached('admin-otps', [{ id: 'otp-1', code: '123456' }])
    setCached('secret:ephemeral', { ok: true }, { persist: false })

    expect(window.sessionStorage.getItem('wingkanban.swr.v1:admin-otps')).toBeNull()
    expect(window.sessionStorage.getItem('wingkanban.swr.v1:secret:ephemeral')).toBeNull()
    expect(getCached('admin-otps')?.data).toEqual([{ id: 'otp-1', code: '123456' }])
  })

  it('clears matching keys from both memory and sessionStorage on invalidateCache and clearClientCache', () => {
    setCached('board:b1:u1', { a: 1 })
    setCached('board:b2:u1', { b: 2 })
    window.sessionStorage.setItem('unrelated.key', 'keep-me')

    invalidateCache('board:b1:')
    expect(getCached('board:b1:u1')).toBeNull()
    expect(window.sessionStorage.getItem('wingkanban.swr.v1:board:b1:u1')).toBeNull()
    expect(getCached('board:b2:u1')?.data).toEqual({ b: 2 })

    clearClientCache()
    expect(getCached('board:b2:u1')).toBeNull()
    expect(window.sessionStorage.getItem('wingkanban.swr.v1:board:b2:u1')).toBeNull()
    expect(window.sessionStorage.getItem('unrelated.key')).toBe('keep-me')
  })

  it('deduplicates concurrent fetches and persists the resolved payload', async () => {
    const fetcher = vi.fn().mockResolvedValue({ items: [1, 2, 3] })
    const [a, b] = await Promise.all([
      dedupeFetch('notes:b1', fetcher, { ttlMs: 30_000 }),
      dedupeFetch('notes:b1', fetcher, { ttlMs: 30_000 }),
    ])

    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(a).toEqual({ items: [1, 2, 3] })
    expect(b).toEqual({ items: [1, 2, 3] })

    resetMemoryCacheForTest()
    const reloaded = getCached<{ items: number[] }>('notes:b1', 30_000)
    expect(reloaded?.data).toEqual({ items: [1, 2, 3] })
  })

  it('drops expired persisted entries past the 15-minute ceiling', () => {
    const expired = JSON.stringify({
      data: { old: true },
      updatedAt: Date.now() - 20 * 60_000,
    })
    window.sessionStorage.setItem('wingkanban.swr.v1:board:old', expired)

    expect(getCached('board:old', 60_000)).toBeNull()
    expect(window.sessionStorage.getItem('wingkanban.swr.v1:board:old')).toBeNull()
  })
})
