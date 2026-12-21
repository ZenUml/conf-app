import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./trackAnalyticsEvent', () => ({ trackAnalyticsEvent: vi.fn() }))
import { trackAnalyticsEvent } from './trackAnalyticsEvent'

const forgeRequest = vi.fn()
vi.mock('@/utils/requestUtil', () => ({ forgeRequest: (...args: unknown[]) => forgeRequest(...args) }))
const isViewerSiteAdmin = vi.fn()
vi.mock('@/utils/siteAdmin', () => ({ isViewerSiteAdmin: () => isViewerSiteAdmin() }))
const getPlanUsage = vi.fn()
vi.mock('@/apis/planUsage', () => ({ getPlanUsage: (...args: unknown[]) => getPlanUsage(...args) }))
vi.mock('@/utils/ContextParameters/ContextParameters', () => ({ getClientDomain: () => 'example-tenant' }))
vi.mock('@/model/globals', () => ({
  default: { apWrapper: { buildDiagramSearchTypesClause: () => 'type="ac:app:zenuml-content-sequence"' } },
}))
vi.mock('@/model/globals/forgeGlobal', () => ({
  default: { forgeContext: { accountId: 'acc-1', extension: { type: 'confluence:globalPage' } } },
}))
import forgeGlobal from '@/model/globals/forgeGlobal'
import {
  APP_PAGE_FACTS_DEADLINE_MS,
  createAppPageTracker,
  currentAppPageSurface,
  loadAppPageFacts,
  observeAppPageSections,
  trackAppPageViewed,
  type AppPageFacts,
} from './appPage'

const OVER_LIMIT: AppPageFacts = {
  isSiteAdmin: true,
  usageState: 'over_limit',
  overLimitSpaceCount: 2,
  siteMacroCount: 8144,
  hasOwnDiagrams: false,
}

const tracked = () => vi.mocked(trackAnalyticsEvent).mock.calls

describe('app page analytics', () => {
  beforeEach(() => {
    vi.mocked(trackAnalyticsEvent).mockReset()
    forgeRequest.mockReset()
    isViewerSiteAdmin.mockReset()
    getPlanUsage.mockReset()
    ;(forgeGlobal as any).forgeContext = { accountId: 'acc-1', extension: { type: 'confluence:globalPage' } }
  })
  afterEach(() => vi.useRealTimers())

  it('tells the Apps page from the admin Get Started page', () => {
    expect(currentAppPageSurface()).toBe('apps_page')
    ;(forgeGlobal as any).forgeContext.extension.type = 'confluence:globalSettings'
    expect(currentAppPageSurface()).toBe('admin_get_started')
  })

  it('sends the view at once, before any fact loads, then one context event with the facts', async () => {
    let resolve!: (f: AppPageFacts) => void
    const pending = new Promise<AppPageFacts>((r) => { resolve = r })
    const t = createAppPageTracker('apps_page', 'get_started')
    const done = trackAppPageViewed(t, pending, 'lite')
    // Nothing awaited yet: a visitor who leaves now is already counted.
    expect(tracked()).toEqual([[
      'app_page_viewed',
      { feature_area: 'app_page', surface: 'dashboard', entry_point_surface: 'apps_page', app_page_layout: 'get_started' },
    ]])
    resolve(OVER_LIMIT)
    await done
    t.viewed()
    expect(tracked()).toEqual([
      ['app_page_viewed', expect.anything()],
      ['app_page_context_loaded', {
        feature_area: 'app_page',
        surface: 'dashboard',
        entry_point_surface: 'apps_page',
        app_page_layout: 'get_started',
        usage_state: 'over_limit',
        is_site_admin: true,
        has_own_diagrams: false,
        over_limit_space_count: 2,
        site_macro_count: 8144,
      }],
    ])
  })

  it('omits unknown facts instead of sending null', async () => {
    const t = createAppPageTracker('admin_get_started', 'get_started')
    await trackAppPageViewed(t, Promise.resolve({ isSiteAdmin: null, usageState: 'no_limit', hasOwnDiagrams: null }), 'full')
    expect(tracked()[1]).toEqual(['app_page_context_loaded', {
      feature_area: 'app_page',
      surface: 'get_started',
      entry_point_surface: 'admin_get_started',
      app_page_layout: 'get_started',
      usage_state: 'no_limit',
    }])
  })

  it('sends the context event at the deadline without facts, once, and later events carry the late facts', async () => {
    vi.useFakeTimers()
    let resolve!: (f: AppPageFacts) => void
    const slow = new Promise<AppPageFacts>((r) => { resolve = r })
    const t = createAppPageTracker('apps_page', 'get_started')
    const done = trackAppPageViewed(t, slow, 'lite')
    await vi.advanceTimersByTimeAsync(APP_PAGE_FACTS_DEADLINE_MS)
    await done
    expect(tracked().map(([name]) => name)).toEqual(['app_page_viewed', 'app_page_context_loaded'])
    expect(tracked()[1][1]).toMatchObject({ usage_state: 'unknown' })
    expect(tracked()[1][1]).not.toHaveProperty('is_site_admin')
    resolve(OVER_LIMIT)
    await vi.runAllTimersAsync()
    t.actionClicked('docs', 'resources')
    expect(tracked().map(([name]) => name)).toEqual(['app_page_viewed', 'app_page_context_loaded', 'app_page_action_clicked'])
    expect(tracked()[2][1]).toMatchObject({ app_page_action: 'docs', app_page_section: 'resources', usage_state: 'over_limit', is_site_admin: true })
  })

  it('sends a section seen before the view at once, not held behind the facts', () => {
    const t = createAppPageTracker('apps_page', 'get_started')
    t.sectionShown('hero')
    expect(tracked()).toEqual([['app_page_section_shown', expect.objectContaining({ app_page_section: 'hero' })]])
  })

  it('sends each section once per mount', () => {
    const t = createAppPageTracker('apps_page', 'get_started')
    t.sectionShown('hero')
    t.sectionShown('hero')
    t.sectionShown('resources')
    expect(tracked().map(([name, p]) => [name, p.app_page_section])).toEqual([
      ['app_page_section_shown', 'hero'],
      ['app_page_section_shown', 'resources'],
    ])
  })

  describe('loadAppPageFacts', () => {
    it('Lite: reads usage, admin and own diagrams', async () => {
      isViewerSiteAdmin.mockResolvedValue(false)
      getPlanUsage.mockResolvedValue({ totalMacros: 131, macrosLimit: 100, overLimitSpaces: [{ spaceKey: 'ENG', macroCount: 118 }], spaces: [], isStale: false })
      forgeRequest.mockResolvedValue({ results: [{ content: { id: '1' } }] })
      await expect(loadAppPageFacts('lite')).resolves.toEqual({
        isSiteAdmin: false, usageState: 'over_limit', overLimitSpaceCount: 1, siteMacroCount: 131, hasOwnDiagrams: true,
      })
      expect(getPlanUsage).toHaveBeenCalledWith('example-tenant')
      const url = decodeURIComponent(forgeRequest.mock.calls[0][0])
      expect(url).toContain('contributor = currentUser()')
      expect(url).toContain('limit=1')
    })

    it('Lite within the limit, and a failed usage read is unknown', async () => {
      isViewerSiteAdmin.mockResolvedValue(null)
      forgeRequest.mockResolvedValue({ results: [] })
      getPlanUsage.mockResolvedValueOnce({ totalMacros: 5, macrosLimit: 100, overLimitSpaces: [], spaces: [], isStale: false })
      await expect(loadAppPageFacts('lite')).resolves.toMatchObject({ usageState: 'within_limit', overLimitSpaceCount: 0, hasOwnDiagrams: false })
      getPlanUsage.mockRejectedValueOnce(new Error('HTTP 500'))
      await expect(loadAppPageFacts('lite')).resolves.toMatchObject({ usageState: 'unknown' })
    })

    it('Full has no limit and never reads Lite usage', async () => {
      isViewerSiteAdmin.mockResolvedValue(true)
      forgeRequest.mockRejectedValue(new Error('offline'))
      await expect(loadAppPageFacts('full')).resolves.toEqual({ isSiteAdmin: true, usageState: 'no_limit', hasOwnDiagrams: null })
      expect(getPlanUsage).not.toHaveBeenCalled()
    })

    it('an anonymous viewer makes no search', async () => {
      ;(forgeGlobal as any).forgeContext = { extension: { type: 'confluence:globalPage' } }
      isViewerSiteAdmin.mockResolvedValue(null)
      await expect(loadAppPageFacts('full')).resolves.toMatchObject({ hasOwnDiagrams: null })
      expect(forgeRequest).not.toHaveBeenCalled()
    })
  })

  describe('observeAppPageSections', () => {
    let callback: (entries: Partial<IntersectionObserverEntry>[]) => void
    const unobserve = vi.fn()
    beforeEach(() => {
      unobserve.mockReset()
      vi.stubGlobal('IntersectionObserver', class {
        constructor(cb: typeof callback) { callback = cb }
        observe() {}
        unobserve = unobserve
        disconnect() {}
      })
    })
    afterEach(() => vi.unstubAllGlobals())

    function root() {
      const el = document.createElement('div')
      el.innerHTML = '<section data-app-page-section="hero"></section><section data-app-page-section="resources"></section>'
      return el
    }

    it('reports a section once half of it, or 240px of it, is on screen', () => {
      const r = root()
      const [hero, resources] = Array.from(r.children)
      const shown = vi.fn()
      observeAppPageSections(r as HTMLElement, shown)
      callback([{ target: hero, isIntersecting: true, intersectionRatio: 0.1, intersectionRect: { height: 40 } as DOMRectReadOnly }])
      expect(shown).not.toHaveBeenCalled()
      callback([{ target: hero, isIntersecting: true, intersectionRatio: 0.3, intersectionRect: { height: 300 } as DOMRectReadOnly }])
      callback([{ target: resources, isIntersecting: true, intersectionRatio: 0.5, intersectionRect: { height: 100 } as DOMRectReadOnly }])
      expect(shown.mock.calls).toEqual([['hero'], ['resources']])
      expect(unobserve).toHaveBeenCalledTimes(2)
    })
  })
})
