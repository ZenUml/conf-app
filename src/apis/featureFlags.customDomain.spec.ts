import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// #1131: a Confluence site on its own custom domain (not <name>.atlassian.net)
// has no client domain, because getClientDomain only parses *.atlassian.net.
// That is a known identity gap (tracked separately), not a product error, so
// it is recorded as a warning. An empty client domain on an atlassian.net site,
// or with no site URL at all, is still an error.
const state = vi.hoisted(() => ({
  forgeGlobal: { zenumlRemoteBaseUrl: 'https://backend.example.test', forgeContext: undefined as any },
}))

vi.mock('@/utils/window', () => ({
  trackEvent: vi.fn(),
  serializeError: (e: any) => (e && e.message) || String(e),
}))
vi.mock('@/model/globals/forgeGlobal', () => ({ default: state.forgeGlobal }))

import getFeatureFlags from './featureFlags'
import { trackEvent } from '@/utils/window'

describe('get_feature_flags on a site without a client domain (#1131)', () => {
  beforeEach(() => {
    vi.mocked(trackEvent).mockClear()
    vi.stubGlobal('fetch', vi.fn())
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    state.forgeGlobal.forgeContext = undefined
  })

  it('custom-domain site: no request, a warning (not an error)', async () => {
    state.forgeGlobal.forgeContext = { siteUrl: 'https://wiki.example.com' }

    await expect(getFeatureFlags(['PAYWALL_EXEMPT'])).resolves.toEqual({})
    expect(fetch).not.toHaveBeenCalled()
    expect(trackEvent).toHaveBeenCalledTimes(1)
    expect(trackEvent).toHaveBeenCalledWith('custom_domain_site', 'get_feature_flags', 'warning')
  })

  it('no site URL at all (context not resolved): still an error', async () => {
    state.forgeGlobal.forgeContext = undefined

    await expect(getFeatureFlags(['PAYWALL_EXEMPT'])).resolves.toEqual({})
    expect(trackEvent).toHaveBeenCalledWith('empty_client_domain', 'get_feature_flags', 'error')
  })

  it('atlassian.net site with a client domain: requests the flags, no event', async () => {
    state.forgeGlobal.forgeContext = { siteUrl: 'https://example-tenant.atlassian.net' }
    vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({}) } as Response)

    await getFeatureFlags(['PAYWALL_EXEMPT'])
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(vi.mocked(fetch).mock.calls[0][0]).toContain('client=example-tenant')
    expect(trackEvent).not.toHaveBeenCalled()
  })
})
