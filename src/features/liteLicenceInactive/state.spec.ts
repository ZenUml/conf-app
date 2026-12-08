import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/utils/ContextParameters/ContextParameters', () => ({
  getClientDomain: vi.fn(() => 'example-tenant'),
}))

import { getClientDomain } from '@/utils/ContextParameters/ContextParameters'
import {
  DISMISS_MS,
  adminMessage,
  daysToUninstall,
  dismissLiteLicenceInactive,
  isLiteLicenceInactiveDismissed,
  noticeText,
  parseLiteLicenceInactive,
  uninstallPhrase,
} from './state'

const NOW = Date.parse('2026-12-08T03:00:00Z')

beforeEach(() => {
  localStorage.clear()
  vi.mocked(getClientDomain).mockReturnValue('example-tenant')
  vi.restoreAllMocks()
})

describe('parseLiteLicenceInactive', () => {
  it('accepts a real calendar date', () => {
    expect(parseLiteLicenceInactive({ predictedUninstall: '2026-12-13' })).toEqual({ predictedUninstall: '2026-12-13' })
  })

  it.each([undefined, null, [], 'x', {}, { predictedUninstall: '13 Dec' }, { predictedUninstall: '2026-02-30' }])(
    'rejects %j',
    (value) => {
      expect(parseLiteLicenceInactive(value)).toBeNull()
    },
  )
})

describe('dismissal', () => {
  it('hides the notice for 3 days after a dismiss, then returns', () => {
    expect(isLiteLicenceInactiveDismissed(NOW)).toBe(false)
    dismissLiteLicenceInactive(NOW)
    expect(isLiteLicenceInactiveDismissed(NOW + DISMISS_MS - 1)).toBe(true)
    expect(isLiteLicenceInactiveDismissed(NOW + DISMISS_MS)).toBe(false)
  })

  it('is per site', () => {
    dismissLiteLicenceInactive(NOW)
    vi.mocked(getClientDomain).mockReturnValue('other-tenant')
    expect(isLiteLicenceInactiveDismissed(NOW)).toBe(false)
  })

  it('is not dismissed when storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    expect(isLiteLicenceInactiveDismissed(NOW)).toBe(false)
  })
})

describe('wording', () => {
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

  it('builds the notice text verbatim (Figma 06.23)', () => {
    expect(noticeText('around 13 December')).toBe(
      'This diagram may stop displaying around 13 December: the free ZenUML Lite subscription for this site was cancelled. '
      + 'Ask your site admin to reactivate it.',
    )
    expect(noticeText('at any time')).toContain('may stop displaying at any time:')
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
