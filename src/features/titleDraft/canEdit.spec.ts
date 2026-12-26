import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  CAN_EDIT_PAGE_CACHE_PREFIX,
  NoPageEditPermissionError,
  assertCanEditPageForWrite,
  cachedPageEditPermission,
  canEditPage,
  customContentWritePageId,
  isCustomContentWrite,
  resetPageEditPermissionForTest,
  WRITE_CONTAINER_ID,
  canEditPageCached,
} from './canEdit'

const requestConfluence = vi.hoisted(() => vi.fn())
vi.mock('@forge/bridge', () => ({ requestConfluence }))
const res = (status: number, body?: unknown) => ({ status, ok: status >= 200 && status < 300, json: async () => body })

describe('canEditPage', () => {
  beforeEach(() => requestConfluence.mockReset())

  it('posts the permission check for the update operation', async () => {
    requestConfluence.mockResolvedValueOnce(res(200, { hasPermission: true }))
    expect(await canEditPage('p1', 'acc-1')).toBe('yes')
    const [url, opts] = requestConfluence.mock.calls[0]
    expect(url).toBe('/wiki/rest/api/content/p1/permission/check')
    expect(opts.method).toBe('POST')
    expect(JSON.parse(opts.body)).toEqual({ subject: { type: 'user', identifier: 'acc-1' }, operation: 'update' })
  })

  it('is "no" only when an OK answer says hasPermission false', async () => {
    requestConfluence.mockResolvedValueOnce(res(200, { hasPermission: false }))
    expect(await canEditPage('p1', 'acc-1')).toBe('no')
  })

  it('is "unknown" when the OK answer does not say yes or no', async () => {
    for (const body of [{}, { hasPermission: 'true' }, null]) {
      requestConfluence.mockResolvedValueOnce(res(200, body))
      expect(await canEditPage('p1', 'acc-1')).toBe('unknown')
    }
  })

  it('is "unknown" on a non-OK response (429, 5xx, 403) or a throw', async () => {
    for (const status of [429, 500, 503, 403]) {
      requestConfluence.mockResolvedValueOnce(res(status, { hasPermission: false }))
      expect(await canEditPage('p1', 'acc-1')).toBe('unknown')
    }
    requestConfluence.mockRejectedValueOnce(new Error('network'))
    expect(await canEditPage('p1', 'acc-1')).toBe('unknown')
  })
})

describe('canEditPageCached', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    resetPageEditPermissionForTest()
  })

  // Each macro iframe of one page view shares the page load (its start time).
  const LOAD0 = 9_000_000

  it('asks once per page load, also when a "yes" is cached from an earlier load (F2)', async () => {
    const ask = vi.fn<() => Promise<'yes' | 'no' | 'unknown'>>().mockResolvedValueOnce('yes').mockResolvedValueOnce('no')
    expect(await canEditPageCached('42', 'acct', { ask, load: LOAD0 })).toBe('yes')
    expect(await canEditPageCached('42', 'acct', { ask, load: LOAD0 + 1_000 })).toBe('yes') // another macro, same view
    expect(ask).toHaveBeenCalledTimes(1)
    // A reload a minute later: the cached "yes" is not the answer for this load.
    expect(await canEditPageCached('42', 'acct', { ask, load: LOAD0 + 60_000 })).toBe('no')
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('a fresh "no" replaces the cached "yes": the next load shows nothing before it asks', async () => {
    await canEditPageCached('42', 'acct', { ask: async () => 'yes', load: LOAD0 })
    expect(cachedPageEditPermission('42', 'acct', Date.now(), LOAD0 + 60_000)).toBe('yes')
    await canEditPageCached('42', 'acct', { ask: async () => 'no', load: LOAD0 + 60_000 })
    expect(cachedPageEditPermission('42', 'acct', Date.now(), LOAD0 + 120_000)).toBeNull()
  })

  // Each macro iframe of one page view shares the page load (its start time);
  // a reload is a new load.
  const LOAD = 5_000_000

  it('trusts a "no" only within the same page load; a reload asks again (M1)', async () => {
    const ask = vi.fn<() => Promise<'yes' | 'no' | 'unknown'>>().mockResolvedValueOnce('no').mockResolvedValueOnce('yes')
    expect(await canEditPageCached('42', 'acct', { ask, load: LOAD })).toBe('no')
    expect(await canEditPageCached('42', 'acct', { ask, load: LOAD + 800 })).toBe('no') // another macro of the same view
    expect(ask).toHaveBeenCalledTimes(1)
    expect(await canEditPageCached('42', 'acct', { ask, load: LOAD + 60_000 })).toBe('yes') // reload after access was granted
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('keeps "unknown" only for the same page load', async () => {
    const ask = vi.fn(() => Promise.resolve('unknown' as const))
    expect(await canEditPageCached('42', 'acct', { ask, load: LOAD })).toBe('unknown')
    expect(await canEditPageCached('42', 'acct', { ask, load: LOAD })).toBe('unknown')
    expect(ask).toHaveBeenCalledTimes(1)
    expect(await canEditPageCached('42', 'acct', { ask, load: LOAD + 60_000 })).toBe('unknown')
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('macros asking at the same time share one request (M4)', async () => {
    let release!: (v: 'no') => void
    const ask = vi.fn(() => new Promise<'no'>((r) => { release = r }))
    const answers = Promise.all(Array.from({ length: 10 }, () => canEditPageCached('42', 'acct', { ask, load: LOAD })))
    await Promise.resolve()
    release('no')
    expect(await answers).toEqual(Array(10).fill('no'))
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it('reads nothing from the old experiment key', async () => {
    localStorage.setItem('zenuml.mcpCanEditPage:42:acct', JSON.stringify({ v: false, at: Date.now() }))
    const ask = vi.fn(() => Promise.resolve('yes' as const))
    expect(await canEditPageCached('42', 'acct', { ask })).toBe('yes')
    expect(ask).toHaveBeenCalledTimes(1)
    expect(Object.keys(localStorage).some((k) => k.startsWith(CAN_EDIT_PAGE_CACHE_PREFIX))).toBe(true)
  })
})

describe('assertCanEditPageForWrite', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    resetPageEditPermissionForTest()
  })

  it('refuses a viewer without an account', async () => {
    const ask = vi.fn()
    await expect(assertCanEditPageForWrite('42', undefined, { ask })).rejects.toBeInstanceOf(NoPageEditPermissionError)
    expect(ask).not.toHaveBeenCalled()
  })

  it('refuses when the check answers "no"', async () => {
    await expect(assertCanEditPageForWrite('42', 'acct', { ask: async () => 'no' })).rejects.toBeInstanceOf(NoPageEditPermissionError)
  })

  it('allows when the check answers "yes" or fails', async () => {
    await expect(assertCanEditPageForWrite('42', 'acct', { ask: async () => 'yes' })).resolves.toBeUndefined()
    await expect(assertCanEditPageForWrite('42', 'acct', { ask: async () => 'unknown' })).resolves.toBeUndefined()
  })

  it('allows when the page is not known', async () => {
    const ask = vi.fn()
    await expect(assertCanEditPageForWrite(undefined, 'acct', { ask })).resolves.toBeUndefined()
    expect(ask).not.toHaveBeenCalled()
  })

  it('asks again at save time even with a cached answer, and stores the new one', async () => {
    const ask = vi.fn<() => Promise<'yes' | 'no' | 'unknown'>>().mockResolvedValueOnce('yes').mockResolvedValueOnce('no')
    expect(await canEditPageCached('42', 'acct', { ask })).toBe('yes')
    await expect(assertCanEditPageForWrite('42', 'acct', { ask })).rejects.toBeInstanceOf(NoPageEditPermissionError)
    expect(ask).toHaveBeenCalledTimes(2)
    const noAsk = vi.fn()
    expect(await canEditPageCached('42', 'acct', { ask: noAsk })).toBe('no')
    expect(noAsk).not.toHaveBeenCalled()
  })
})

describe('the shared write gate', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    resetPageEditPermissionForTest()
  })

  it('knows which requests write diagram content', () => {
    expect(isCustomContentWrite('/api/v2/custom-content', 'POST')).toBe(true)
    expect(isCustomContentWrite('/api/v2/custom-content/42', 'PUT')).toBe(true)
    expect(isCustomContentWrite('/wiki/api/v2/custom-content/42', 'DELETE')).toBe(true)
    expect(isCustomContentWrite('/api/v2/custom-content/42?body-format=raw', 'GET')).toBe(false)
    expect(isCustomContentWrite('/api/v2/custom-content/42', undefined)).toBe(false)
    expect(isCustomContentWrite('/api/v2/pages/42', 'PUT')).toBe(false)
    expect(isCustomContentWrite('/rest/api/content/42/permission/check', 'POST')).toBe(false)
  })

  it('reads the page from the write body: page, then blog post; a space-only create has none', () => {
    expect(customContentWritePageId({ pageId: '7' })).toBe('7')
    expect(customContentWritePageId({ blogPostId: 8 })).toBe('8')
    expect(customContentWritePageId({ spaceId: '9' })).toBeUndefined()
    expect(customContentWritePageId(undefined)).toBeUndefined()
    const blogUpdate = { id: '1', [WRITE_CONTAINER_ID]: 'blog-5' }
    expect(customContentWritePageId(blogUpdate)).toBe('blog-5')
    expect(JSON.stringify(blogUpdate)).toBe('{"id":"1"}')
  })

  it('a second write within 30 s (a version-conflict retry) reuses the write-time answer', async () => {
    let t = 1_000_000
    const ask = vi.fn(async () => 'yes' as const)
    await assertCanEditPageForWrite('42', 'acct', { ask, now: () => t })
    t += 5_000
    await assertCanEditPageForWrite('42', 'acct', { ask, now: () => t })
    expect(ask).toHaveBeenCalledTimes(1)
    t += 60_000
    await assertCanEditPageForWrite('42', 'acct', { ask, now: () => t })
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('cachedPageEditPermission reads the cache and never asks', async () => {
    expect(cachedPageEditPermission('42', 'acct')).toBeNull()
    await canEditPageCached('42', 'acct', { ask: async () => 'no' })
    expect(cachedPageEditPermission('42', 'acct')).toBe('no')
    expect(cachedPageEditPermission('42', undefined)).toBeNull()
  })
})
