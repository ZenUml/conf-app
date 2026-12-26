import { view } from '@forge/bridge'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getContext } from '@/model/globals/forgeGlobal'
import { startClarityReplayFor, trackBeforeCommit } from '@/utils/analytics/trackAnalyticsEvent'
import { mountWelcome } from './modalEntry'

vi.mock('@forge/bridge', () => ({ view: { close: vi.fn(), onClose: vi.fn() } }))
vi.mock('@/model/globals/forgeGlobal', () => ({ getContext: vi.fn() }))
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({
  startClarityReplayFor: vi.fn(),
  trackBeforeCommit: vi.fn(),
}))
vi.mock('./WelcomeDialog.vue', () => ({
  default: { template: '<div role="dialog">Welcome</div>' },
}))

const validContext = {
  cloudId: 'cloud',
  accountId: 'account',
  extension: {
    modal: {
      macroMode: 'lite-welcome',
      returnPath: '/wiki/spaces/EX/pages/123',
      galleryPath: '/wiki/apps/gallery',
      displayKey: 'display',
    },
  },
}

let geometry: IntersectionObserverCallback
let visibility: IntersectionObserverCallback
let observer: IntersectionObserver

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(view.close).mockResolvedValue(undefined)
  vi.mocked(view.onClose).mockResolvedValue(undefined)
  document.body.innerHTML = '<div id="app"></div>'
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  vi.mocked(getContext).mockResolvedValue(validContext as Awaited<ReturnType<typeof getContext>>)
  class TestObserver {
    observe = vi.fn()
    disconnect = vi.fn()
    takeRecords = vi.fn()

    constructor(callback: IntersectionObserverCallback, options?: { trackVisibility?: boolean }) {
      if (options?.trackVisibility) visibility = callback
      else geometry = callback
      observer = this as unknown as IntersectionObserver
    }
  }
  vi.stubGlobal('IntersectionObserver', TestObserver)
  vi.stubGlobal('IntersectionObserverEntry', class { get isVisible() { return true } })
})

afterEach(() => {
  window.dispatchEvent(new Event('pagehide'))
  document.body.innerHTML = ''
  localStorage.clear()
  sessionStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Clarity replay in the Lite welcome modal', () => {
  it('opens before replay starts and requests it once on visible exposure', async () => {
    await mountWelcome()
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()
    expect(startClarityReplayFor).not.toHaveBeenCalled()

    const intersecting = [{ isIntersecting: true, isVisible: true, intersectionRatio: 1 }] as unknown as IntersectionObserverEntry[]
    geometry(intersecting, observer)
    expect(trackBeforeCommit).toHaveBeenCalledWith('welcome_shown', expect.any(Object))
    visibility([{ isIntersecting: false }] as IntersectionObserverEntry[], observer)
    expect(startClarityReplayFor).not.toHaveBeenCalled()

    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    visibility(intersecting, observer)
    expect(startClarityReplayFor).not.toHaveBeenCalled()

    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    visibility(intersecting, observer)
    visibility(intersecting, observer)
    expect(startClarityReplayFor).toHaveBeenCalledExactlyOnceWith('welcome', expect.any(AbortSignal))
    expect(trackBeforeCommit).toHaveBeenCalledTimes(1)
    expect(trackBeforeCommit).toHaveBeenCalledWith('welcome_shown', expect.any(Object))
  })

  it('does not request replay when the welcome context is invalid', async () => {
    vi.mocked(getContext).mockResolvedValue(undefined)
    const reportSkip = vi.fn(() => false as const)
    await mountWelcome(reportSkip)
    expect(reportSkip).toHaveBeenCalledExactlyOnceWith('modal_context_invalid')
    expect(view.close).toHaveBeenCalledOnce()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(startClarityReplayFor).not.toHaveBeenCalled()
  })

  it('reports a mounted dialog whose document stayed hidden until unload', async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    const reportSkip = vi.fn(() => false as const)
    await mountWelcome(reportSkip)
    window.dispatchEvent(new Event('pagehide'))
    window.dispatchEvent(new Event('pagehide'))
    expect(reportSkip).toHaveBeenCalledExactlyOnceWith('modal_closed_before_shown')
  })

  it('leaves exposure unknown if a visible document unloads before the first observer callback', async () => {
    const reportSkip = vi.fn(() => false as const)
    await mountWelcome(reportSkip)
    window.dispatchEvent(new Event('pagehide'))
    expect(reportSkip).not.toHaveBeenCalled()
  })

})
