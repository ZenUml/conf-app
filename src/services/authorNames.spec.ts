import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forgeRequest } from '@/utils/requestUtil'
import { loadAuthorNames, rememberedAuthorNames } from './authorNames'

vi.mock('@/utils/requestUtil', () => ({ forgeRequest: vi.fn() }))
const request = vi.mocked(forgeRequest)
const profiles = (...results: object[]) => ({ results })
const sam = { accountId: 'sam', displayName: 'Sam Rivera' }

beforeEach(() => {
  sessionStorage.clear()
  request.mockReset()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('author names', () => {
  it('asks for everyone in one request and treats a failed status as a failure', async () => {
    request.mockResolvedValue(profiles(sam, { accountId: 'maya', displayName: '', publicName: 'Maya' }))
    expect(await loadAuthorNames(['sam', 'maya'])).toEqual({ sam: 'Sam Rivera', maya: 'Maya' })
    expect(request.mock.calls).toEqual([
      ['/wiki/api/v2/users-bulk', 'POST', { accountIds: ['sam', 'maya'] }, { throwOnHttpError: true }],
    ])
  })

  it('reuses a name within the tab and asks only for people it has not seen', async () => {
    request.mockResolvedValueOnce(profiles(sam)).mockResolvedValueOnce(profiles({ accountId: 'maya', displayName: 'Maya Chen' }))
    await loadAuthorNames(['sam'])
    expect(rememberedAuthorNames(['sam', 'maya'])).toEqual({ sam: 'Sam Rivera' })
    expect(await loadAuthorNames(['sam', 'maya'])).toEqual({ sam: 'Sam Rivera', maya: 'Maya Chen' })
    await loadAuthorNames(['maya', 'sam'])
    expect(request.mock.calls.map(call => call[2])).toEqual([{ accountIds: ['sam'] }, { accountIds: ['maya'] }])
  })

  it('remembers that Confluence returned no profile, without inventing a name', async () => {
    request.mockResolvedValue(profiles(sam))
    expect(await loadAuthorNames(['sam', 'gone'])).toEqual({ sam: 'Sam Rivera', gone: '' })
    await loadAuthorNames(['gone'])
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('calls a closed account without a name a former user', async () => {
    request.mockResolvedValue(profiles({ accountId: 'gone', accountStatus: 'closed' }))
    expect(await loadAuthorNames(['gone'])).toEqual({ gone: 'Former user' })
  })

  it('does not retry a refused lookup, also from the next diagram on the page', async () => {
    vi.useFakeTimers()
    request.mockRejectedValueOnce(Object.assign(new Error('429'), { status: 429 }))
    expect(await loadAuthorNames(['sam'])).toEqual({})
    expect(await loadAuthorNames(['maya'])).toEqual({})
    expect(request).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(60_001)
    request.mockResolvedValue(profiles(sam))
    expect(await loadAuthorNames(['sam'])).toEqual({ sam: 'Sam Rivera' })
  })

  it('lets diagrams that load together share one request', async () => {
    // Each macro is its own iframe; the browser lock is what they have in common.
    let queue: Promise<unknown> = Promise.resolve()
    vi.stubGlobal('navigator', {
      locks: { request: (_: string, job: () => Promise<unknown>) => (queue = queue.then(job)) },
    })
    request.mockResolvedValue(profiles(sam))
    expect(await Promise.all([loadAuthorNames(['sam']), loadAuthorNames(['sam'])]))
      .toEqual([{ sam: 'Sam Rivera' }, { sam: 'Sam Rivera' }])
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('works when the browser blocks session storage', async () => {
    vi.stubGlobal('sessionStorage', {
      getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') }, clear() {},
    })
    request.mockResolvedValue(profiles(sam))
    expect(await loadAuthorNames(['sam'])).toEqual({ sam: 'Sam Rivera' })
  })
})
