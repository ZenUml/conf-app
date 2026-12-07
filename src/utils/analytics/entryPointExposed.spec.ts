import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import forgeGlobal from '@/model/globals/forgeGlobal'
import { getLocalStorageKey } from '@/utils/window'

const h = vi.hoisted(() => ({ track: vi.fn() }))
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({
  trackAnalyticsEvent: h.track,
}))

import { ENTRY_POINT_EXPOSED_STATE_KEY, trackEntryPointExposed } from './entryPointExposed'
import { decideSample } from './eventSampling'

const original = (forgeGlobal as any).forgeContext
const DAY = 24 * 60 * 60 * 1000
const DECEMBER = Date.parse('2026-12-10T03:00:00Z')

function setAccount(accountId: string | null) {
  ;(forgeGlobal as any).forgeContext = { accountId: accountId ?? undefined }
}
const stateKey = () => getLocalStorageKey(ENTRY_POINT_EXPOSED_STATE_KEY)

describe('trackEntryPointExposed', () => {
  beforeEach(() => {
    h.track.mockReset()
    localStorage.clear()
    localStorage.setItem('mockClientDomain', 'example-tenant')
    setAccount('acct-1')
    vi.spyOn(Date, 'now').mockReturnValue(DECEMBER)
  })
  afterEach(() => {
    ;(forgeGlobal as any).forgeContext = original
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('sends one event with the surface and the dedupe window', () => {
    expect(trackEntryPointExposed('homepage_feed')).toBe(true)
    expect(h.track).toHaveBeenCalledTimes(1)
    const [name, props] = h.track.mock.calls[0]
    expect(name).toBe('entry_point_exposed')
    expect(props).toEqual({
      feature_area: 'entry_point',
      surface: 'route',
      entry_point_surface: 'homepage_feed',
      exposure_window: 'account_site_30d',
      exposure_cycle_start: new Date(DECEMBER).toISOString(),
    })
  })

  it.each([
    ['admin_get_started', 'get_started'],
    ['apps_page', 'dashboard'],
    ['space_page', 'dashboard'],
  ] as const)('maps %s to the existing surface %s', (entry, surface) => {
    trackEntryPointExposed(entry)
    expect(h.track.mock.calls[0][1]).toMatchObject({ surface, entry_point_surface: entry })
  })

  it('dedupes per account, site and surface for 30 days', () => {
    trackEntryPointExposed('homepage_feed')
    trackEntryPointExposed('homepage_feed')
    expect(h.track).toHaveBeenCalledTimes(1)
    // Another surface for the same account is its own exposure.
    trackEntryPointExposed('apps_page')
    expect(h.track).toHaveBeenCalledTimes(2)
    // Another account in the same browser is its own exposure.
    setAccount('acct-2')
    trackEntryPointExposed('homepage_feed')
    expect(h.track).toHaveBeenCalledTimes(3)
    // Another site is its own exposure (the storage key carries the site).
    setAccount('acct-1')
    localStorage.setItem('mockClientDomain', 'other-tenant')
    trackEntryPointExposed('homepage_feed')
    expect(h.track).toHaveBeenCalledTimes(4)
  })

  it('sends again once the 30-day cycle is over', () => {
    trackEntryPointExposed('homepage_feed')
    vi.mocked(Date.now).mockReturnValue(DECEMBER + 30 * DAY - 1)
    trackEntryPointExposed('homepage_feed')
    expect(h.track).toHaveBeenCalledTimes(1)
    vi.mocked(Date.now).mockReturnValue(DECEMBER + 30 * DAY)
    trackEntryPointExposed('homepage_feed')
    expect(h.track).toHaveBeenCalledTimes(2)
  })

  it('sends nothing without an account (anonymous viewer)', () => {
    setAccount(null)
    expect(trackEntryPointExposed('homepage_feed')).toBe(false)
    expect(h.track).not.toHaveBeenCalled()
  })

  it('sends nothing when storage fails, and never throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(trackEntryPointExposed('homepage_feed')).toBe(false)
    expect(h.track).not.toHaveBeenCalled()
  })

  it('treats corrupt stored state as empty', () => {
    localStorage.setItem(stateKey(), '{not json')
    expect(trackEntryPointExposed('homepage_feed')).toBe(true)
  })

  it('is never sampled away, in December or after it', () => {
    expect(decideSample('entry_point_exposed', () => 0.999, DECEMBER)).toEqual({ keep: true, rate: 1 })
    expect(decideSample('entry_point_exposed', () => 0.999, Date.parse('2027-02-01T00:00:00Z'))).toEqual({ keep: true, rate: 1 })
  })
})
