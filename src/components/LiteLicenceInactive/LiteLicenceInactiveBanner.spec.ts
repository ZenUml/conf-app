import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'

const track = vi.hoisted(() => vi.fn())
const close = vi.hoisted(() => vi.fn())
const clipboard = vi.hoisted(() => vi.fn())
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: track }))
vi.mock('@/composables/agentLink/clipboard', () => ({ writeClipboard: clipboard }))
vi.mock('@/model/globals/forgeGlobal', () => ({
  default: { zenumlRemoteBaseUrl: 'https://backend.test' },
  getView: vi.fn(async () => ({ close })),
}))
vi.mock('@/utils/ContextParameters/ContextParameters', () => ({
  getClientDomain: () => 'example-tenant',
  getBaseUrl: () => 'https://example-tenant.atlassian.net',
}))

import LiteLicenceInactiveBanner from './LiteLicenceInactiveBanner.vue'
import { liteLicenceInactiveCandidate } from '@/features/liteLicenceInactive/state'

enableAutoUnmount(afterEach)

const RECORD = { predictedUninstall: '2026-12-13' }
const NOW = Date.parse('2026-12-08T03:00:00Z')

function stubBackend(body: unknown) {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(body)))
}

describe('LiteLicenceInactiveBanner', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    track.mockReset()
    close.mockReset()
    clipboard.mockReset()
    localStorage.clear()
    vi.stubEnv('PRODUCT_TYPE', 'lite')
    stubBackend({ LITE_LICENCE_INACTIVE: RECORD })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('shows the title and the dated body, and reports exposure once a day', async () => {
    const w = mount(LiteLicenceInactiveBanner, { props: { record: RECORD } })
    await flushPromises()
    expect(w.text()).toContain('ZenUML Lite is no longer active on this site')
    expect(w.get('[data-testid="lite-licence-inactive-body"]').text()).toContain('Atlassian may remove the app around 13 December.')
    expect(track).toHaveBeenCalledWith('license_notice_shown', {
      feature_area: 'license_notice',
      surface: 'page_banner',
      license_notice_basis: 'lite_licence_inactive',
      days_to_uninstall: 5,
    })
    w.unmount()
    mount(LiteLicenceInactiveBanner, { props: { record: RECORD } })
    await flushPromises()
    expect(track.mock.calls.filter(([n]) => n === 'license_notice_shown')).toHaveLength(1)
    expect(close).not.toHaveBeenCalled()
  })

  it('says "at any time" once the date has passed', async () => {
    vi.setSystemTime(Date.parse('2026-12-15T00:00:00Z'))
    const w = mount(LiteLicenceInactiveBanner, { props: { record: RECORD } })
    await flushPromises()
    expect(w.text()).toContain('Atlassian may remove the app at any time.')
    expect(track).toHaveBeenCalledWith('license_notice_shown', expect.objectContaining({ days_to_uninstall: -2 }))
  })

  it('has no purchase control', async () => {
    const w = mount(LiteLicenceInactiveBanner, { props: { record: RECORD } })
    await flushPromises()
    const labels = w.findAll('button').map((b) => b.text().toLowerCase())
    expect(labels.some((l) => /upgrade|buy|purchase|subscribe/.test(l))).toBe(false)
  })

  it('copies the admin message and confirms', async () => {
    clipboard.mockResolvedValue(true)
    const w = mount(LiteLicenceInactiveBanner, { props: { record: RECORD } })
    await flushPromises()
    await w.get('[data-testid="lite-licence-inactive-copy"]').trigger('click')
    await flushPromises()
    const [text] = clipboard.mock.calls[0]
    expect(text).toContain('example-tenant.atlassian.net')
    expect(text).toContain('around 13 December')
    expect(text).toContain('admin.atlassian.com (Billing → Subscriptions)')
    expect(w.get('[data-testid="lite-licence-inactive-copy"]').text()).toBe('Copied ✓')
    expect(track).toHaveBeenCalledWith('license_notice_admin_message_copied', expect.objectContaining({
      license_notice_basis: 'lite_licence_inactive',
      days_to_uninstall: 5,
    }))
  })

  it('shows the message for manual copy when the clipboard is denied', async () => {
    clipboard.mockResolvedValue(false)
    const w = mount(LiteLicenceInactiveBanner, { props: { record: RECORD } })
    await flushPromises()
    await w.get('[data-testid="lite-licence-inactive-copy"]').trigger('click')
    await flushPromises()
    const box = w.get('[data-testid="lite-licence-inactive-message"]').element as HTMLTextAreaElement
    expect(box.value).toContain('Billing → Subscriptions')
  })

  it('dismiss closes the frame and keeps the banner away for 3 days', async () => {
    localStorage.setItem('zenuml.liteLicenceInactive:example-tenant', JSON.stringify({ checkedAt: NOW, record: RECORD }))
    const w = mount(LiteLicenceInactiveBanner, { props: { record: RECORD } })
    await flushPromises()
    await w.get('[data-testid="lite-licence-inactive-dismiss"]').trigger('click')
    await flushPromises()
    expect(close).toHaveBeenCalledOnce()
    expect(liteLicenceInactiveCandidate(NOW + 1000)).toBeNull()
    expect(liteLicenceInactiveCandidate(NOW + 3 * 86_400_000)).toEqual(RECORD)
  })

  it('closes when the refresh says the site reactivated', async () => {
    stubBackend({})
    mount(LiteLicenceInactiveBanner, { props: { record: RECORD } })
    await flushPromises()
    expect(close).toHaveBeenCalledOnce()
  })

  it('stays open when the refresh fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    mount(LiteLicenceInactiveBanner, { props: { record: RECORD } })
    await flushPromises()
    expect(close).not.toHaveBeenCalled()
  })

  it('closes without a word when mounted without a record', async () => {
    const w = mount(LiteLicenceInactiveBanner, { props: { record: null } })
    await flushPromises()
    expect(w.text()).toBe('')
    expect(close).toHaveBeenCalledOnce()
    expect(track).not.toHaveBeenCalled()
  })
})
