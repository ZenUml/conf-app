import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { requestWelcomeClaim } from './transport'
import { welcomeAttempted } from './navigation'

const remote = vi.hoisted(() => vi.fn())
vi.mock('@/utils/requestUtil', () => ({ callRemote: remote }))
const member = { cloudId: 'site', accountId: 'member' }

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  remote.mockReset()
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_key: string, _options: unknown, fn: (lock: object) => unknown) => fn({}) } })
})
afterEach(() => {
  vi.useRealTimers()
  Reflect.deleteProperty(navigator, 'locks')
})

describe('slow welcome admission', () => {
  it('recovers a committed POST with a lost reply on the next load and never displays twice', async () => {
    let owner: string | undefined
    remote.mockImplementation((_path, _method, body) => {
      if (!owner) {
        owner = body?.attemptId ?? 'legacy'
        return new Promise(resolve => setTimeout(() => resolve({ claimed: true }), 2200))
      }
      return Promise.resolve({ claimed: owner === body?.attemptId })
    })
    const first = requestWelcomeClaim(member)
    await vi.advanceTimersByTimeAsync(2200)
    expect(await first).toBe(false)
    expect(welcomeAttempted(member)).toBe(false)
    expect(await requestWelcomeClaim(member)).toBe(true)
    expect(welcomeAttempted(member)).toBe(true)
    expect(await requestWelcomeClaim(member)).toBe(false)
    expect(remote).toHaveBeenCalledTimes(2)
  })
})
