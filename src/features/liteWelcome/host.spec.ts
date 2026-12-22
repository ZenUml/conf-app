import { router, view } from '@forge/bridge'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import forgeGlobal, { openModal } from '@/model/globals/forgeGlobal'
import { trackBeforeCommit } from '@/utils/analytics/trackAnalyticsEvent'
import { maybeOpenLiteWelcome } from './host'
import { readModalExposure, saveModalExposure } from './modalExposure'

vi.mock('@forge/bridge', () => ({ router: { navigate: vi.fn() }, view: { close: vi.fn() } }))
vi.mock('@/model/globals/forgeGlobal', () => ({
  default: { forgeContext: {} },
  openModal: vi.fn(),
  buildAppPageUrl: () => '/wiki/apps/gallery',
}))
vi.mock('@/model/globals', () => ({
  default: { apWrapper: { initializeContext: vi.fn(), buildTypesClauseFilter: vi.fn() } },
}))
vi.mock('@/utils/byline/unplacedMarker', () => ({ deriveUnplacedIdentity: () => ({ pageId: '123' }) }))
vi.mock('@/utils/byline/unplacedProperty', () => ({ readUnplacedProperty: async () => ({ status: 'absent' }) }))
vi.mock('@/utils/byline/hostEditor', () => ({ isHostPageInEditor: () => false }))
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackBeforeCommit: vi.fn() }))
vi.mock('./transport', () => ({ requestWelcomeClaim: async () => true, WELCOME_DEADLINE_MS: 500 }))
vi.mock('./creatorEligibility', () => ({ hasNoCreatedDiagrams: async () => true }))

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(view.close).mockResolvedValue(undefined)
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  Object.assign(forgeGlobal.forgeContext!, {
    accountId: 'visitor',
    cloudId: 'cloud',
    extension: { content: { id: '123' }, location: 'https://example.invalid/wiki/spaces/EX/pages/123' },
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
  sessionStorage.clear()
})

describe('Lite welcome host close analytics', () => {
  it('pairs a host close during the fade with an impression and zero visible time', async () => {
    expect(await maybeOpenLiteWelcome()).toBe(true)
    const options = vi.mocked(openModal).mock.calls[0][0]
    saveModalExposure(options.context!.displayKey, { shownAt: null, interacted: false })
    await options.onClose?.()
    expect(vi.mocked(trackBeforeCommit).mock.calls.map(([name]) => name)).toEqual([
      'welcome_shown', 'welcome_dismissed',
    ])
    expect(trackBeforeCommit).toHaveBeenLastCalledWith('welcome_dismissed', expect.objectContaining({
      welcome_close_method: 'host_close', welcome_visible_ms: 0, welcome_interacted: false,
    }))
    expect(readModalExposure(options.context!.displayKey)).toBeNull()
    expect(router.navigate).not.toHaveBeenCalled()
  })
})
