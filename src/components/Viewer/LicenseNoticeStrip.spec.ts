import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import LicenseNoticeStrip from './LicenseNoticeStrip.vue'
import { openUrl } from '@/model/globals/forgeGlobal'
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent'
import { LICENSE_NOTICE_SHOWN_DEDUPE_VERSION } from '@/features/licenseNotice/noticeOccurrence'

const forgeContext = vi.hoisted(() => ({ value: {} as Record<string, unknown> }))
vi.mock('@/model/globals/forgeGlobal', () => ({
  openUrl: vi.fn().mockResolvedValue(undefined),
  default: { get forgeContext() { return forgeContext.value } },
}))
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: vi.fn() }))

const expectedProps = { feature_area: 'license_notice', surface: 'viewer', macro_type: 'mermaid' }

function mountStrip() {
  return mount(LicenseNoticeStrip, { props: { surface: 'viewer', macroType: 'mermaid' } })
}

describe('LicenseNoticeStrip', () => {
  const writeText = vi.fn().mockResolvedValue(undefined)

  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    forgeContext.value = {}
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  })
  afterEach(() => vi.useRealTimers())

  it('is a status region titled "No active license" that says the diagram stays viewable', () => {
    const wrapper = mountStrip()
    const root = wrapper.get('[data-testid="license-notice-strip"]')
    expect(root.attributes('role')).toBe('status')
    expect(wrapper.get('.license-notice-title').text()).toBe('No active license')
    expect(wrapper.get('.license-notice-body').text()).toContain('This diagram stays viewable')
  })

  it('opens Marketplace from the upgrade button and tracks the click', async () => {
    await mountStrip().get('[data-testid="license-notice-upgrade"]').trigger('click')
    expect(openUrl).toHaveBeenCalledWith(expect.stringContaining('marketplace.atlassian.com'))
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('license_notice_upgrade_clicked', expectedProps)
  })

  it('never renders a mailto link, because the Forge sandbox cannot open one', () => {
    const wrapper = mountStrip()
    expect(wrapper.get('[data-testid="license-notice-email"]').text()).toBe('support@zenuml.com')
    expect(wrapper.find('a[href^="mailto:"]').exists()).toBe(false)
  })

  it('copies the support address on click, shows "Copied" briefly, and tracks it', async () => {
    vi.useFakeTimers()
    const wrapper = mountStrip()
    const email = wrapper.get('[data-testid="license-notice-email"]')
    await email.trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith('support@zenuml.com')
    expect(email.attributes('data-copied')).toBeDefined()
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('license_notice_email_copied', expectedProps)
    vi.advanceTimersByTime(1500)
    await wrapper.vm.$nextTick()
    expect(email.attributes('data-copied')).toBeUndefined()
  })

  it('still copies the address through the execCommand fallback when the Forge iframe denies the Clipboard API', async () => {
    writeText.mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'))
    const execCommand = vi.fn(() => true)
    Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true })
    const wrapper = mountStrip()
    const email = wrapper.get('[data-testid="license-notice-email"]')
    await email.trigger('click')
    await flushPromises()
    expect(execCommand).toHaveBeenCalledWith('copy')
    expect(email.attributes('data-copied')).toBeDefined()
  })

  it('takes back "Copied" when no copy path works', async () => {
    writeText.mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'))
    Object.defineProperty(document, 'execCommand', { value: vi.fn(() => false), configurable: true })
    const wrapper = mountStrip()
    const email = wrapper.get('[data-testid="license-notice-email"]')
    await email.trigger('click')
    await flushPromises()
    expect(email.attributes('data-copied')).toBeUndefined()
  })

  it('opens the support portal and tracks the ticket click', async () => {
    await mountStrip().get('[data-testid="license-notice-ticket"]').trigger('click')
    expect(openUrl).toHaveBeenCalledWith('https://zenuml.atlassian.net/servicedesk/customer/portal/1/group/1/create/1')
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('license_notice_ticket_clicked', expectedProps)
  })

  it('keeps showing the notice on every diagram but sends license_notice_shown once per user and site a day', () => {
    vi.useFakeTimers({ now: Date.parse('2026-11-16T02:00:00Z') })
    window.localStorage.setItem('mockClientDomain', 'example')
    const shown = () => vi.mocked(trackAnalyticsEvent).mock.calls.filter(([n]) => n === 'license_notice_shown')

    forgeContext.value = { accountId: 'acc-1', localId: 'macro-a' }
    expect(mountStrip().find('[data-testid="license-notice-strip"]').exists()).toBe(true)
    forgeContext.value = { accountId: 'acc-1', localId: 'macro-b' }
    expect(mountStrip().find('[data-testid="license-notice-strip"]').exists()).toBe(true)
    expect(shown()).toHaveLength(1)
    // Marks the new meaning: one event per user x site x UTC day, not per view.
    expect(shown()[0][1]).toEqual(expect.objectContaining({
      view_of_day: 'first', dedupe_version: LICENSE_NOTICE_SHOWN_DEDUPE_VERSION,
    }))
    // A coverage event, not a sampled one: its own marker and never a sample_rate.
    expect(shown()[0][1]).toEqual(expect.objectContaining({ coverage_unit: 'user_site_utc_day' }))
    expect(shown()[0][1]).not.toHaveProperty('sample_rate')

    vi.setSystemTime(Date.parse('2026-11-17T00:00:01Z'))
    mountStrip()
    expect(shown()).toHaveLength(2)

    window.localStorage.setItem('mockClientDomain', 'other')
    mountStrip()
    expect(shown()).toHaveLength(3)

    // Another user on the same site and day: one event of their own.
    forgeContext.value = { accountId: 'acc-2', localId: 'macro-a' }
    mountStrip()
    mountStrip()
    expect(shown()).toHaveLength(4)
  })

  it('without storage sends every mount unmarked: no view_of_day and no coverage_unit (known limit)', () => {
    forgeContext.value = { accountId: 'acc-1', localId: 'macro-a' }
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    try {
      mountStrip()
      mountStrip()
    } finally {
      get.mockRestore()
    }
    const shown = vi.mocked(trackAnalyticsEvent).mock.calls.filter(([n]) => n === 'license_notice_shown')
    expect(shown).toHaveLength(2)
    for (const [, props] of shown) {
      expect(props).not.toHaveProperty('view_of_day')
      expect(props).not.toHaveProperty('coverage_unit')
      expect(props).toEqual(expect.objectContaining({ dedupe_version: LICENSE_NOTICE_SHOWN_DEDUPE_VERSION }))
    }
  })
})
