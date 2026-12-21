import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readWelcomePilot, requestWelcomeClaim, WELCOME_DEADLINE_MS } from './transport'
import { welcomeAttempted } from './navigation'

const remote = vi.hoisted(() => vi.fn())
vi.mock('@/utils/requestUtil', () => ({ callRemote: remote }))
vi.mock('@/apis/aiTitleFeatureFlag', () => ({ isLiteWelcomeEnabled: async () => true }))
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
  it('can read eligibility on a later page after a slow GET without spending a claim', async () => {
    const pilot = { arm: 'welcome', experiment: 'lite-welcome-v1', expires_at: '2099-01-01T00:00:00Z' }
    remote.mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce({ WELCOME_PILOT: pilot })
    const result = readWelcomePilot()
    await vi.advanceTimersByTimeAsync(WELCOME_DEADLINE_MS + 1)
    expect(await result).toBeNull()
    expect(await readWelcomePilot()).toEqual(pilot)
    expect(remote.mock.calls).toEqual([['/api/welcome-pilot'], ['/api/welcome-pilot']])
  })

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
