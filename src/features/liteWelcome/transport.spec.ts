import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { requestWelcomeClaim } from './transport'
import { welcomeAttemptState } from './navigation'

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
    expect(await first).toBe('claim_timeout')
    expect(welcomeAttemptState(member)).toBe('available')
    expect(await requestWelcomeClaim(member)).toBe('claimed')
    expect(welcomeAttemptState(member)).toBe('already_attempted')
    expect(await requestWelcomeClaim(member)).toBe('already_attempted')
    expect(remote).toHaveBeenCalledTimes(2)
  })
})

it.each(['claim_unassigned', 'claim_ineligible', 'claim_failed', 'claim_denied'] as const)('returns the closed-vocabulary backend outcome %s', async reason => {
  remote.mockResolvedValue({ claimed: false, reason })
  expect(await requestWelcomeClaim(member)).toBe(reason)
  expect(welcomeAttemptState(member)).toBe('available')
  expect(remote).toHaveBeenCalledTimes(1)
})

it('distinguishes a malformed result from a service failure', async () => {
  remote.mockResolvedValueOnce('{').mockRejectedValueOnce(new Error('offline'))
  expect(await requestWelcomeClaim(member)).toBe('claim_response_invalid')
  expect(await requestWelcomeClaim(member)).toBe('claim_failed')
})

it('does not issue a claim without Web Locks or when another tab owns the lock', async () => {
  Reflect.deleteProperty(navigator, 'locks')
  expect(await requestWelcomeClaim(member)).toBe('claim_locks_unavailable')
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_key: string, _options: unknown, fn: (lock: null) => unknown) => fn(null) } })
  expect(await requestWelcomeClaim(member)).toBe('claim_lock_busy')
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: vi.fn().mockRejectedValue(new Error('lock failed')) } })
  expect(await requestWelcomeClaim(member)).toBe('claim_lock_failed')
  expect(remote).not.toHaveBeenCalled()
})

it('rechecks visibility before the POST and before writing the final marker', async () => {
  const visibility = vi.spyOn(document, 'visibilityState', 'get')
  visibility.mockReturnValueOnce('hidden').mockReturnValueOnce('visible').mockReturnValueOnce('hidden')
  expect(await requestWelcomeClaim(member)).toBe('claim_background_before_request')
  expect(remote).not.toHaveBeenCalled()
  remote.mockResolvedValue({ claimed: true })
  expect(await requestWelcomeClaim(member)).toBe('claim_background_after_response')
  expect(welcomeAttemptState(member)).toBe('available')
  expect(remote).toHaveBeenCalledTimes(1)
  visibility.mockRestore()
})

it('reports UUID generation failure without calling the server or marking an attempt', async () => {
  const uuid = vi.spyOn(crypto, 'randomUUID').mockImplementation(() => { throw new Error('random unavailable') })
  try {
    expect(await requestWelcomeClaim(member)).toBe('claim_attempt_id_failed')
    expect(remote).not.toHaveBeenCalled()
    expect(welcomeAttemptState(member)).toBe('available')
  } finally { uuid.mockRestore() }
})

it('passes on only well-formed second reads of the claim', async () => {
  remote.mockResolvedValue({ claimed: false, reason: 'claim_failed', WELCOME_READ_RETRIES: ['full_status:none', 'other:second', 7] })
  const note = vi.fn()
  expect(await requestWelcomeClaim(member, note)).toBe('claim_failed')
  expect(note).toHaveBeenCalledExactlyOnceWith(['claim_full_status:none'])
})
