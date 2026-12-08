import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/utils/ContextParameters/ContextParameters', () => ({
  getClientDomain: vi.fn(() => 'example-tenant'),
  getBaseUrl: vi.fn(() => 'https://example-tenant.atlassian.net'),
}))
vi.mock('@/model/globals/forgeGlobal', () => ({
  default: { zenumlRemoteBaseUrl: 'https://backend.test' },
}))

import { getClientDomain } from '@/utils/ContextParameters/ContextParameters'
import {
  DISMISS_MS,
  NEGATIVE_TTL_MS,
  adminMessage,
  bannerBody,
  daysToUninstall,
  dismissLiteLicenceInactive,
  lookupDue,
  liteLicenceInactiveCandidate,
  maybeRefreshLiteLicenceInactive,
  refreshLiteLicenceInactive,
  shownOfDay,
  uninstallPhrase,
} from './state'

const NOW = Date.parse('2026-12-08T03:00:00Z')
const RECORD = { predictedUninstall: '2026-12-13' }

function cache(record: unknown, checkedAt = NOW) {
  localStorage.setItem('zenuml.liteLicenceInactive:example-tenant', JSON.stringify({ checkedAt, record }))
}

function stubFetch(impl: () => Promise<Response>) {
  const fetchMock = vi.fn(impl)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

beforeEach(() => {
  localStorage.clear()
  vi.stubEnv('PRODUCT_TYPE', 'lite')
  vi.mocked(getClientDomain).mockReturnValue('example-tenant')
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('liteLicenceInactiveCandidate', () => {
  it('returns the cached record on Lite', () => {
    cache(RECORD)
    expect(liteLicenceInactiveCandidate(NOW)).toEqual(RECORD)
  })

  it('keeps a stale positive: the banner refreshes it on mount', () => {
    cache(RECORD, NOW - 30 * 86_400_000)
    expect(liteLicenceInactiveCandidate(NOW)).toEqual(RECORD)
  })

  it('is null for every other product, even with a cached record', () => {
    cache(RECORD)
    for (const product of ['full', 'diagramly', 'asyncapi']) {
      vi.stubEnv('PRODUCT_TYPE', product)
      expect(liteLicenceInactiveCandidate(NOW), product).toBeNull()
    }
  })

  it('is null with no cache, a cached negative or a malformed cache', () => {
    expect(liteLicenceInactiveCandidate(NOW)).toBeNull()
    cache(null)
    expect(liteLicenceInactiveCandidate(NOW)).toBeNull()
    cache({ predictedUninstall: 'soon' })
    expect(liteLicenceInactiveCandidate(NOW)).toBeNull()
    localStorage.setItem('zenuml.liteLicenceInactive:example-tenant', '{bad')
    expect(liteLicenceInactiveCandidate(NOW)).toBeNull()
  })

  it('stays away for 3 days after a dismiss, then returns', () => {
    cache(RECORD)
    dismissLiteLicenceInactive(NOW)
    expect(liteLicenceInactiveCandidate(NOW + DISMISS_MS - 1)).toBeNull()
    expect(liteLicenceInactiveCandidate(NOW + DISMISS_MS)).toEqual(RECORD)
  })

  it('is per site', () => {
    cache(RECORD)
    vi.mocked(getClientDomain).mockReturnValue('other-tenant')
    expect(liteLicenceInactiveCandidate(NOW)).toBeNull()
  })

  it('is null when storage throws', () => {
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    try {
      expect(liteLicenceInactiveCandidate(NOW)).toBeNull()
    } finally {
      spy.mockRestore()
    }
  })
})

describe('lookupDue', () => {
  it('is due with no cache, and after a negative expires', () => {
    expect(lookupDue(NOW)).toBe(true)
    cache(null)
    expect(lookupDue(NOW + NEGATIVE_TTL_MS - 1)).toBe(false)
    expect(lookupDue(NOW + NEGATIVE_TTL_MS)).toBe(true)
  })

  it('is not due on the host path for a cached positive (the banner refreshes it)', () => {
    cache(RECORD, NOW - 30 * 86_400_000)
    expect(lookupDue(NOW)).toBe(false)
  })

  it('is never due off Lite', () => {
    vi.stubEnv('PRODUCT_TYPE', 'full')
    expect(lookupDue(NOW)).toBe(false)
  })
})

describe('refreshLiteLicenceInactive', () => {
  it('asks /feature-flags for this site and caches a positive', async () => {
    const fetchMock = stubFetch(async () => Response.json({ LITE_LICENCE_INACTIVE: RECORD }))
    expect(await refreshLiteLicenceInactive(NOW)).toEqual(RECORD)
    expect(fetchMock).toHaveBeenCalledWith('https://backend.test/feature-flags?client=example-tenant&features=LITE_LICENCE_INACTIVE')
    expect(liteLicenceInactiveCandidate(NOW)).toEqual(RECORD)
  })

  it('caches an absent answer as a negative', async () => {
    stubFetch(async () => Response.json({}))
    expect(await refreshLiteLicenceInactive(NOW)).toBeNull()
    expect(lookupDue(NOW + 1)).toBe(false)
  })

  it('a negative replaces a cached positive (site reactivated)', async () => {
    cache(RECORD)
    stubFetch(async () => Response.json({}))
    await refreshLiteLicenceInactive(NOW)
    expect(liteLicenceInactiveCandidate(NOW)).toBeNull()
  })

  it('treats a malformed record as negative', async () => {
    stubFetch(async () => Response.json({ LITE_LICENCE_INACTIVE: { predictedUninstall: 'x' } }))
    expect(await refreshLiteLicenceInactive(NOW)).toBeNull()
  })

  it('never caches an HTTP error or a network failure', async () => {
    cache(RECORD)
    stubFetch(async () => new Response('nope', { status: 500 }))
    expect(await refreshLiteLicenceInactive(NOW)).toBeUndefined()
    stubFetch(async () => { throw new Error('offline') })
    expect(await refreshLiteLicenceInactive(NOW)).toBeUndefined()
    expect(liteLicenceInactiveCandidate(NOW)).toEqual(RECORD)
  })

  it('makes no request off Lite', async () => {
    vi.stubEnv('PRODUCT_TYPE', 'diagramly')
    const fetchMock = stubFetch(async () => Response.json({ LITE_LICENCE_INACTIVE: RECORD }))
    expect(await refreshLiteLicenceInactive(NOW)).toBeUndefined()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('maybeRefreshLiteLicenceInactive (host none path)', () => {
  it('does nothing when the lookup is not due', async () => {
    cache(null)
    const fetchMock = stubFetch(async () => Response.json({}))
    await maybeRefreshLiteLicenceInactive(NOW + 1)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('gives up at the deadline and caches nothing', async () => {
    vi.useFakeTimers()
    stubFetch(() => new Promise<Response>(() => {}))
    const done = maybeRefreshLiteLicenceInactive(NOW)
    await vi.advanceTimersByTimeAsync(2500)
    await done
    expect(lookupDue(NOW)).toBe(true)
  })

  it('caches the answer for the next load', async () => {
    stubFetch(async () => Response.json({ LITE_LICENCE_INACTIVE: RECORD }))
    await maybeRefreshLiteLicenceInactive(NOW)
    expect(liteLicenceInactiveCandidate(NOW)).toEqual(RECORD)
  })
})

describe('date wording', () => {
  it('counts whole UTC days to the uninstall date', () => {
    expect(daysToUninstall('2026-12-13', NOW)).toBe(5)
    expect(daysToUninstall('2026-12-08', Date.parse('2026-12-08T23:59:59Z'))).toBe(0)
    expect(daysToUninstall('2026-12-07', Date.parse('2026-12-08T00:00:00Z'))).toBe(-1)
  })

  it('says "around 13 December" up to and including the day, "at any time" after', () => {
    expect(uninstallPhrase('2026-12-13', NOW)).toBe('around 13 December')
    expect(uninstallPhrase('2026-12-13', Date.parse('2026-12-13T23:00:00Z'))).toBe('around 13 December')
    expect(uninstallPhrase('2026-12-13', Date.parse('2026-12-14T00:00:00Z'))).toBe('at any time')
    expect(uninstallPhrase('2027-01-02', NOW)).toBe('around 2 January')
  })

  it('builds the body copy verbatim', () => {
    expect(bannerBody('around 13 December')).toBe(
      'The free ZenUML Lite subscription for this site has been cancelled. Atlassian may remove the app around 13 December. '
      + 'After that, ZenUML diagrams on this page will stop displaying. Ask your site admin to reactivate the free subscription '
      + 'at admin.atlassian.com (Billing → Subscriptions).',
    )
  })

  it('builds the admin message with site, date and path', () => {
    const message = adminMessage('example-tenant.atlassian.net', 'around 13 December')
    expect(message).toContain('example-tenant.atlassian.net')
    expect(message).toContain('around 13 December')
    expect(message).toContain('admin.atlassian.com')
    expect(message).toContain('Billing → Subscriptions')
    expect(adminMessage('', 'at any time')).toContain('our Confluence site')
  })
})

describe('shownOfDay', () => {
  it('is true once per browser x site x UTC day', () => {
    expect(shownOfDay(NOW)).toBe(true)
    expect(shownOfDay(NOW + 1000)).toBe(false)
    expect(shownOfDay(Date.parse('2026-12-09T00:00:00Z'))).toBe(true)
    vi.mocked(getClientDomain).mockReturnValue('other-tenant')
    expect(shownOfDay(Date.parse('2026-12-09T00:00:00Z'))).toBe(true)
  })

  it('does not share a record with the in-macro notice', () => {
    shownOfDay(NOW)
    expect(Object.keys(localStorage).some((k) => k.startsWith('zenuml.licenseNoticeShownToday'))).toBe(false)
  })
})
