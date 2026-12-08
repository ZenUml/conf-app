import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import LicenseNoticeStrip from './LicenseNoticeStrip.vue'
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent'

vi.mock('@/model/globals/forgeGlobal', () => ({
  openUrl: vi.fn().mockResolvedValue(undefined),
  navigateToAppPage: vi.fn().mockResolvedValue(true),
}))
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: vi.fn() }))
vi.mock('@/utils/ContextParameters/ContextParameters', () => ({
  getClientDomain: vi.fn(() => 'example-tenant'),
  getBaseUrl: vi.fn(() => 'https://example-tenant.atlassian.net/wiki'),
}))

// Item 236, Figma 06.23: one-row notice on each Lite macro.
const NOW = Date.parse('2026-12-08T03:00:00Z')
const props = { surface: 'viewer', macroType: 'sequence', basis: 'lite_licence_inactive', predictedUninstall: '2026-12-13' } as const
const analytics = { feature_area: 'license_notice', surface: 'viewer', macro_type: 'sequence', license_notice_basis: 'lite_licence_inactive', days_to_uninstall: 5 }

describe('LicenseNoticeStrip, Lite licence-inactive variant', () => {
  let writeText: ReturnType<typeof vi.fn>
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    vi.setSystemTime(NOW)
    writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  })
  afterEach(() => vi.useRealTimers())

  it('shows the one-row text with the date, a copy link and a close button, and no upgrade or help row', () => {
    const wrapper = mount(LicenseNoticeStrip, { props })
    expect(wrapper.get('[data-testid="license-notice-lite-inactive-text"]').text()).toBe(
      'This diagram may stop displaying around 13 December: the free ZenUML Lite subscription for this site was cancelled. Ask your site admin to reactivate it.',
    )
    expect(wrapper.get('[data-testid="license-notice-admin-copy"]').text()).toBe('Copy message for admin')
    expect(wrapper.find('[data-testid="license-notice-dismiss"]').exists()).toBe(true)
    expect(wrapper.find('.license-notice-title').exists()).toBe(false)
    expect(wrapper.find('.license-notice-help').exists()).toBe(false)
    expect(wrapper.find('[data-testid="license-notice-upgrade"]').exists()).toBe(false)
  })

  it('says "at any time" once the date has passed', () => {
    const wrapper = mount(LicenseNoticeStrip, { props: { ...props, predictedUninstall: '2026-12-01' } })
    expect(wrapper.get('[data-testid="license-notice-lite-inactive-text"]').text()).toContain('may stop displaying at any time:')
  })

  it('tracks license_notice_shown with days_to_uninstall once a day', () => {
    mount(LicenseNoticeStrip, { props })
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('license_notice_shown', expect.objectContaining(analytics))
  })

  it('copies the admin message, shows "Message copied" for 1.4 s and tracks the click', async () => {
    const wrapper = mount(LicenseNoticeStrip, { props })
    await wrapper.get('[data-testid="license-notice-admin-copy"]').trigger('click')
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('example-tenant.atlassian.net'))
    expect(writeText.mock.calls[0][0]).toContain('around 13 December')
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('license_notice_admin_message_copied', analytics)
    expect(wrapper.get('[data-testid="license-notice-admin-copy"]').text()).toBe('✓ Message copied')
    vi.advanceTimersByTime(1400)
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="license-notice-admin-copy"]').text()).toBe('Copy message for admin')
  })

  it('records the dismissal for this site and emits dismiss', async () => {
    const wrapper = mount(LicenseNoticeStrip, { props })
    await wrapper.get('[data-testid="license-notice-dismiss"]').trigger('click')
    expect(wrapper.emitted('dismiss')).toHaveLength(1)
    expect(localStorage.getItem('zenuml.liteLicenceInactiveDismissedAt:example-tenant')).toBe(String(NOW))
  })
})
