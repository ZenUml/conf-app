import { view } from '@forge/bridge'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getContext } from '@/model/globals/forgeGlobal'
import { startClarityReplayFor, trackBeforeCommit } from '@/utils/analytics/trackAnalyticsEvent'
import { mountWelcome } from './modalEntry'
import { readModalExposure } from './modalExposure'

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
let visibility: IntersectionObserverCallback[]
let observer: IntersectionObserver

beforeEach(() => {
  vi.clearAllMocks()
  visibility = []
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
      if (options?.trackVisibility) visibility.push(callback)
      else geometry = callback
      observer = this as unknown as IntersectionObserver
    }
  }
  vi.stubGlobal('IntersectionObserver', TestObserver)
  vi.stubGlobal('IntersectionObserverEntry', { prototype: { isVisible: true } })
})

afterEach(() => {
  window.dispatchEvent(new Event('pagehide'))
  document.body.innerHTML = ''
  localStorage.clear()
  sessionStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function intersection(isIntersecting: boolean, isVisible = isIntersecting) {
  const rect = new DOMRect()
  return [{
    isIntersecting, isVisible, intersectionRatio: isIntersecting ? 1 : 0, time: 0,
    boundingClientRect: rect, intersectionRect: rect, rootBounds: null, target: document.body,
  }]
}

describe('Clarity replay in the Lite welcome modal', () => {
  it('opens before replay starts and requests it once on visible exposure', async () => {
    await mountWelcome()
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()
    expect(startClarityReplayFor).not.toHaveBeenCalled()

    const intersecting = intersection(true)
    const [exposure, replay] = visibility
    exposure(intersection(true, false), observer)
    expect(trackBeforeCommit).not.toHaveBeenCalled()
    exposure(intersecting, observer)
    expect(trackBeforeCommit).toHaveBeenCalledWith('welcome_shown', expect.any(Object))
    replay(intersection(false), observer)
    expect(startClarityReplayFor).not.toHaveBeenCalled()

    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    replay(intersecting, observer)
    expect(startClarityReplayFor).not.toHaveBeenCalled()

    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    replay(intersecting, observer)
    replay(intersecting, observer)
    expect(startClarityReplayFor).toHaveBeenCalledExactlyOnceWith('welcome', expect.any(AbortSignal))
    expect(trackBeforeCommit).toHaveBeenCalledTimes(1)
    expect(trackBeforeCommit).toHaveBeenCalledWith('welcome_shown', expect.any(Object))
  })

  it('retains the geometry impression when the browser cannot confirm visibility', async () => {
    vi.stubGlobal('IntersectionObserverEntry', { prototype: {} })
    await mountWelcome()
    geometry(intersection(true), observer)
    geometry(intersection(true), observer)
    expect(trackBeforeCommit).toHaveBeenCalledExactlyOnceWith('welcome_shown', expect.any(Object))
    expect(startClarityReplayFor).not.toHaveBeenCalled()
  })

  it('does not duplicate an impression after the host takes the pending exposure', async () => {
    await mountWelcome()
    const [exposure] = visibility
    exposure(intersection(true, false), observer)
    expect(readModalExposure('display')).toEqual({ shownAt: null, interacted: false })
    exposure(intersection(true), observer)
    expect(trackBeforeCommit).not.toHaveBeenCalled()
  })

  it('does not request replay when the welcome context is invalid', async () => {
    vi.mocked(getContext).mockResolvedValue(undefined)
    await mountWelcome()
    expect(view.close).toHaveBeenCalledOnce()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(startClarityReplayFor).not.toHaveBeenCalled()
  })
})
